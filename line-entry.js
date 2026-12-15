import { liffId } from './config.js';
// Keep the phone entry usable even when the WebView cannot load the inference runtime.
if (location.protocol === 'https:') {
  const share = document.getElementById('lineShare');
  if (share) share.href = 'https://line.me/R/share?text=' + encodeURIComponent('VITALSENSE 生理監測 ' + (liffId ? 'https://liff.line.me/' + liffId : location.origin + location.pathname));
  if (share) share.hidden = false;
}
const inLine = /\bLine\//i.test(navigator.userAgent);
if (inLine) {
  const external = document.getElementById('externalBrowser');
  if (external) external.hidden = false;
}

let ready;
function initLiff() {
  if (!ready) ready = new Promise((resolve, reject) => {
    if (!liffId) { reject(new Error('尚未設定 LIFF')); return; }
    const sdk = document.createElement('script');
    sdk.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
    sdk.onload = () => window.liff.init({ liffId }).then(() => resolve(window.liff), reject);
    sdk.onerror = () => reject(new Error('無法載入 LINE SDK'));
    document.head.appendChild(sdk);
  });
  return ready;
}

export async function getLineIdToken() {
  const liff = await initLiff();
  if (!liff.isLoggedIn()) {
    if (!liff.isInClient()) liff.login({ redirectUri: location.href });
    throw new Error('請在 LINE 登入後重新開始量測');
  }
  const token = liff.getIDToken();
  if (!token) throw new Error('LIFF 需啟用 openid 權限');
  return token;
}

// LINE passes a rich-menu URL's query through liff.state. Finish that redirect
// before opening the camera, or the SDK can reload a running measurement.
if (inLine && new URLSearchParams(location.search).has('liff.state')) {
  const button = document.getElementById('startButton');
  const label = document.getElementById('startButtonText');
  button.disabled = true;
  label.textContent = '正在開啟 LINE 量測';
  let finished = false;
  const release = message => {
    if (finished) return;
    finished = true;
    button.disabled = false;
    label.textContent = '開始 Live 監測';
    const status = document.getElementById('lineResultStatus');
    if (message && status) status.textContent = message;
  };
  initLiff().then(() => release()).catch(() => release('LINE 入口初始化失敗；仍可只使用本機量測'));
  setTimeout(() => release('LINE 入口逾時；仍可只使用本機量測'), 12000);
}


