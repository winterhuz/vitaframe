import { liffId } from './config.js';
// Keep the phone entry usable even when the WebView cannot load the inference runtime.
if (location.protocol === 'https:') {
  const share = document.getElementById('lineShare');
  share.href = 'https://line.me/R/share?text=' + encodeURIComponent('VITALSENSE 生理監測 ' + (liffId ? 'https://liff.line.me/' + liffId : location.origin + location.pathname));
  share.hidden = false;
}
if (/\bLine\//i.test(navigator.userAgent)) {
  document.getElementById('externalBrowser').hidden = false;
}

if (liffId) {
  const sdk = document.createElement('script');
  sdk.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
  sdk.onload = () => window.liff.init({ liffId }).catch(() => {});
  document.head.appendChild(sdk);
}
