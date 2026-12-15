import { bmiModels, showReading } from './bmi-readings.js';
import { getLineIdToken } from './line-entry.js?v=20261215e';
import { StableHeartRate, completedBmi } from './stable-reading.js';
import { apiOrigin } from './config.js';
import { RoiApi } from './roi-api.js';
import { openChannel } from './secure-channel.js';
import { FaceDetector, FilesetResolver } from './facephys/runtime/vision/vision_bundle.mjs';
import { KalmanFilter1D } from './facephys/kalman.js';

const el = id => document.getElementById(id);
const video = el('cameraVideo');
const button = el('startButton');
const overlay = el('overlay');
const box = overlay.getContext('2d');
const frame = document.createElement('canvas');
const frameCtx = frame.getContext('2d');
const crop = document.createElement('canvas');
crop.width = crop.height = 36;
const cropCtx = crop.getContext('2d', { willReadFrequently: true });
const apiCrop = document.createElement('canvas');
apiCrop.width = apiCrop.height = 64;
const apiCtx = apiCrop.getContext('2d', { willReadFrequently: true });
const asset = file => new URL('./facephys/' + file, import.meta.url).href;
let active = null;
const idleTransport = location.protocol === 'https:' ? 'HTTPS 已連線' : '本機連線';
el('transportStatus').textContent = idleTransport;
el('dateLabel').textContent = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'long' }).format(new Date());

function clearPlots() {
  // A canvas transferred to a worker can only be transferred once.
  for (const id of ['localWaveform', 'psd', 'trend']) {
    const canvas = el(id);
    canvas.replaceWith(canvas.cloneNode(false));
  }
}

function stop(message = '監測已停止') {
  const s = active;
  if (!s) return;
  const restartContext = s.detectorPending === true;
  if (message === '監測已停止' && s.lineToken && s.stableHeart && !s.lineSent) sendLineResult(s);
  active = null;
  s.roi?.close();
  el('transportStatus').textContent = idleTransport;
  s.controller.abort();
  cancelAnimationFrame(s.raf);
  s.workers.forEach(worker => worker.terminate());
  s.stream?.getTracks().forEach(track => track.stop());
  s.wakeLock?.release().catch(() => {});
  s.detector?.close();
  video.srcObject = null;
  box.clearRect(0, 0, overlay.width, overlay.height);
  clearPlots();
  el('videoStage').classList.remove('camera-active');
  el('cameraDot').classList.remove('on');
  el('startButtonText').textContent = '開始 Live 監測';
  button.setAttribute('aria-pressed', 'false');
  button.classList.remove('running');
  el('cameraStatus').textContent = message;
  el('localWaveEmpty').hidden = false;
  el('localWaveEmpty').lastElementChild.textContent = message;
  el('faceStatus').textContent = '尚未啟動';
  for (const name of bmiModels) el(name).textContent = '—';
  el('localHeartRate').textContent = el('localSqi').textContent = '-';
  el('apiStatus').textContent = message;
  el('fps').textContent = '— FPS';
  el('scanTime').textContent = '00:00';
  if (restartContext) {
    button.disabled = true;
    el('cameraStatus').textContent = '正在重設尚未完成的偵測環境';
    const fresh = new URL(location.href);
    fresh.searchParams.set('restart', Date.now().toString());
    setTimeout(() => location.replace(fresh.href), 100);
  }
}

async function sendLineResult(s) {
  if (!s.lineToken || !s.stableHeart || !s.stableAt ||
      performance.now() - s.stableAt > 60000 || s.lineSent || s.lineSending) return;
  s.lineSending = true;
  el('lineResultStatus').textContent = '正在傳送穩定量測結果至 LINE…';
  try {
    const response = await fetch(apiOrigin + '/api/line/measurement', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': '1' },
      body: JSON.stringify({ id_token: s.lineToken, measurement_id: s.measurementId,
        heart_rate: s.stableHeart, bmi: s.bmi || null })
    });
    if (!response.ok) throw new Error(response.status === 403 ? '請先加入官方帳號好友' : '傳送失敗（' + response.status + '）');
    s.lineSent = true;
    el('lineResultStatus').textContent = '已將結果傳送至 LINE 聊天室';
  } catch (error) {
    el('lineResultStatus').textContent = 'LINE 結果未送達：' + error.message;
  } finally {
    s.lineSending = false;
  }
}

function spawn(s, name) {
  const workerFile = name === 'plot' && new URLSearchParams(location.search).has('after')
    ? 'plot_worker_compact.js' : name + '_worker.js';
  const worker = new Worker(asset(workerFile));
  s.workers.push(worker);
  worker.onerror = event => { if (active === s) stop(event.message || '模型執行緒無法啟動'); };
  return worker;
}

async function modelFile(s, name) {
  const response = await fetch(asset('models/' + name), { signal: s.controller.signal });
  if (!response.ok) throw new Error(name + ' 載入失敗');
  return response;
}

function initModel(s, worker, payload, onResult) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Stopped', 'AbortError'));
    s.controller.signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (active !== s) return;
      if (data.type === 'initDone') {
        s.controller.signal.removeEventListener('abort', abort);
        resolve();
      } else if (data.type === 'error') {
        const error = new Error(data.msg);
        reject(error);
      } else if (data.type === 'result') onResult(data.payload);
    };
    const buffers = Object.values(payload).filter(value => value instanceof ArrayBuffer);
    worker.postMessage({ type: 'init', payload }, buffers);
  });
}

function initPlots(worker) {
  const payload = { dpr: window.devicePixelRatio || 1 };
  const transfers = [];
  for (const [id, key] of [['localWaveform', 'bvp'], ['psd', 'psd'], ['trend', 'trend']]) {
    const canvas = el(id);
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(width * payload.dpr));
    canvas.height = Math.max(1, Math.round(height * payload.dpr));
    payload[key + 'Width'] = width;
    payload[key + 'Height'] = height;
    payload[key + 'Canvas'] = canvas.transferControlToOffscreen();
    transfers.push(payload[key + 'Canvas']);
  }
  worker.postMessage({ type: 'init', payload }, transfers);
}

function withTimeout(promise, milliseconds, stage) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(stage + '逾時，請重新開始量測')), milliseconds);
    })
  ]).finally(() => clearTimeout(timer));
}

async function start() {
  const s = { workers: [], controller: new AbortController(), raf: 0,
    heartWindow: new StableHeartRate(), measurementId: crypto.randomUUID(), lineSent: false };
  active = s;
  button.setAttribute('aria-pressed', 'true');
  button.classList.add('running');
  el('startButtonText').textContent = '停止 Live 監測';
  el('cameraStatus').textContent = '正在載入本機模型';
  try {
    if (!window.isSecureContext || !window.crypto?.subtle) throw new Error('請使用安全連線開啟量測');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('目前瀏覽器無法使用相機，請按「改用手機瀏覽器」');
    el('cameraStatus').textContent = '等待攝影機權限';
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      audio: false
    });
    if (active !== s) { stream.getTracks().forEach(track => track.stop()); return; }
    s.stream = stream;
    stream.getVideoTracks()[0].onended = () => { if (active === s) stop('攝影機已中斷'); };
    video.srcObject = stream;
    el('videoStage').classList.add('camera-active');
    el('cameraDot').classList.add('on');
    await video.play();
    if (active !== s) return;
    el('cameraStatus').textContent = '相機已啟動，載入臉部偵測環境';
    const vision = await withTimeout(FilesetResolver.forVisionTasks(asset('runtime/vision/wasm')), 45000, '臉部偵測環境載入');
    if (active !== s) return;
    el('cameraStatus').textContent = '正在初始化臉部偵測器';
    const detectorOptions = { modelAssetPath: asset('models/blaze_face_short_range.tflite') };
    const detectorFor = delegate => {
      s.detectorPending = true;
      return FaceDetector.createFromOptions(vision, {
        baseOptions: { ...detectorOptions, delegate }, runningMode: 'VIDEO'
      }).then(detector => {
        s.detectorPending = false;
        if (active !== s) { detector.close(); throw new DOMException('Stopped', 'AbortError'); }
        return detector;
      }, error => { s.detectorPending = false; throw error; });
    };
    let detector;
    if (/\bLine\//i.test(navigator.userAgent)) {
      detector = await withTimeout(detectorFor('CPU'), 45000, '臉部偵測器初始化');
    } else {
      try { detector = await withTimeout(detectorFor('GPU'), 15000, 'GPU 臉部偵測器初始化'); }
      catch (error) { if (active !== s) return; detector = await withTimeout(detectorFor('CPU'), 45000, 'CPU 臉部偵測器初始化'); }
    }
    if (active !== s) { detector.close(); return; }
    s.detector = detector;
    el('cameraStatus').textContent = '正在下載本機心率模型';
    const files = ['model.tflite', 'proj.tflite', 'sqi_model.tflite', 'psd_model.tflite'];
    const [modelBuffer, projBuffer, sqiBuffer, psdBuffer, stateJson] = await withTimeout(Promise.all([
      ...files.map(name => modelFile(s, name).then(response => response.arrayBuffer())),
      modelFile(s, 'state.gz').then(response => new Response(
        response.body.pipeThrough(new DecompressionStream('gzip'))).json())
    ]), 60000, '本機心率模型下載');
    if (active !== s) return;
    const inference = spawn(s, 'inference');
    const spectrum = spawn(s, 'psd');
    const plot = spawn(s, 'plot');
    initPlots(plot);
    // Projection tensors feed the upstream heatmap only. The BVP path needs output 0.
    inference.postMessage({ type: 'setMode', payload: { isLowPower: true } });
    spectrum.postMessage({ type: 'setMode', payload: { isLowPower: innerWidth <= 800 } });
    const samples = new Float32Array(450);
    let writeIndex = 0, facePresent = false, lastFaceAt = -Infinity, lastLocalUpdate = 0;
    let dt = 1 / 30, previous = 0, virtualTime = 0;
    let filters, frameCount = 0, fpsTime, lastTick, started;
    let lastHr = null, lastVideoTime = -1;
    function onBvp({ value }) {
      if (!facePresent || !Number.isFinite(value)) return;
      el('localWaveEmpty').hidden = true;
      plot.postMessage({ type: 'bvp_data', payload: value });
      samples[writeIndex] = value;
      writeIndex = (writeIndex + 1) % samples.length;
      const ordered = new Float32Array(samples.length);
      ordered.set(samples.subarray(writeIndex));
      ordered.set(samples.subarray(0, writeIndex), samples.length - writeIndex);
      spectrum.postMessage({ type: 'run', payload: { inputData: ordered } }, [ordered.buffer]);
    }
    function onSpectrum({ freq, psd, peak, hr, sqi }) {
      const now = performance.now();
      if (now - lastLocalUpdate >= 500) {
        const valid = facePresent && now - lastFaceAt < 500 && Number.isFinite(sqi) && sqi > 0.38 && Number.isFinite(hr);
        if (valid) lastHr = hr / 30 / dt;
        const stable = s.heartWindow.add(now, valid ? hr / 30 / dt : NaN, sqi);
        if (stable !== null) {
          s.stableHeart = stable;
          s.stableAt = now;
          if (s.lineToken && !s.bmi && !s.bmiUnavailable)
            el('lineResultStatus').textContent = '已擷取穩定心率，等待完整 BMI 片段';
          if (s.lineToken && (s.bmi || s.bmiUnavailable)) sendLineResult(s);
        } else if (s.lineToken && !s.stableHeart && !s.lineSent) {
          el('lineResultStatus').textContent = '等待穩定心率（有效取樣 ' + s.heartWindow.samples.length + '/12）';
        }
        if (lastHr !== null) plot.postMessage({ type: 'trend_data', payload: { hr: lastHr, valid } });
        el('localHeartRate').textContent = valid ? (hr / 30 / dt).toFixed(1) : '-';
        el('localSqi').textContent = facePresent && Number.isFinite(sqi) ? sqi.toFixed(2) : '-';
        lastLocalUpdate = now;
      }
      if (facePresent) plot.postMessage({ type: 'psd_data', payload: { psd, freq, peakIdx: peak } });
    }
    el('cameraStatus').textContent = '正在啟動本機心率模型（1/2）';
    await withTimeout(initModel(s, inference, { modelBuffer, projBuffer, stateJson }, onBvp), 60000, '心率模型啟動');
    if (active !== s) return;
    el('cameraStatus').textContent = '正在啟動頻譜與訊號品質模型（2/2）';
    await withTimeout(initModel(s, spectrum, { sqiBuffer, psdBuffer }, onSpectrum), 60000, '頻譜模型啟動');
    if (active !== s) return;
    if (el('sendLineResult')?.checked) {
      el('lineResultStatus').textContent = '正在確認 LINE 身分…';
      getLineIdToken().then(token => {
        s.lineToken = token;
        if (active === s) el('lineResultStatus').textContent = '等待穩定心率與完整 BMI 片段';
        if (s.stableHeart && (s.bmi || s.bmiUnavailable)) sendLineResult(s);
      }).catch(error => {
        if (active === s) el('lineResultStatus').textContent = 'LINE 回傳未啟用：' + error.message;
      });
    }
    function localOnly() {
      s.roi?.close();
      s.roi = null;
      s.bmi = null;
      for (const name of bmiModels) el(name).textContent = '—';
      el('transportStatus').textContent = '僅裝置端心率';
      el('apiStatus').textContent = 'BMI 忙碌或未開放，本次僅量測心率';
      s.bmiUnavailable = true;
      if (s.stableHeart) sendLineResult(s);
    }
    el('apiStatus').textContent = '正在連接 BMI';
    openChannel().then(channel => {
      const roi = new RoiApi(channel, result => {
        showReading(result);
        const bmi = completedBmi(result);
        if (bmi) {
          s.bmi = bmi;
          if (s.stableHeart) sendLineResult(s);
        }
      }, localOnly);
      if (active !== s) { roi.close(); return; }
      s.roi = roi;
      el('transportStatus').textContent = '傳輸加密已啟用';
      showReading({ status: 'warming' });
    }).catch(() => { if (active === s) localOnly(); });
    if (navigator.wakeLock) {
      navigator.wakeLock.request('screen').then(lock => {
        if (active === s) s.wakeLock = lock;
        else lock.release().catch(() => {});
      }).catch(() => {});
    }
    frame.width = overlay.width = video.videoWidth;
    frame.height = overlay.height = video.videoHeight;
    el('cameraStatus').textContent = '攝影機串流中';
    el('scanText').textContent = '臉部影格擷取中';
    el('localWaveEmpty').lastElementChild.textContent = '等待臉部進入畫面';
    started = lastTick = fpsTime = performance.now();

    function processFrame(now) {
      const captured = Date.now();
      if (previous) {
        dt = dt * 0.997 + 0.003 * (captured - previous) / 1000;
        virtualTime = (virtualTime + dt * 1000) * 0.997 + 0.003 * captured;
      } else virtualTime = captured;
      previous = captured;
      frameCtx.drawImage(video, 0, 0, frame.width, frame.height);
      const face = detector.detectForVideo(video, now).detections[0];
      box.clearRect(0, 0, overlay.width, overlay.height);
      facePresent = Boolean(face);
      el('faceStatus').textContent = face ? 'BlazeFace 已偵測' : '未偵測到臉部';
      if (!face) {
        s.heartWindow.reset();
        plot.postMessage({ type: 'bvp_data', payload: 0 });
        el('localHeartRate').textContent = el('localSqi').textContent = '-';
        s.roi?.loseFace();
        filters = null;
        samples.fill(0);
        writeIndex = 0;
        return;
      }

      lastFaceAt = now;
      const b = face.boundingBox;
      const coords = [b.originX, b.originY, b.width, b.height];
      let [x, y, w, h] = coords;
      if (!filters) filters = coords.map(value => new KalmanFilter1D(value));
      else [x, y, w, h] = coords.map((value, i) => filters[i].update(value));
      h *= 1.2;
      y -= h * 0.2;
      box.strokeStyle = '#ff0000be';
      box.lineWidth = 2;
      box.strokeRect(x, y, w, h);
      x = Math.max(0, x);
      y = Math.max(0, y);
      w = Math.min(w, frame.width - x);
      h = Math.min(h, frame.height - y);
      if (w <= 0 || h <= 0) { s.heartWindow.reset(); s.stableHeart = null; s.bmi = null; s.roi?.loseFace(); return; }
      cropCtx.drawImage(frame, x, y, w, h, 0, 0, 36, 36);
      const pixels = cropCtx.getImageData(0, 0, 36, 36).data;
      const rgb = new Float32Array(36 * 36 * 3);
      if (s.roi) {
        apiCtx.drawImage(frame, x, y, w, h, 0, 0, 64, 64);
        const apiPixels = apiCtx.getImageData(0, 0, 64, 64).data;
        const apiRgb = new Uint8Array(64 * 64 * 3);
        for (let i = 0, j = 0; i < apiPixels.length; i += 4) {
          apiRgb[j++] = apiPixels[i];
          apiRgb[j++] = apiPixels[i + 1];
          apiRgb[j++] = apiPixels[i + 2];
        }
        s.roi.add(now, apiRgb);
      }
      for (let i = 0, j = 0; i < pixels.length; i += 4) {
        rgb[j++] = pixels[i] / 255;
        rgb[j++] = pixels[i + 1] / 255;
        rgb[j++] = pixels[i + 2] / 255;
      }
      inference.postMessage({ type: 'run', payload: { imgData: rgb, dtVal: dt, timestamp: virtualTime } }, [rgb.buffer]);
    }

    function tick(now) {
      if (active !== s) return;
      try {
        const elapsed = now - lastTick;
        if (s.roi && now - s.roi.lastFace > 500) s.roi?.loseFace();
        if (elapsed >= 1000 / 30 && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
          lastVideoTime = video.currentTime;
          lastTick = now - elapsed % (1000 / 30);
          processFrame(now);
          if (++frameCount % 30 === 0) {
            el('fps').textContent = (30000 / (now - fpsTime)).toFixed(1) + ' FPS';
            fpsTime = now;
            const seconds = Math.floor((now - started) / 1000);
            el('scanTime').textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
          }
        }
        s.raf = requestAnimationFrame(tick);
      } catch (error) { stop(error.message); }
    }
    s.raf = requestAnimationFrame(tick);
  } catch (error) {
    if (active === s) stop('啟動失敗 · ' + error.message);
  }
}

button.addEventListener('click', () => active ? stop() : start());
document.addEventListener('visibilitychange', () => { if (document.hidden) stop('頁面已隱藏'); });
window.addEventListener('pagehide', () => stop('頁面已離開'));


