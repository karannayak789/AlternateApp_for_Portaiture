/*
 * SkinCraft Manual Retouching Engine
 * Clean-room, zero-dependency, pure JavaScript image processing engine.
 * Works in browser main thread, Web Workers, Node.js, and Adobe Photoshop UXP.
 *
 * Algorithms:
 *  - O(N) sliding-window separable box filter (Float64 running sums, zero drift)
 *  - Multi-scale luminance-guided edge-preserving filter (He et al., 2010)
 *  - 3-band detail decomposition (Fine / Medium / Large) with threshold edge gating
 *  - Manual HSL color-range skin mask with include/exclude samples & feathering
 *  - Optional manual brush override mask (0=exclude, 128=neutral, 255=include)
 *  - Enhancements (Sharpness, Softness, Warmth, Tint, Brightness, Contrast)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SkinCraftEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_PARAMS = {
    // Detail Smoothing
    fine: 0,           // -20 to +20
    medium: 0,         // -20 to +20
    large: 0,          // -20 to +20
    threshold: 10,     // 0 to 100
    portraitSize: 'medium', // 'small' | 'medium' | 'large' | 'xlarge' | 'custom'
    customScale: 1.0,  // 0.4 to 3.0

    // Manual Skin Tones Mask
    maskEnabled: false,
    maskFeather: 4,     // 0 to 40
    maskOpacity: 100,   // 0 to 100
    maskFuzziness: 45,  // 0 to 100
    maskHue: 22,        // 0 to 360
    maskSat: 45,        // 0 to 100
    maskLum: 62,        // 0 to 100
    maskLatitude: 48,   // 0 to 100
    maskShow: 'none',   // 'none' | 'white' | 'black'
    includeSamples: [], // [{h, s, l}] additional manual include tones
    excludeSamples: [], // [{h, s, l}] manual exclude tones (e.g. bright clothing)

    // Enhancements
    enhancementsEnabled: true,
    enhancementsUseMask: true,
    sharpness: 0,       // -20 to +20
    softness: 0,        // 0 to 20
    warmth: 0,          // -50 to +50
    tint: 0,            // -50 to +50
    brightness: 0,      // -50 to +50
    contrast: 0         // -50 to +50
  };

  var SCALE_MAP = {
    small: 0.6,
    medium: 1.0,
    large: 1.55,
    xlarge: 2.25
  };

  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  function clampByte(v) {
    var x = v * 255 + 0.5;
    return x < 0 ? 0 : (x > 255 ? 255 : x | 0);
  }

  function smoothstep(edge0, edge1, x) {
    if (edge1 <= edge0) return x < edge0 ? 0 : 1;
    var t = (x - edge0) / (edge1 - edge0);
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return t * t * (3 - 2 * t);
  }

  function rgbToHsl(r, g, b) {
    var max = r > g ? (r > b ? r : b) : (g > b ? g : b);
    var min = r < g ? (r < b ? r : b) : (g < b ? g : b);
    var h = 0;
    var s = 0;
    var l = (max + min) * 0.5;

    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) {
        h = (g - b) / d + (g < b ? 6 : 0);
      } else if (max === g) {
        h = (b - r) / d + 2;
      } else {
        h = (r - g) / d + 4;
      }
      h *= 60;
    }
    return { h: h, s: s, l: l };
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c * 0.5;
    var r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return { r: r + m, g: g + m, b: b + m };
  }

  /*
   * Fast O(N) separable box mean filter with branchless interior loops
   * and Float64 running accumulators (zero floating-point drift).
   * Safe for any radius (including radius >= width or height).
   */
  function boxMean(src, w, h, radius, dst, scratch, colSum) {
    var r = Math.max(0, Math.round(radius));
    if (r === 0) {
      if (dst !== src) dst.set(src);
      return dst;
    }

    var tmp = scratch || new Float32Array(w * h);
    var sums = colSum || new Float64Array(w);
    var rEffX = Math.min(r, w - 1);
    var rEffY = Math.min(r, h - 1);
    var winX = rEffX * 2 + 1;
    var invWinX = 1 / winX;
    var winY = rEffY * 2 + 1;
    var invWinY = 1 / winY;

    // Horizontal pass (row by row, branchless interior)
    var midEndX = w - 1 - rEffX;
    var useFastX = midEndX > rEffX;
    for (var y = 0; y < h; y++) {
      var row = y * w;
      var sum = 0;
      for (var ix = 0; ix <= rEffX; ix++) {
        sum += src[row + ix];
      }

      if (useFastX) {
        tmp[row] = sum / (rEffX + 1);
        for (var x1 = 1; x1 <= rEffX; x1++) {
          sum += src[row + x1 + rEffX];
          tmp[row + x1] = sum / (x1 + rEffX + 1);
        }
        var addOff = rEffX;
        var subOff = -rEffX - 1;
        for (var x2 = rEffX + 1; x2 <= midEndX; x2++) {
          sum += src[row + x2 + addOff] - src[row + x2 + subOff];
          tmp[row + x2] = sum * invWinX;
        }
        for (var x3 = midEndX + 1; x3 < w; x3++) {
          sum -= src[row + x3 + subOff];
          tmp[row + x3] = sum / (w - x3 + rEffX);
        }
      } else {
        for (var x = 0; x < w; x++) {
          var left = x - rEffX;
          var right = x + rEffX;
          if (x > 0) {
            if (right < w) sum += src[row + right];
            if (left - 1 >= 0) sum -= src[row + left - 1];
          }
          var cl = left < 0 ? 0 : left;
          var cr = right >= w ? w - 1 : right;
          tmp[row + x] = sum / (cr - cl + 1);
        }
      }
    }

    // Vertical pass (row-major for CPU cache locality, branchless interior)
    sums.fill(0);
    for (var iy = 0; iy <= rEffY; iy++) {
      var irow = iy * w;
      for (var cx = 0; cx < w; cx++) {
        sums[cx] += tmp[irow + cx];
      }
    }

    var midEndY = h - 1 - rEffY;
    var useFastY = midEndY > rEffY;
    if (useFastY) {
      var inv0 = 1 / (rEffY + 1);
      for (var x0 = 0; x0 < w; x0++) dst[x0] = sums[x0] * inv0;

      for (var y1 = 1; y1 <= rEffY; y1++) {
        var addR1 = (y1 + rEffY) * w;
        var outR1 = y1 * w;
        var inv1 = 1 / (y1 + rEffY + 1);
        for (var xa = 0; xa < w; xa++) {
          var s1 = sums[xa] + tmp[addR1 + xa];
          sums[xa] = s1;
          dst[outR1 + xa] = s1 * inv1;
        }
      }

      for (var y2 = rEffY + 1; y2 <= midEndY; y2++) {
        var addR2 = (y2 + rEffY) * w;
        var subR2 = (y2 - rEffY - 1) * w;
        var outR2 = y2 * w;
        for (var xb = 0; xb < w; xb++) {
          var s2 = sums[xb] + tmp[addR2 + xb] - tmp[subR2 + xb];
          sums[xb] = s2;
          dst[outR2 + xb] = s2 * invWinY;
        }
      }

      for (var y3 = midEndY + 1; y3 < h; y3++) {
        var subR3 = (y3 - rEffY - 1) * w;
        var outR3 = y3 * w;
        var inv3 = 1 / (h - y3 + rEffY);
        for (var xc = 0; xc < w; xc++) {
          var s3 = sums[xc] - tmp[subR3 + xc];
          sums[xc] = s3;
          dst[outR3 + xc] = s3 * inv3;
        }
      }
    } else {
      for (var ys = 0; ys < h; ys++) {
        var top = ys - rEffY;
        var bot = ys + rEffY;
        if (ys > 0) {
          if (bot < h) {
            var addRow = bot * w;
            for (var xAdd = 0; xAdd < w; xAdd++) sums[xAdd] += tmp[addRow + xAdd];
          }
          if (top - 1 >= 0) {
            var subRow = (top - 1) * w;
            for (var xSub = 0; xSub < w; xSub++) sums[xSub] -= tmp[subRow + xSub];
          }
        }
        var ct = top < 0 ? 0 : top;
        var cb = bot >= h ? h - 1 : bot;
        var inv = 1 / (cb - ct + 1);
        var outRow = ys * w;
        for (var xOut = 0; xOut < w; xOut++) dst[outRow + xOut] = sums[xOut] * inv;
      }
    }

    return dst;
  }

  /*
   * Downsample buffer by integer step via box-area averaging (fast & alias-free).
   */
  function downsample(src, w, h, step, dst, dw, dh) {
    for (var dy = 0; dy < dh; dy++) {
      var y0 = dy * step;
      var y1 = Math.min(h, y0 + step);
      var outRow = dy * dw;
      for (var dx = 0; dx < dw; dx++) {
        var x0 = dx * step;
        var x1 = Math.min(w, x0 + step);
        var sum = 0;
        var cnt = 0;
        for (var y = y0; y < y1; y++) {
          var sRow = y * w;
          for (var x = x0; x < x1; x++) {
            sum += src[sRow + x];
            cnt++;
          }
        }
        dst[outRow + dx] = sum / cnt;
      }
    }
  }

  /*
   * Fast Guided Filter (He & Sun, 2015):
   * Computes smooth (meanA, meanB) at reduced resolution when radius allows,
   * then applies them against the FULL-resolution guide for razor-sharp edges
   * at 4x-12x higher speed.
   */
  function createGuideStats(guide, w, h, r, eps, pool) {
    var step = r >= 14 ? 4 : (r >= 5 ? 2 : 1);
    if (w < 64 || h < 64) step = 1;

    var sw = step === 1 ? w : Math.max(2, Math.ceil(w / step));
    var sh = step === 1 ? h : Math.max(2, Math.ceil(h / step));
    var sr = step === 1 ? r : Math.max(1, Math.round(r / step));
    var sn = sw * sh;

    var subPool = step === 1 ? pool : createPool(sw, sh);
    var gSub = step === 1 ? guide : new Float32Array(sn);
    if (step > 1) downsample(guide, w, h, step, gSub, sw, sh);

    var meanI = new Float32Array(sn);
    var varI = new Float32Array(sn);
    var prod = subPool.bufA;

    boxMean(gSub, sw, sh, sr, meanI, subPool.scratch, subPool.colSum);
    for (var i = 0; i < sn; i++) prod[i] = gSub[i] * gSub[i];
    boxMean(prod, sw, sh, sr, varI, subPool.scratch, subPool.colSum);
    for (var j = 0; j < sn; j++) {
      var v = varI[j] - meanI[j] * meanI[j];
      varI[j] = v > 0 ? v : 0;
    }

    return {
      step: step, sw: sw, sh: sh, sr: sr,
      gSub: gSub, meanI: meanI, varI: varI,
      guideFull: guide, eps: eps, subPool: subPool
    };
  }

  function applyGuidedChannel(p, stats, w, h, dst) {
    var step = stats.step;
    var sw = stats.sw;
    var sh = stats.sh;
    var sr = stats.sr;
    var sn = sw * sh;
    var subPool = stats.subPool;
    var gSub = stats.gSub;
    var meanI = stats.meanI;
    var varI = stats.varI;
    var eps = stats.eps;

    var pSub = step === 1 ? p : subPool.bufD;
    if (step > 1) downsample(p, w, h, step, pSub, sw, sh);

    var meanP = subPool.bufA;
    var meanIP = subPool.bufB;
    var a = subPool.bufC;

    boxMean(pSub, sw, sh, sr, meanP, subPool.scratch, subPool.colSum);

    for (var i = 0; i < sn; i++) a[i] = gSub[i] * pSub[i];
    boxMean(a, sw, sh, sr, meanIP, subPool.scratch, subPool.colSum);

    var b = step === 1 ? subPool.bufD : new Float32Array(sn);
    for (var j = 0; j < sn; j++) {
      var cov = meanIP[j] - meanI[j] * meanP[j];
      var ak = cov / (varI[j] + eps);
      a[j] = ak;
      b[j] = meanP[j] - ak * meanI[j];
    }

    boxMean(a, sw, sh, sr, meanIP, subPool.scratch, subPool.colSum); // meanA
    boxMean(b, sw, sh, sr, meanP, subPool.scratch, subPool.colSum);  // meanB

    var guideFull = stats.guideFull;
    if (step === 1) {
      var n = w * h;
      for (var k = 0; k < n; k++) {
        dst[k] = meanIP[k] * guideFull[k] + meanP[k];
      }
      return dst;
    }

    // Bilinear upsample of (meanA, meanB) applied to FULL-resolution guide
    var scaleX = (sw - 1) / Math.max(1, w - 1);
    var scaleY = (sh - 1) / Math.max(1, h - 1);
    for (var y = 0; y < h; y++) {
      var fy = y * scaleY;
      var y0 = fy | 0;
      var y1 = y0 < sh - 1 ? y0 + 1 : y0;
      var ty = fy - y0;
      var ity = 1 - ty;
      var r0 = y0 * sw;
      var r1 = y1 * sw;
      var outRow = y * w;

      for (var x = 0; x < w; x++) {
        var fx = x * scaleX;
        var x0 = fx | 0;
        var x1 = x0 < sw - 1 ? x0 + 1 : x0;
        var tx = fx - x0;
        var itx = 1 - tx;

        var w00 = itx * ity;
        var w10 = tx * ity;
        var w01 = itx * ty;
        var w11 = tx * ty;

        var i00 = r0 + x0, i10 = r0 + x1, i01 = r1 + x0, i11 = r1 + x1;
        var ma = meanIP[i00] * w00 + meanIP[i10] * w10 + meanIP[i01] * w01 + meanIP[i11] * w11;
        var mb = meanP[i00] * w00 + meanP[i10] * w10 + meanP[i01] * w01 + meanP[i11] * w11;
        var idx = outRow + x;
        dst[idx] = ma * guideFull[idx] + mb;
      }
    }
    return dst;
  }

  function createPool(w, h) {
    var n = w * h;
    return {
      scratch: new Float32Array(n),
      colSum: new Float64Array(w),
      bufA: new Float32Array(n),
      bufB: new Float32Array(n),
      bufC: new Float32Array(n),
      bufD: new Float32Array(n)
    };
  }

  function computeSingleToneWeight(h, s, l, target, wH, wS, wL, edge) {
    var dhRaw = Math.abs(h - target.h);
    var dh = (dhRaw > 180 ? 360 - dhRaw : dhRaw) / 180;
    var ds = Math.abs(s - target.s);
    var dl = Math.abs(l - target.l);
    var dist = Math.sqrt((dh / wH) * (dh / wH) + (ds / wS) * (ds / wS) + (dl / wL) * (dl / wL));
    return 1 - smoothstep(1 - edge * 0.5, 1 + edge * 0.5, dist);
  }

  /*
   * Computes final manual mask in [0, 1] per pixel.
   * Combines:
   *  - Optional Color Range Skin Mask (Hue/Sat/Lum/Latitude/Fuzziness/Feather/Opacity + Include/Exclude samples)
   *  - Optional Manual Brush Override Mask (Uint8Array: 0=exclude, 128=neutral, 255=include)
   */
  function buildMask(srcR, srcG, srcB, w, h, params, scaleFactor, manualMaskData, manualMaskW, manualMaskH, pool) {
    var n = w * h;
    var mask = new Float32Array(n);

    var useColor = !!params.maskEnabled;
    if (!useColor) {
      mask.fill(1);
    } else {
      var lat = 0.08 + (params.maskLatitude / 100) * 0.92;
      var wH = 0.14 * lat;
      var wS = 0.36 * lat;
      var wL = 0.56 * lat;
      var edge = Math.max(0.06, (params.maskFuzziness / 100) * 1.15);

      var primary = {
        h: params.maskHue,
        s: params.maskSat / 100,
        l: params.maskLum / 100
      };
      var includes = Array.isArray(params.includeSamples) ? params.includeSamples : [];
      var excludes = Array.isArray(params.excludeSamples) ? params.excludeSamples : [];

      var exWH = wH * 0.85;
      var exWS = wS * 0.8;
      var exWL = wL * 0.72;
      var exEdge = Math.max(0.08, edge * 0.8);

      for (var i = 0; i < n; i++) {
        var hsl = rgbToHsl(srcR[i], srcG[i], srcB[i]);
        var m = computeSingleToneWeight(hsl.h, hsl.s, hsl.l, primary, wH, wS, wL, edge);

        for (var a = 0; a < includes.length; a++) {
          var incW = computeSingleToneWeight(hsl.h, hsl.s, hsl.l, includes[a], wH, wS, wL, edge);
          if (incW > m) m = incW;
        }

        if (m > 0 && excludes.length > 0) {
          for (var e = 0; e < excludes.length; e++) {
            var exW = computeSingleToneWeight(hsl.h, hsl.s, hsl.l, excludes[e], exWH, exWS, exWL, exEdge);
            m *= (1 - exW);
            if (m <= 0.001) {
              m = 0;
              break;
            }
          }
        }
        mask[i] = m;
      }

      // Feathering (2-pass box blur approximates smooth Gaussian)
      var featherR = Math.round((params.maskFeather || 0) * scaleFactor);
      if (featherR >= 1) {
        var pRef = pool || createPool(w, h);
        boxMean(mask, w, h, featherR, pRef.bufA, pRef.scratch, pRef.colSum);
        boxMean(pRef.bufA, w, h, featherR, mask, pRef.scratch, pRef.colSum);
      }

      var op = clamp01((params.maskOpacity === undefined ? 100 : params.maskOpacity) / 100);
      if (op < 1) {
        for (var k = 0; k < n; k++) mask[k] *= op;
      }
    }

    // Apply Manual Brush Override Mask (if provided)
    if (manualMaskData && manualMaskW > 0 && manualMaskH > 0) {
      var sx = manualMaskW / w;
      var sy = manualMaskH / h;
      for (var y = 0; y < h; y++) {
        var my = Math.min(manualMaskH - 1, (y * sy) | 0);
        var mRow = my * manualMaskW;
        var row = y * w;
        for (var x = 0; x < w; x++) {
          var mx = Math.min(manualMaskW - 1, (x * sx) | 0);
          var mv = manualMaskData[mRow + mx];
          if (mv === 128) continue;
          var idx = row + x;
          var cur = mask[idx];
          if (mv > 128) {
            var addF = (mv - 128) / 127;
            mask[idx] = cur + (1 - cur) * addF;
          } else {
            var subF = (128 - mv) / 128;
            mask[idx] = cur * (1 - subF);
          }
        }
      }
    }

    return mask;
  }

  function resolveScaleMultiplier(params) {
    if (params.portraitSize === 'custom') {
      return Math.max(0.4, Math.min(3.0, Number(params.customScale) || 1.0));
    }
    return SCALE_MAP[params.portraitSize] || 1.0;
  }

  function adjustBand(d, sliderVal, gate) {
    if (sliderVal === 0) return d;
    if (sliderVal > 0) {
      var strength = Math.min(1, sliderVal / 20) * 0.92;
      var ratio = d / gate;
      var protect = 1 / (1 + ratio * ratio * 0.7);
      return d * (1 - strength * protect);
    }
    var boost = (-sliderVal / 20) * 1.15;
    return d * (1 + boost);
  }

  /*
   * Main image processing entrypoint.
   * srcData: Uint8ClampedArray (RGBA)
   * width, height: image dimensions
   * params: parameter object (merged with DEFAULT_PARAMS)
   * options: {
   *   previewScale?: number (default 1.0, scales radii to match full-res preview),
   *   manualMask?: Uint8Array | null,
   *   manualMaskWidth?: number,
   *   manualMaskHeight?: number,
   *   returnMaskPreview?: boolean (returns downsampled mask bytes for UI thumbnail)
   * }
   * Returns: { data: Uint8ClampedArray, width, height, maskThumb?: Uint8ClampedArray, maskThumbW?, maskThumbH?, elapsedMs }
   */
  function processImage(srcData, width, height, rawParams, options) {
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    var p = Object.assign({}, DEFAULT_PARAMS, rawParams || {});
    var opts = options || {};
    var scaleFactor = opts.previewScale || 1.0;

    var w = width | 0;
    var h = height | 0;
    var n = w * h;

    var srcR = new Float32Array(n);
    var srcG = new Float32Array(n);
    var srcB = new Float32Array(n);
    var luma = new Float32Array(n);

    var inv255 = 1 / 255;
    for (var i = 0; i < n; i++) {
      var off = i * 4;
      var r = srcData[off] * inv255;
      var g = srcData[off + 1] * inv255;
      var b = srcData[off + 2] * inv255;
      srcR[i] = r;
      srcG[i] = g;
      srcB[i] = b;
      luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }

    var pool = createPool(w, h);

    var hasManualMask = !!(opts.manualMask && opts.manualMaskWidth > 0 && opts.manualMaskHeight > 0);
    var needMask = p.maskEnabled || hasManualMask || p.maskShow !== 'none' || opts.returnMaskPreview;
    var mask = needMask
      ? buildMask(srcR, srcG, srcB, w, h, p, scaleFactor, opts.manualMask, opts.manualMaskWidth, opts.manualMaskHeight, pool)
      : null;

    // 1. Multi-Scale Edge-Preserving Detail Smoothing
    var outR = new Float32Array(srcR);
    var outG = new Float32Array(srcG);
    var outB = new Float32Array(srcB);

    var fVal = Number(p.fine) || 0;
    var mVal = Number(p.medium) || 0;
    var lVal = Number(p.large) || 0;

    if (fVal !== 0 || mVal !== 0 || lVal !== 0) {
      var sMult = resolveScaleMultiplier(p) * scaleFactor;
      var r1 = Math.max(1, Math.round(3 * sMult));
      var r2 = Math.max(r1 + 1, Math.round(8 * sMult));
      var r3 = Math.max(r2 + 2, Math.round(20 * sMult));

      var thrNorm = Math.max(0, Math.min(1, (Number(p.threshold) || 0) / 100));
      var eps1 = 0.0007 + Math.pow(thrNorm, 1.8) * 0.055;
      var eps2 = 0.0012 + Math.pow(thrNorm, 1.75) * 0.085;
      var eps3 = 0.0020 + Math.pow(thrNorm, 1.7) * 0.125;

      var gate1 = 0.028 + thrNorm * 0.14;
      var gate2 = 0.042 + thrNorm * 0.18;
      var gate3 = 0.060 + thrNorm * 0.24;

      var needB2 = (mVal !== 0 || lVal !== 0);
      var needB3 = (lVal !== 0);

      // Compute Scale 1
      var stats1 = createGuideStats(luma, w, h, r1, eps1, pool);
      var b1R = new Float32Array(n);
      var b1G = new Float32Array(n);
      var b1B = new Float32Array(n);
      applyGuidedChannel(srcR, stats1, w, h, b1R, pool);
      applyGuidedChannel(srcG, stats1, w, h, b1G, pool);
      applyGuidedChannel(srcB, stats1, w, h, b1B, pool);

      var b2R = null, b2G = null, b2B = null;
      var b3R = null, b3G = null, b3B = null;

      if (needB2) {
        var guide2 = new Float32Array(n);
        for (var q = 0; q < n; q++) {
          guide2[q] = 0.299 * b1R[q] + 0.587 * b1G[q] + 0.114 * b1B[q];
        }
        var stats2 = createGuideStats(guide2, w, h, r2, eps2, pool);
        b2R = new Float32Array(n);
        b2G = new Float32Array(n);
        b2B = new Float32Array(n);
        applyGuidedChannel(b1R, stats2, w, h, b2R, pool);
        applyGuidedChannel(b1G, stats2, w, h, b2G, pool);
        applyGuidedChannel(b1B, stats2, w, h, b2B, pool);

        if (needB3) {
          var guide3 = new Float32Array(n);
          for (var q3 = 0; q3 < n; q3++) {
            guide3[q3] = 0.299 * b2R[q3] + 0.587 * b2G[q3] + 0.114 * b2B[q3];
          }
          var stats3 = createGuideStats(guide3, w, h, r3, eps3, pool);
          b3R = new Float32Array(n);
          b3G = new Float32Array(n);
          b3B = new Float32Array(n);
          applyGuidedChannel(b2R, stats3, w, h, b3R, pool);
          applyGuidedChannel(b2G, stats3, w, h, b3G, pool);
          applyGuidedChannel(b2B, stats3, w, h, b3B, pool);
        }
      }

      // Recombine frequency bands and blend with mask
      for (var px = 0; px < n; px++) {
        var mk = mask ? mask[px] : 1;
        if (mk <= 0.0005) continue;

        var sR, sG, sB;
        if (needB3) {
          sR = b3R[px]
            + adjustBand(srcR[px] - b1R[px], fVal, gate1)
            + adjustBand(b1R[px] - b2R[px], mVal, gate2)
            + adjustBand(b2R[px] - b3R[px], lVal, gate3);
          sG = b3G[px]
            + adjustBand(srcG[px] - b1G[px], fVal, gate1)
            + adjustBand(b1G[px] - b2G[px], mVal, gate2)
            + adjustBand(b2G[px] - b3G[px], lVal, gate3);
          sB = b3B[px]
            + adjustBand(srcB[px] - b1B[px], fVal, gate1)
            + adjustBand(b1B[px] - b2B[px], mVal, gate2)
            + adjustBand(b2B[px] - b3B[px], lVal, gate3);
        } else if (needB2) {
          sR = b2R[px]
            + adjustBand(srcR[px] - b1R[px], fVal, gate1)
            + adjustBand(b1R[px] - b2R[px], mVal, gate2);
          sG = b2G[px]
            + adjustBand(srcG[px] - b1G[px], fVal, gate1)
            + adjustBand(b1G[px] - b2G[px], mVal, gate2);
          sB = b2B[px]
            + adjustBand(srcB[px] - b1B[px], fVal, gate1)
            + adjustBand(b1B[px] - b2B[px], mVal, gate2);
        } else {
          sR = b1R[px] + adjustBand(srcR[px] - b1R[px], fVal, gate1);
          sG = b1G[px] + adjustBand(srcG[px] - b1G[px], fVal, gate1);
          sB = b1B[px] + adjustBand(srcB[px] - b1B[px], fVal, gate1);
        }

        outR[px] = clamp01(srcR[px] + (sR - srcR[px]) * mk);
        outG[px] = clamp01(srcG[px] + (sG - srcG[px]) * mk);
        outB[px] = clamp01(srcB[px] + (sB - srcB[px]) * mk);
      }
    }

    // 2. Enhancements
    if (p.enhancementsEnabled) {
      var sharp = Number(p.sharpness) || 0;
      var soft = Number(p.softness) || 0;
      var warmth = Number(p.warmth) || 0;
      var tint = Number(p.tint) || 0;
      var bright = Number(p.brightness) || 0;
      var contr = Number(p.contrast) || 0;
      var useM = !!p.enhancementsUseMask && !!mask;

      // Unsharp mask for Sharpness
      if (sharp !== 0) {
        var shR = Math.max(1, Math.round(1.5 * scaleFactor));
        var shAmt = (sharp / 20) * 1.15;
        var bR = pool.bufA, bG = pool.bufB, bB = pool.bufC;
        boxMean(outR, w, h, shR, bR, pool.scratch, pool.colSum);
        boxMean(outG, w, h, shR, bG, pool.scratch, pool.colSum);
        boxMean(outB, w, h, shR, bB, pool.scratch, pool.colSum);
        for (var si = 0; si < n; si++) {
          var smk = useM ? mask[si] : 1;
          if (smk <= 0.0005) continue;
          var wAmt = shAmt * smk;
          outR[si] = clamp01(outR[si] + (outR[si] - bR[si]) * wAmt);
          outG[si] = clamp01(outG[si] + (outG[si] - bG[si]) * wAmt);
          outB[si] = clamp01(outB[si] + (outB[si] - bB[si]) * wAmt);
        }
      }

      // Softness / Orton Glow
      if (soft > 0) {
        var sfR = Math.max(2, Math.round(10 * scaleFactor));
        var sfAmt = (soft / 20) * 0.42;
        var gR = pool.bufA, gG = pool.bufB, gB = pool.bufC;
        boxMean(outR, w, h, sfR, gR, pool.scratch, pool.colSum);
        boxMean(outG, w, h, sfR, gG, pool.scratch, pool.colSum);
        boxMean(outB, w, h, sfR, gB, pool.scratch, pool.colSum);
        for (var fi = 0; fi < n; fi++) {
          var fmk = useM ? mask[fi] : 1;
          if (fmk <= 0.0005) continue;
          var fAmt = sfAmt * fmk;
          // Screen-style glow blended gently for natural softness
          var srG = 1 - (1 - outR[fi]) * (1 - gR[fi] * 0.88);
          var sgG = 1 - (1 - outG[fi]) * (1 - gG[fi] * 0.88);
          var sbG = 1 - (1 - outB[fi]) * (1 - gB[fi] * 0.88);
          outR[fi] = clamp01(outR[fi] + (srG - outR[fi]) * fAmt);
          outG[fi] = clamp01(outG[fi] + (sgG - outG[fi]) * fAmt);
          outB[fi] = clamp01(outB[fi] + (sbG - outB[fi]) * fAmt);
        }
      }

      // Warmth, Tint, Brightness, Contrast
      if (warmth !== 0 || tint !== 0 || bright !== 0 || contr !== 0) {
        var dR = warmth * 0.0024 + tint * 0.0011;
        var dG = -tint * 0.0022;
        var dB = -warmth * 0.0024 + tint * 0.0011;
        var dL = bright * 0.0042;
        var cFactor = contr >= 0
          ? 1 + (contr / 50) * 0.85
          : 1 + (contr / 50) * 0.55;

        for (var ti = 0; ti < n; ti++) {
          var tmk = useM ? mask[ti] : 1;
          if (tmk <= 0.0005) continue;
          var rr = outR[ti] + dR + dL;
          var gg = outG[ti] + dG + dL;
          var bb = outB[ti] + dB + dL;
          if (contr !== 0) {
            rr = (rr - 0.5) * cFactor + 0.5;
            gg = (gg - 0.5) * cFactor + 0.5;
            bb = (bb - 0.5) * cFactor + 0.5;
          }
          rr = clamp01(rr);
          gg = clamp01(gg);
          bb = clamp01(bb);
          if (tmk >= 0.9995) {
            outR[ti] = rr;
            outG[ti] = gg;
            outB[ti] = bb;
          } else {
            outR[ti] = outR[ti] + (rr - outR[ti]) * tmk;
            outG[ti] = outG[ti] + (gg - outG[ti]) * tmk;
            outB[ti] = outB[ti] + (bb - outB[ti]) * tmk;
          }
        }
      }
    }

    // 3. Write final RGBA (or Mask visualization)
    var out = new Uint8ClampedArray(n * 4);
    var showMode = p.maskShow || 'none';

    if (showMode === 'white' && mask) {
      for (var mw = 0; mw < n; mw++) {
        var o1 = mw * 4;
        var mv1 = mask[mw];
        out[o1] = clampByte(1 - mv1 + outR[mw] * mv1);
        out[o1 + 1] = clampByte(1 - mv1 + outG[mw] * mv1);
        out[o1 + 2] = clampByte(1 - mv1 + outB[mw] * mv1);
        out[o1 + 3] = srcData[o1 + 3];
      }
    } else if (showMode === 'black' && mask) {
      for (var mb = 0; mb < n; mb++) {
        var o2 = mb * 4;
        var mv2 = clampByte(mask[mb]);
        out[o2] = mv2;
        out[o2 + 1] = mv2;
        out[o2 + 2] = mv2;
        out[o2 + 3] = 255;
      }
    } else {
      for (var o = 0; o < n; o++) {
        var o3 = o * 4;
        out[o3] = clampByte(outR[o]);
        out[o3 + 1] = clampByte(outG[o]);
        out[o3 + 2] = clampByte(outB[o]);
        out[o3 + 3] = srcData[o3 + 3];
      }
    }

    var result = {
      data: out,
      width: w,
      height: h,
      elapsedMs: Math.round(((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0)
    };

    if (opts.returnMaskPreview && mask) {
      var maxThumb = 180;
      var ts = Math.min(1, maxThumb / Math.max(w, h));
      var tw = Math.max(1, Math.round(w * ts));
      var th = Math.max(1, Math.round(h * ts));
      var thumb = new Uint8ClampedArray(tw * th * 4);
      for (var ty = 0; ty < th; ty++) {
        var sy2 = Math.min(h - 1, Math.floor((ty / th) * h));
        for (var tx = 0; tx < tw; tx++) {
          var sx2 = Math.min(w - 1, Math.floor((tx / tw) * w));
          var val = clampByte(mask[sy2 * w + sx2]);
          var toff = (ty * tw + tx) * 4;
          thumb[toff] = val;
          thumb[toff + 1] = val;
          thumb[toff + 2] = val;
          thumb[toff + 3] = 255;
        }
      }
      result.maskThumb = thumb;
      result.maskThumbW = tw;
      result.maskThumbH = th;
    }

    return result;
  }

  return {
    DEFAULT_PARAMS: DEFAULT_PARAMS,
    rgbToHsl: rgbToHsl,
    hslToRgb: hslToRgb,
    boxMean: boxMean,
    processImage: processImage
  };
});
