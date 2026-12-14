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

if (liffId && inLine) {
  const button = document.getElementById('startButton');
  const label = document.getElementById('startButtonText');
  button.disabled = true;
  label.textContent = '連接 LINE…';
  const fallback = setTimeout(ready, 12000);
  const ready = () => {
    clearTimeout(fallback);
    button.disabled = false;
    label.textContent = '開始 Live 監測';
  };
  const sdk = document.createElement('script');
  sdk.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
  sdk.onload = () => {
    try { Promise.resolve(window.liff.init({ liffId })).then(ready, ready); }
    catch { ready(); }
  };
  sdk.onerror = ready;
  document.head.appendChild(sdk);
}

