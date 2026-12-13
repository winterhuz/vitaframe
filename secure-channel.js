import { apiOrigin } from './config.js';
const encoder = new TextEncoder();
const protocol = 'vitalsense/bmi-rgb64/v1';
export const encryptedType = 'application/vnd.vitalsense.bmi-rgb64-gcm';

export async function openChannel() {
  const subtle = globalThis.crypto?.subtle;
  if (!globalThis.isSecureContext || !subtle) throw new Error('請透過 HTTPS 或本機網址開啟量測');
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  if (!apiOrigin) throw new Error('BMI 未設定');
  const response = await fetch(apiOrigin + '/api/sessions', {
    method: 'POST', signal: AbortSignal.timeout(5000), redirect: 'error', headers: { 'Content-Type': 'application/octet-stream', 'ngrok-skip-browser-warning': '1' },
    body: await subtle.exportKey('raw', pair.publicKey)
  });
  if (!response.ok) throw new Error(response.status === 409 ? 'API 使用中，請稍後再試' : '無法建立加密工作階段，請重新登入');
  const { id, public_key: serverKey } = await response.json();
  const url = apiOrigin + '/api/sessions/' + encodeURIComponent(id);
  try {
    const peer = await subtle.importKey('raw', Uint8Array.from(atob(serverKey), c => c.charCodeAt(0)),
      { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await subtle.deriveBits({ name: 'ECDH', public: peer }, pair.privateKey, 256);
    const material = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const key = await subtle.deriveKey({
      name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(id), info: encoder.encode(protocol)
    }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return {
      url,
      // The direction and strictly increasing batch number make each nonce unique per key.
      parameters(seq, epoch, direction) {
        const iv = new Uint8Array(12);
        const view = new DataView(iv.buffer);
        view.setUint32(0, direction);
        view.setBigUint64(4, BigInt(seq));
        return { name: 'AES-GCM', iv, additionalData: encoder.encode([protocol, id, seq, epoch].join('/')) };
      },
      key
    };
  } catch (error) {
    await fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {});
    throw error;
  }
}
