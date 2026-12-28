/*
 * SkinCraft Studio — Main Application Controller
 * Pure offline JS: Web Worker acceleration with seamless file:// main-thread fallback.
 */
(function () {
  'use strict';

  var Engine = window.SkinCraftEngine;
  var STORAGE_KEY = 'skincraft_presets_v1';
  var FAST_MAX_DIM = 840;
  var MASK_MAX_DIM = 1024;

  var BUILTIN_PRESETS = [
    {
      name: 'Default (Neutral)',
      builtin: true,
      params: Object.assign({}, Engine.DEFAULT_PARAMS)
    },
    {
      name: 'Subtle Natural',
      builtin: true,
      params: Object.assign({}, Engine.DEFAULT_PARAMS, {
        fine: 6, medium: 5, large: 4, threshold: 6,
        maskEnabled: true, maskFeather: 6, maskOpacity: 100, maskFuzziness: 50,
        maskHue: 22, maskSat: 42, maskLum: 58, maskLatitude: 52,
        enhancementsEnabled: true, enhancementsUseMask: true, sharpness: 4, softness: 2
      })
    },
    {
      name: 'Studio Portrait (11/9/10)',
      builtin: true,
      params: Object.assign({}, Engine.DEFAULT_PARAMS, {
        fine: 11, medium: 9, large: 10, threshold: 6,
        maskEnabled: true, maskFeather: 4, maskOpacity: 100, maskFuzziness: 55,
        maskHue: 22, maskSat: 45, maskLum: 60, maskLatitude: 52,
        enhancementsEnabled: true, enhancementsUseMask: true, sharpness: 8, softness: 5
      })
    },
    {
      name: 'Deep Smooth',
      builtin: true,
      params: Object.assign({}, Engine.DEFAULT_PARAMS, {
        fine: 16, medium: 14, large: 13, threshold: 18,
        maskEnabled: true, maskFeather: 8, maskOpacity: 95, maskFuzziness: 60,
        maskHue: 22, maskSat: 45, maskLum: 60, maskLatitude: 55,
        enhancementsEnabled: true, enhancementsUseMask: true, sharpness: 5, softness: 4
      })
    }
  ];

  // Application state
  var state = {
    params: cloneParams(Engine.DEFAULT_PARAMS),
    customPresets: loadCustomPresets(),
    selectedPresetName: 'Default (Neutral)',

    hasImage: false,
    filename: 'portrait',
    origWidth: 0,
    origHeight: 0,
    origCanvas: document.createElement('canvas'),
    origFullImageData: null,

    fastWidth: 0,
    fastHeight: 0,
    fastScale: 1,
    fastImageData: null,

    afterCanvas: document.createElement('canvas'),
    afterWidth: 0,
    afterHeight: 0,

    manualMask: null,
    manualMaskW: 0,
    manualMaskH: 0,
    manualMaskDirty: false,

    viewMode: 'side', // 'side' | 'split' | 'after' | 'before'
    quality: 'fast',  // 'fast' | 'accurate'
    splitRatio: 0.5,

    zoom: 1,
    isFit: true,
    panX: 0,
    panY: 0,

    tool: 'pan', // 'pan' | 'brushAdd' | 'brushErase' | 'pickPrimary' | 'pickAdd' | 'pickExclude'
    brushSize: 48,
    brushHardness: 35,
    brushOpacity: 100,

    spaceDown: false,
    isDraggingSplit: false,
    isPanning: false,
    isPainting: false,
    lastPointerX: 0,
    lastPointerY: 0,
    lastPaintImgX: null,
    lastPaintImgY: null,

    worker: null,
    workerFailed: false,
    jobCounter: 0,
    activeJobId: 0,
    pendingRender: false,
    renderTimer: null,
    exportJobId: 0,

    history: [],
    historyIndex: -1,
    suppressHistory: false
  };

  var SLIDER_KEYS = [
    'fine', 'medium', 'large', 'threshold', 'customScale',
    'maskFeather', 'maskOpacity', 'maskFuzziness', 'maskHue', 'maskSat', 'maskLum', 'maskLatitude',
    'sharpness', 'softness', 'warmth', 'tint', 'brightness', 'contrast'
  ];

  // Cached DOM refs
  var dom = {};

  function $(id) {
    return document.getElementById(id);
  }

  function cloneParams(p) {
    return {
      fine: p.fine,
      medium: p.medium,
      large: p.large,
      threshold: p.threshold,
      portraitSize: p.portraitSize,
      customScale: p.customScale,
      maskEnabled: !!p.maskEnabled,
      maskFeather: p.maskFeather,
      maskOpacity: p.maskOpacity,
      maskFuzziness: p.maskFuzziness,
      maskHue: p.maskHue,
      maskSat: p.maskSat,
      maskLum: p.maskLum,
      maskLatitude: p.maskLatitude,
      maskShow: p.maskShow || 'none',
      includeSamples: Array.isArray(p.includeSamples) ? p.includeSamples.map(copySample) : [],
      excludeSamples: Array.isArray(p.excludeSamples) ? p.excludeSamples.map(copySample) : [],
      enhancementsEnabled: !!p.enhancementsEnabled,
      enhancementsUseMask: !!p.enhancementsUseMask,
      sharpness: p.sharpness,
      softness: p.softness,
      warmth: p.warmth,
      tint: p.tint,
      brightness: p.brightness,
      contrast: p.contrast
    };
  }

  function copySample(s) {
    return { h: s.h, s: s.s, l: s.l };
  }

  function loadCustomPresets() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveCustomPresets() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.customPresets));
    } catch (e) {
      // ignore storage quota errors
    }
  }

  function initDom() {
    var ids = [
      'btnOpen', 'fileInput', 'btnSample', 'btnUndo', 'btnRedo', 'btnResetAll',
      'btnFast', 'btnAccurate', 'btnExportOpen',
      'presetSelect', 'btnPresetSave', 'btnPresetSaveAs', 'btnPresetDelete',
      'btnPresetExport', 'btnPresetImport', 'presetFileInput',
      'btnResetSmooth', 'portraitSize', 'customScaleRow',
      'toggleMaskEnabled', 'swatchCanvas', 'swatchDot', 'selectedColorBar',
      'toolPickPrimary', 'toolPickAdd', 'toolPickExclude',
      'sampleChipsRow', 'sampleChipsList', 'btnClearSamples',
      'toolPan', 'toolBrushAdd', 'toolBrushErase',
      'sl_brushSize', 'num_brushSize', 'sl_brushHardness', 'num_brushHardness',
      'sl_brushOpacity', 'num_brushOpacity',
      'btnBrushBlank', 'btnBrushFill', 'btnBrushInvert', 'btnBrushReset',
      'chkEnhUseMask', 'toggleEnhEnabled',
      'dropOverlay', 'btnEmptyOpen', 'btnEmptySample',
      'viewportArea', 'sideWrap', 'singleWrap',
      'canvasBefore', 'canvasAfter', 'canvasSingle',
      'splitLine', 'singleBadgeLeft', 'singleBadgeRight',
      'brushCursor', 'pickerBadge', 'pickerSwatch', 'pickerText', 'busyPill',
      'btnZoomOut', 'zoomSlider', 'btnZoomIn', 'zoomLabel', 'btnZoomFit', 'btnZoom100',
      'statusTool', 'statusDim', 'statusTime', 'statusEngine',
      'navBox', 'navCanvas', 'navRect', 'maskThumbCanvas',
      'exportModal', 'btnExportClose', 'btnExportCancel', 'btnExportRun',
      'expFormat', 'expQualityRow', 'expQuality', 'expQualityVal', 'expName', 'expStatus'
    ];
    ids.forEach(function (id) { dom[id] = $(id); });
  }

  function initWorker() {
    if (typeof Worker === 'undefined' || window.location.protocol === 'file:') {
      state.workerFailed = true;
      dom.statusEngine.textContent = 'Direct mode';
      return;
    }
    try {
      var w = new Worker('worker.js');
      w.onmessage = handleWorkerMessage;
      w.onerror = function () {
        state.worker = null;
        state.workerFailed = true;
        dom.statusEngine.textContent = 'Direct mode';
      };
      state.worker = w;
      dom.statusEngine.textContent = 'Worker ready';
    } catch (e) {
      state.worker = null;
      state.workerFailed = true;
      dom.statusEngine.textContent = 'Direct mode';
    }
  }

  function handleWorkerMessage(e) {
    var msg = e.data;
    if (!msg) return;

    if (msg.isExport) {
      if (msg.jobId !== state.exportJobId) return;
      if (msg.type === 'error') {
        dom.expStatus.textContent = 'Error: ' + msg.error;
        dom.btnExportRun.disabled = false;
        return;
      }
      finishExportBlob(new Uint8ClampedArray(msg.outBuffer), msg.width, msg.height, msg.elapsedMs);
      return;
    }

    if (msg.jobId !== state.activeJobId) return;
    dom.busyPill.classList.add('hidden');

    if (msg.type === 'error') {
      dom.statusTime.textContent = 'Error';
      return;
    }

    applyProcessedResult(
      new Uint8ClampedArray(msg.outBuffer),
      msg.width,
      msg.height,
      msg.elapsedMs,
      msg.maskThumbBuffer ? new Uint8ClampedArray(msg.maskThumbBuffer) : null,
      msg.maskThumbW,
      msg.maskThumbH
    );

    if (state.pendingRender) {
      state.pendingRender = false;
      requestRender(0);
    }
  }

  function applyProcessedResult(outBytes, width, height, elapsedMs, maskThumb, tw, th) {
    state.afterWidth = width;
    state.afterHeight = height;
    state.afterCanvas.width = width;
    state.afterCanvas.height = height;
    var ctx = state.afterCanvas.getContext('2d');
    ctx.putImageData(new ImageData(outBytes, width, height), 0, 0);

    dom.statusTime.textContent = elapsedMs + ' ms' + (state.quality === 'fast' ? ' (Fast)' : ' (Full)');

    if (maskThumb && tw && th) {
      drawMaskThumbnail(maskThumb, tw, th);
    }
    redrawViewport();
  }

  function drawMaskThumbnail(thumbBytes, tw, th) {
    var mc = dom.maskThumbCanvas;
    var ctx = mc.getContext('2d');
    ctx.fillStyle = '#141416';
    ctx.fillRect(0, 0, mc.width, mc.height);

    var tmp = document.createElement('canvas');
    tmp.width = tw;
    tmp.height = th;
    tmp.getContext('2d').putImageData(new ImageData(thumbBytes, tw, th), 0, 0);

    var scale = Math.min(mc.width / tw, mc.height / th);
    var dw = tw * scale;
    var dh = th * scale;
    var dx = (mc.width - dw) / 2;
    var dy = (mc.height - dh) / 2;
    ctx.drawImage(tmp, dx, dy, dw, dh);
  }

  function drawNavigator() {
    var nc = dom.navCanvas;
    var ctx = nc.getContext('2d');
    ctx.fillStyle = '#141416';
    ctx.fillRect(0, 0, nc.width, nc.height);
    if (!state.hasImage) return;

    var scale = Math.min(nc.width / state.origWidth, nc.height / state.origHeight);
    var dw = state.origWidth * scale;
    var dh = state.origHeight * scale;
    var dx = (nc.width - dw) / 2;
    var dy = (nc.height - dh) / 2;
    ctx.drawImage(state.origCanvas, dx, dy, dw, dh);
    updateNavRect();
  }

  function updateNavRect() {
    if (!state.hasImage) {
      dom.navRect.classList.add('hidden');
      return;
    }
    var pane = getActiveViewportCanvas();
    if (!pane) return;
    var vw = pane.clientWidth || 1;
    var vh = pane.clientHeight || 1;

    var nc = dom.navCanvas;
    var nScale = Math.min(nc.width / state.origWidth, nc.height / state.origHeight);
    var ndw = state.origWidth * nScale;
    var ndh = state.origHeight * nScale;
    var ndx = (nc.width - ndw) / 2;
    var ndy = (nc.height - ndh) / 2;

    var dispW = state.origWidth * state.zoom;
    var dispH = state.origHeight * state.zoom;
    var leftImg = ((vw - dispW) / 2 + state.panX);
    var topImg = ((vh - dispH) / 2 + state.panY);

    var visX0 = Math.max(0, -leftImg / state.zoom);
    var visY0 = Math.max(0, -topImg / state.zoom);
    var visX1 = Math.min(state.origWidth, (vw - leftImg) / state.zoom);
    var visY1 = Math.min(state.origHeight, (vh - topImg) / state.zoom);

    var rx = ndx + visX0 * nScale;
    var ry = ndy + visY0 * nScale;
    var rw = Math.max(6, (visX1 - visX0) * nScale);
    var rh = Math.max(6, (visY1 - visY0) * nScale);

    dom.navRect.classList.remove('hidden');
    dom.navRect.style.left = rx + 'px';
    dom.navRect.style.top = ry + 'px';
    dom.navRect.style.width = Math.min(ndw, rw) + 'px';
    dom.navRect.style.height = Math.min(ndh, rh) + 'px';
  }

  function getActiveViewportCanvas() {
    return state.viewMode === 'side' ? dom.canvasAfter : dom.canvasSingle;
  }

  function computeFitZoom() {
    if (!state.hasImage) return 1;
    var target = getActiveViewportCanvas();
    var vw = target.clientWidth || 600;
    var vh = target.clientHeight || 400;
    var pad = 28;
    return Math.max(0.05, Math.min((vw - pad) / state.origWidth, (vh - pad) / state.origHeight));
  }

  function setFitView() {
    if (!state.hasImage) return;
    state.isFit = true;
    state.zoom = computeFitZoom();
    state.panX = 0;
    state.panY = 0;
    syncZoomUI();
    redrawViewport();
  }

  function syncZoomUI() {
    var pct = Math.round(state.zoom * 100);
    dom.zoomSlider.value = Math.max(10, Math.min(400, pct));
    dom.zoomLabel.textContent = state.isFit ? 'Fit ' + pct + '%' : pct + '%';
  }

  function resizeDisplayCanvas(c) {
    var dpr = window.devicePixelRatio || 1;
    var cw = Math.max(1, c.clientWidth);
    var ch = Math.max(1, c.clientHeight);
    var tw = Math.round(cw * dpr);
    var th = Math.round(ch * dpr);
    if (c.width !== tw || c.height !== th) {
      c.width = tw;
      c.height = th;
    }
    var ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    return { ctx: ctx, cw: cw, ch: ch };
  }

  function drawImageToPane(canvas, imgSource, clipRect) {
    var info = resizeDisplayCanvas(canvas);
    var ctx = info.ctx;
    var dw = state.origWidth * state.zoom;
    var dh = state.origHeight * state.zoom;
    var dx = (info.cw - dw) / 2 + state.panX;
    var dy = (info.ch - dh) / 2 + state.panY;

    ctx.save();
    if (clipRect) {
      ctx.beginPath();
      ctx.rect(clipRect.x, clipRect.y, clipRect.w, clipRect.h);
      ctx.clip();
    }
    ctx.imageSmoothingEnabled = state.zoom < 1.8;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgSource, dx, dy, dw, dh);
    ctx.restore();
    return { dx: dx, dy: dy, dw: dw, dh: dh, cw: info.cw, ch: info.ch };
  }

  function redrawViewport() {
    if (!state.hasImage) return;
    var afterSrc = state.afterWidth > 0 ? state.afterCanvas : state.origCanvas;

    if (state.viewMode === 'side') {
      drawImageToPane(dom.canvasBefore, state.origCanvas);
      drawImageToPane(dom.canvasAfter, afterSrc);
    } else if (state.viewMode === 'before') {
      drawImageToPane(dom.canvasSingle, state.origCanvas);
    } else if (state.viewMode === 'after') {
      drawImageToPane(dom.canvasSingle, afterSrc);
    } else if (state.viewMode === 'split') {
      var info = resizeDisplayCanvas(dom.canvasSingle);
      var splitX = info.cw * state.splitRatio;
      var dw = state.origWidth * state.zoom;
      var dh = state.origHeight * state.zoom;
      var dx = (info.cw - dw) / 2 + state.panX;
      var dy = (info.ch - dh) / 2 + state.panY;

      var ctx = info.ctx;
      ctx.imageSmoothingEnabled = state.zoom < 1.8;
      ctx.imageSmoothingQuality = 'high';

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, info.ch);
      ctx.clip();
      ctx.drawImage(state.origCanvas, dx, dy, dw, dh);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, info.cw - splitX, info.ch);
      ctx.clip();
      ctx.drawImage(afterSrc, dx, dy, dw, dh);
      ctx.restore();

      dom.splitLine.style.left = (state.splitRatio * 100) + '%';
    }
    updateNavRect();
  }

  function updateViewModeUI() {
    document.querySelectorAll('.view-modes .seg').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.view === state.viewMode);
    });
    var isSide = state.viewMode === 'side';
    var isSplit = state.viewMode === 'split';
    dom.sideWrap.classList.toggle('hidden', !isSide);
    dom.singleWrap.classList.toggle('hidden', isSide);
    dom.splitLine.classList.toggle('hidden', !isSplit);
    dom.singleBadgeLeft.classList.toggle('hidden', !(isSplit || state.viewMode === 'before'));
    dom.singleBadgeRight.classList.toggle('hidden', !(isSplit || state.viewMode === 'after'));

    if (state.hasImage) {
      if (state.isFit) {
        requestAnimationFrame(setFitView);
      } else {
        requestAnimationFrame(redrawViewport);
      }
    }
  }

  // Rendering pipeline
  function requestRender(delayMs) {
    if (!state.hasImage) return;
    var delay = delayMs === undefined ? 35 : delayMs;
    if (state.renderTimer) clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(dispatchRender, delay);
  }

  function dispatchRender() {
    state.renderTimer = null;
    if (!state.hasImage) return;

    var useFast = state.quality === 'fast';
    var srcImg = useFast ? state.fastImageData : state.origFullImageData;
    var scaleFactor = useFast ? state.fastScale : 1.0;

    var jobId = ++state.jobCounter;
    state.activeJobId = jobId;
    dom.busyPill.classList.remove('hidden');

    if (state.worker && !state.workerFailed) {
      var srcCopy = srcImg.data.slice().buffer;
      var maskCopy = state.manualMaskDirty && state.manualMask ? state.manualMask.slice().buffer : null;
      var transfer = [srcCopy];
      if (maskCopy) transfer.push(maskCopy);

      state.worker.postMessage({
        type: 'process',
        jobId: jobId,
        isExport: false,
        srcBuffer: srcCopy,
        width: srcImg.width,
        height: srcImg.height,
        params: cloneParams(state.params),
        previewScale: scaleFactor,
        manualMaskBuffer: maskCopy,
        manualMaskWidth: state.manualMaskW,
        manualMaskHeight: state.manualMaskH,
        returnMaskPreview: true
      }, transfer);
    } else {
      // Fallback for file:// origin
      setTimeout(function () {
        if (jobId !== state.activeJobId) return;
        try {
          var res = Engine.processImage(srcImg.data, srcImg.width, srcImg.height, state.params, {
            previewScale: scaleFactor,
            manualMask: state.manualMaskDirty ? state.manualMask : null,
            manualMaskWidth: state.manualMaskW,
            manualMaskHeight: state.manualMaskH,
            returnMaskPreview: true
          });
          dom.busyPill.classList.add('hidden');
          applyProcessedResult(res.data, res.width, res.height, res.elapsedMs, res.maskThumb, res.maskThumbW, res.maskThumbH);
        } catch (err) {
          dom.busyPill.classList.add('hidden');
          dom.statusTime.textContent = 'Error';
        }
      }, 0);
    }
  }

  // Image Loading
  function loadImageFromCanvas(srcCanvas, displayName) {
    var w = srcCanvas.width;
    var h = srcCanvas.height;
    state.origWidth = w;
    state.origHeight = h;
    state.origCanvas.width = w;
    state.origCanvas.height = h;
    var octx = state.origCanvas.getContext('2d');
    octx.drawImage(srcCanvas, 0, 0);
    state.origFullImageData = octx.getImageData(0, 0, w, h);

    // Prepare fast preview buffer
    var fScale = Math.min(1, FAST_MAX_DIM / Math.max(w, h));
    var fw = Math.max(1, Math.round(w * fScale));
    var fh = Math.max(1, Math.round(h * fScale));
    var fCanvas = document.createElement('canvas');
    fCanvas.width = fw;
    fCanvas.height = fh;
    var fctx = fCanvas.getContext('2d');
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(state.origCanvas, 0, 0, fw, fh);
    state.fastWidth = fw;
    state.fastHeight = fh;
    state.fastScale = fScale;
    state.fastImageData = fctx.getImageData(0, 0, fw, fh);

    // Initialize neutral manual brush override mask (128 = unchanged)
    var mScale = Math.min(1, MASK_MAX_DIM / Math.max(w, h));
    state.manualMaskW = Math.max(1, Math.round(w * mScale));
    state.manualMaskH = Math.max(1, Math.round(h * mScale));
    state.manualMask = new Uint8Array(state.manualMaskW * state.manualMaskH);
    state.manualMask.fill(128);
    state.manualMaskDirty = false;

    state.hasImage = true;
    state.filename = (displayName || 'portrait').replace(/\.[^.]+$/, '');
    dom.expName.value = state.filename + '-retouched';
    dom.btnExportOpen.disabled = false;
    dom.dropOverlay.classList.add('hidden');
    dom.viewportArea.classList.remove('hidden');
    dom.statusDim.textContent = w + ' × ' + h + ' px';

    state.history = [];
    state.historyIndex = -1;
    pushHistory();

    requestAnimationFrame(function () {
      setFitView();
      drawNavigator();
      requestRender(0);
    });
  }

  function loadImageFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      loadImageFromCanvas(c, file.name);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      alert('Could not open this image file.');
    };
    img.src = url;
  }

  /*
   * Generates a realistic synthetic portrait/skin-tone calibration card
   * so users can test smoothing, edge protection, and orange-vs-skin masking immediately.
   */
  function loadSyntheticTestCard() {
    var w = 900, h = 1000;
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var ctx = c.getContext('2d');

    // Soft sky/studio backdrop
    var bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#c8d6e5');
    bg.addColorStop(0.55, '#dfe6ed');
    bg.addColorStop(1, '#8c96a4');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle background shapes
    ctx.fillStyle = '#aeb6bf';
    ctx.fillRect(40, 480, 170, 160);
    ctx.fillStyle = '#d4b886';
    ctx.fillRect(670, 460, 180, 180);
    ctx.fillStyle = '#7f8c8d';
    ctx.fillRect(210, 520, 480, 120);

    // Bright orange hoodie (for testing mask exclusion!)
    ctx.fillStyle = '#eb6b1c';
    ctx.beginPath();
    ctx.moveTo(90, 1000);
    ctx.quadraticCurveTo(130, 720, 320, 670);
    ctx.lineTo(580, 670);
    ctx.quadraticCurveTo(770, 720, 810, 1000);
    ctx.closePath();
    ctx.fill();

    // Inner blue shirt collar
    ctx.fillStyle = '#336b8e';
    ctx.beginPath();
    ctx.moveTo(350, 680);
    ctx.lineTo(550, 680);
    ctx.lineTo(450, 920);
    ctx.closePath();
    ctx.fill();

    // Neck
    var neckGrad = ctx.createLinearGradient(370, 580, 530, 720);
    neckGrad.addColorStop(0, '#9e6b4f');
    neckGrad.addColorStop(0.5, '#b88263');
    neckGrad.addColorStop(1, '#8c5a40');
    ctx.fillStyle = neckGrad;
    ctx.fillRect(365, 570, 170, 170);

    // Face shape with warm lighting gradient
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(450, 400, 165, 225, 0, 0, Math.PI * 2);
    ctx.clip();

    var faceGrad = ctx.createRadialGradient(415, 330, 25, 450, 410, 240);
    faceGrad.addColorStop(0, '#d8a482');
    faceGrad.addColorStop(0.45, '#be8563');
    faceGrad.addColorStop(0.85, '#966146');
    faceGrad.addColorStop(1, '#784a34');
    ctx.fillStyle = faceGrad;
    ctx.fillRect(260, 150, 380, 500);

    // Add realistic medium blotches & fine skin texture noise to demonstrate smoothing
    var seed = 42;
    function rand() {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    }

    for (var b = 0; b < 55; b++) {
      var bx = 300 + rand() * 300;
      var by = 210 + rand() * 310;
      var br = 6 + rand() * 20;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(130, 70, 50, 0.10)' : 'rgba(235, 185, 150, 0.10)';
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }

    var faceData = ctx.getImageData(280, 170, 340, 460);
    var fd = faceData.data;
    for (var i = 0; i < fd.length; i += 4) {
      var n = (rand() - 0.5) * 18;
      fd[i] = Math.max(0, Math.min(255, fd[i] + n));
      fd[i + 1] = Math.max(0, Math.min(255, fd[i + 1] + n * 0.9));
      fd[i + 2] = Math.max(0, Math.min(255, fd[i + 2] + n * 0.8));
    }
    ctx.putImageData(faceData, 280, 170);

    // Subtle beard stubble texture on jaw
    ctx.fillStyle = 'rgba(28, 22, 20, 0.45)';
    for (var s = 0; s < 1400; s++) {
      var sx = 305 + rand() * 290;
      var sy = 455 + rand() * 170;
      if (Math.hypot((sx - 450) / 145, (sy - 460) / 160) > 1) continue;
      ctx.fillRect(sx, sy, 1.5, 3);
    }

    // Hair top
    ctx.fillStyle = '#1c1917';
    ctx.beginPath();
    ctx.ellipse(450, 195, 165, 78, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sharp eyebrows
    ctx.strokeStyle = '#1c1816';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(352, 338);
    ctx.quadraticCurveTo(388, 322, 422, 336);
    ctx.moveTo(478, 336);
    ctx.quadraticCurveTo(512, 322, 548, 338);
    ctx.stroke();

    // Eyes
    [388, 512].forEach(function (ex) {
      ctx.fillStyle = '#f8f5f2';
      ctx.beginPath();
      ctx.ellipse(ex, 368, 26, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d201a';
      ctx.beginPath();
      ctx.arc(ex, 368, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#090909';
      ctx.beginPath();
      ctx.arc(ex, 368, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 4, 364, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1a1412';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(ex, 368, 26, 13, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
    });

    // Nose shadow & highlights
    ctx.strokeStyle = 'rgba(90, 50, 32, 0.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(436, 446);
    ctx.quadraticCurveTo(450, 460, 464, 446);
    ctx.stroke();
    ctx.fillStyle = '#2e1a12';
    ctx.beginPath();
    ctx.ellipse(433, 448, 8, 5, 0.25, 0, Math.PI * 2);
    ctx.ellipse(467, 448, 8, 5, -0.25, 0, Math.PI * 2);
    ctx.fill();

    // Lips
    ctx.fillStyle = '#99544b';
    ctx.beginPath();
    ctx.ellipse(450, 506, 44, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5c2d27';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(408, 505);
    ctx.quadraticCurveTo(450, 513, 492, 505);
    ctx.stroke();

    ctx.restore();

    // Crisp label on hoodie
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 28px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TEST CARD', 625, 865);

    loadImageFromCanvas(c, 'skincraft-test-card.png');
  }

  // UI Sync Helpers
  function syncControlsFromParams() {
    var p = state.params;
    SLIDER_KEYS.forEach(function (k) {
      var sl = $('sl_' + k);
      var num = $('num_' + k);
      if (sl) sl.value = p[k];
      if (num) num.value = k === 'customScale' ? Number(p[k]).toFixed(1) : p[k];
    });

    dom.portraitSize.value = p.portraitSize;
    dom.customScaleRow.classList.toggle('hidden', p.portraitSize !== 'custom');

    dom.toggleMaskEnabled.classList.toggle('active', p.maskEnabled);
    dom.toggleMaskEnabled.textContent = p.maskEnabled ? 'On' : 'Off';
    dom.toggleMaskEnabled.setAttribute('aria-pressed', String(p.maskEnabled));

    dom.toggleEnhEnabled.classList.toggle('active', p.enhancementsEnabled);
    dom.toggleEnhEnabled.textContent = p.enhancementsEnabled ? 'On' : 'Off';
    dom.toggleEnhEnabled.setAttribute('aria-pressed', String(p.enhancementsEnabled));
    dom.chkEnhUseMask.checked = !!p.enhancementsUseMask;

    document.querySelectorAll('input[name="maskShow"]').forEach(function (r) {
      r.checked = (r.value === p.maskShow);
    });

    drawSwatch();
    renderSampleChips();
  }

  function drawSwatch() {
    var sc = dom.swatchCanvas;
    var ctx = sc.getContext('2d');
    var w = sc.width;
    var h = sc.height;
    var sat = state.params.maskSat / 100;
    var img = ctx.createImageData(w, h);
    var d = img.data;

    for (var y = 0; y < h; y++) {
      var lum = 1 - y / (h - 1);
      for (var x = 0; x < w; x++) {
        var hue = (x / (w - 1)) * 360;
        var rgb = Engine.hslToRgb(hue, sat, lum);
        var o = (y * w + x) * 4;
        d[o] = Math.round(rgb.r * 255);
        d[o + 1] = Math.round(rgb.g * 255);
        d[o + 2] = Math.round(rgb.b * 255);
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    var dotX = (state.params.maskHue / 360) * w;
    var dotY = (1 - state.params.maskLum / 100) * h;
    dom.swatchDot.style.left = dotX + 'px';
    dom.swatchDot.style.top = dotY + 'px';

    var sel = Engine.hslToRgb(state.params.maskHue, sat, state.params.maskLum / 100);
    dom.selectedColorBar.style.background =
      'rgb(' + Math.round(sel.r * 255) + ',' + Math.round(sel.g * 255) + ',' + Math.round(sel.b * 255) + ')';
  }

  function renderSampleChips() {
    var inc = state.params.includeSamples || [];
    var exc = state.params.excludeSamples || [];
    var total = inc.length + exc.length;
    dom.sampleChipsRow.classList.toggle('hidden', total === 0);
    dom.sampleChipsList.innerHTML = '';

    function addChip(s, sign, list, idx) {
      var rgb = Engine.hslToRgb(s.h, s.s, s.l);
      var chip = document.createElement('div');
      chip.className = 'chip';
      chip.style.background = 'rgb(' + Math.round(rgb.r * 255) + ',' + Math.round(rgb.g * 255) + ',' + Math.round(rgb.b * 255) + ')';
      chip.textContent = sign;
      chip.title = (sign === '+' ? 'Included' : 'Excluded') + ' tone — click to remove';
      chip.style.cursor = 'pointer';
      chip.addEventListener('click', function () {
        list.splice(idx, 1);
        renderSampleChips();
        pushHistory();
        requestRender(0);
      });
      dom.sampleChipsList.appendChild(chip);
    }

    inc.forEach(function (s, i) { addChip(s, '+', inc, i); });
    exc.forEach(function (s, i) { addChip(s, '−', exc, i); });
  }

  // Presets UI
  function populatePresetSelect() {
    dom.presetSelect.innerHTML = '';
    var g1 = document.createElement('optgroup');
    g1.label = 'Starter Presets';
    BUILTIN_PRESETS.forEach(function (pr) {
      var opt = document.createElement('option');
      opt.value = pr.name;
      opt.textContent = pr.name;
      g1.appendChild(opt);
    });
    dom.presetSelect.appendChild(g1);

    if (state.customPresets.length > 0) {
      var g2 = document.createElement('optgroup');
      g2.label = 'My Saved Presets';
      state.customPresets.forEach(function (pr) {
        var opt = document.createElement('option');
        opt.value = pr.name;
        opt.textContent = pr.name;
        g2.appendChild(opt);
      });
      dom.presetSelect.appendChild(g2);
    }
    dom.presetSelect.value = state.selectedPresetName;
  }

  function findPresetByName(name) {
    var b = BUILTIN_PRESETS.find(function (p) { return p.name === name; });
    if (b) return b;
    return state.customPresets.find(function (p) { return p.name === name; }) || null;
  }

  // Undo / Redo
  function pushHistory() {
    if (state.suppressHistory) return;
    var snap = {
      params: cloneParams(state.params),
      maskDirty: state.manualMaskDirty,
      maskBytes: state.manualMaskDirty && state.manualMask ? state.manualMask.slice() : null
    };
    if (state.historyIndex < state.history.length - 1) {
      state.history = state.history.slice(0, state.historyIndex + 1);
    }
    state.history.push(snap);
    if (state.history.length > 35) {
      state.history.shift();
    } else {
      state.historyIndex++;
    }
    updateHistoryButtons();
  }

  function applyHistorySnapshot(snap) {
    state.suppressHistory = true;
    state.params = cloneParams(snap.params);
    state.manualMaskDirty = snap.maskDirty;
    if (state.manualMask) {
      if (snap.maskBytes && snap.maskBytes.length === state.manualMask.length) {
        state.manualMask.set(snap.maskBytes);
      } else {
        state.manualMask.fill(128);
      }
    }
    syncControlsFromParams();
    state.suppressHistory = false;
    updateHistoryButtons();
    requestRender(0);
  }

  function updateHistoryButtons() {
    dom.btnUndo.disabled = state.historyIndex <= 0;
    dom.btnRedo.disabled = state.historyIndex >= state.history.length - 1;
  }

  // Active Tool Management
  function setTool(toolName) {
    state.tool = toolName;
    var map = {
      pan: dom.toolPan,
      brushAdd: dom.toolBrushAdd,
      brushErase: dom.toolBrushErase,
      pickPrimary: dom.toolPickPrimary,
      pickAdd: dom.toolPickAdd,
      pickExclude: dom.toolPickExclude
    };
    Object.keys(map).forEach(function (k) {
      map[k].classList.toggle('active', k === toolName);
    });

    var labels = {
      pan: 'View / Pan',
      brushAdd: 'Brush: Paint +',
      brushErase: 'Brush: Erase −',
      pickPrimary: 'Eyedropper: Set Skin Tone',
      pickAdd: 'Eyedropper: Add Tone (+)',
      pickExclude: 'Eyedropper: Exclude Tone (−)'
    };
    dom.statusTool.textContent = 'Tool: ' + (labels[toolName] || toolName);

    if (toolName.startsWith('pick')) {
      dom.viewportArea.style.cursor = 'crosshair';
      dom.brushCursor.classList.add('hidden');
    } else if (toolName.startsWith('brush')) {
      dom.viewportArea.style.cursor = 'none';
      dom.pickerBadge.classList.add('hidden');
    } else {
      dom.viewportArea.style.cursor = 'grab';
      dom.brushCursor.classList.add('hidden');
      dom.pickerBadge.classList.add('hidden');
    }
  }

  // Coordinate mapping between pointer & image pixel space
  function pointerToImageCoords(clientX, clientY, targetCanvas) {
    var rect = targetCanvas.getBoundingClientRect();
    var localX = clientX - rect.left;
    var localY = clientY - rect.top;
    var dw = state.origWidth * state.zoom;
    var dh = state.origHeight * state.zoom;
    var dx = (rect.width - dw) / 2 + state.panX;
    var dy = (rect.height - dh) / 2 + state.panY;
    var imgX = (localX - dx) / state.zoom;
    var imgY = (localY - dy) / state.zoom;
    return { x: imgX, y: imgY, inBounds: imgX >= 0 && imgY >= 0 && imgX < state.origWidth && imgY < state.origHeight };
  }

  function sampleColorAt(imgX, imgY) {
    var x = Math.max(0, Math.min(state.origWidth - 1, Math.round(imgX)));
    var y = Math.max(0, Math.min(state.origHeight - 1, Math.round(imgY)));
    // Average a tiny 3x3 patch for cleaner sampling against noise
    var rSum = 0, gSum = 0, bSum = 0, count = 0;
    var d = state.origFullImageData.data;
    for (var dy = -1; dy <= 1; dy++) {
      var yy = y + dy;
      if (yy < 0 || yy >= state.origHeight) continue;
      for (var dx = -1; dx <= 1; dx++) {
        var xx = x + dx;
        if (xx < 0 || xx >= state.origWidth) continue;
        var off = (yy * state.origWidth + xx) * 4;
        rSum += d[off];
        gSum += d[off + 1];
        bSum += d[off + 2];
        count++;
      }
    }
    var r = rSum / count / 255;
    var g = gSum / count / 255;
    var b = bSum / count / 255;
    var hsl = Engine.rgbToHsl(r, g, b);
    return { r: r, g: g, b: b, hsl: hsl };
  }

  function paintBrushStamp(imgX, imgY, mode) {
    if (!state.manualMask) return;
    var mw = state.manualMaskW;
    var mh = state.manualMaskH;
    var scaleX = mw / state.origWidth;
    var scaleY = mh / state.origHeight;
    var cx = imgX * scaleX;
    var cy = imgY * scaleY;
    var rad = Math.max(2, state.brushSize * 0.5 * scaleX);
    var hard = state.brushHardness / 100;
    var strength = state.brushOpacity / 100;
    var targetVal = mode === 'brushAdd' ? 255 : 0;

    var x0 = Math.max(0, Math.floor(cx - rad));
    var x1 = Math.min(mw - 1, Math.ceil(cx + rad));
    var y0 = Math.max(0, Math.floor(cy - rad));
    var y1 = Math.min(mh - 1, Math.ceil(cy + rad));

    var r2 = rad * rad;
    for (var y = y0; y <= y1; y++) {
      var dy = y - cy;
      var row = y * mw;
      for (var x = x0; x <= x1; x++) {
        var dx = x - cx;
        var d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        var dist = Math.sqrt(d2) / rad;
        var falloff = dist <= hard ? 1 : (1 - (dist - hard) / Math.max(0.001, 1 - hard));
        var alpha = falloff * falloff * strength;
        var idx = row + x;
        var cur = state.manualMask[idx];
        var next = cur + (targetVal - cur) * alpha;
        state.manualMask[idx] = next < 0 ? 0 : (next > 255 ? 255 : Math.round(next));
      }
    }
    state.manualMaskDirty = true;
  }

  function strokeBrushLine(x0, y0, x1, y1, mode) {
    var dist = Math.hypot(x1 - x0, y1 - y0);
    var step = Math.max(2, state.brushSize * 0.22);
    var count = Math.max(1, Math.ceil(dist / step));
    for (var i = 0; i <= count; i++) {
      var t = i / count;
      paintBrushStamp(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, mode);
    }
  }

  // Export Pipeline
  function openExportModal() {
    if (!state.hasImage) return;
    dom.expStatus.textContent = '';
    dom.btnExportRun.disabled = false;
    dom.exportModal.classList.remove('hidden');
  }

  function runFullResExport() {
    if (!state.hasImage) return;
    dom.btnExportRun.disabled = true;
    dom.expStatus.textContent = 'Rendering full resolution (' + state.origWidth + ' × ' + state.origHeight + ')…';

    var expParams = cloneParams(state.params);
    // Never export mask overlay accidentally unless user really wants normal photo? Keep normal photo!
    if (expParams.maskShow !== 'none') {
      expParams.maskShow = 'none';
    }

    var jobId = ++state.exportJobId;
    if (state.worker && !state.workerFailed) {
      var srcCopy = state.origFullImageData.data.slice().buffer;
      var maskCopy = state.manualMaskDirty && state.manualMask ? state.manualMask.slice().buffer : null;
      var transfer = [srcCopy];
      if (maskCopy) transfer.push(maskCopy);
      state.worker.postMessage({
        type: 'process',
        jobId: jobId,
        isExport: true,
        srcBuffer: srcCopy,
        width: state.origWidth,
        height: state.origHeight,
        params: expParams,
        previewScale: 1.0,
        manualMaskBuffer: maskCopy,
        manualMaskWidth: state.manualMaskW,
        manualMaskHeight: state.manualMaskH,
        returnMaskPreview: false
      }, transfer);
    } else {
      setTimeout(function () {
        var res = Engine.processImage(state.origFullImageData.data, state.origWidth, state.origHeight, expParams, {
          previewScale: 1.0,
          manualMask: state.manualMaskDirty ? state.manualMask : null,
          manualMaskWidth: state.manualMaskW,
          manualMaskHeight: state.manualMaskH,
          returnMaskPreview: false
        });
        finishExportBlob(res.data, res.width, res.height, res.elapsedMs);
      }, 20);
    }
  }

  function finishExportBlob(outBytes, width, height, elapsedMs) {
    var c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    c.getContext('2d').putImageData(new ImageData(outBytes, width, height), 0, 0);

    var mime = dom.expFormat.value;
    var q = Number(dom.expQuality.value) / 100;
    var ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
    var base = (dom.expName.value || 'portrait-retouched').trim().replace(/[^a-zA-Z0-9_\-. ]/g, '_');

    c.toBlob(function (blob) {
      if (!blob) {
        dom.expStatus.textContent = 'Export failed.';
        dom.btnExportRun.disabled = false;
        return;
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = base + '.' + ext;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      dom.expStatus.textContent = 'Done in ' + elapsedMs + ' ms — downloaded ' + (blob.size / 1024 / 1024).toFixed(2) + ' MB';
      dom.btnExportRun.disabled = false;
    }, mime, q);
  }

  // Event Binding
  function bindEvents() {
    // Open image
    function triggerOpen() { dom.fileInput.click(); }
    dom.btnOpen.addEventListener('click', triggerOpen);
    dom.btnEmptyOpen.addEventListener('click', triggerOpen);
    dom.fileInput.addEventListener('change', function () {
      if (this.files && this.files[0]) loadImageFile(this.files[0]);
      this.value = '';
    });

    dom.btnSample.addEventListener('click', loadSyntheticTestCard);
    dom.btnEmptySample.addEventListener('click', loadSyntheticTestCard);

    // Drag & drop across entire window
    ['dragenter', 'dragover'].forEach(function (ev) {
      window.addEventListener(ev, function (e) {
        e.preventDefault();
        dom.viewportArea.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      window.addEventListener(ev, function (e) {
        e.preventDefault();
        dom.viewportArea.classList.remove('drag-over');
      });
    });
    window.addEventListener('drop', function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) loadImageFile(file);
    });

    // Undo / Redo / Reset
    dom.btnUndo.addEventListener('click', function () {
      if (state.historyIndex > 0) {
        state.historyIndex--;
        applyHistorySnapshot(state.history[state.historyIndex]);
      }
    });
    dom.btnRedo.addEventListener('click', function () {
      if (state.historyIndex < state.history.length - 1) {
        state.historyIndex++;
        applyHistorySnapshot(state.history[state.historyIndex]);
      }
    });
    dom.btnResetAll.addEventListener('click', function () {
      state.params = cloneParams(Engine.DEFAULT_PARAMS);
      if (state.manualMask) state.manualMask.fill(128);
      state.manualMaskDirty = false;
      syncControlsFromParams();
      pushHistory();
      requestRender(0);
    });
    dom.btnResetSmooth.addEventListener('click', function () {
      state.params.fine = 0;
      state.params.medium = 0;
      state.params.large = 0;
      state.params.threshold = 10;
      syncControlsFromParams();
      pushHistory();
      requestRender(0);
    });

    // View Modes & Quality
    document.querySelectorAll('.view-modes .seg').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.viewMode = this.dataset.view;
        updateViewModeUI();
      });
    });
    dom.btnFast.addEventListener('click', function () {
      state.quality = 'fast';
      dom.btnFast.classList.add('active');
      dom.btnAccurate.classList.remove('active');
      requestRender(0);
    });
    dom.btnAccurate.addEventListener('click', function () {
      state.quality = 'accurate';
      dom.btnAccurate.classList.add('active');
      dom.btnFast.classList.remove('active');
      requestRender(0);
    });

    // Sliders & numeric readouts
    SLIDER_KEYS.forEach(function (k) {
      var sl = $('sl_' + k);
      var num = $('num_' + k);
      if (!sl || !num) return;

      sl.addEventListener('input', function () {
        var val = k === 'customScale' ? parseFloat(this.value) : parseInt(this.value, 10);
        state.params[k] = val;
        num.value = k === 'customScale' ? val.toFixed(1) : val;
        if (k === 'maskHue' || k === 'maskSat' || k === 'maskLum') {
          drawSwatch();
        }
        requestRender(35);
      });
      sl.addEventListener('change', pushHistory);

      num.addEventListener('change', function () {
        var min = parseFloat(sl.min);
        var max = parseFloat(sl.max);
        var val = k === 'customScale' ? parseFloat(this.value) : parseInt(this.value, 10);
        if (isNaN(val)) val = state.params[k];
        val = Math.max(min, Math.min(max, val));
        state.params[k] = val;
        sl.value = val;
        num.value = k === 'customScale' ? val.toFixed(1) : val;
        if (k === 'maskHue' || k === 'maskSat' || k === 'maskLum') drawSwatch();
        pushHistory();
        requestRender(0);
      });
    });

    // Double-click slider label to reset
    document.querySelectorAll('.slider-row[data-param]').forEach(function (row) {
      var lbl = row.querySelector('label');
      if (!lbl) return;
      lbl.addEventListener('dblclick', function () {
        var k = row.dataset.param;
        var def = parseFloat(row.dataset.default);
        state.params[k] = def;
        syncControlsFromParams();
        pushHistory();
        requestRender(0);
      });
    });

    dom.portraitSize.addEventListener('change', function () {
      state.params.portraitSize = this.value;
      dom.customScaleRow.classList.toggle('hidden', this.value !== 'custom');
      pushHistory();
      requestRender(0);
    });

    // Toggles
    dom.toggleMaskEnabled.addEventListener('click', function () {
      state.params.maskEnabled = !state.params.maskEnabled;
      syncControlsFromParams();
      pushHistory();
      requestRender(0);
    });
    dom.toggleEnhEnabled.addEventListener('click', function () {
      state.params.enhancementsEnabled = !state.params.enhancementsEnabled;
      syncControlsFromParams();
      pushHistory();
      requestRender(0);
    });
    dom.chkEnhUseMask.addEventListener('change', function () {
      state.params.enhancementsUseMask = this.checked;
      pushHistory();
      requestRender(0);
    });

    document.querySelectorAll('input[name="maskShow"]').forEach(function (r) {
      r.addEventListener('change', function () {
        if (this.checked) {
          state.params.maskShow = this.value;
          requestRender(0);
        }
      });
    });

    // 2D Color Swatch picking
    var swatchDragging = false;
    function pickFromSwatch(e) {
      var rect = dom.swatchCanvas.getBoundingClientRect();
      var x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      var y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      state.params.maskHue = Math.round((x / rect.width) * 360);
      state.params.maskLum = Math.round((1 - y / rect.height) * 100);
      state.params.maskEnabled = true;
      syncControlsFromParams();
      requestRender(35);
    }
    dom.swatchCanvas.addEventListener('pointerdown', function (e) {
      swatchDragging = true;
      dom.swatchCanvas.setPointerCapture(e.pointerId);
      pickFromSwatch(e);
    });
    dom.swatchCanvas.addEventListener('pointermove', function (e) {
      if (swatchDragging) pickFromSwatch(e);
    });
    dom.swatchCanvas.addEventListener('pointerup', function () {
      if (swatchDragging) {
        swatchDragging = false;
        pushHistory();
      }
    });

    // Sample & Brush tools
    dom.toolPickPrimary.addEventListener('click', function () { setTool('pickPrimary'); });
    dom.toolPickAdd.addEventListener('click', function () { setTool('pickAdd'); });
    dom.toolPickExclude.addEventListener('click', function () { setTool('pickExclude'); });
    dom.btnClearSamples.addEventListener('click', function () {
      state.params.includeSamples = [];
      state.params.excludeSamples = [];
      renderSampleChips();
      pushHistory();
      requestRender(0);
    });

    dom.toolPan.addEventListener('click', function () { setTool('pan'); });
    dom.toolBrushAdd.addEventListener('click', function () { setTool('brushAdd'); });
    dom.toolBrushErase.addEventListener('click', function () { setTool('brushErase'); });

    [['brushSize', 'sl_brushSize', 'num_brushSize'], ['brushHardness', 'sl_brushHardness', 'num_brushHardness'], ['brushOpacity', 'sl_brushOpacity', 'num_brushOpacity']].forEach(function (item) {
      var prop = item[0], sl = dom[item[1]], num = dom[item[2]];
      sl.addEventListener('input', function () {
        state[prop] = parseInt(this.value, 10);
        num.value = state[prop];
      });
      num.addEventListener('change', function () {
        var v = Math.max(parseInt(sl.min, 10), Math.min(parseInt(sl.max, 10), parseInt(this.value, 10) || state[prop]));
        state[prop] = v;
        sl.value = v;
        num.value = v;
      });
    });

    dom.btnBrushBlank.addEventListener('click', function () {
      if (!state.manualMask) return;
      state.manualMask.fill(0);
      state.manualMaskDirty = true;
      setTool('brushAdd');
      pushHistory();
      requestRender(0);
    });
    dom.btnBrushFill.addEventListener('click', function () {
      if (!state.manualMask) return;
      state.manualMask.fill(255);
      state.manualMaskDirty = true;
      pushHistory();
      requestRender(0);
    });
    dom.btnBrushInvert.addEventListener('click', function () {
      if (!state.manualMask) return;
      for (var i = 0; i < state.manualMask.length; i++) {
        state.manualMask[i] = 255 - state.manualMask[i];
      }
      state.manualMaskDirty = true;
      pushHistory();
      requestRender(0);
    });
    dom.btnBrushReset.addEventListener('click', function () {
      if (!state.manualMask) return;
      state.manualMask.fill(128);
      state.manualMaskDirty = false;
      pushHistory();
      requestRender(0);
    });

    // Presets
    dom.presetSelect.addEventListener('change', function () {
      var pr = findPresetByName(this.value);
      if (!pr) return;
      state.selectedPresetName = pr.name;
      state.params = cloneParams(pr.params);
      syncControlsFromParams();
      pushHistory();
      requestRender(0);
    });
    dom.btnPresetSave.addEventListener('click', function () {
      var existing = state.customPresets.find(function (p) { return p.name === state.selectedPresetName; });
      if (!existing) {
        dom.btnPresetSaveAs.click();
        return;
      }
      existing.params = cloneParams(state.params);
      saveCustomPresets();
    });
    dom.btnPresetSaveAs.addEventListener('click', function () {
      var name = prompt('Preset name:', 'My Retouch Preset');
      if (!name) return;
      name = name.trim();
      if (!name) return;
      var existing = state.customPresets.find(function (p) { return p.name === name; });
      if (existing) {
        existing.params = cloneParams(state.params);
      } else {
        state.customPresets.push({ name: name, params: cloneParams(state.params) });
      }
      state.selectedPresetName = name;
      saveCustomPresets();
      populatePresetSelect();
    });
    dom.btnPresetDelete.addEventListener('click', function () {
      var idx = state.customPresets.findIndex(function (p) { return p.name === state.selectedPresetName; });
      if (idx === -1) return;
      state.customPresets.splice(idx, 1);
      saveCustomPresets();
      state.selectedPresetName = BUILTIN_PRESETS[0].name;
      populatePresetSelect();
    });
    dom.btnPresetExport.addEventListener('click', function () {
      var blob = new Blob([JSON.stringify({ app: 'SkinCraft Studio', version: 1, presets: state.customPresets }, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'skincraft-presets.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
    dom.btnPresetImport.addEventListener('click', function () { dom.presetFileInput.click(); });
    dom.presetFileInput.addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(reader.result);
          var list = Array.isArray(parsed.presets) ? parsed.presets : (Array.isArray(parsed) ? parsed : []);
          list.forEach(function (pr) {
            if (!pr || !pr.name || !pr.params) return;
            var merged = Object.assign({}, Engine.DEFAULT_PARAMS, pr.params);
            var existing = state.customPresets.find(function (x) { return x.name === pr.name; });
            if (existing) existing.params = merged;
            else state.customPresets.push({ name: pr.name, params: merged });
          });
          saveCustomPresets();
          populatePresetSelect();
        } catch (err) {
          alert('Invalid preset JSON file.');
        }
      };
      reader.readAsText(file);
      this.value = '';
    });

    // Split wipe handle dragging
    dom.splitLine.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
      state.isDraggingSplit = true;
      dom.splitLine.setPointerCapture(e.pointerId);
    });
    window.addEventListener('pointermove', function (e) {
      if (state.isDraggingSplit) {
        var rect = dom.singleWrap.getBoundingClientRect();
        state.splitRatio = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
        redrawViewport();
      }
    });
    window.addEventListener('pointerup', function () {
      state.isDraggingSplit = false;
    });

    // Viewport canvas interactions (pan, brush, eyedropper, wheel zoom)
    function bindCanvasEvents(canvas) {
      canvas.addEventListener('pointerdown', function (e) {
        if (!state.hasImage) return;
        if (state.spaceDown || state.tool === 'pan' || e.button === 1) {
          state.isPanning = true;
          state.lastPointerX = e.clientX;
          state.lastPointerY = e.clientY;
          canvas.setPointerCapture(e.pointerId);
          dom.viewportArea.style.cursor = 'grabbing';
          return;
        }

        var pt = pointerToImageCoords(e.clientX, e.clientY, canvas);
        if (state.tool.startsWith('pick')) {
          if (!pt.inBounds) return;
          var sample = sampleColorAt(pt.x, pt.y);
          var hslObj = { h: sample.hsl.h, s: sample.hsl.s, l: sample.hsl.l };
          if (state.tool === 'pickPrimary') {
            state.params.maskHue = Math.round(hslObj.h);
            state.params.maskSat = Math.round(hslObj.s * 100);
            state.params.maskLum = Math.round(hslObj.l * 100);
            state.params.maskEnabled = true;
          } else if (state.tool === 'pickAdd') {
            state.params.includeSamples.push(hslObj);
            state.params.maskEnabled = true;
          } else if (state.tool === 'pickExclude') {
            state.params.excludeSamples.push(hslObj);
            state.params.maskEnabled = true;
          }
          syncControlsFromParams();
          pushHistory();
          requestRender(0);
          return;
        }

        if (state.tool === 'brushAdd' || state.tool === 'brushErase') {
          state.isPainting = true;
          canvas.setPointerCapture(e.pointerId);
          state.lastPaintImgX = pt.x;
          state.lastPaintImgY = pt.y;
          paintBrushStamp(pt.x, pt.y, state.tool);
          requestRender(15);
        }
      });

      canvas.addEventListener('pointermove', function (e) {
        if (!state.hasImage) return;

        // Brush cursor overlay
        if ((state.tool === 'brushAdd' || state.tool === 'brushErase') && !state.spaceDown) {
          var dia = Math.max(4, state.brushSize * state.zoom);
          dom.brushCursor.classList.remove('hidden');
          dom.brushCursor.style.left = e.clientX + 'px';
          dom.brushCursor.style.top = e.clientY + 'px';
          dom.brushCursor.style.width = dia + 'px';
          dom.brushCursor.style.height = dia + 'px';
          dom.brushCursor.style.borderColor = state.tool === 'brushAdd' ? '#4ade80' : '#f87171';
        } else {
          dom.brushCursor.classList.add('hidden');
        }

        // Eyedropper live readout
        if (state.tool.startsWith('pick') && !state.spaceDown) {
          var ptH = pointerToImageCoords(e.clientX, e.clientY, canvas);
          if (ptH.inBounds) {
            var sp = sampleColorAt(ptH.x, ptH.y);
            dom.pickerBadge.classList.remove('hidden');
            dom.pickerBadge.style.left = (e.clientX + 14) + 'px';
            dom.pickerBadge.style.top = (e.clientY + 14) + 'px';
            dom.pickerSwatch.style.background =
              'rgb(' + Math.round(sp.r * 255) + ',' + Math.round(sp.g * 255) + ',' + Math.round(sp.b * 255) + ')';
            dom.pickerText.textContent =
              'H:' + Math.round(sp.hsl.h) + '° S:' + Math.round(sp.hsl.s * 100) + ' L:' + Math.round(sp.hsl.l * 100);
          } else {
            dom.pickerBadge.classList.add('hidden');
          }
        } else {
          dom.pickerBadge.classList.add('hidden');
        }

        if (state.isPanning) {
          state.panX += e.clientX - state.lastPointerX;
          state.panY += e.clientY - state.lastPointerY;
          state.lastPointerX = e.clientX;
          state.lastPointerY = e.clientY;
          redrawViewport();
          return;
        }

        if (state.isPainting) {
          var ptP = pointerToImageCoords(e.clientX, e.clientY, canvas);
          strokeBrushLine(state.lastPaintImgX, state.lastPaintImgY, ptP.x, ptP.y, state.tool);
          state.lastPaintImgX = ptP.x;
          state.lastPaintImgY = ptP.y;
          requestRender(30);
        }
      });

      canvas.addEventListener('pointerup', function () {
        if (state.isPanning) {
          state.isPanning = false;
          dom.viewportArea.style.cursor = state.tool.startsWith('pick') ? 'crosshair' : (state.tool.startsWith('brush') ? 'none' : 'grab');
        }
        if (state.isPainting) {
          state.isPainting = false;
          pushHistory();
          requestRender(0);
        }
      });

      canvas.addEventListener('pointerleave', function () {
        dom.brushCursor.classList.add('hidden');
        dom.pickerBadge.classList.add('hidden');
      });

      canvas.addEventListener('wheel', function (e) {
        if (!state.hasImage) return;
        e.preventDefault();
        var factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        var newZoom = Math.max(0.1, Math.min(6, state.zoom * factor));
        state.isFit = false;

        var rect = canvas.getBoundingClientRect();
        var mx = e.clientX - rect.left - rect.width / 2;
        var my = e.clientY - rect.top - rect.height / 2;
        var ratio = newZoom / state.zoom;
        state.panX = mx - (mx - state.panX) * ratio;
        state.panY = my - (my - state.panY) * ratio;
        state.zoom = newZoom;

        syncZoomUI();
        redrawViewport();
      }, { passive: false });
    }

    bindCanvasEvents(dom.canvasBefore);
    bindCanvasEvents(dom.canvasAfter);
    bindCanvasEvents(dom.canvasSingle);

    // Navigator click-to-pan
    var navDrag = false;
    function panFromNav(e) {
      if (!state.hasImage) return;
      var rect = dom.navBox.getBoundingClientRect();
      var nc = dom.navCanvas;
      var nScale = Math.min(nc.width / state.origWidth, nc.height / state.origHeight);
      var ndw = state.origWidth * nScale;
      var ndh = state.origHeight * nScale;
      var ndx = (nc.width - ndw) / 2;
      var ndy = (nc.height - ndh) / 2;

      var nx = ((e.clientX - rect.left) - ndx) / nScale;
      var ny = ((e.clientY - rect.top) - ndy) / nScale;
      state.panX = (state.origWidth / 2 - nx) * state.zoom;
      state.panY = (state.origHeight / 2 - ny) * state.zoom;
      redrawViewport();
    }
    dom.navBox.addEventListener('pointerdown', function (e) {
      navDrag = true;
      dom.navBox.setPointerCapture(e.pointerId);
      panFromNav(e);
    });
    dom.navBox.addEventListener('pointermove', function (e) { if (navDrag) panFromNav(e); });
    dom.navBox.addEventListener('pointerup', function () { navDrag = false; });

    // Zoom controls
    dom.btnZoomFit.addEventListener('click', setFitView);
    dom.btnZoom100.addEventListener('click', function () {
      state.isFit = false;
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      syncZoomUI();
      redrawViewport();
    });
    dom.btnZoomIn.addEventListener('click', function () {
      state.isFit = false;
      state.zoom = Math.min(6, state.zoom * 1.25);
      syncZoomUI();
      redrawViewport();
    });
    dom.btnZoomOut.addEventListener('click', function () {
      state.isFit = false;
      state.zoom = Math.max(0.1, state.zoom / 1.25);
      syncZoomUI();
      redrawViewport();
    });
    dom.zoomSlider.addEventListener('input', function () {
      state.isFit = false;
      state.zoom = parseInt(this.value, 10) / 100;
      syncZoomUI();
      redrawViewport();
    });

    // Export modal
    dom.btnExportOpen.addEventListener('click', openExportModal);
    dom.btnExportClose.addEventListener('click', function () { dom.exportModal.classList.add('hidden'); });
    dom.btnExportCancel.addEventListener('click', function () { dom.exportModal.classList.add('hidden'); });
    dom.expFormat.addEventListener('change', function () {
      dom.expQualityRow.classList.toggle('hidden', this.value === 'image/png');
    });
    dom.expQuality.addEventListener('input', function () {
      dom.expQualityVal.textContent = this.value + '%';
    });
    dom.btnExportRun.addEventListener('click', runFullResExport);

    // Keyboard shortcuts
    window.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      var mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) dom.btnRedo.click();
        else dom.btnUndo.click();
        return;
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        dom.fileInput.click();
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state.hasImage) openExportModal();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        state.spaceDown = true;
        dom.viewportArea.style.cursor = 'grab';
        return;
      }
      var k = e.key.toLowerCase();
      if (k === 'v') setTool('pan');
      else if (k === 'b') setTool('brushAdd');
      else if (k === 'e') setTool('brushErase');
      else if (k === '[') {
        state.brushSize = Math.max(4, state.brushSize - 8);
        dom.sl_brushSize.value = state.brushSize;
        dom.num_brushSize.value = state.brushSize;
      } else if (k === ']') {
        state.brushSize = Math.min(300, state.brushSize + 8);
        dom.sl_brushSize.value = state.brushSize;
        dom.num_brushSize.value = state.brushSize;
      }
    });
    window.addEventListener('keyup', function (e) {
      if (e.code === 'Space') {
        state.spaceDown = false;
        setTool(state.tool);
      }
    });

    window.addEventListener('resize', function () {
      if (!state.hasImage) return;
      if (state.isFit) setFitView();
      else redrawViewport();
    });
  }

  function init() {
    initDom();
    initWorker();
    populatePresetSelect();
    syncControlsFromParams();
    updateViewModeUI();
    setTool('pan');
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
