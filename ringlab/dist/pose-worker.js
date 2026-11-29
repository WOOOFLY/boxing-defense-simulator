import { FilesetResolver, PoseLandmarker } from './vendor/vision_bundle.mjs';
let landmarker;
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const files = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href, true);
      const options = { baseOptions: { modelAssetPath: new URL('./models/pose_landmarker_full.task', import.meta.url).href, delegate: 'GPU' }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: .5, minPosePresenceConfidence: .5, minTrackingConfidence: .5, outputSegmentationMasks: false };
      let backend = 'GPU';
      try { landmarker = await PoseLandmarker.createFromOptions(files, { ...options, canvas: new OffscreenCanvas(256,256) }); }
      catch { backend = 'CPU'; options.baseOptions.delegate = 'CPU'; landmarker = await PoseLandmarker.createFromOptions(files, options); }
      self.postMessage({ type: 'ready', backend });
    } catch (error) { self.postMessage({ type: 'error', message: `识别模型加载失败：${error.message}` }); }
  } else if (data.type === 'frame') {
    try {
      const start = performance.now();
      const result = landmarker.detectForVideo(data.bitmap, data.timestamp);
      self.postMessage({ type: 'pose', points: result.landmarks[0] || null, timestamp: data.timestamp, inferenceMs: performance.now() - start });
    } catch (error) { self.postMessage({ type: 'error', message: `动作识别中断：${error.message}` }); }
    finally { data.bitmap.close(); }
  }
};
