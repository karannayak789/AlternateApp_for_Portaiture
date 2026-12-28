# SkinCraft Studio — Manual Portrait Retouching for Mac mini M4

An original, clean-room, **100% manual** portrait retouching studio built for Apple Silicon (Mac mini M4). Everything runs offline on your machine — no subscriptions, no cloud uploads, no automatic guesses.

It ships in **two ways to use**:
1. **Standalone Studio App** (`index.html` / `Start-SkinCraft-Mac.command`) — runs offline right in Safari or Chrome with Side-by-Side Before/After preview, Split Wipe, Navigator, Manual Paint/Erase Brush Mask, Color-Range Skin Mask with Eyedropper `+` / `−`, Presets, Undo/Redo, and full-resolution Export.
2. **Adobe Photoshop UXP Plugin** (`photoshop-uxp-plugin/`) — dockable panel directly inside Photoshop on Mac mini M4 that applies your manual smoothing and enhancements non-destructively to a new layer.

---

## Option 1: Run the Standalone App on Mac mini M4

### Recommended (Fast Web Worker mode)
1. Copy this folder to your Mac mini M4.
2. Open **Terminal** once and make the launcher executable:
   ```bash
   chmod +x "/path/to/Alternate App for Portraiture/Start-SkinCraft-Mac.command"
   ```
3. Double-click **`Start-SkinCraft-Mac.command`**.
   - macOS starts a tiny local-only server (`127.0.0.1`) using the built-in Python 3 and opens **SkinCraft Studio** in your default browser.
   - Multi-threaded Web Worker processing stays enabled for smooth, fast slider previews.

### Zero-Terminal Alternative
You can also double-click **`index.html`** directly. It automatically switches to **Direct mode** (no server needed) if browser security restricts local Web Workers.

---

## Option 2: Load Inside Adobe Photoshop (Mac mini M4)

1. Install the free **Adobe UXP Developer Tool** from Creative Cloud Desktop.
2. Open **Adobe Photoshop** (v24.0 or newer, native Apple Silicon supported).
3. In **UXP Developer Tool**, click **Add Plugin…** and select:
   ```
   photoshop-uxp-plugin/manifest.json
   ```
4. Click **Load** (next to **SkinCraft Manual Retouch**).
5. In Photoshop, go to **Plugins → SkinCraft Manual Retouch**.
6. Tip: pick your subject's skin tone using Photoshop's Eyedropper tool first, then click **Use PS Foreground Color** inside the panel to seed the manual Skin Tones Mask.
7. Choose **Output Layer: New Layer (Non-destructive)** so you can further refine with Photoshop layer opacity or a layer mask.

---

## Controls Overview

- **Detail Smoothing**
  - **Fine / Medium / Large** (`-20` to `+20`): 3-band luminance-guided edge-preserving smoothing. Positive values smooth skin texture and blotchiness; negative values boost crisp detail.
  - **Threshold** (`0` to `100`): protects edges like eyes, brows, beard stubble, nostrils, and lips.
  - **Scale Size**: manually choose `Small`, `Medium`, `Large`, `Extra Large`, or `Custom` multiplier.
- **Skin Tones Mask** (`On / Off`)
  - **Drop / `+` / `−` Eyedroppers**: click directly on the photo to set the main skin tone, add another tone (`+`), or exclude unwanted colors (`−`, such as a bright orange jacket).
  - **2D Color Swatch**: click or drag to dial in Hue and Luminance visually.
  - **Hue, Saturation, Luminance, Latitude, Fuzziness, Feathering, Opacity** sliders.
  - **Show Mask**: `None`, `White`, or `Black`.
- **Manual Brush Mask**
  - `Paint +` (`B`) / `Erase −` (`E`) with Size, Hardness, and Strength sliders.
  - **Start Blank**: clears the mask to 0% so you can paint strictly onto the skin areas you choose.
- **Enhancements** (`On / Off` + **Use Mask**)
  - Sharpness, Softness, Warmth, Tint, Brightness, Contrast.
- **Presets**
  - Includes editable starter presets (including `Studio Portrait (11/9/10)`) plus **Save**, **Save As**, **Delete**, **Export JSON**, and **Import JSON**.

---

## How the Image Processing Works

SkinCraft uses standard, open-source computer vision algorithms implemented in clean-room JavaScript (`engine.js`):
- O(N) separable box filter with `Float64Array` accumulators (no precision drift at high resolution).
- Joint luminance-guided edge-preserving filter (He et al., 2010) across 3 frequency bands.
- Smooth elliptical HSL color-range masking with multi-sample inclusion/exclusion and 2-pass feathering.
