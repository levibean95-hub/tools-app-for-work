"""Screen capture module — region, window, fullscreen, and scrolling capture."""

import ctypes
import ctypes.wintypes
import io
import time
import tempfile
import tkinter as tk
from pathlib import Path
from threading import Thread

import mss
from PIL import Image, ImageDraw

# ── Windows API helpers ──────────────────────────────────────────────────

user32 = ctypes.windll.user32
dwmapi = ctypes.windll.dwmapi

# DPI awareness so coordinates are accurate on high-DPI screens
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)  # per-monitor v2
except Exception:
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass


class RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                 ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


def get_foreground_window_rect():
    """Get the rect of the currently focused window (DWM extended frame)."""
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None
    rect = RECT()
    # DwmGetWindowAttribute with DWMWA_EXTENDED_FRAME_BOUNDS (9)
    result = dwmapi.DwmGetWindowAttribute(
        hwnd, 9, ctypes.byref(rect), ctypes.sizeof(rect))
    if result != 0:
        # Fallback to GetWindowRect
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
    return {"left": rect.left, "top": rect.top,
            "width": rect.right - rect.left, "height": rect.bottom - rect.top}


def list_visible_windows():
    """List all visible windows with titles."""
    windows = []
    def callback(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            length = user32.GetWindowTextLengthW(hwnd)
            if length > 0:
                buf = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buf, length + 1)
                rect = RECT()
                dwmapi.DwmGetWindowAttribute(
                    hwnd, 9, ctypes.byref(rect), ctypes.sizeof(rect))
                w = rect.right - rect.left
                h = rect.bottom - rect.top
                if w > 50 and h > 50:  # Skip tiny windows
                    windows.append({
                        "hwnd": hwnd, "title": buf.value,
                        "left": rect.left, "top": rect.top,
                        "width": w, "height": h
                    })
        return True
    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    user32.EnumWindows(WNDENUMPROC(callback), 0)
    return windows


def bring_window_to_front(hwnd):
    """Bring a window to the foreground."""
    user32.SetForegroundWindow(hwnd)
    time.sleep(0.3)


def scroll_window(hwnd, amount=-3):
    """Send mouse wheel scroll to a window."""
    WM_MOUSEWHEEL = 0x020A
    # amount is in multiples of WHEEL_DELTA (120)
    wparam = ctypes.c_int(amount * 120).value << 16
    # Get center of window for lparam
    rect = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    cx = (rect.left + rect.right) // 2
    cy = (rect.top + rect.bottom) // 2
    lparam = (cy << 16) | (cx & 0xFFFF)
    user32.PostMessageW(hwnd, WM_MOUSEWHEEL, wparam, lparam)


# ── Capture functions ────────────────────────────────────────────────────

CAPTURE_DIR = Path(tempfile.gettempdir()) / "tools-captures"
CAPTURE_DIR.mkdir(exist_ok=True)


def _save_capture(img: Image.Image) -> str:
    """Save a PIL Image as PDF to the capture dir, return the filename."""
    ts = int(time.time() * 1000)
    name = f"capture_{ts}.pdf"
    path = CAPTURE_DIR / name
    # Convert to RGB for PDF
    if img.mode == "RGBA":
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[3])
        img = bg
    elif img.mode != "RGB":
        img = img.convert("RGB")
    img.save(str(path), "PDF")
    return name


def capture_fullscreen() -> str:
    """Capture all monitors combined. Returns capture filename."""
    with mss.mss() as sct:
        monitor = sct.monitors[0]  # All monitors combined
        shot = sct.grab(monitor)
        img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
    return _save_capture(img)


def capture_region_interactive(callback):
    """Open a fullscreen overlay for the user to drag-select a region.
    Calls callback(filename) on completion, or callback(None) on cancel.
    Runs in its own thread to avoid blocking."""

    def _run():
        result = [None]

        with mss.mss() as sct:
            # Grab full virtual screen (all monitors combined)
            monitor = sct.monitors[0]
            shot = sct.grab(monitor)
            bg_img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
            # Virtual screen origin can be negative (monitor left of primary)
            vx = monitor["left"]
            vy = monitor["top"]

        root = tk.Tk()
        root.overrideredirect(True)
        root.attributes("-topmost", True)
        root.configure(cursor="crosshair")

        # Span ALL monitors — -fullscreen only covers one, so use geometry instead
        root.geometry(f"{bg_img.width}x{bg_img.height}+{vx}+{vy}")

        # Force keyboard focus so ESC works (overrideredirect windows don't auto-focus)
        root.update()
        root.focus_force()
        root.grab_set()

        canvas = tk.Canvas(root, highlightthickness=0)
        canvas.pack(fill="both", expand=True)

        # Show the screenshot as background with slight dim
        dimmed = bg_img.copy()
        overlay = Image.new("RGBA", dimmed.size, (0, 0, 0, 80))
        dimmed = Image.alpha_composite(dimmed.convert("RGBA"), overlay)

        from PIL import ImageTk
        bg_photo = ImageTk.PhotoImage(dimmed)
        canvas.create_image(0, 0, anchor="nw", image=bg_photo)

        # Draw instructions
        canvas.create_text(
            bg_img.width // 2, 30,
            text="Click and drag to select region  |  ESC to cancel",
            fill="white", font=("Segoe UI", 14))

        start = [0, 0]
        rect_id = [None]
        bright_id = [None]  # For the clear/bright selected region

        # Keep a reference to the un-dimmed screenshot for the bright region
        from PIL import ImageTk as ITk
        bright_photo_ref = [None]

        def on_press(e):
            start[0], start[1] = e.x, e.y
            if rect_id[0]:
                canvas.delete(rect_id[0])
            if bright_id[0]:
                canvas.delete(bright_id[0])

        def on_drag(e):
            if rect_id[0]:
                canvas.delete(rect_id[0])
            if bright_id[0]:
                canvas.delete(bright_id[0])

            x1, y1 = min(start[0], e.x), min(start[1], e.y)
            x2, y2 = max(start[0], e.x), max(start[1], e.y)

            # Show the bright (original) region
            if x2 - x1 > 2 and y2 - y1 > 2:
                crop = bg_img.crop((x1, y1, x2, y2))
                bright_photo_ref[0] = ImageTk.PhotoImage(crop)
                bright_id[0] = canvas.create_image(x1, y1, anchor="nw",
                                                    image=bright_photo_ref[0])

            rect_id[0] = canvas.create_rectangle(
                x1, y1, x2, y2, outline="#4a9eff", width=2)

            # Size label
            canvas.delete("sizelabel")
            w, h = abs(e.x - start[0]), abs(e.y - start[1])
            canvas.create_text(
                x2 + 5, y2 + 5, anchor="nw",
                text=f"{w} x {h}", fill="#4a9eff",
                font=("Segoe UI", 10), tags="sizelabel")

        def on_release(e):
            x1, y1 = min(start[0], e.x), min(start[1], e.y)
            x2, y2 = max(start[0], e.x), max(start[1], e.y)
            if x2 - x1 > 5 and y2 - y1 > 5:
                region = bg_img.crop((x1, y1, x2, y2))
                result[0] = _save_capture(region)
            root.destroy()

        def on_escape(e):
            root.destroy()

        canvas.bind("<ButtonPress-1>", on_press)
        canvas.bind("<B1-Motion>", on_drag)
        canvas.bind("<ButtonRelease-1>", on_release)
        root.bind("<Escape>", on_escape)

        root.mainloop()
        callback(result[0])

    Thread(target=_run, daemon=True).start()


def capture_window(hwnd=None) -> str:
    """Capture a specific window by handle, or the foreground window."""
    if hwnd:
        bring_window_to_front(hwnd)
    rect = get_foreground_window_rect()
    if not rect:
        return capture_fullscreen()

    with mss.mss() as sct:
        shot = sct.grab(rect)
        img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
    return _save_capture(img)


def capture_scrolling(hwnd=None, max_scrolls=20, scroll_delay=0.4) -> str:
    """Capture a scrolling window by repeatedly scrolling and stitching.
    Returns capture filename."""
    if hwnd:
        bring_window_to_front(hwnd)

    target_hwnd = hwnd or user32.GetForegroundWindow()
    rect = get_foreground_window_rect()
    if not rect:
        return capture_fullscreen()

    captures = []
    last_hash = None

    with mss.mss() as sct:
        for i in range(max_scrolls):
            shot = sct.grab(rect)
            img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")

            # Simple change detection: hash the bottom 20% of the image
            h = img.height
            bottom_strip = img.crop((0, int(h * 0.8), img.width, h))
            strip_hash = hash(bottom_strip.tobytes()[:10000])

            if strip_hash == last_hash:
                break  # No more scrolling possible

            captures.append(img)
            last_hash = strip_hash

            if i < max_scrolls - 1:
                scroll_window(target_hwnd, amount=-5)
                time.sleep(scroll_delay)

    if not captures:
        return capture_fullscreen()
    if len(captures) == 1:
        return _save_capture(captures[0])

    # Stitch images: find overlap between consecutive frames
    stitched = captures[0]
    for i in range(1, len(captures)):
        stitched = _stitch_vertical(stitched, captures[i])

    return _save_capture(stitched)


def _stitch_vertical(top_img: Image.Image, bot_img: Image.Image) -> Image.Image:
    """Stitch two vertically overlapping images by finding the overlap region.
    Uses pure PIL (no numpy) to keep the exe small."""
    from PIL import ImageChops
    w = min(top_img.width, bot_img.width)
    min_overlap = 20
    max_overlap = min(top_img.height, bot_img.height) // 2

    best_offset = min_overlap
    best_score = float("inf")

    # Downsample for speed
    scale = 4
    top_small = top_img.resize((w // scale, top_img.height // scale), Image.NEAREST)
    bot_small = bot_img.resize((w // scale, bot_img.height // scale), Image.NEAREST)
    ts_w, ts_h = top_small.size
    bs_w, bs_h = bot_small.size

    # Compare strips using PIL — sample every 3rd row for speed
    for overlap in range(max_overlap // scale, min_overlap // scale, -3):
        top_strip = top_small.crop((0, ts_h - overlap, ts_w, ts_h))
        bot_strip = bot_small.crop((0, 0, bs_w, overlap))
        if top_strip.size != bot_strip.size:
            continue
        diff_img = ImageChops.difference(top_strip, bot_strip)
        # Sum all pixel values as a rough diff score
        stat = diff_img.convert("L")
        pixels = stat.getdata()
        score = sum(pixels) / len(pixels)
        if score < best_score:
            best_score = score
            best_offset = overlap * scale

    if best_score > 30:
        best_offset = min_overlap

    new_h = top_img.height + bot_img.height - best_offset
    result = Image.new("RGB", (w, new_h))
    result.paste(top_img, (0, 0))
    result.paste(bot_img, (0, top_img.height - best_offset))
    return result


def get_capture_path(filename: str) -> Path:
    """Get the full path to a capture file."""
    return CAPTURE_DIR / filename


def list_captures() -> list[str]:
    """List recent captures, newest first."""
    files = sorted(CAPTURE_DIR.glob("capture_*.pdf"), key=lambda p: p.stat().st_mtime, reverse=True)
    return [f.name for f in files[:20]]


def cleanup_old_captures(keep=10):
    """Remove old captures, keeping the most recent ones."""
    files = sorted(CAPTURE_DIR.glob("capture_*.pdf"), key=lambda p: p.stat().st_mtime, reverse=True)
    for f in files[keep:]:
        f.unlink(missing_ok=True)
