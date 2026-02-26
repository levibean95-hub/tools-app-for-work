// ── Screen Capture tab ──────────────────────────────────────────────────
(function () {
  const regionBtn = document.getElementById("capRegion");
  const fullBtn = document.getElementById("capFull");
  const windowBtn = document.getElementById("capWindow");
  const scrollBtn = document.getElementById("capScroll");
  const capStatus = document.getElementById("capStatus");
  const capHistory = document.getElementById("capHistory");

  function showStatus(msg, isError) {
    capStatus.className = "status " + (isError ? "error" : "ok");
    capStatus.innerHTML = msg;
  }

  function disableAll(disabled) {
    [regionBtn, fullBtn, windowBtn, scrollBtn].forEach(b => { if (b) b.disabled = disabled; });
  }

  // Load a captured PDF into the PDF editor
  async function loadCapture(filename) {
    const url = "/capture/file/" + filename;
    // Switch to PDF editor tab
    if (window.switchTab) window.switchTab("pdf");
    // Load into editor
    if (window.loadCaptureIntoEditor) {
      await window.loadCaptureIntoEditor(url);
    }
    showStatus("Capture loaded into editor", false);
    refreshHistory();
  }

  // ── Region capture (async with polling) ──
  async function captureRegion() {
    disableAll(true);
    showStatus('<span class="spinner"></span> Select a region on screen...', false);
    try {
      const res = await fetch("/capture/region", { method: "POST" });
      const { capture_id } = await res.json();
      // Poll for result
      while (true) {
        await new Promise(r => setTimeout(r, 300));
        const poll = await fetch("/capture/poll/" + capture_id);
        const data = await poll.json();
        if (data.status === "done") {
          await loadCapture(data.filename);
          break;
        } else if (data.status === "cancelled") {
          showStatus("Capture cancelled", true);
          break;
        }
        // still pending, keep polling
      }
    } catch (e) {
      showStatus("Capture failed: " + e.message, true);
    }
    disableAll(false);
  }

  // ── Simple captures (fullscreen, window, scrolling) ──
  async function captureSimple(endpoint, label, delaySec) {
    disableAll(true);
    // Countdown so user can switch to target window
    if (delaySec && delaySec > 0) {
      for (let i = delaySec; i > 0; i--) {
        showStatus('Switch to target window... capturing in <b>' + i + '</b>s', false);
        await new Promise(r => setTimeout(r, 1000));
      }
    }
    showStatus('<span class="spinner"></span> Capturing ' + label + '...', false);
    try {
      const res = await fetch("/capture/" + endpoint, { method: "POST" });
      if (!res.ok) { showStatus("Capture failed", true); disableAll(false); return; }
      const { filename } = await res.json();
      await loadCapture(filename);
    } catch (e) {
      showStatus("Capture failed: " + e.message, true);
    }
    disableAll(false);
  }

  // ── Button handlers ──
  if (regionBtn) regionBtn.onclick = captureRegion;
  if (fullBtn) fullBtn.onclick = () => captureSimple("fullscreen", "fullscreen", 0);
  if (windowBtn) windowBtn.onclick = () => captureSimple("window", "window", 3);
  if (scrollBtn) scrollBtn.onclick = () => captureSimple("scrolling", "scrolling window", 3);

  // ── Capture history ──
  async function refreshHistory() {
    if (!capHistory) return;
    try {
      const res = await fetch("/capture/list");
      const files = await res.json();
      capHistory.innerHTML = "";
      if (files.length === 0) {
        capHistory.innerHTML = '<div style="color:#555;font-size:.85rem">No captures yet</div>';
        return;
      }
      files.slice(0, 8).forEach(name => {
        // Extract timestamp from filename: capture_1234567890123.pdf
        const ts = parseInt(name.replace("capture_", "").replace(".pdf", ""));
        const date = new Date(ts);
        const timeStr = date.toLocaleTimeString();
        const row = document.createElement("div");
        row.className = "capture-row";
        row.innerHTML = '<span class="capture-time">' + timeStr + '</span>' +
          '<button class="tool-btn capture-open" data-file="' + name + '">Open</button>';
        capHistory.appendChild(row);
      });
      capHistory.querySelectorAll(".capture-open").forEach(btn => {
        btn.onclick = () => loadCapture(btn.dataset.file);
      });
    } catch (e) {
      // ignore
    }
  }

  // ── Hash-based auto-capture (from tray/hotkeys) ──
  function checkHash() {
    const hash = window.location.hash;
    if (!hash) return;
    // Clear hash immediately so it doesn't re-trigger
    history.replaceState(null, "", window.location.pathname);
    // Switch to capture tab first
    if (window.switchTab) window.switchTab("capture");

    if (hash === "#capture-region") {
      setTimeout(captureRegion, 300);
    } else if (hash === "#capture-fullscreen") {
      setTimeout(() => captureSimple("fullscreen", "fullscreen", 0), 300);
    } else if (hash === "#capture-window") {
      setTimeout(() => captureSimple("window", "window", 3), 300);
    } else if (hash === "#capture-scrolling") {
      setTimeout(() => captureSimple("scrolling", "scrolling window", 3), 300);
    }
  }

  // Check hash on load and on hash change
  window.addEventListener("hashchange", checkHash);
  // Initial check after a small delay (let everything initialize)
  setTimeout(checkHash, 500);

  // Load history on tab show
  refreshHistory();
})();
