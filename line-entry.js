import { liffId } from './config.js';
// Keep the phone entry usable even when the WebView cannot load the inference runtime.
if (location.protocol === 'https:') {
  const share = document.getElementById('lineShare');
  share.href = 'https://line.me/R/share?text=' + encodeURIComponent('VITALSENSE 生理監測 ' + (liffId ? 'https://liff.line.me/' + liffId : location.origin + location.pathname));
  share.hidden = false;
}
const inLine = /\bLine\//i.test(navigator.userAgent);
if (inLine) {
  document.getElementById('externalBrowser').hidden = false;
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

if (liffId && inLine) initLiff().catch(() => {});

