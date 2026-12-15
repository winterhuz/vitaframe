let detector;
self.onmessage = async ({data}) => {
  const {id, type, bitmap, timestamp, model, wasm} = data;
  try {
    if (type === 'init') {
      const {FaceDetector, FilesetResolver} = await import('./facephys/runtime/vision/vision_bundle.mjs');
      const vision = await FilesetResolver.forVisionTasks(wasm);
      const response = await fetch(model);
      if (!response.ok) throw new Error('臉部模型下載失敗：' + response.status);
      const buffer = new Uint8Array(await response.arrayBuffer());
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
