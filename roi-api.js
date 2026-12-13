import { encryptedType } from './secure-channel.js';

const stride = 8 + 64 * 64 * 3;

export class RoiApi {
  constructor(channel, report, fatal) {
    this.channel = channel;
    this.url = channel.url;
    this.report = report;
    this.fatal = fatal;
    this.frames = [];
    this.epoch = 0;
    this.seq = 0;
    this.present = false;
    this.closed = false;
    this.pending = null;
    this.lastFace = -Infinity;
    this.timer = setInterval(() => this.flush(), 1000);
  }

  add(timestamp, rgb) {
    if (!this.present) this.report({ status: 'warming' });
    this.present = true;
    this.lastFace = timestamp;
    this.frames.push({ timestamp, rgb });
    if (this.frames.length > 60) this.frames.shift();
  }

  loseFace() {
    if (!this.present) return;
    this.present = false;
    this.epoch++;
    this.frames = [];
    this.report({ status: 'no_face' });
  }

  async flush() {
    if (performance.now() - this.lastFace > 500) this.loseFace();
    if (this.pending) {
      this.report({ status: this.present ? 'slow' : 'no_face' });
      return;
    }
    const seq = ++this.seq;
    const epoch = this.epoch;
    const frames = this.frames.splice(0);
    const data = new Uint8Array(frames.length * stride);
    const view = new DataView(data.buffer);
    frames.forEach(({ timestamp, rgb }, index) => {
      view.setFloat64(index * stride, timestamp / 1000, true);
      data.set(rgb, index * stride + 8);
    });
    const controller = new AbortController();
    this.pending = controller;
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const body = await crypto.subtle.encrypt(this.channel.parameters(seq, epoch, 0), this.channel.key, data);
      if (this.closed) return;
      const response = await fetch(this.url + '/roi?seq=' + seq + '&epoch=' + epoch, {
        method: 'POST', body, signal: controller.signal, redirect: 'error',
        headers: { 'Content-Type': encryptedType, 'ngrok-skip-browser-warning': '1' }
      });
      if (this.closed) return;
      if (response.status === 401) { this.fatal('登入已失效，請重新整理頁面並輸入連線碼'); return; }
      if (response.status === 404) { this.fatal('API 工作階段已失效，請重新開始'); return; }
      if (response.status === 400 || response.status === 415 || response.status === 403) {
        this.fatal('API 拒絕此傳輸，已停止監測'); return;
      }
      if (response.status >= 500) { this.fatal('BMI 推論失敗，請重新開始'); return; }
      if (!response.ok) throw new Error('API ' + response.status);
      if (response.headers.get('content-type') !== encryptedType) {
        this.fatal('API 回應格式無法驗證，已停止監測'); return;
      }
      const plain = await crypto.subtle.decrypt(this.channel.parameters(seq, epoch, 1),
        this.channel.key, await response.arrayBuffer());
      const result = JSON.parse(new TextDecoder().decode(plain));
      if (this.closed || seq !== this.seq || epoch !== this.epoch) return;
      if (performance.now() - this.lastFace > 500) this.loseFace();
      if (this.present || !frames.length && !this.frames.length) this.report(result);
    } catch (error) {
      if (!this.closed && (error.name === 'OperationError' || error instanceof SyntaxError)) {
        this.fatal('加密或完整性驗證失敗，已停止監測'); return;
      }
      if (!this.closed) this.fatal('BMI 連線已中斷');
    } finally {
      clearTimeout(timeout);
      this.pending = null;
    }
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.pending?.abort();
    this.frames = [];
    fetch(this.url, { method: 'DELETE', keepalive: true }).catch(() => {});
  }
}

