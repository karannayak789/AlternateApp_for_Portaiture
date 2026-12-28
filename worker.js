/*
 * SkinCraft Web Worker
 * Runs SkinCraftEngine off the main UI thread for smooth 60fps interaction on Mac mini M4.
 */
importScripts('engine.js');

self.onmessage = function (e) {
  var msg = e.data;
  if (!msg || msg.type !== 'process') return;

  try {
    var srcBytes = new Uint8ClampedArray(msg.srcBuffer);
    var manualMask = msg.manualMaskBuffer ? new Uint8Array(msg.manualMaskBuffer) : null;

    var res = self.SkinCraftEngine.processImage(srcBytes, msg.width, msg.height, msg.params, {
      previewScale: msg.previewScale || 1.0,
      manualMask: manualMask,
      manualMaskWidth: msg.manualMaskWidth || 0,
      manualMaskHeight: msg.manualMaskHeight || 0,
      returnMaskPreview: !!msg.returnMaskPreview
    });

    var transfer = [res.data.buffer];
    var payload = {
      type: 'result',
      jobId: msg.jobId,
      isExport: !!msg.isExport,
      width: res.width,
      height: res.height,
      elapsedMs: res.elapsedMs,
      outBuffer: res.data.buffer
    };

    if (res.maskThumb) {
      payload.maskThumbBuffer = res.maskThumb.buffer;
      payload.maskThumbW = res.maskThumbW;
      payload.maskThumbH = res.maskThumbH;
      transfer.push(res.maskThumb.buffer);
    }

    self.postMessage(payload, transfer);
  } catch (err) {
    self.postMessage({
      type: 'error',
      jobId: msg.jobId,
      isExport: !!msg.isExport,
      error: err && err.message ? err.message : String(err)
    });
  }
};
