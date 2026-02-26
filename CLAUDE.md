# Tools App (heic2jpg)

Desktop utility for coworkers — image conversion, PDF editing, and screen capture in one exe.

## Stack

- **Backend**: Python 3.11, Flask (localhost:5050)
- **Frontend**: Vanilla JS, fabric.js 5.3.1 (canvas annotations), pdf.js 3.11.174, jsPDF 2.5.1
- **Packaging**: PyInstaller `--onefile --windowed` → `dist/Tools.exe` (~30MB)
- **Screen Capture**: mss (multi-monitor), tkinter (region overlay), pynput (hotkeys), pystray (system tray)
- **Image Processing**: Pillow + pillow-heif (HEIC support)

## File Structure

| File | Purpose |
|------|---------|
| `app.py` | Flask server, routes, system tray, hotkeys |
| `capture.py` | Screen capture (region, fullscreen, window, scrolling) |
| `static/pdf-editor.js` | PDF editor — annotations, shapes, crop/cut, presets, properties panel |
| `static/converter.js` | Image converter frontend |
| `static/capture.js` | Screen capture frontend with countdown |
| `static/style.css` | All styles (dark theme) |
| `templates/index.html` | Single-page app with 4 tabs |

## Features

### Image Converter
- Formats: HEIC, JPEG, PNG, WebP, AVIF, BMP, TIFF, GIF, ICO, PDF
- Batch conversion, quality slider, auto-detect input format

### PDF Editor
- **Annotations**: Text (Textbox), highlight, arrow, freehand draw, eraser
- **Shapes**: 16 types via `buildShape()` — rect, roundrect, circle, ellipse, triangle, diamond, star, checkmark, xmark, speech bubble, callout, callout-oval, line, dashed-line, bracket, heart
- **Shape system**: Live preview during drag (rebuild on every mousemove), `buildShape(type, x, y, w, h, strokeColor, strokeWidth, extra)` is the core function
- **Properties panel**: Right sidebar, shows on selection or pre-placement. Edits stroke, fill, width, opacity, radius, dash, font size. Propagates to Group children via `applyPropToSelected()`.
- **Shape defaults**: Per-shape-type settings saved to localStorage (`shapeDefaults`). Pre-configured before placement.
- **Shape presets**: Per-shape-type saved configs in localStorage (`shapePresets`). Shown in properties panel.
- **Crop/Cut**: Drag-to-apply (no Apply button). Uses `savePageSnapshot()` for undo. Page-level undo stack separate from fabric undo.
- **Per-page rotation**: 90° increments via thumbnail rotate button
- **File tabs**: Multi-file with IndexedDB persistence (keys prefixed `f_{id}_`)
- **Presets panel**: Collapsible left panel for saving/placing annotation presets
- **Text selection**: pdf.js `getTextContent()` rendered as transparent spans

### Screen Capture
- Region (Ctrl+Shift+R): tkinter overlay spanning all monitors, ESC to cancel
- Fullscreen (Ctrl+Shift+F): `sct.monitors[0]` for all monitors combined
- Window (Ctrl+Shift+W): 3-second countdown then capture
- Scrolling: 3-second countdown then scrollable content capture
- System tray with hotkey support even when minimized

## Build

### Local (Windows)
```bash
cd heic2jpg
taskkill //F //IM Tools.exe 2>/dev/null
rm -rf build dist
pyinstaller --onefile --windowed --name "Tools" \
  --add-data "templates;templates" --add-data "static;static" --add-data "capture.py;." \
  --hidden-import pillow_heif --hidden-import PIL --hidden-import pynput \
  --hidden-import pystray --hidden-import mss \
  --collect-all pillow_heif --collect-all pynput --collect-all mss \
  app.py
```
Output: `dist/Tools.exe`

### Local (macOS)
```bash
cd heic2jpg
rm -rf build dist
pyinstaller --onefile --windowed --name "Tools" \
  --add-data "templates:templates" --add-data "static:static" --add-data "capture.py:." \
  --hidden-import pillow_heif --hidden-import PIL --hidden-import pynput \
  --hidden-import pystray --hidden-import mss \
  --collect-all pillow_heif --collect-all pynput --collect-all mss \
  app.py
```
Output: `dist/Tools` or `dist/Tools.app`

Note: macOS uses `:` separator in `--add-data` (not `;`). macOS users need to grant Accessibility permissions for hotkeys (System Settings > Privacy > Accessibility).

### CI/CD (Both Platforms)
Push to `main`/`master` with changes in `heic2jpg/` -- GitHub Actions builds both automatically.
Download artifacts from the Actions tab: `Tools-Windows` (.exe) and `Tools-macOS` (.app/binary).
Workflow: `.github/workflows/build.yml`

## Key Patterns

- **Shape drawing**: `drawOrigin` = mousedown point, `tempShape` rebuilt on every mousemove via `buildShape()`, finalized on mouseup
- **Speech/callout direction**: Click anchors the arrow tip, drag expands the box away
- **Undo**: Fabric-level (annotation changes) + page-level (crop/cut/rotate via `pageUndoStacks`)
- **Persistence**: IndexedDB for PDF data, localStorage for presets/defaults/shape configs
- **Text**: `fabric.Textbox` (not IText) — resize changes width/fontSize, no warping
- **Object caching**: Disabled (`objectCaching: false`) on all shapes for live property editing

## Don't

- Don't commit `build/`, `dist/`, `*.spec`, `__pycache__/`
- Don't change the port (5050) — localStorage keys depend on origin
- Don't use `fabric.IText` for new text — use `fabric.Textbox`
- Don't use placeholder rects for complex shapes — always render actual geometry via `buildShape()`
