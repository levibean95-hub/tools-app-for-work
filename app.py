"""Local tools app — image converter + PDF editor. Run and open http://localhost:5050"""

import io
import os
import sys
import zipfile
import traceback
import threading
import webbrowser
from pathlib import Path

from flask import Flask, request, send_file, render_template, jsonify
from pillow_heif import register_heif_opener
from PIL import Image
from capture import (capture_fullscreen, capture_region_interactive, capture_window,
                     capture_scrolling, get_capture_path, list_captures, list_visible_windows,
                     cleanup_old_captures)

register_heif_opener()

# PyInstaller bundles files into a temp _MEIPASS dir; use it for templates/static
if getattr(sys, "frozen", False):
    base_dir = Path(sys._MEIPASS)
else:
    base_dir = Path(__file__).parent

app = Flask(__name__,
            template_folder=str(base_dir / "templates"),
            static_folder=str(base_dir / "static"))
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024  # 200MB
pending_captures = {}  # capture_id -> filename or None

# ── Format registry ──────────────────────────────────────────────────────────

FORMATS = {
    "jpeg": {"label": "JPEG", "ext": ".jpg",  "mime": "image/jpeg",    "pillow": "JPEG",  "lossy": True},
    "png":  {"label": "PNG",  "ext": ".png",  "mime": "image/png",     "pillow": "PNG",   "lossy": False},
    "webp": {"label": "WebP", "ext": ".webp", "mime": "image/webp",    "pillow": "WEBP",  "lossy": True},
    "heic": {"label": "HEIC", "ext": ".heic", "mime": "image/heic",    "pillow": "HEIF",  "lossy": True},
    "bmp":  {"label": "BMP",  "ext": ".bmp",  "mime": "image/bmp",     "pillow": "BMP",   "lossy": False},
    "tiff": {"label": "TIFF", "ext": ".tiff", "mime": "image/tiff",    "pillow": "TIFF",  "lossy": False},
    "gif":  {"label": "GIF",  "ext": ".gif",  "mime": "image/gif",     "pillow": "GIF",   "lossy": False},
    "ico":  {"label": "ICO",  "ext": ".ico",  "mime": "image/x-icon",  "pillow": "ICO",   "lossy": False},
    "pdf":  {"label": "PDF",  "ext": ".pdf",  "mime": "application/pdf","pillow": "PDF",   "lossy": False},
    "avif": {"label": "AVIF", "ext": ".avif", "mime": "image/avif",    "pillow": "AVIF",  "lossy": True},
}

EXT_MAP = {
    ".jpg": "jpeg", ".jpeg": "jpeg", ".jpe": "jpeg",
    ".png": "png", ".webp": "webp",
    ".heic": "heic", ".heif": "heic",
    ".bmp": "bmp", ".tiff": "tiff", ".tif": "tiff",
    ".gif": "gif", ".ico": "ico", ".pdf": "pdf", ".avif": "avif",
}

ICO_MAX = 256


def detect_format(filename: str) -> str | None:
    return EXT_MAP.get(Path(filename).suffix.lower())


def convert_image(raw_bytes: bytes, src_fmt: str, dst_fmt: str, quality: int) -> tuple[bytes, str]:
    dst = FORMATS[dst_fmt]
    img = Image.open(io.BytesIO(raw_bytes))

    if dst_fmt in ("jpeg", "bmp"):
        img = img.convert("RGB")
    elif dst_fmt == "ico":
        img = img.convert("RGBA")
        if img.width > ICO_MAX or img.height > ICO_MAX:
            img.thumbnail((ICO_MAX, ICO_MAX), Image.LANCZOS)
    elif dst_fmt in ("png", "webp", "tiff", "gif", "avif"):
        if img.mode == "P":
            img = img.convert("RGBA")
        elif img.mode not in ("RGB", "RGBA", "L", "LA"):
            img = img.convert("RGBA")
    elif dst_fmt == "pdf":
        if img.mode == "RGBA":
            bg = Image.new("RGB", img.size, (255, 255, 255))
            bg.paste(img, mask=img.split()[3])
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")
    elif dst_fmt == "heic":
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")

    buf = io.BytesIO()
    save_kwargs = {}
    if dst["lossy"]:
        save_kwargs["quality"] = quality
    if dst_fmt == "webp":
        save_kwargs["lossless"] = quality == 100
    img.save(buf, dst["pillow"], **save_kwargs)
    buf.seek(0)
    return buf.getvalue(), ""


# ── Routes ───────────────────────────────────────────────────────────────────

@app.get("/")
def index():
    return render_template("index.html")


@app.post("/convert")
def convert():
    files = request.files.getlist("files")
    dst_fmt = request.form.get("format", "jpeg")
    quality = int(request.form.get("quality", 92))
    quality = max(1, min(100, quality))

    if dst_fmt not in FORMATS:
        return f"Unknown format: {dst_fmt}", 400
    if not files or files[0].filename == "":
        return "No files uploaded", 400

    results, errors = [], []
    for f in files:
        src_fmt = detect_format(f.filename)
        if not src_fmt:
            errors.append(f"{f.filename}: unsupported input format")
            continue
        if src_fmt == dst_fmt:
            errors.append(f"{f.filename}: already {FORMATS[dst_fmt]['label']}")
            continue
        try:
            out_bytes, err = convert_image(f.read(), src_fmt, dst_fmt, quality)
            if err:
                errors.append(f"{f.filename}: {err}")
                continue
            results.append((Path(f.filename).stem + FORMATS[dst_fmt]["ext"], out_bytes))
        except Exception as e:
            traceback.print_exc()
            errors.append(f"{f.filename}: {e}")

    if not results:
        msg = "No files converted."
        if errors:
            msg += " Errors: " + "; ".join(errors)
        return msg, 400

    dst = FORMATS[dst_fmt]
    if len(results) == 1:
        name, data = results[0]
        resp = send_file(io.BytesIO(data), mimetype=dst["mime"],
                         download_name=name, as_attachment=True)
        resp.headers["X-Filename"] = name
    else:
        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, data in results:
                zf.writestr(name, data)
        zip_buf.seek(0)
        resp = send_file(zip_buf, mimetype="application/zip",
                         download_name="converted.zip", as_attachment=True)
    if errors:
        resp.headers["X-Errors"] = "; ".join(errors)
    return resp


@app.get("/capture/list")
def capture_list():
    """List available captures."""
    return jsonify(list_captures())


@app.get("/capture/file/<filename>")
def capture_file(filename):
    """Serve a capture PDF file."""
    path = get_capture_path(filename)
    if not path.exists():
        return "Not found", 404
    return send_file(str(path), mimetype="application/pdf")


@app.post("/capture/fullscreen")
def do_capture_fullscreen():
    """Capture the full screen."""
    name = capture_fullscreen()
    cleanup_old_captures()
    return jsonify({"filename": name})


@app.post("/capture/region")
def do_capture_region():
    """Start interactive region capture. Returns immediately, polls for result."""
    import uuid
    capture_id = str(uuid.uuid4())[:8]
    pending_captures[capture_id] = None

    def on_done(filename):
        pending_captures[capture_id] = filename or "__cancelled__"

    capture_region_interactive(on_done)
    return jsonify({"capture_id": capture_id})


@app.get("/capture/poll/<capture_id>")
def poll_capture(capture_id):
    """Poll for a region capture result."""
    result = pending_captures.get(capture_id)
    if result is None:
        return jsonify({"status": "pending"})
    del pending_captures[capture_id]
    if result == "__cancelled__":
        return jsonify({"status": "cancelled"})
    cleanup_old_captures()
    return jsonify({"status": "done", "filename": result})


@app.post("/capture/window")
def do_capture_window():
    """Capture the foreground window."""
    name = capture_window()
    cleanup_old_captures()
    return jsonify({"filename": name})


@app.get("/capture/windows")
def get_windows():
    """List visible windows for selection."""
    wins = list_visible_windows()
    # Don't include the tools app itself
    return jsonify([{"hwnd": w["hwnd"], "title": w["title"],
                     "width": w["width"], "height": w["height"]}
                    for w in wins if "Tools" not in w["title"][:10]])


@app.post("/capture/scrolling")
def do_capture_scrolling():
    """Capture a scrolling window."""
    name = capture_scrolling()
    cleanup_old_captures()
    return jsonify({"filename": name})


def run_tray():
    """Run system tray icon with capture options."""
    try:
        import pystray
        from PIL import Image as PilImage

        def create_icon():
            # Simple blue square icon
            img = PilImage.new("RGB", (64, 64), "#4a9eff")
            return img

        def on_region(icon, item):
            import webbrowser
            webbrowser.open(f"http://localhost:{port}/#capture-region")

        def on_fullscreen(icon, item):
            import webbrowser
            webbrowser.open(f"http://localhost:{port}/#capture-fullscreen")

        def on_window(icon, item):
            import webbrowser
            webbrowser.open(f"http://localhost:{port}/#capture-window")

        def on_scrolling(icon, item):
            import webbrowser
            webbrowser.open(f"http://localhost:{port}/#capture-scrolling")

        def on_open(icon, item):
            import webbrowser
            webbrowser.open(f"http://localhost:{port}")

        def on_quit(icon, item):
            icon.stop()
            os._exit(0)

        menu = pystray.Menu(
            pystray.MenuItem("Open Tools", on_open, default=True),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Region Capture  (Ctrl+Shift+R)", on_region),
            pystray.MenuItem("Fullscreen Capture", on_fullscreen),
            pystray.MenuItem("Window Capture", on_window),
            pystray.MenuItem("Scrolling Capture", on_scrolling),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Quit", on_quit),
        )

        icon = pystray.Icon("Tools", create_icon(), "Tools", menu)
        icon.run()
    except Exception as e:
        print(f"Tray icon failed: {e}")


def run_hotkeys():
    """Listen for global hotkeys."""
    try:
        from pynput import keyboard

        COMBO_REGION = {keyboard.Key.ctrl_l, keyboard.Key.shift, keyboard.KeyCode.from_char('r')}
        COMBO_FULL = {keyboard.Key.ctrl_l, keyboard.Key.shift, keyboard.KeyCode.from_char('f')}
        COMBO_WINDOW = {keyboard.Key.ctrl_l, keyboard.Key.shift, keyboard.KeyCode.from_char('w')}

        current_keys = set()

        def on_press(key):
            current_keys.add(key)
            if COMBO_REGION.issubset(current_keys):
                import webbrowser
                webbrowser.open(f"http://localhost:{port}/#capture-region")
            elif COMBO_FULL.issubset(current_keys):
                import webbrowser
                webbrowser.open(f"http://localhost:{port}/#capture-fullscreen")
            elif COMBO_WINDOW.issubset(current_keys):
                import webbrowser
                webbrowser.open(f"http://localhost:{port}/#capture-window")

        def on_release(key):
            current_keys.discard(key)

        with keyboard.Listener(on_press=on_press, on_release=on_release) as listener:
            listener.join()
    except Exception as e:
        print(f"Hotkey listener failed: {e}")


if __name__ == "__main__":
    port = 5050
    url = f"http://localhost:{port}"

    # Start tray icon and hotkey listener in background threads
    threading.Thread(target=run_tray, daemon=True).start()
    threading.Thread(target=run_hotkeys, daemon=True).start()

    if getattr(sys, "frozen", False):
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
        print(f"Tools app running at {url}")
        print("Hotkeys: Ctrl+Shift+R (region) | Ctrl+Shift+F (fullscreen) | Ctrl+Shift+W (window)")
        app.run(host="127.0.0.1", port=port, debug=False)
    else:
        print(f"Open {url}")
        print("Hotkeys: Ctrl+Shift+R (region) | Ctrl+Shift+F (fullscreen) | Ctrl+Shift+W (window)")
        app.run(host="127.0.0.1", port=port, debug=False, use_reloader=False)
