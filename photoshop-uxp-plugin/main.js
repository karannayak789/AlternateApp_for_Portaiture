/*
 * SkinCraft Manual Retouch — Adobe Photoshop UXP Plugin (v5)
 * Uses Photoshop Imaging API inside executeAsModal for safe, non-destructive edits.
 */
(function () {
  'use strict';

  var photoshop = require('photoshop');
  var app = photoshop.app;
  var core = photoshop.core;
  var imaging = photoshop.imaging;
  var Engine = window.SkinCraftEngine;

  var STORAGE_KEY = 'skincraft_uxp_presets_v1';
  var BUILTIN = [
    { name: 'Default (Neutral)', builtin: true, params: Object.assign({}, Engine.DEFAULT_PARAMS) },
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
      name: 'Subtle Natural',
      builtin: true,
      params: Object.assign({}, Engine.DEFAULT_PARAMS, {
        fine: 6, medium: 5, large: 4, threshold: 6,
        maskEnabled: true, maskFeather: 6, maskOpacity: 100, maskFuzziness: 50,
        maskHue: 22, maskSat: 42, maskLum: 58, maskLatitude: 52,
        enhancementsEnabled: true, enhancementsUseMask: true, sharpness: 4, softness: 2
      })
    }
  ];

  var SLIDERS = [
    'fine', 'medium', 'large', 'threshold',
    'maskHue', 'maskSat', 'maskLum', 'maskLatitude', 'maskFuzziness', 'maskFeather', 'maskOpacity',
    'sharpness', 'softness', 'warmth', 'tint', 'brightness', 'contrast'
  ];

  var params = Object.assign({}, Engine.DEFAULT_PARAMS);
  var customPresets = loadPresets();

  function $(id) { return document.getElementById(id); }

  function loadPresets() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function savePresets() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(customPresets));
    } catch (e) {}
  }

  function syncUI() {
    SLIDERS.forEach(function (k) {
      var el = $('p_' + k);
      var v = $('v_' + k);
      if (el) el.value = params[k];
      if (v) v.textContent = params[k];
    });
    $('p_portraitSize').value = params.portraitSize;
    $('p_maskShow').value = params.maskShow;

    var mt = $('p_maskToggle');
    mt.classList.toggle('active', !!params.maskEnabled);
    mt.textContent = params.maskEnabled ? 'On' : 'Off';

    var et = $('p_enhToggle');
    et.classList.toggle('active', !!params.enhancementsEnabled);
    et.textContent = params.enhancementsEnabled ? 'On' : 'Off';
    $('p_enhUseMask').checked = !!params.enhancementsUseMask;
  }

  function populatePresets() {
    var sel = $('uxpPresetSelect');
    sel.innerHTML = '';
    BUILTIN.concat(customPresets).forEach(function (pr) {
      var opt = document.createElement('option');
      opt.value = pr.name;
      opt.textContent = pr.builtin ? pr.name : '★ ' + pr.name;
      sel.appendChild(opt);
    });
  }

  function setStatus(msg) {
    $('uxpStatus').textContent = msg;
  }

  function toRGBA(raw, components, pixelCount) {
    var rgba = new Uint8ClampedArray(pixelCount * 4);
    if (components === 4) {
      rgba.set(raw);
    } else if (components === 3) {
      for (var i = 0; i < pixelCount; i++) {
        var s = i * 3;
        var d = i * 4;
        rgba[d] = raw[s];
        rgba[d + 1] = raw[s + 1];
        rgba[d + 2] = raw[s + 2];
        rgba[d + 3] = 255;
      }
    } else {
      for (var g = 0; g < pixelCount; g++) {
        var d2 = g * 4;
        rgba[d2] = rgba[d2 + 1] = rgba[d2 + 2] = raw[g];
        rgba[d2 + 3] = 255;
      }
    }
    return rgba;
  }

  function fromRGBA(rgba, components, pixelCount) {
    if (components === 4) {
      return new Uint8Array(rgba.buffer.slice(0));
    }
    if (components === 3) {
      var rgb = new Uint8Array(pixelCount * 3);
      for (var i = 0; i < pixelCount; i++) {
        var s = i * 4;
        var d = i * 3;
        rgb[d] = rgba[s];
        rgb[d + 1] = rgba[s + 1];
        rgb[d + 2] = rgba[s + 2];
      }
      return rgb;
    }
    var gray = new Uint8Array(pixelCount);
    for (var g = 0; g < pixelCount; g++) {
      gray[g] = rgba[g * 4];
    }
    return gray;
  }

  async function applyToPhotoshop() {
    var doc = app.activeDocument;
    if (!doc) {
      setStatus('No active document open.');
      return;
    }
    var layer = doc.activeLayers && doc.activeLayers[0];
    if (!layer) {
      setStatus('Select a pixel layer first.');
      return;
    }

    var applyBtn = $('uxpApply');
    applyBtn.disabled = true;
    setStatus('Reading layer pixels…');

    var outputMode = $('p_outputMode').value;

    try {
      await core.executeAsModal(async function () {
        var targetLayer = layer;
        if (outputMode === 'new') {
          targetLayer = await layer.duplicate();
          targetLayer.name = layer.name + ' - SkinCraft';
        }

        var pixelObj = await imaging.getPixels({
          documentID: doc.id,
          layerID: targetLayer.id,
          componentSize: 8
        });

        var imgData = pixelObj.imageData;
        var w = imgData.width;
        var h = imgData.height;
        var comps = imgData.components;
        var pixelCount = w * h;
        var raw = await imgData.getData({ chunky: true });

        setStatus('Processing ' + w + ' × ' + h + '…');

        var rgbaIn = toRGBA(raw, comps, pixelCount);
        var res = Engine.processImage(rgbaIn, w, h, params, { previewScale: 1.0 });
        var outChunky = fromRGBA(res.data, comps, pixelCount);

        var outImageData = await imaging.createImageDataFromBuffer(outChunky, {
          width: w,
          height: h,
          components: comps,
          colorSpace: imgData.colorSpace,
          componentSize: 8
        });

        await imaging.putPixels({
          documentID: doc.id,
          layerID: targetLayer.id,
          imageData: outImageData,
          targetBounds: pixelObj.sourceBounds
        });

        imgData.dispose();
        outImageData.dispose();
        setStatus('Applied in ' + res.elapsedMs + ' ms (' + (outputMode === 'new' ? 'new layer' : 'current layer') + ')');
      }, { commandName: 'SkinCraft Manual Retouch' });
    } catch (err) {
      setStatus('Error: ' + (err && err.message ? err.message : String(err)));
    } finally {
      applyBtn.disabled = false;
    }
  }

  function bind() {
    SLIDERS.forEach(function (k) {
      var el = $('p_' + k);
      el.addEventListener('input', function () {
        params[k] = parseInt(this.value, 10);
        $('v_' + k).textContent = params[k];
      });
    });

    $('p_portraitSize').addEventListener('change', function () { params.portraitSize = this.value; });
    $('p_maskShow').addEventListener('change', function () { params.maskShow = this.value; });
    $('p_maskToggle').addEventListener('click', function () {
      params.maskEnabled = !params.maskEnabled;
      syncUI();
    });
    $('p_enhToggle').addEventListener('click', function () {
      params.enhancementsEnabled = !params.enhancementsEnabled;
      syncUI();
    });
    $('p_enhUseMask').addEventListener('change', function () {
      params.enhancementsUseMask = this.checked;
    });

    $('uxpPickFG').addEventListener('click', function () {
      try {
        var fg = app.foregroundColor;
        var r = fg.rgb.red / 255;
        var g = fg.rgb.green / 255;
        var b = fg.rgb.blue / 255;
        var hsl = Engine.rgbToHsl(r, g, b);
        params.maskHue = Math.round(hsl.h);
        params.maskSat = Math.round(hsl.s * 100);
        params.maskLum = Math.round(hsl.l * 100);
        params.maskEnabled = true;
        syncUI();
        setStatus('Picked FG color (H:' + params.maskHue + '°)');
      } catch (e) {
        setStatus('Could not read Foreground color.');
      }
    });

    $('uxpResetSmooth').addEventListener('click', function () {
      params.fine = 0; params.medium = 0; params.large = 0; params.threshold = 10;
      syncUI();
    });
    $('uxpResetAll').addEventListener('click', function () {
      params = Object.assign({}, Engine.DEFAULT_PARAMS);
      syncUI();
      setStatus('Reset to neutral.');
    });

    $('uxpPresetSelect').addEventListener('change', function () {
      var name = this.value;
      var found = BUILTIN.concat(customPresets).find(function (p) { return p.name === name; });
      if (found) {
        params = Object.assign({}, Engine.DEFAULT_PARAMS, found.params);
        syncUI();
      }
    });

    $('uxpSavePreset').addEventListener('click', function () {
      var name = prompt('Preset name:', 'My PS Preset');
      if (!name || !name.trim()) return;
      name = name.trim();
      var existing = customPresets.find(function (p) { return p.name === name; });
      if (existing) existing.params = Object.assign({}, params);
      else customPresets.push({ name: name, params: Object.assign({}, params) });
      savePresets();
      populatePresets();
      $('uxpPresetSelect').value = name;
      setStatus('Saved preset: ' + name);
    });

    $('uxpDelPreset').addEventListener('click', function () {
      var name = $('uxpPresetSelect').value;
      var idx = customPresets.findIndex(function (p) { return p.name === name; });
      if (idx === -1) return;
      customPresets.splice(idx, 1);
      savePresets();
      populatePresets();
    });

    $('uxpApply').addEventListener('click', applyToPhotoshop);
  }

  populatePresets();
  syncUI();
  bind();
})();
