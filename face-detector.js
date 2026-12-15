export async function createFaceDetector({model, wasm, signal}) {
  // Classic worker supports the WASM loader's importScripts; runtime loads by dynamic import.
  const worker = new Worker(new URL('./face-detector-worker.js?v=20261215f', import.meta.url));
  let sequence = 0, closed = false;
  const pending = new Map();
  function close() {
    if (closed) return;
    closed = true;
    worker.terminate();
    signal.removeEventListener('abort', close);
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('臉部偵測已停止')); }
    pending.clear();
  }
  function request(payload, timeout, transfers = []) {
    if (closed) return Promise.reject(new Error('臉部偵測已停止'));
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(payload.type === 'init' ? '臉部偵測器初始化逾時，請停止後重新開始' : '臉部偵測回應逾時'));
        close();
      }, timeout);
      pending.set(id, {resolve, reject, timer});
      try { worker.postMessage({...payload, id}, transfers); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  worker.onmessage = ({data}) => {
    const item = pending.get(data.id);
    if (!item) return;
    clearTimeout(item.timer); pending.delete(data.id);
    if (data.error) item.reject(new Error(data.error)); else item.resolve(data);
  };
  worker.onerror = event => {
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(event.message || '臉部偵測執行緒載入失敗')); }
    pending.clear(); close();
  };
  signal.addEventListener('abort', close, {once:true});
  if (signal.aborted) { close(); throw new Error('量測已停止'); }
  try { await request({type:'init', model, wasm}, 45000); }
  catch (error) { close(); throw error; }
  return {
    close,
    async detectForVideo(video, timestamp) {
      const bitmap = await createImageBitmap(video);
      if (closed) { bitmap.close(); throw new Error('臉部偵測已停止'); }
      return request({type:'detect', bitmap, timestamp}, 10000, [bitmap]);
    }
  };
}
