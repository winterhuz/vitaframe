let detector;
self.onmessage = async ({data}) => {
  const {id, type, bitmap, timestamp, model, wasm, compatibility} = data;
  try {
    if (type === 'init') {
      const progress = message => self.postMessage({id, progress: message});
      progress('載入臉部偵測程式');
      const {FaceDetector, FilesetResolver} = await import('./facephys/runtime/vision/vision_bundle.mjs');
      progress('準備臉部偵測 WASM');
      const vision = compatibility ? {wasmLoaderPath: wasm + '/vision_wasm_nosimd_internal.js', wasmBinaryPath: wasm + '/vision_wasm_nosimd_internal.wasm'} : await FilesetResolver.forVisionTasks(wasm);
      progress('下載臉部偵測模型');
      const response = await fetch(model);
      if (!response.ok) throw new Error('臉部模型下載失敗：' + response.status);
      const buffer = new Uint8Array(await response.arrayBuffer());
      progress('啟動臉部偵測 WASM' + (compatibility ? '（相容模式）' : '（標準模式）'));
      detector = await FaceDetector.createFromOptions(vision, {
        baseOptions: {modelAssetBuffer: buffer, delegate: 'CPU'}, runningMode: 'VIDEO'
      });
      self.postMessage({id, ok:true});
    } else if (type === 'detect') {
      const result = detector.detectForVideo(bitmap, timestamp);
      self.postMessage({id, detections: result.detections});
    }
  } catch (error) {
    self.postMessage({id, error: error.message || String(error)});
  } finally { bitmap?.close(); }
};
