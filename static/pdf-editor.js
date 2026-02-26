// ── PDF Editor ───────────────────────────────────────────────────────────
(function () {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  // DOM refs
  const openBtn     = document.getElementById("pdfOpen");
  const fileInput   = document.getElementById("pdfFileInput");
  const emptyEl     = document.getElementById("pdfEmpty");
  const editorEl    = document.getElementById("pdfEditor");
  const filesBar    = document.getElementById("pdfFilesBar");
  const filesTabs   = document.getElementById("pdfFilesTabs");
  const sidebarEl   = document.getElementById("pdfSidebar");
  const dropEl      = document.getElementById("pdfDrop");
  const pdfCanvas   = document.getElementById("pdfCanvas");
  const textLayerEl = document.getElementById("pdfTextLayer");
  const pageInfo    = document.getElementById("pdfPageInfo");
  const zoomSel     = document.getElementById("pdfZoom");
  const colorInput  = document.getElementById("pdfColor");
  const strokeSel   = document.getElementById("pdfStroke");
  const fontSizeSel = document.getElementById("pdfFontSize");
  const undoBtn     = document.getElementById("pdfUndo");
  const redoBtn     = document.getElementById("pdfRedo");
  const clearBtn    = document.getElementById("pdfClear");
  const dlBtn       = document.getElementById("pdfDownload");
  const wrapEl      = document.getElementById("pdfCanvasWrap");
  const cropApplyBtn  = document.getElementById("cropApply");
  const cropCancelBtn = document.getElementById("cropCancel");
  const cropActionsEl = document.getElementById("cropActions");
  const presetsPanel  = document.getElementById("pdfPresetsPanel");
  const presetsToggle = document.getElementById("presetsToggle");
  const presetSaveBtn = document.getElementById("presetSaveBtn");
  const presetsList   = document.getElementById("presetsList");
  const shapesBtn    = document.getElementById("shapesBtn");
  const shapesMenu   = document.getElementById("shapesMenu");
  const propsPanel   = document.getElementById("shapesPropsPanel");
  const propsClose   = null; // panel is always visible, no close button
  const propStroke   = document.getElementById("propStroke");
  const propFill     = document.getElementById("propFill");
  const propNoFill   = document.getElementById("propNoFill");
  const propStrokeWidth = document.getElementById("propStrokeWidth");
  const propStrokeWidthVal = document.getElementById("propStrokeWidthVal");
  const propOpacity  = document.getElementById("propOpacity");
  const propOpacityVal = document.getElementById("propOpacityVal");
  const propRadius   = document.getElementById("propRadius");
  const propRadiusVal = document.getElementById("propRadiusVal");
  const propDash     = document.getElementById("propDash");
  const propFontSize = document.getElementById("propFontSize");
  const propFontSizeVal = document.getElementById("propFontSizeVal");
  const propTextGroup = document.getElementById("propTextGroup");

  const toolColors = { highlight: "#ffff00", arrow: "#ff3333", rect: "#000000" };

  // ── State ─────────────────────────────────────────────────────────────
  let fileList = [];
  let currentFileId = null;
  let pdfDoc = null;
  let pdfBytes = null;
  let currentPage = 1;
  let totalPages = 0;
  let deletedPages = new Set();
  let zoom = 1;
  let currentTool = "select";
  let fc = null;
  let pageAnnotations = {};
  let drawOrigin = null;
  let tempShape = null;
  let selectedShapeType = "rect";
  let undoStacks = {};
  let redoStacks = {};
  let suppressUndo = false;

  // Crop/cut state
  let cropSelection = null;
  let cropHelpers = [];

  // Page-level undo/redo (for crop/cut/rotate operations)
  let pageUndoStacks = {};  // actualPageNum -> array of { mod, annot, rot } snapshots
  let pageRedoStacks = {};  // actualPageNum -> array of { mod, annot, rot } snapshots

  // Presets
  let presets = []; // Array of { id, name, objects (fabric JSON array), thumbnailDataURL }

  // Shape drawing defaults — per shape type
  let shapeDefaults = {};  // shapeType -> { stroke, fill, strokeWidth, opacity, dash }
  let shapePresets = {};   // shapeType -> [ { id, name, stroke, fill, strokeWidth, opacity, dash } ]
  let prePropMode = false; // true when panel is showing for pre-placement config

  // Modified pages (after crop/cut operations) & per-page rotation
  let modifiedPages = {};   // actualPageNum -> { dataURL, naturalWidth, naturalHeight }
  let pageRotations = {};   // actualPageNum -> degrees (0, 90, 180, 270)

  // ── Active pages helpers ──────────────────────────────────────────────
  function getActivePages() {
    const pages = [];
    for (let i = 1; i <= totalPages; i++) {
      if (!deletedPages.has(i)) pages.push(i);
    }
    return pages;
  }
  function getActiveTotalPages() { return totalPages - deletedPages.size; }
  function getActualPageNum(displayPage) { return getActivePages()[displayPage - 1]; }

  // ── Undo/redo stacks ─────────────────────────────────────────────────
  function getUndoStack() {
    const k = getActualPageNum(currentPage);
    if (!undoStacks[k]) undoStacks[k] = [];
    return undoStacks[k];
  }
  function getRedoStack() {
    const k = getActualPageNum(currentPage);
    if (!redoStacks[k]) redoStacks[k] = [];
    return redoStacks[k];
  }

  // ── Split-button color dropdowns ──────────────────────────────────────
  document.querySelectorAll(".color-toggle").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const dd = btn.parentElement.querySelector(".color-dropdown");
      const wasOpen = dd.classList.contains("open");
      document.querySelectorAll(".color-dropdown").forEach(d => d.classList.remove("open"));
      if (!wasOpen) dd.classList.add("open");
    });
  });
  document.querySelectorAll(".color-dropdown .swatch").forEach(sw => {
    sw.addEventListener("click", e => {
      e.stopPropagation();
      const dd = sw.closest(".color-dropdown");
      const toolName = dd.dataset.for;
      toolColors[toolName] = sw.dataset.color;
      dd.querySelectorAll(".swatch").forEach(s => s.classList.remove("selected"));
      sw.classList.add("selected");
      if (toolName === "highlight") {
        const iconRect = dd.parentElement.querySelector(".hl-icon-rect");
        if (iconRect) iconRect.setAttribute("fill", sw.dataset.color);
      }
      dd.classList.remove("open");
      dd.parentElement.querySelector(".split-main").click();
    });
  });
  document.addEventListener("click", () => {
    document.querySelectorAll(".color-dropdown").forEach(d => d.classList.remove("open"));
    if (shapesMenu) shapesMenu.classList.remove("open");
  });

  // ── Shapes menu ─────────────────────────────────────────────────────
  if (shapesBtn) {
    shapesBtn.addEventListener("click", e => {
      e.stopPropagation();
      const wasOpen = shapesMenu.classList.contains("open");
      document.querySelectorAll(".color-dropdown").forEach(d => d.classList.remove("open"));
      shapesMenu.classList.toggle("open", !wasOpen);
    });
  }
  document.querySelectorAll(".shape-option").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      selectedShapeType = btn.dataset.shape;
      // Highlight active shape in grid
      document.querySelectorAll(".shape-option").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activateTool("shape");
      showPrePlacementPanel(selectedShapeType);
    });
  });

  // ── IndexedDB ─────────────────────────────────────────────────────────
  const DB_NAME = "toolsApp", DB_VERSION = 1, STORE_NAME = "pdfSession";
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function dbPut(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }
  async function dbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const r = tx.objectStore(STORE_NAME).get(key);
      r.onsuccess = () => { db.close(); resolve(r.result); };
      r.onerror = () => { db.close(); reject(r.error); };
    });
  }
  async function dbDelete(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  // ── File management ───────────────────────────────────────────────────
  let saveTimer = null;
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveCurrentFile, 500); }

  async function saveCurrentFile() {
    if (!currentFileId || !pdfBytes) return;
    savePageAnnotations();
    try {
      const p = "f_" + currentFileId;
      await dbPut(p + "_bytes", pdfBytes);
      await dbPut(p + "_annot", JSON.stringify(pageAnnotations));
      await dbPut(p + "_del", JSON.stringify([...deletedPages]));
      await dbPut(p + "_page", currentPage);
      await dbPut(p + "_zoom", zoom);
      await dbPut(p + "_mod", JSON.stringify(modifiedPages));
      await dbPut(p + "_rot", JSON.stringify(pageRotations));
      await dbPut("fileList", JSON.stringify(fileList));
      await dbPut("currentFileId", currentFileId);
    } catch (e) { console.warn("Save failed:", e); }
  }

  async function loadFileData(fileId) {
    try {
      const p = "f_" + fileId;
      const bytes = await dbGet(p + "_bytes");
      if (!bytes || !(bytes instanceof Uint8Array)) return false;
      pdfBytes = bytes;
      pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
      totalPages = pdfDoc.numPages;
      currentFileId = fileId;

      pageAnnotations = {}; deletedPages = new Set(); modifiedPages = {}; pageRotations = {};
      undoStacks = {}; redoStacks = {};
      pageUndoStacks = {}; pageRedoStacks = {};

      try { const v = await dbGet(p + "_annot"); if (v) pageAnnotations = JSON.parse(v); } catch (e) {}
      try { const v = await dbGet(p + "_del"); if (v) JSON.parse(v).forEach(x => deletedPages.add(x)); } catch (e) {}
      try { const v = await dbGet(p + "_mod"); if (v) modifiedPages = JSON.parse(v); } catch (e) {}
      try { const v = await dbGet(p + "_rot"); if (v) pageRotations = JSON.parse(v); } catch (e) {}

      const savedPage = await dbGet(p + "_page");
      currentPage = (savedPage && savedPage >= 1 && savedPage <= getActiveTotalPages()) ? savedPage : 1;
      const savedZoom = await dbGet(p + "_zoom");
      if (savedZoom) { zoom = savedZoom; zoomSel.value = String(zoom); }
      return true;
    } catch (e) { console.warn("Load failed:", e); return false; }
  }

  async function openNewFile(bytes, name) {
    if (currentFileId) await saveCurrentFile();
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    fileList.push({ id, name: name || "Untitled", openedAt: Date.now() });
    currentFileId = id;
    pdfBytes = bytes;
    pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
    totalPages = pdfDoc.numPages;
    currentPage = 1;
    pageAnnotations = {}; deletedPages = new Set(); modifiedPages = {}; pageRotations = {};
    undoStacks = {}; redoStacks = {};
    pageUndoStacks = {}; pageRedoStacks = {};
    showEditor(); initFabric();
    await renderPage(); await renderThumbnails(); renderFileTabs();
    await saveCurrentFile();
  }

  async function switchToFile(fileId) {
    if (fileId === currentFileId) return;
    if (currentFileId) await saveCurrentFile();
    if (!(await loadFileData(fileId))) { fileList = fileList.filter(f => f.id !== fileId); renderFileTabs(); return; }
    showEditor(); initFabric();
    await renderPage(); await renderThumbnails(); renderFileTabs();
  }

  async function closeFile(fileId) {
    fileList = fileList.filter(f => f.id !== fileId);
    for (const k of ["_bytes","_annot","_del","_page","_zoom","_mod","_rot"]) {
      try { await dbDelete("f_" + fileId + k); } catch (e) {}
    }
    if (fileId === currentFileId) {
      if (fileList.length > 0) { await switchToFile(fileList[fileList.length - 1].id); }
      else {
        currentFileId = null; pdfDoc = null; pdfBytes = null;
        if (fc) { fc.dispose(); fc = null; }
        emptyEl.style.display = "flex"; editorEl.style.display = "none"; filesBar.style.display = "none";
      }
    }
    renderFileTabs();
    await dbPut("fileList", JSON.stringify(fileList));
    await dbPut("currentFileId", currentFileId || "");
  }

  function showEditor() {
    emptyEl.style.display = "none"; editorEl.style.display = "flex"; filesBar.style.display = "flex";
  }

  function renderFileTabs() {
    if (!filesTabs) return;
    filesTabs.innerHTML = "";
    fileList.forEach(f => {
      const tab = document.createElement("div");
      tab.className = "pdf-file-tab" + (f.id === currentFileId ? " active" : "");
      const nm = document.createElement("span"); nm.className = "pdf-file-name"; nm.textContent = f.name; nm.title = f.name;
      const cl = document.createElement("span"); cl.className = "pdf-file-close"; cl.innerHTML = "&times;"; cl.title = "Close";
      cl.onclick = e => { e.stopPropagation(); closeFile(f.id); };
      tab.appendChild(nm); tab.appendChild(cl);
      tab.onclick = () => switchToFile(f.id);
      filesTabs.appendChild(tab);
    });
  }

  // ── Presets ──────────────────────────────────────────────────────────
  function loadPresets() {
    try {
      const raw = localStorage.getItem("pdf-presets");
      if (raw) presets = JSON.parse(raw);
    } catch (e) { presets = []; }
    renderPresets();
  }

  function savePresets() {
    localStorage.setItem("pdf-presets", JSON.stringify(presets));
  }

  // ── Shape presets (per-shape) ──────────────────────────────────────
  function loadShapePresets() {
    try {
      const raw = localStorage.getItem("pdf-shape-presets");
      if (raw) shapePresets = JSON.parse(raw);
    } catch (e) { shapePresets = {}; }
  }
  function saveShapePresets() {
    localStorage.setItem("pdf-shape-presets", JSON.stringify(shapePresets));
  }
  function loadShapeDefaults() {
    try {
      const raw = localStorage.getItem("pdf-shape-defaults");
      if (raw) shapeDefaults = JSON.parse(raw);
    } catch (e) { shapeDefaults = {}; }
  }
  function saveShapeDefaults() {
    localStorage.setItem("pdf-shape-defaults", JSON.stringify(shapeDefaults));
  }

  function getShapeDefault(shapeType) {
    return shapeDefaults[shapeType] || { stroke: "#000000", fill: "transparent", strokeWidth: 2, opacity: 1, dash: "", radius: 0 };
  }

  function showPrePlacementPanel(shapeType) {
    if (!propsPanel) return;
    prePropMode = true;
    // Panel is always visible — no display toggling needed

    const d = getShapeDefault(shapeType);
    propStroke.value = d.stroke || "#000000";
    const hasFill = d.fill && d.fill !== "transparent";
    propNoFill.checked = !hasFill;
    propFill.value = hasFill ? d.fill : "#ffffff";
    propFill.disabled = propNoFill.checked;
    propStrokeWidth.value = d.strokeWidth || 2;
    propStrokeWidthVal.textContent = d.strokeWidth || 2;
    propOpacity.value = Math.round((d.opacity || 1) * 100);
    propOpacityVal.textContent = Math.round((d.opacity || 1) * 100) + "%";
    propRadius.closest(".prop-group").style.display = (shapeType === "rect" || shapeType === "roundrect") ? "flex" : "none";
    propRadius.value = d.radius || 0;
    propRadiusVal.textContent = d.radius || 0;
    propDash.value = d.dash || "";
    propTextGroup.style.display = "none";

    // Update the title
    const titleEl = document.getElementById("spSettingsTitle");
    if (titleEl) titleEl.textContent = "Shape Settings";

    const spArea = document.getElementById("shapePresetsArea");
    if (spArea) spArea.style.display = "flex";
    renderShapePresetsList(shapeType);
  }

  function readCurrentPanelDefaults() {
    return {
      stroke: propStroke.value,
      fill: propNoFill.checked ? "transparent" : propFill.value,
      strokeWidth: parseInt(propStrokeWidth.value) || 2,
      opacity: parseInt(propOpacity.value) / 100,
      dash: propDash.value,
      radius: parseInt(propRadius.value) || 0
    };
  }

  function saveCurrentAsShapeDefault() {
    if (!selectedShapeType) return;
    shapeDefaults[selectedShapeType] = readCurrentPanelDefaults();
    saveShapeDefaults();
  }

  function renderShapePresetsList(shapeType) {
    const container = document.getElementById("shapePresetsArea");
    if (!container) return;
    container.innerHTML = "";
    const presetArr = shapePresets[shapeType] || [];

    // Save current button
    const saveBtn = document.createElement("button");
    saveBtn.className = "tool-btn shape-preset-save";
    saveBtn.textContent = "+ Save as Preset";
    saveBtn.onclick = () => {
      const name = prompt("Preset name:", shapeType + " preset " + (presetArr.length + 1));
      if (!name) return;
      const cfg = readCurrentPanelDefaults();
      if (!shapePresets[shapeType]) shapePresets[shapeType] = [];
      shapePresets[shapeType].push({ id: Date.now().toString(36), name, ...cfg });
      saveShapePresets();
      renderShapePresetsList(shapeType);
    };
    container.appendChild(saveBtn);

    // Preset list
    presetArr.forEach((p, idx) => {
      const row = document.createElement("div");
      row.className = "shape-preset-row";

      // Color preview swatch
      const swatch = document.createElement("span");
      swatch.className = "shape-preset-swatch";
      swatch.style.background = p.stroke || "#000";
      swatch.style.border = "2px solid " + (p.stroke || "#000");
      if (p.fill && p.fill !== "transparent") {
        swatch.style.background = p.fill;
      }

      const label = document.createElement("span");
      label.className = "shape-preset-label";
      label.textContent = p.name;
      label.title = "Stroke: " + p.stroke + ", Width: " + p.strokeWidth + ", Fill: " + (p.fill || "none");

      const del = document.createElement("span");
      del.className = "shape-preset-del";
      del.innerHTML = "&times;";
      del.title = "Delete";
      del.onclick = e => {
        e.stopPropagation();
        shapePresets[shapeType].splice(idx, 1);
        saveShapePresets();
        renderShapePresetsList(shapeType);
      };

      row.appendChild(swatch);
      row.appendChild(label);
      row.appendChild(del);
      row.onclick = () => {
        // Load this preset into the panel
        propStroke.value = p.stroke || "#000000";
        const pHasFill = p.fill && p.fill !== "transparent";
        propNoFill.checked = !pHasFill;
        propFill.value = pHasFill ? p.fill : "#ffffff";
        propFill.disabled = propNoFill.checked;
        propStrokeWidth.value = p.strokeWidth || 2;
        propStrokeWidthVal.textContent = p.strokeWidth || 2;
        propOpacity.value = Math.round((p.opacity || 1) * 100);
        propOpacityVal.textContent = Math.round((p.opacity || 1) * 100) + "%";
        propDash.value = p.dash || "";
        propRadius.value = p.radius || 0;
        propRadiusVal.textContent = p.radius || 0;
        // Save as current default too
        shapeDefaults[selectedShapeType] = { ...p };
        delete shapeDefaults[selectedShapeType].id;
        delete shapeDefaults[selectedShapeType].name;
        saveShapeDefaults();
      };
      container.appendChild(row);
    });
  }

  function renderPresets() {
    if (!presetsList) return;
    presetsList.innerHTML = "";
    presets.forEach((p, idx) => {
      const item = document.createElement("div");
      item.className = "preset-item";
      item.title = "Click to place: " + p.name;

      const preview = document.createElement("div");
      preview.className = "preset-preview";
      if (p.thumbnailDataURL) {
        const img = document.createElement("img");
        img.src = p.thumbnailDataURL;
        img.style.maxWidth = "100%";
        img.style.maxHeight = "100%";
        preview.appendChild(img);
      } else {
        preview.textContent = p.name;
        preview.style.color = "#666";
        preview.style.fontSize = ".7rem";
      }

      const name = document.createElement("div");
      name.className = "preset-name";
      name.textContent = p.name;
      name.contentEditable = true;
      name.spellcheck = false;
      name.addEventListener("blur", () => {
        const newName = name.textContent.trim();
        if (newName && newName !== p.name) {
          p.name = newName;
          savePresets();
        } else {
          name.textContent = p.name;
        }
      });
      name.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); name.blur(); }
      });
      name.addEventListener("click", e => e.stopPropagation());

      const del = document.createElement("span");
      del.className = "preset-del";
      del.innerHTML = "&times;";
      del.title = "Delete preset";
      del.onclick = e => {
        e.stopPropagation();
        presets.splice(idx, 1);
        savePresets();
        renderPresets();
      };

      item.appendChild(del);
      item.appendChild(preview);
      item.appendChild(name);
      item.onclick = () => placePreset(p);
      presetsList.appendChild(item);
    });
  }

  async function saveSelectionAsPreset() {
    if (!fc) return;
    const activeObj = fc.getActiveObject();
    if (!activeObj) return;

    let objects;
    if (activeObj.type === "activeSelection") {
      objects = activeObj.getObjects().map(o => o.toJSON());
      const groupLeft = activeObj.left;
      const groupTop = activeObj.top;
      objects = objects.map(o => ({
        ...o,
        left: (o.left || 0) + groupLeft + activeObj.width / 2,
        top: (o.top || 0) + groupTop + activeObj.height / 2
      }));
    } else {
      objects = [activeObj.toJSON()];
    }

    // Generate thumbnail — await the clone
    let thumbnailDataURL = null;
    try {
      const bounds = activeObj.getBoundingRect();
      const pad = 8;
      const thumbSize = 140;
      const scale = Math.min(thumbSize / (bounds.width + pad * 2), thumbSize / (bounds.height + pad * 2), 2);
      const tCanvas = document.createElement("canvas");
      tCanvas.width = Math.ceil((bounds.width + pad * 2) * scale);
      tCanvas.height = Math.ceil((bounds.height + pad * 2) * scale);
      const tCtx = tCanvas.getContext("2d");
      tCtx.fillStyle = "#222";
      tCtx.fillRect(0, 0, tCanvas.width, tCanvas.height);

      const tempFc = new fabric.StaticCanvas(null, {
        width: bounds.width + pad * 2,
        height: bounds.height + pad * 2,
        backgroundColor: "#222"
      });

      await new Promise(resolve => {
        activeObj.clone(cloned => {
          if (cloned.type === "activeSelection") {
            cloned.getObjects().forEach(o => {
              o.set({ left: o.left + bounds.width / 2 + pad, top: o.top + bounds.height / 2 + pad });
              tempFc.add(o);
            });
          } else {
            cloned.set({ left: cloned.left - bounds.left + pad, top: cloned.top - bounds.top + pad });
            tempFc.add(cloned);
          }
          tempFc.renderAll();
          resolve();
        });
      });

      tCtx.drawImage(tempFc.getElement(), 0, 0, tempFc.width, tempFc.height, 0, 0, tCanvas.width, tCanvas.height);
      thumbnailDataURL = tCanvas.toDataURL("image/png");
      tempFc.dispose();
    } catch (e) {
      console.warn("Thumbnail generation failed:", e);
    }

    // Determine default name
    let defaultName = "Preset " + (presets.length + 1);
    if (objects.length === 1) {
      const obj = objects[0];
      if (obj.type === "i-text" || obj.type === "text") {
        defaultName = obj.text.substring(0, 20) || "Text";
      } else if (obj.type === "rect") {
        defaultName = "Rectangle";
      } else if (obj.type === "group") {
        defaultName = "Arrow";
      } else if (obj.type === "path") {
        defaultName = "Drawing";
      }
    } else {
      defaultName = objects.length + " objects";
    }

    const name = prompt("Preset name:", defaultName);
    if (!name) return;

    const preset = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: name,
      objects: objects,
      thumbnailDataURL: thumbnailDataURL
    };

    presets.push(preset);
    savePresets();
    renderPresets();
  }

  function placePreset(preset) {
    if (!fc || !preset.objects || preset.objects.length === 0) return;

    const centerX = fc.getWidth() / 2;
    const centerY = fc.getHeight() / 2;

    // Enliven all objects, then group them
    fabric.util.enlivenObjects(preset.objects, enlivened => {
      if (enlivened.length === 0) return;

      if (enlivened.length === 1) {
        // Single object — just center and add
        const obj = enlivened[0];
        const bounds = obj.getBoundingRect(true);
        obj.set({
          left: centerX - bounds.width / 2,
          top: centerY - bounds.height / 2
        });
        fc.add(obj);
        fc.setActiveObject(obj);
      } else {
        // Multiple objects — group them
        const grp = new fabric.Group(enlivened, { left: 0, top: 0 });
        // Center the group
        grp.set({
          left: centerX - grp.width / 2,
          top: centerY - grp.height / 2
        });
        fc.add(grp);
        fc.setActiveObject(grp);
      }
      fc.renderAll();
    });
  }

  // Presets toggle
  if (presetsToggle) {
    presetsToggle.onclick = () => {
      presetsPanel.classList.toggle("collapsed");
      presetsToggle.innerHTML = presetsPanel.classList.contains("collapsed") ? "&#9654;" : "&#9664;";
    };
  }

  // Save preset button
  if (presetSaveBtn) {
    presetSaveBtn.onclick = saveSelectionAsPreset;
  }

  // Update save button state based on selection
  function updatePresetSaveBtn() {
    if (presetSaveBtn) {
      presetSaveBtn.disabled = !fc || !fc.getActiveObject();
    }
  }

  // ── Thumbnail sidebar ─────────────────────────────────────────────────
  async function renderThumbnails() {
    if (!pdfDoc || !sidebarEl) return;
    sidebarEl.innerHTML = "";
    const activePages = getActivePages();

    for (let i = 0; i < activePages.length; i++) {
      const actualPN = activePages[i];
      const displayNum = i + 1;
      const thumb = document.createElement("div");
      thumb.className = "pdf-thumb" + (displayNum === currentPage ? " active" : "");
      thumb.dataset.display = displayNum;

      const canvas = document.createElement("canvas");
      const thumbW = 110;

      const mod = modifiedPages[actualPN];
      const rot = pageRotations[actualPN] || 0;

      if (mod) {
        const img = new Image(); img.src = mod.dataURL;
        await new Promise(r => { img.onload = r; });
        let nw = mod.naturalWidth, nh = mod.naturalHeight;
        if (rot === 90 || rot === 270) { const t = nw; nw = nh; nh = t; }
        const scale = thumbW / nw;
        canvas.width = thumbW; canvas.height = nh * scale;
        const ctx = canvas.getContext("2d");
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(rot * Math.PI / 180);
        const dw = rot % 180 === 0 ? canvas.width : canvas.height;
        const dh = rot % 180 === 0 ? canvas.height : canvas.width;
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      } else {
        const page = await pdfDoc.getPage(actualPN);
        const baseVp = page.getViewport({ scale: 1, rotation: rot });
        const scale = thumbW / baseVp.width;
        const vp = page.getViewport({ scale, rotation: rot });
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      }

      const label = document.createElement("span"); label.className = "pdf-thumb-num"; label.textContent = displayNum;

      if (activePages.length > 1) {
        const del = document.createElement("span"); del.className = "pdf-thumb-del"; del.innerHTML = "&times;"; del.title = "Delete page";
        del.onclick = e => { e.stopPropagation(); deletePage(actualPN, displayNum); };
        thumb.appendChild(del);
      }

      // Rotate button
      const rotBtn = document.createElement("span"); rotBtn.className = "pdf-thumb-rot"; rotBtn.innerHTML = "&#8635;"; rotBtn.title = "Rotate 90°";
      rotBtn.onclick = e => { e.stopPropagation(); rotatePage(actualPN); };
      thumb.appendChild(rotBtn);

      thumb.appendChild(canvas); thumb.appendChild(label);
      thumb.onclick = () => goToPage(displayNum);
      sidebarEl.appendChild(thumb);
    }
  }

  function highlightThumb() {
    if (!sidebarEl) return;
    sidebarEl.querySelectorAll(".pdf-thumb").forEach(t => {
      t.classList.toggle("active", parseInt(t.dataset.display) === currentPage);
    });
  }

  function scrollThumbIntoView() {
    const a = sidebarEl && sidebarEl.querySelector(".pdf-thumb.active");
    if (a) a.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  async function goToPage(dp) {
    if (dp < 1 || dp > getActiveTotalPages()) return;
    savePageAnnotations(); currentPage = dp;
    await renderPage(); highlightThumb(); scrollThumbIntoView(); scheduleSave();
  }

  async function deletePage(actualPN, displayNum) {
    if (getActiveTotalPages() <= 1) return;
    deletedPages.add(actualPN);
    delete pageAnnotations[actualPN]; delete undoStacks[actualPN]; delete redoStacks[actualPN];
    delete modifiedPages[actualPN]; delete pageRotations[actualPN];
    if (currentPage > getActiveTotalPages()) currentPage = getActiveTotalPages();
    await renderPage(); await renderThumbnails(); scheduleSave();
  }

  async function rotatePage(actualPN) {
    // Save snapshot for undo before rotation
    const displayPage = getActivePages().indexOf(actualPN) + 1;
    const oldCurrent = currentPage;
    currentPage = displayPage;
    savePageSnapshot();
    currentPage = oldCurrent;

    const cur = pageRotations[actualPN] || 0;
    pageRotations[actualPN] = (cur + 90) % 360;
    // Clear annotations since they won't align after rotation
    delete pageAnnotations[actualPN]; delete undoStacks[actualPN]; delete redoStacks[actualPN];
    await renderPage(); await renderThumbnails(); scheduleSave();
  }

  // ── Session restore ───────────────────────────────────────────────────
  async function restoreSession() {
    try {
      let fl = await dbGet("fileList");
      if (fl) { try { fileList = JSON.parse(fl); } catch (e) { fileList = []; } }
      if (fileList.length === 0) {
        const old = await dbGet("pdfBytes");
        if (old && old instanceof Uint8Array) {
          const id = "migrated"; fileList = [{ id, name: "Untitled", openedAt: Date.now() }];
          await dbPut("f_" + id + "_bytes", old);
          const a = await dbGet("annotations"); if (a) await dbPut("f_" + id + "_annot", a);
          const p = await dbGet("currentPage"); if (p) await dbPut("f_" + id + "_page", p);
          const z = await dbGet("zoom"); if (z) await dbPut("f_" + id + "_zoom", z);
          await dbDelete("pdfBytes"); await dbDelete("annotations"); await dbDelete("currentPage"); await dbDelete("zoom");
        }
      }
      if (fileList.length === 0) return;
      let sid = await dbGet("currentFileId");
      if (!sid || !fileList.find(f => f.id === sid)) sid = fileList[fileList.length - 1].id;
      if (!(await loadFileData(sid))) return;
      showEditor(); initFabric();
      await renderPage(); await renderThumbnails(); renderFileTabs();
      loadPresets();
    } catch (e) { console.warn("Restore failed:", e); }
  }

  // ── File open ─────────────────────────────────────────────────────────
  openBtn.onclick = () => fileInput.click();
  fileInput.onchange = () => { if (fileInput.files[0]) loadPDFFile(fileInput.files[0]); fileInput.value = ""; };
  dropEl.onclick = () => fileInput.click();
  dropEl.ondragover = e => { e.preventDefault(); dropEl.classList.add("over"); };
  dropEl.ondragleave = () => dropEl.classList.remove("over");
  dropEl.ondrop = e => {
    e.preventDefault(); dropEl.classList.remove("over");
    const f = e.dataTransfer.files[0];
    if (f && f.name.toLowerCase().endsWith(".pdf")) loadPDFFile(f);
  };
  async function loadPDFFile(file) {
    const buf = await file.arrayBuffer();
    await openNewFile(new Uint8Array(buf), file.name.replace(/\.pdf$/i, ""));
  }
  restoreSession();
  loadPresets();
  loadShapePresets();
  loadShapeDefaults();

  // ── Fabric init ───────────────────────────────────────────────────────
  function initFabric() {
    if (fc) fc.dispose();
    fc = new fabric.Canvas("fabricCanvas", { selection: true, preserveObjectStacking: true });
    fc.on("object:added", () => { if (!suppressUndo) { saveUndo(); scheduleSave(); } });
    fc.on("object:modified", () => { if (!suppressUndo) { saveUndo(); scheduleSave(); } });
    fc.on("object:removed", () => { if (!suppressUndo) { saveUndo(); scheduleSave(); } });
    fc.on("selection:created", updateTextLayerMode);
    fc.on("selection:updated", updateTextLayerMode);
    fc.on("selection:cleared", updateTextLayerMode);
    fc.on("selection:created", updatePresetSaveBtn);
    fc.on("selection:updated", updatePresetSaveBtn);
    fc.on("selection:cleared", updatePresetSaveBtn);
    fc.on("selection:created", e => { if (e.selected && e.selected.length === 1) showPropsPanel(e.selected[0]); else hidePropsPanel(); });
    fc.on("selection:updated", e => { if (e.selected && e.selected.length === 1) showPropsPanel(e.selected[0]); else hidePropsPanel(); });
    fc.on("selection:cleared", () => hidePropsPanel());

    // Double-click a non-text object to add text at that position
    fc.on("mouse:dblclick", opt => {
      if (!opt.target) return;
      if (opt.target.type === "i-text" || opt.target.type === "text" || opt.target.type === "textbox") return;
      // Create an IText at the click position, on top of the shape
      const ptr = fc.getPointer(opt.e);
      const fs = parseInt(fontSizeSel.value);
      const txt = new fabric.Textbox("", {
        left: ptr.x, top: ptr.y - fs * 0.1, fontSize: fs,
        fill: colorInput.value, fontFamily: "sans-serif", editable: true,
        width: 200, splitByGrapheme: false,
      });
      fc.add(txt);
      fc.setActiveObject(txt);
      txt.enterEditing();
    });

    // Prevent text warping — convert scale to width/fontSize changes
    fc.on("object:modified", e => {
      const obj = e.target;
      if (!obj) return;
      if (obj.type === "textbox") {
        if (obj.scaleX !== 1 || obj.scaleY !== 1) {
          const newWidth = Math.round(obj.width * obj.scaleX);
          const newSize = Math.round(obj.fontSize * obj.scaleY);
          obj.set({
            width: Math.max(20, newWidth),
            fontSize: Math.max(8, Math.min(200, newSize)),
            scaleX: 1,
            scaleY: 1
          });
          obj.setCoords();
          fc.renderAll();
        }
      } else if (obj.type === "i-text" || obj.type === "text") {
        if (obj.scaleX !== 1 || obj.scaleY !== 1) {
          const avgScale = (obj.scaleX + obj.scaleY) / 2;
          const newSize = Math.round(obj.fontSize * avgScale);
          obj.set({
            fontSize: Math.max(8, Math.min(200, newSize)),
            scaleX: 1,
            scaleY: 1
          });
          obj.setCoords();
          fc.renderAll();
        }
      }
    });
  }

  // ── Page rendering ────────────────────────────────────────────────────
  async function renderPage() {
    if (!pdfDoc) return;
    const activeTotal = getActiveTotalPages();
    if (activeTotal === 0) return;

    const actualPN = getActualPageNum(currentPage);
    const rot = pageRotations[actualPN] || 0;
    const mod = modifiedPages[actualPN];
    let cssW, cssH;

    if (mod) {
      let nw = mod.naturalWidth, nh = mod.naturalHeight;
      if (rot === 90 || rot === 270) { const t = nw; nw = nh; nh = t; }
      cssW = nw * zoom; cssH = nh * zoom;
      pdfCanvas.width = cssW * devicePixelRatio;
      pdfCanvas.height = cssH * devicePixelRatio;
      pdfCanvas.style.width = cssW + "px";
      pdfCanvas.style.height = cssH + "px";
      const img = new Image(); img.src = mod.dataURL;
      await new Promise(r => { img.onload = r; });
      const ctx = pdfCanvas.getContext("2d");
      ctx.save();
      ctx.scale(devicePixelRatio, devicePixelRatio);
      ctx.translate(cssW / 2, cssH / 2);
      ctx.rotate(rot * Math.PI / 180);
      const dw = rot % 180 === 0 ? cssW : cssH;
      const dh = rot % 180 === 0 ? cssH : cssW;
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
      textLayerEl.innerHTML = "";
      textLayerEl.style.width = cssW + "px"; textLayerEl.style.height = cssH + "px";
    } else {
      const page = await pdfDoc.getPage(actualPN);
      const vp = page.getViewport({ scale: zoom * devicePixelRatio, rotation: rot });
      cssW = vp.width / devicePixelRatio; cssH = vp.height / devicePixelRatio;
      pdfCanvas.width = vp.width; pdfCanvas.height = vp.height;
      pdfCanvas.style.width = cssW + "px"; pdfCanvas.style.height = cssH + "px";
      await page.render({ canvasContext: pdfCanvas.getContext("2d"), viewport: vp }).promise;
      await renderTextLayer(page, cssW, cssH, rot);
    }

    fc.setDimensions({ width: cssW, height: cssH });
    const wrapper = fc.wrapperEl;
    wrapper.style.position = "absolute"; wrapper.style.top = "1.5rem";
    wrapper.style.left = "50%"; wrapper.style.transform = "translateX(-50%)"; wrapper.style.zIndex = "4";

    suppressUndo = true; fc.clear();
    if (pageAnnotations[actualPN]) {
      await new Promise(resolve => fc.loadFromJSON(pageAnnotations[actualPN], resolve));
      fc.renderAll();
    }
    suppressUndo = false;

    if (getUndoStack().length === 0) getUndoStack().push(JSON.stringify(fc.toJSON()));
    pageInfo.textContent = currentPage + " / " + activeTotal;
    updateUndoRedoButtons(); updateTextLayerMode();
  }

  async function renderTextLayer(page, cssW, cssH, rot) {
    textLayerEl.innerHTML = "";
    textLayerEl.style.width = cssW + "px"; textLayerEl.style.height = cssH + "px";
    const tc = await page.getTextContent();
    const vp = page.getViewport({ scale: zoom, rotation: rot });
    tc.items.forEach(item => {
      const span = document.createElement("span");
      const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
      const fs = Math.sqrt(tx[0] * tx[0] + tx[1] * tx[1]);
      span.style.left = tx[4] + "px"; span.style.top = (tx[5] - fs) + "px";
      span.style.fontSize = fs + "px"; span.style.fontFamily = item.fontName || "sans-serif";
      if (tx[0] !== 0) { const a = Math.atan2(tx[1], tx[0]); if (Math.abs(a) > 0.01) span.style.transform = "rotate(" + a + "rad)"; }
      span.textContent = item.str;
      textLayerEl.appendChild(span);
    });
  }

  function updateTextLayerMode() {
    if (currentTool === "select" && fc && !fc.getActiveObject()) textLayerEl.classList.add("text-mode");
    else textLayerEl.classList.remove("text-mode");
    updatePresetSaveBtn();
  }

  function savePageAnnotations() {
    if (!fc || getActiveTotalPages() === 0) return;
    const actualPN = getActualPageNum(currentPage);
    // Exclude crop helper objects
    if (cropHelpers.length > 0) {
      suppressUndo = true;
      cropHelpers.forEach(o => fc.remove(o));
      pageAnnotations[actualPN] = JSON.stringify(fc.toJSON());
      cropHelpers.forEach(o => fc.add(o));
      suppressUndo = false;
    } else {
      pageAnnotations[actualPN] = JSON.stringify(fc.toJSON());
    }
  }

  // ── Navigation ────────────────────────────────────────────────────────
  zoomSel.onchange = async () => {
    zoom = parseFloat(zoomSel.value);
    savePageAnnotations(); await renderPage(); scheduleSave();
  };

  // ── Tool switching ────────────────────────────────────────────────────
  function activateTool(toolName) {
    // Cancel any pending crop when switching tools
    if (cropSelection && toolName !== "crop" && toolName !== "hcut" && toolName !== "vcut") cancelCrop();
    currentTool = toolName;
    document.querySelectorAll(".tool-btn[data-tool]").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tool-split").forEach(b => b.classList.remove("active"));
    const sw = document.querySelector(`.tool-split[data-tool="${toolName}"]`);
    if (sw) sw.classList.add("active");
    else { const b = document.querySelector(`.tool-btn[data-tool="${toolName}"]`); if (b) b.classList.add("active"); }
    if (toolName === "shape" && shapesBtn) shapesBtn.classList.add("active");
    applyTool(); updateTextLayerMode();
  }

  document.querySelectorAll(".tool-btn[data-tool]").forEach(btn => {
    if (btn.classList.contains("split-main")) return;
    btn.addEventListener("click", () => activateTool(btn.dataset.tool));
  });
  document.querySelectorAll(".split-main[data-tool]").forEach(btn => {
    btn.addEventListener("click", () => activateTool(btn.dataset.tool));
  });

  function applyTool() {
    if (!fc) return;
    fc.isDrawingMode = false; fc.defaultCursor = "default";
    fc.off("mouse:down", onShapeStart); fc.off("mouse:move", onShapeMove); fc.off("mouse:up", onShapeEnd);
    fc.off("mouse:down", onTextClick); fc.off("mouse:down", onEraserClick);
    fc.off("mouse:down", onCropStart); fc.off("mouse:move", onCropMove); fc.off("mouse:up", onCropEnd);
    fc.off("mouse:up", onTextCalloutEnd);
    fc.off("mouse:down", onMagnifyStart); fc.off("mouse:move", onMagnifyMove); fc.off("mouse:up", onMagnifyEnd);
    fc.selection = true;
    fc.forEachObject(o => { o.selectable = true; o.evented = true; });

    switch (currentTool) {
      case "select": break;
      case "text": fc.defaultCursor = "text"; fc.on("mouse:down", onTextClick); break;
      case "highlight": case "arrow": case "rect":
        fc.defaultCursor = "crosshair";
        fc.on("mouse:down", onShapeStart); fc.on("mouse:move", onShapeMove); fc.on("mouse:up", onShapeEnd); break;
      case "shape":
        fc.defaultCursor = "crosshair";
        fc.on("mouse:down", onShapeStart); fc.on("mouse:move", onShapeMove); fc.on("mouse:up", onShapeEnd); break;
      case "draw":
        fc.isDrawingMode = true;
        fc.freeDrawingBrush.color = colorInput.value;
        fc.freeDrawingBrush.width = parseInt(strokeSel.value); break;
      case "eraser": fc.defaultCursor = "pointer"; fc.on("mouse:down", onEraserClick); break;
      case "textcallout":
        fc.defaultCursor = "crosshair";
        fc.on("mouse:down", onShapeStart); fc.on("mouse:move", onShapeMove); fc.on("mouse:up", onTextCalloutEnd); break;
      case "magnify":
        fc.defaultCursor = "crosshair"; fc.selection = false;
        fc.forEachObject(o => { o.selectable = false; o.evented = false; });
        fc.on("mouse:down", onMagnifyStart); fc.on("mouse:move", onMagnifyMove); fc.on("mouse:up", onMagnifyEnd); break;
      case "crop": case "hcut": case "vcut":
        fc.defaultCursor = "crosshair"; fc.selection = false;
        fc.forEachObject(o => { o.selectable = false; o.evented = false; });
        fc.on("mouse:down", onCropStart); fc.on("mouse:move", onCropMove); fc.on("mouse:up", onCropEnd); break;
    }
    fc.renderAll();
  }

  // ── Text tool ─────────────────────────────────────────────────────────
  function onTextClick(opt) {
    if (currentTool !== "text") return;
    const ptr = fc.getPointer(opt.e);
    const fs = parseInt(fontSizeSel.value);
    const txt = new fabric.Textbox("", {
      left: ptr.x, top: ptr.y - fs * 0.1, fontSize: fs,
      fill: colorInput.value, fontFamily: "sans-serif", editable: true,
      width: 200, splitByGrapheme: false,
    });
    fc.add(txt); fc.setActiveObject(txt); txt.enterEditing(); activateTool("select");
  }

  function hexToRgba(hex, a) {
    return `rgba(${parseInt(hex.slice(1,3),16)},${parseInt(hex.slice(3,5),16)},${parseInt(hex.slice(5,7),16)},${a})`;
  }

  // ── Shape builder ─────────────────────────────────────────────────────
  function buildShape(type, x, y, w, h, sc, sw, extra) {
    const opts = { fill: "transparent", stroke: sc, strokeWidth: sw, selectable: false, evented: false, objectCaching: false };
    switch (type) {
      case "rect":
        return new fabric.Rect({ ...opts, left: x, top: y, width: w, height: h });
      case "roundrect":
        return new fabric.Rect({ ...opts, left: x, top: y, width: w, height: h, rx: Math.min(w, h) * 0.15, ry: Math.min(w, h) * 0.15 });
      case "circle": {
        const r = Math.min(w, h) / 2;
        return new fabric.Circle({ ...opts, left: x + w/2 - r, top: y + h/2 - r, radius: r });
      }
      case "ellipse":
        return new fabric.Ellipse({ ...opts, left: x, top: y, rx: w/2, ry: h/2 });
      case "triangle":
        return new fabric.Polygon([
          { x: w/2, y: 0 }, { x: w, y: h }, { x: 0, y: h }
        ], { ...opts, left: x, top: y });
      case "diamond":
        return new fabric.Polygon([
          { x: w/2, y: 0 }, { x: w, y: h/2 }, { x: w/2, y: h }, { x: 0, y: h/2 }
        ], { ...opts, left: x, top: y });
      case "star": {
        const cx = w/2, cy = h/2, outerR = Math.min(w, h) / 2, innerR = outerR * 0.4;
        const pts = [];
        for (let i = 0; i < 5; i++) {
          const outerAngle = -Math.PI/2 + (2 * Math.PI * i / 5);
          const innerAngle = outerAngle + Math.PI / 5;
          pts.push({ x: cx + outerR * Math.cos(outerAngle), y: cy + outerR * Math.sin(outerAngle) });
          pts.push({ x: cx + innerR * Math.cos(innerAngle), y: cy + innerR * Math.sin(innerAngle) });
        }
        return new fabric.Polygon(pts, { ...opts, left: x, top: y });
      }
      case "checkmark": {
        const s = Math.min(w, h);
        const path = `M ${s*0.12},${s*0.55} L ${s*0.38},${s*0.85} L ${s*0.88},${s*0.18}`;
        return new fabric.Path(path, { ...opts, left: x + (w - s) / 2, top: y + (h - s) / 2, strokeLineCap: "round", strokeLineJoin: "round", strokeWidth: Math.max(sw, 3), lockUniScaling: true });
      }
      case "xmark": {
        const s = Math.min(w, h);
        const pad = s * 0.15;
        const path = `M ${pad},${pad} L ${s-pad},${s-pad} M ${s-pad},${pad} L ${pad},${s-pad}`;
        return new fabric.Path(path, { ...opts, left: x + (w - s) / 2, top: y + (h - s) / 2, strokeLineCap: "round", strokeWidth: Math.max(sw, 3), lockUniScaling: true });
      }
      case "speech": {
        const r = Math.min(w, h) * 0.12;
        // Tail tip in local coords (relative to x,y)
        const tipLX = extra && extra.tailX !== undefined ? extra.tailX - x : w * 0.15;
        const tipLY = extra && extra.tailY !== undefined ? extra.tailY - y : h + 20;
        // Tail base width
        const tailW = Math.max(w * 0.08, 8);
        if (tipLY >= h * 0.5) {
          // Tail exits from bottom
          const baseCenter = Math.max(tailW, Math.min(tipLX, w - tailW));
          const bL = baseCenter - tailW / 2;
          const bR = baseCenter + tailW / 2;
          const path = `M ${r},0 L ${w-r},0 Q ${w},0 ${w},${r} L ${w},${h-r} Q ${w},${h} ${w-r},${h} L ${bR},${h} L ${tipLX},${tipLY} L ${bL},${h} L ${r},${h} Q 0,${h} 0,${h-r} L 0,${r} Q 0,0 ${r},0 Z`;
          return new fabric.Path(path, { ...opts, left: x, top: y });
        } else {
          // Tail exits from top
          const baseCenter = Math.max(tailW, Math.min(tipLX, w - tailW));
          const bL = baseCenter - tailW / 2;
          const bR = baseCenter + tailW / 2;
          const path = `M ${r},0 L ${bL},0 L ${tipLX},${tipLY} L ${bR},0 L ${w-r},0 Q ${w},0 ${w},${r} L ${w},${h-r} Q ${w},${h} ${w-r},${h} L ${r},${h} Q 0,${h} 0,${h-r} L 0,${r} Q 0,0 ${r},0 Z`;
          return new fabric.Path(path, { ...opts, left: x, top: y });
        }
      }
      case "callout": {
        // Arrow tip is at extra.arrowX/Y (the initial click point), box fills the drag area
        const tipX = extra && extra.arrowX !== undefined ? extra.arrowX - x : 0;
        const tipY = extra && extra.arrowY !== undefined ? extra.arrowY - y : h / 2;
        // Box fills the bounding area
        const bw = w, bh = h;
        // Line from nearest box edge to tip
        const bcx = bw / 2, bcy = bh / 2;
        const angle = Math.atan2(tipY - bcy, tipX - bcx);
        // Find line start on box edge
        let startX = bcx, startY = bcy;
        if (Math.abs(Math.cos(angle)) * bh > Math.abs(Math.sin(angle)) * bw) {
          startX = tipX < bcx ? 0 : bw;
          startY = bcy + (startX - bcx) * Math.tan(angle);
        } else {
          startY = tipY < bcy ? 0 : bh;
          startX = bcx + (startY - bcy) / Math.tan(angle);
        }
        startX = Math.max(0, Math.min(bw, startX));
        startY = Math.max(0, Math.min(bh, startY));
        const headLen = 8 + sw * 2;
        const headW = 4 + sw;
        const dxT = tipX - startX, dyT = tipY - startY;
        const dist = Math.sqrt(dxT * dxT + dyT * dyT);
        const parts = [
          new fabric.Rect({ left: 0, top: 0, width: bw, height: bh, rx: 4, ry: 4, ...opts })
        ];
        if (dist > 5) {
          const a = Math.atan2(dyT, dxT);
          parts.push(new fabric.Line([startX, startY, tipX - headLen * 0.5 * Math.cos(a), tipY - headLen * 0.5 * Math.sin(a)], { stroke: sc, strokeWidth: sw }));
          const lx = tipX - headLen * Math.cos(a) - headW * Math.cos(a + Math.PI/2);
          const ly = tipY - headLen * Math.sin(a) - headW * Math.sin(a + Math.PI/2);
          const rx = tipX - headLen * Math.cos(a) - headW * Math.cos(a - Math.PI/2);
          const ry = tipY - headLen * Math.sin(a) - headW * Math.sin(a - Math.PI/2);
          parts.push(new fabric.Polygon([{x: tipX, y: tipY}, {x: lx, y: ly}, {x: rx, y: ry}], { fill: sc, stroke: sc, strokeWidth: 1, strokeLineJoin: "round" }));
        }
        return new fabric.Group(parts, { left: x, top: y, selectable: false, evented: false });
      }
      case "callout-oval": {
        const tipX = extra && extra.arrowX !== undefined ? extra.arrowX - x : 0;
        const tipY = extra && extra.arrowY !== undefined ? extra.arrowY - y : h / 2;
        const erx = w / 2, ery = h / 2;
        const cx = erx, cy = ery;
        const angle = Math.atan2(tipY - cy, tipX - cx);
        // Point on ellipse edge
        const edgeX = cx + erx * Math.cos(angle);
        const edgeY = cy + ery * Math.sin(angle);
        const headLen = 8 + sw * 2;
        const headW = 4 + sw;
        const dxT = tipX - edgeX, dyT = tipY - edgeY;
        const dist = Math.sqrt(dxT * dxT + dyT * dyT);
        const parts = [
          new fabric.Ellipse({ left: 0, top: 0, rx: erx, ry: ery, ...opts })
        ];
        if (dist > 5) {
          const a = Math.atan2(dyT, dxT);
          parts.push(new fabric.Line([edgeX, edgeY, tipX - headLen * 0.5 * Math.cos(a), tipY - headLen * 0.5 * Math.sin(a)], { stroke: sc, strokeWidth: sw }));
          const lx = tipX - headLen * Math.cos(a) - headW * Math.cos(a + Math.PI/2);
          const ly = tipY - headLen * Math.sin(a) - headW * Math.sin(a + Math.PI/2);
          const rxi = tipX - headLen * Math.cos(a) - headW * Math.cos(a - Math.PI/2);
          const ryi = tipY - headLen * Math.sin(a) - headW * Math.sin(a - Math.PI/2);
          parts.push(new fabric.Polygon([{x: tipX, y: tipY}, {x: lx, y: ly}, {x: rxi, y: ryi}], { fill: sc, stroke: sc, strokeWidth: 1, strokeLineJoin: "round" }));
        }
        return new fabric.Group(parts, { left: x, top: y, selectable: false, evented: false });
      }
      case "line":
        return new fabric.Line([x, y, x + w, y + h], { stroke: sc, strokeWidth: sw, selectable: false, evented: false });
      case "dashed-line":
        return new fabric.Line([x, y, x + w, y + h], { stroke: sc, strokeWidth: sw, strokeDashArray: [8, 4], selectable: false, evented: false });
      case "bracket": {
        const path = `M ${w*0.7},0 Q 0,0 0,${h*0.5} Q 0,${h} ${w*0.7},${h}`;
        return new fabric.Path(path, { ...opts, left: x, top: y });
      }
      case "heart": {
        const path = `M ${w*0.5},${h*0.3} C ${w*0.5},${h*0.15} ${w*0.25},0 ${w*0.05},${h*0.15} C ${-w*0.1},${h*0.3} ${w*0.05},${h*0.55} ${w*0.5},${h*0.9} C ${w*0.95},${h*0.55} ${w*1.1},${h*0.3} ${w*0.95},${h*0.15} C ${w*0.75},0 ${w*0.5},${h*0.15} ${w*0.5},${h*0.3} Z`;
        return new fabric.Path(path, { ...opts, left: x, top: y });
      }
      default:
        return new fabric.Rect({ ...opts, left: x, top: y, width: w, height: h });
    }
  }

  // ── Shape tools ───────────────────────────────────────────────────────
  function onShapeStart(opt) {
    if (opt.target) return;
    const ptr = fc.getPointer(opt.e);
    drawOrigin = { x: ptr.x, y: ptr.y };
    if (currentTool === "highlight") {
      tempShape = new fabric.Rect({ left: ptr.x, top: ptr.y, width: 0, height: 0,
        fill: hexToRgba(toolColors.highlight, 0.25), stroke: "transparent", strokeWidth: 0 });
    } else if (currentTool === "rect") {
      tempShape = new fabric.Rect({ left: ptr.x, top: ptr.y, width: 0, height: 0,
        fill: "transparent", stroke: toolColors.rect, strokeWidth: parseInt(strokeSel.value) });
    } else if (currentTool === "arrow") {
      tempShape = new fabric.Line([ptr.x, ptr.y, ptr.x, ptr.y], {
        stroke: toolColors.arrow, strokeWidth: parseInt(strokeSel.value) });
    } else if (currentTool === "textcallout") {
      tempShape = new fabric.Rect({ left: ptr.x, top: ptr.y, width: 0, height: 0,
        fill: "rgba(255,255,255,0.3)", stroke: colorInput.value, strokeWidth: 1, strokeDashArray: [4, 4], objectCaching: false });
    } else if (currentTool === "shape") {
      // Save current panel settings as defaults before drawing
      if (prePropMode) saveCurrentAsShapeDefault();
      prePropMode = false;
      const d = getShapeDefault(selectedShapeType);
      const sw = d.strokeWidth || 2;
      const sc = d.stroke || "#000000";
      // Lines are special - they use x1/y1/x2/y2
      if (selectedShapeType === "line" || selectedShapeType === "dashed-line") {
        const dashVal = d.dash ? d.dash.split(",").map(Number) : (selectedShapeType === "dashed-line" ? [8, 4] : null);
        tempShape = new fabric.Line([ptr.x, ptr.y, ptr.x, ptr.y], {
          stroke: sc, strokeWidth: sw, opacity: d.opacity || 1,
          strokeDashArray: dashVal, objectCaching: false
        });
      } else {
        // All other shapes use the buildShape helper
        tempShape = buildShape(selectedShapeType, ptr.x, ptr.y, 1, 1, sc, sw, {
          tailX: ptr.x, tailY: ptr.y + 1,
          arrowX: ptr.x + 1, arrowY: ptr.y
        });
      }
    }
    if (tempShape) {
      // Apply shape defaults (fill, opacity, dash)
      if (currentTool === "shape") {
        const sd = getShapeDefault(selectedShapeType);
        if (sd.fill && sd.fill !== "transparent") {
          tempShape.set("fill", sd.fill);
          if (tempShape._objects) tempShape._objects.forEach(o => o.set("fill", sd.fill));
        }
        if (sd.opacity !== undefined && sd.opacity < 1) tempShape.set("opacity", sd.opacity);
        if (sd.dash) {
          const dashArr = sd.dash.split(",").map(Number);
          tempShape.set("strokeDashArray", dashArr);
          if (tempShape._objects) tempShape._objects.forEach(o => o.set("strokeDashArray", dashArr));
        }
      }
      fc.add(tempShape);
    }
  }
  function onShapeMove(opt) {
    if (!drawOrigin || !tempShape) return;
    const ptr = fc.getPointer(opt.e);
    if (currentTool === "highlight" || currentTool === "rect" || currentTool === "textcallout") {
      tempShape.set({ left: Math.min(drawOrigin.x, ptr.x), top: Math.min(drawOrigin.y, ptr.y),
        width: Math.abs(ptr.x - drawOrigin.x), height: Math.abs(ptr.y - drawOrigin.y) });
    } else if (currentTool === "arrow") {
      tempShape.set({ x2: ptr.x, y2: ptr.y });
    } else if (currentTool === "shape") {
      if (selectedShapeType === "line" || selectedShapeType === "dashed-line") {
        tempShape.set({ x2: ptr.x, y2: ptr.y });
      } else {
        // Remove old temp shape and rebuild
        fc.remove(tempShape);
        const x = Math.min(drawOrigin.x, ptr.x);
        const y = Math.min(drawOrigin.y, ptr.y);
        const w = Math.max(Math.abs(ptr.x - drawOrigin.x), 2);
        const h = Math.max(Math.abs(ptr.y - drawOrigin.y), 2);
        const sd = getShapeDefault(selectedShapeType);
        const sw = sd.strokeWidth || 2;
        const sc = sd.stroke || "#000000";

        // For speech bubbles, the tail tip stays at drawOrigin (where user clicked), box expands toward drag
        // For callouts, the arrow tip stays at drawOrigin (where user clicked), box expands toward drag
        let extra = {};
        if (selectedShapeType === "speech") {
          extra.tailX = drawOrigin.x;
          extra.tailY = drawOrigin.y;
        } else if (selectedShapeType === "callout" || selectedShapeType === "callout-oval") {
          extra.arrowX = drawOrigin.x;
          extra.arrowY = drawOrigin.y;
        }

        tempShape = buildShape(selectedShapeType, x, y, w, h, sc, sw, extra);
        // Apply defaults
        if (sd.fill && sd.fill !== "transparent") {
          tempShape.set("fill", sd.fill);
          if (tempShape._objects) tempShape._objects.forEach(o => o.set("fill", sd.fill));
        }
        if (sd.opacity !== undefined && sd.opacity < 1) tempShape.set("opacity", sd.opacity);
        if (sd.dash) {
          const dashArr = sd.dash.split(",").map(Number);
          tempShape.set("strokeDashArray", dashArr);
          if (tempShape._objects) tempShape._objects.forEach(o => o.set("strokeDashArray", dashArr));
        }
        fc.add(tempShape);
      }
    }
    fc.renderAll();
  }
  function onShapeEnd(opt) {
    if (!drawOrigin || !tempShape) return;
    // Snap-to-text for highlight: if click (no drag) while highlighting, auto-highlight text under cursor
    if (currentTool === "highlight" && tempShape) {
      const w = tempShape.width || 0, h = tempShape.height || 0;
      if (w < 5 && h < 5) {
        fc.remove(tempShape);
        // Find text span under click
        const ptr = fc.getPointer(opt.e);
        const spans = textLayerEl.querySelectorAll("span");
        let bestSpan = null, bestDist = Infinity;
        spans.forEach(span => {
          const rect = span.getBoundingClientRect();
          const layerRect = textLayerEl.getBoundingClientRect();
          const sl = rect.left - layerRect.left, st = rect.top - layerRect.top;
          const sr = sl + rect.width, sb = st + rect.height;
          const cx = (sl + sr) / 2, cy = (st + sb) / 2;
          const dist = Math.abs(ptr.x / zoom - cx) + Math.abs(ptr.y / zoom - cy);
          if (dist < bestDist && ptr.x / zoom >= sl - 5 && ptr.x / zoom <= sr + 5 && ptr.y / zoom >= st - 10 && ptr.y / zoom <= sb + 10) {
            bestDist = dist; bestSpan = span;
          }
        });
        if (bestSpan) {
          const rect = bestSpan.getBoundingClientRect();
          const layerRect = textLayerEl.getBoundingClientRect();
          const hl = new fabric.Rect({
            left: (rect.left - layerRect.left) * zoom - 2,
            top: (rect.top - layerRect.top) * zoom - 1,
            width: rect.width * zoom + 4,
            height: rect.height * zoom + 2,
            fill: hexToRgba(toolColors.highlight, 0.25),
            stroke: "transparent", strokeWidth: 0,
            objectCaching: false
          });
          fc.add(hl); fc.renderAll();
        }
        tempShape = null; drawOrigin = null;
        return;
      }
    }
    if (currentTool === "arrow") {
      const ptr = fc.getPointer(opt.e);
      const dx = ptr.x - drawOrigin.x, dy = ptr.y - drawOrigin.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 3) { fc.remove(tempShape); tempShape = null; drawOrigin = null; return; }
      const angle = Math.atan2(dy, dx);
      const sw = parseInt(strokeSel.value);
      const color = toolColors.arrow;

      // Sleek arrowhead — proportional to stroke width
      const headLen = 8 + sw * 3;
      const headW = 4 + sw * 1.5;
      const tipX = ptr.x, tipY = ptr.y;
      const baseX = tipX - headLen * Math.cos(angle);
      const baseY = tipY - headLen * Math.sin(angle);
      const leftX = baseX - headW * Math.cos(angle + Math.PI/2);
      const leftY = baseY - headW * Math.sin(angle + Math.PI/2);
      const rightX = baseX - headW * Math.cos(angle - Math.PI/2);
      const rightY = baseY - headW * Math.sin(angle - Math.PI/2);

      // Shorten the line so it doesn't poke through the arrowhead
      const shortenX = (headLen * 0.5) * Math.cos(angle);
      const shortenY = (headLen * 0.5) * Math.sin(angle);
      fc.remove(tempShape);
      const line = new fabric.Line([drawOrigin.x, drawOrigin.y, ptr.x - shortenX, ptr.y - shortenY], {
        stroke: color, strokeWidth: sw, strokeLineCap: "round"
      });

      // Arrowhead as a filled polygon (sleek triangular shape)
      const head = new fabric.Polygon([
        { x: tipX, y: tipY },
        { x: leftX, y: leftY },
        { x: rightX, y: rightY }
      ], {
        fill: color, stroke: color, strokeWidth: 1,
        strokeLineJoin: "round"
      });

      const grp = new fabric.Group([line, head]);
      fc.add(grp);
      fc.setActiveObject(grp);
    }
    // Finalize shape — make it selectable
    if (currentTool === "shape" && tempShape) {
      // For lines, check length instead of bounding rect
      if (selectedShapeType === "line" || selectedShapeType === "dashed-line") {
        const dx = (tempShape.x2 || 0) - (tempShape.x1 || 0);
        const dy = (tempShape.y2 || 0) - (tempShape.y1 || 0);
        if (Math.sqrt(dx*dx + dy*dy) < 5) {
          fc.remove(tempShape);
        } else {
          tempShape.set({ selectable: true, evented: true });
          tempShape.setCoords();
          fc.setActiveObject(tempShape);
        }
      } else {
        const bounds = tempShape.getBoundingRect ? tempShape.getBoundingRect() : null;
        if (bounds && bounds.width < 5 && bounds.height < 5) {
          fc.remove(tempShape);
        } else {
          tempShape.set({ selectable: true, evented: true });
          if (tempShape._objects) tempShape._objects.forEach(o => { o.selectable = true; o.evented = true; });
          tempShape.setCoords();
          fc.setActiveObject(tempShape);
        }
      }
    }
    tempShape = null; drawOrigin = null; fc.renderAll();
  }

  // ── Text Callout handler ─────────────────────────────────────────────
  function onTextCalloutEnd(opt) {
    if (!drawOrigin || !tempShape) return;
    const ptr = fc.getPointer(opt.e);
    const dx = ptr.x - drawOrigin.x, dy = ptr.y - drawOrigin.y;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) { fc.remove(tempShape); tempShape = null; drawOrigin = null; return; }

    fc.remove(tempShape);

    const sc = colorInput.value;
    const sw = parseInt(strokeSel.value);

    // Build the callout shape using buildShape — arrow tip at drawOrigin, box expands toward ptr
    const x = Math.min(drawOrigin.x, ptr.x);
    const y = Math.min(drawOrigin.y, ptr.y);
    const w = Math.max(Math.abs(dx), 80);
    const h = Math.max(Math.abs(dy), 40);

    const callout = buildShape("callout", x, y, w, h, sc, sw, {
      arrowX: drawOrigin.x, arrowY: drawOrigin.y
    });
    callout.set({ selectable: true, evented: true, objectCaching: false, fill: "#ffffff" });
    if (callout._objects) {
      // Set fill on the rect part (first child) to white
      callout._objects.forEach(o => {
        o.set({ selectable: true, evented: true });
        if (o.type === "rect") o.set({ fill: "#ffffff" });
      });
    }
    fc.add(callout);

    // Place editable textbox inside the box area
    // The box occupies the bounding area, arrow points to drawOrigin
    const boxX = x + 4;
    const boxY = y + 4;
    const boxW = w - 8;

    const txt = new fabric.Textbox("", {
      left: boxX, top: boxY,
      width: Math.max(boxW, 60), fontSize: parseInt(fontSizeSel.value),
      fill: "#000000", fontFamily: "sans-serif", editable: true,
      splitByGrapheme: false
    });
    fc.add(txt);
    fc.setActiveObject(txt);
    txt.enterEditing();

    tempShape = null; drawOrigin = null; fc.renderAll();
    activateTool("select");
  }

  // ── Magnify callout ─────────────────────────────────────────────────
  let magnifyOrigin = null, magnifyRect = null;
  function onMagnifyStart(opt) {
    const ptr = fc.getPointer(opt.e);
    magnifyOrigin = { x: ptr.x, y: ptr.y };
    magnifyRect = new fabric.Rect({ left: ptr.x, top: ptr.y, width: 0, height: 0,
      fill: "rgba(74,158,255,0.1)", stroke: "#4a9eff", strokeWidth: 1, strokeDashArray: [4, 3],
      selectable: false, evented: false });
    fc.add(magnifyRect);
  }
  function onMagnifyMove(opt) {
    if (!magnifyOrigin || !magnifyRect) return;
    const ptr = fc.getPointer(opt.e);
    magnifyRect.set({ left: Math.min(magnifyOrigin.x, ptr.x), top: Math.min(magnifyOrigin.y, ptr.y),
      width: Math.abs(ptr.x - magnifyOrigin.x), height: Math.abs(ptr.y - magnifyOrigin.y) });
    fc.renderAll();
  }
  function onMagnifyEnd(opt) {
    if (!magnifyOrigin || !magnifyRect) return;
    const ptr = fc.getPointer(opt.e);
    const sx = Math.min(magnifyOrigin.x, ptr.x), sy = Math.min(magnifyOrigin.y, ptr.y);
    const sw = Math.abs(ptr.x - magnifyOrigin.x), sh = Math.abs(ptr.y - magnifyOrigin.y);
    fc.remove(magnifyRect);
    magnifyRect = null;
    if (sw < 10 || sh < 10) { magnifyOrigin = null; return; }

    // Capture that region from the PDF canvas
    const scale = 2.5;
    const srcCanvas = pdfCanvas;
    const dpr = window.devicePixelRatio || 1;
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = sw * scale * dpr; cropCanvas.height = sh * scale * dpr;
    const ctx = cropCanvas.getContext("2d");
    ctx.drawImage(srcCanvas, sx * dpr / zoom, sy * dpr / zoom, sw * dpr / zoom, sh * dpr / zoom,
      0, 0, cropCanvas.width, cropCanvas.height);

    const dataURL = cropCanvas.toDataURL("image/png");

    // Place magnified image to the right of the selection
    const magX = sx + sw + 30;
    const magY = Math.max(sy - sh * scale * 0.3, 10);

    fabric.Image.fromURL(dataURL, img => {
      img.set({
        left: magX, top: magY,
        scaleX: 1 / dpr, scaleY: 1 / dpr,
        stroke: "#4a9eff", strokeWidth: 3,
        objectCaching: false
      });
      // Leader line from source center to magnified image
      const line = new fabric.Line([sx + sw/2, sy + sh/2, magX, magY + img.getScaledHeight()/2], {
        stroke: "#4a9eff", strokeWidth: 1.5, strokeDashArray: [6, 3]
      });
      // Small rect around source area
      const sourceRect = new fabric.Rect({
        left: sx, top: sy, width: sw, height: sh,
        fill: "transparent", stroke: "#4a9eff", strokeWidth: 2,
        objectCaching: false
      });
      fc.add(sourceRect); fc.add(line); fc.add(img);
      const grp = new fabric.Group([sourceRect, line, img]);
      fc.remove(sourceRect); fc.remove(line); fc.remove(img);
      fc.add(grp);
      fc.setActiveObject(grp);
      fc.renderAll();
      activateTool("select");
    });

    magnifyOrigin = null;
  }

  // ── Stamps ──────────────────────────────────────────────────────────
  let stamps = [];
  function loadStamps() { try { const r = localStorage.getItem("pdf-stamps"); if (r) stamps = JSON.parse(r); } catch(e) { stamps = []; } renderStampList(); }
  function saveStamps() { localStorage.setItem("pdf-stamps", JSON.stringify(stamps)); }

  const stampBtn = document.getElementById("stampBtn");
  const stampMenu = document.getElementById("stampMenu");
  const stampText = document.getElementById("stampText");
  const stampColorPick = document.getElementById("stampColor");
  const stampAddBtn = document.getElementById("stampAddBtn");
  const stampList = document.getElementById("stampList");

  if (stampBtn) stampBtn.addEventListener("click", e => {
    e.stopPropagation();
    stampMenu.classList.toggle("open");
  });
  document.addEventListener("click", () => { if (stampMenu) stampMenu.classList.remove("open"); });
  if (stampMenu) stampMenu.addEventListener("click", e => e.stopPropagation());

  if (stampAddBtn) stampAddBtn.addEventListener("click", () => {
    const text = stampText.value.trim();
    if (!text) return;
    stamps.push({ text, color: stampColorPick.value });
    saveStamps(); renderStampList();
    stampText.value = "";
  });

  function renderStampList() {
    if (!stampList) return;
    stampList.innerHTML = "";
    stamps.forEach((s, i) => {
      const row = document.createElement("div");
      row.className = "stamp-item";
      const txt = document.createElement("span");
      txt.className = "stamp-item-text";
      txt.textContent = s.text;
      txt.style.color = s.color;
      const del = document.createElement("span");
      del.className = "stamp-item-del";
      del.innerHTML = "&times;";
      del.onclick = e => { e.stopPropagation(); stamps.splice(i, 1); saveStamps(); renderStampList(); };
      row.appendChild(txt); row.appendChild(del);
      row.onclick = () => { placeStamp(s); stampMenu.classList.remove("open"); };
      stampList.appendChild(row);
    });
  }

  function placeStamp(s) {
    if (!fc) return;
    const cx = fc.getWidth() / 2, cy = fc.getHeight() / 2;
    const border = new fabric.Rect({
      left: 0, top: 0, width: 10, height: 10,
      fill: "transparent", stroke: s.color, strokeWidth: 3,
      rx: 4, ry: 4, objectCaching: false
    });
    const label = new fabric.Text(s.text.toUpperCase(), {
      left: 10, top: 5, fontSize: 22, fontFamily: "sans-serif",
      fill: s.color, fontWeight: "bold",
    });
    // Size border to fit text
    const tw = label.width + 20, th = label.height + 10;
    border.set({ width: tw, height: th });
    label.set({ left: 10, top: 5 });
    const grp = new fabric.Group([border, label], { left: cx - tw/2, top: cy - th/2, objectCaching: false });
    fc.add(grp);
    fc.setActiveObject(grp);
    fc.renderAll();
  }

  loadStamps();

  // ── Copy page to clipboard ──────────────────────────────────────────
  const copyPageBtn = document.getElementById("pdfCopyPage");
  if (copyPageBtn) copyPageBtn.onclick = async () => {
    if (!pdfDoc || !fc) return;
    savePageAnnotations();
    const actualPN = getActualPageNum(currentPage);
    const rot = pageRotations[actualPN] || 0;
    const mod = modifiedPages[actualPN];
    const renderScale = 2;
    let offCanvas, cssW, cssH;

    if (mod) {
      const img = new Image(); img.src = mod.dataURL;
      await new Promise(r => { img.onload = r; });
      let nw = mod.naturalWidth, nh = mod.naturalHeight;
      if (rot === 90 || rot === 270) { const t = nw; nw = nh; nh = t; }
      cssW = nw; cssH = nh;
      offCanvas = document.createElement("canvas");
      offCanvas.width = nw * renderScale; offCanvas.height = nh * renderScale;
      const ctx = offCanvas.getContext("2d");
      ctx.save(); ctx.translate(offCanvas.width / 2, offCanvas.height / 2);
      ctx.rotate(rot * Math.PI / 180);
      const dw = rot % 180 === 0 ? offCanvas.width : offCanvas.height;
      const dh = rot % 180 === 0 ? offCanvas.height : offCanvas.width;
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh); ctx.restore();
    } else {
      const page = await pdfDoc.getPage(actualPN);
      const vp = page.getViewport({ scale: renderScale, rotation: rot });
      cssW = vp.width / renderScale; cssH = vp.height / renderScale;
      offCanvas = document.createElement("canvas");
      offCanvas.width = vp.width; offCanvas.height = vp.height;
      await page.render({ canvasContext: offCanvas.getContext("2d"), viewport: vp }).promise;
    }

    if (pageAnnotations[actualPN]) {
      const tempFc = new fabric.StaticCanvas(null, { width: cssW, height: cssH });
      await new Promise(resolve => tempFc.loadFromJSON(pageAnnotations[actualPN], resolve));
      tempFc.renderAll();
      offCanvas.getContext("2d").drawImage(tempFc.getElement(), 0, 0, cssW, cssH, 0, 0, offCanvas.width, offCanvas.height);
      tempFc.dispose();
    }

    try {
      const blob = await new Promise(resolve => offCanvas.toBlob(resolve, "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      copyPageBtn.style.color = "#50fa7b";
      copyPageBtn.title = "Copied!";
      setTimeout(() => { copyPageBtn.style.color = ""; copyPageBtn.title = "Copy page to clipboard"; }, 1500);
    } catch (e) {
      console.error("Clipboard copy failed:", e);
      copyPageBtn.style.color = "#ff5555";
      setTimeout(() => { copyPageBtn.style.color = ""; }, 1500);
    }
  };

  // ── Eraser ────────────────────────────────────────────────────────────
  function onEraserClick(opt) { if (opt.target) { fc.remove(opt.target); fc.renderAll(); } }

  // ── Crop / Cut tools ──────────────────────────────────────────────────
  function removeCropOverlays() {
    suppressUndo = true;
    cropHelpers.forEach(o => fc.remove(o));
    cropHelpers = [];
    suppressUndo = false;
    fc.renderAll();
  }

  function cancelCrop() {
    removeCropOverlays(); cropSelection = null;
    cropActionsEl.style.display = "none";
  }

  function addCropHelper(obj) {
    obj.selectable = false; obj.evented = false;
    suppressUndo = true; fc.add(obj); suppressUndo = false;
    cropHelpers.push(obj);
  }

  function onCropStart(opt) {
    if (opt.target && !cropHelpers.includes(opt.target)) return;
    removeCropOverlays();
    const ptr = fc.getPointer(opt.e);
    if (currentTool === "hcut") cropSelection = { x1: 0, y1: ptr.y, x2: fc.getWidth(), y2: ptr.y };
    else if (currentTool === "vcut") cropSelection = { x1: ptr.x, y1: 0, x2: ptr.x, y2: fc.getHeight() };
    else cropSelection = { x1: ptr.x, y1: ptr.y, x2: ptr.x, y2: ptr.y };
    cropActionsEl.style.display = "none";
  }

  function onCropMove(opt) {
    if (!cropSelection) return;
    removeCropOverlays();
    const ptr = fc.getPointer(opt.e);
    if (currentTool === "hcut") cropSelection.y2 = ptr.y;
    else if (currentTool === "vcut") cropSelection.x2 = ptr.x;
    else { cropSelection.x2 = ptr.x; cropSelection.y2 = ptr.y; }

    const x1 = Math.min(cropSelection.x1, cropSelection.x2);
    const y1 = Math.min(cropSelection.y1, cropSelection.y2);
    const x2 = Math.max(cropSelection.x1, cropSelection.x2);
    const y2 = Math.max(cropSelection.y1, cropSelection.y2);
    const w = fc.getWidth(), h = fc.getHeight();

    if (currentTool === "crop") {
      const dim = "rgba(0,0,0,0.45)";
      [[0,0,w,y1],[0,y2,w,h-y2],[0,y1,x1,y2-y1],[x2,y1,w-x2,y2-y1]].forEach(([l,t,ww,hh]) => {
        if (ww > 0 && hh > 0) addCropHelper(new fabric.Rect({ left:l, top:t, width:ww, height:hh, fill:dim }));
      });
      addCropHelper(new fabric.Rect({ left: x1, top: y1, width: x2-x1, height: y2-y1,
        fill: "transparent", stroke: "#4a9eff", strokeWidth: 2, strokeDashArray: [6,4] }));
    } else if (currentTool === "hcut") {
      addCropHelper(new fabric.Rect({ left: 0, top: y1, width: w, height: y2-y1,
        fill: "rgba(255,50,50,0.25)", stroke: "#ff3333", strokeWidth: 1, strokeDashArray: [4,3] }));
    } else if (currentTool === "vcut") {
      addCropHelper(new fabric.Rect({ left: x1, top: 0, width: x2-x1, height: h,
        fill: "rgba(255,50,50,0.25)", stroke: "#ff3333", strokeWidth: 1, strokeDashArray: [4,3] }));
    }
    fc.renderAll();
  }

  async function onCropEnd() {
    if (!cropSelection) return;
    const x1 = Math.min(cropSelection.x1, cropSelection.x2);
    const y1 = Math.min(cropSelection.y1, cropSelection.y2);
    const x2 = Math.max(cropSelection.x1, cropSelection.x2);
    const y2 = Math.max(cropSelection.y1, cropSelection.y2);
    if (x2 - x1 > 5 && y2 - y1 > 5) {
      await applyCropOperation();
    } else {
      cancelCrop();
    }
  }

  async function applyCropOperation() {
    savePageSnapshot();
    const actualPN = getActualPageNum(currentPage);
    const x1 = Math.min(cropSelection.x1, cropSelection.x2);
    const y1 = Math.min(cropSelection.y1, cropSelection.y2);
    const x2 = Math.max(cropSelection.x1, cropSelection.x2);
    const y2 = Math.max(cropSelection.y1, cropSelection.y2);

    // Render current page to offscreen canvas at 2x
    const renderScale = 2;
    const rot = pageRotations[actualPN] || 0;
    const mod = modifiedPages[actualPN];
    let srcCanvas, srcCssW, srcCssH;

    if (mod) {
      const img = new Image(); img.src = mod.dataURL;
      await new Promise(r => { img.onload = r; });
      let nw = mod.naturalWidth, nh = mod.naturalHeight;
      if (rot === 90 || rot === 270) { const t = nw; nw = nh; nh = t; }
      srcCssW = nw; srcCssH = nh;
      srcCanvas = document.createElement("canvas");
      srcCanvas.width = nw * renderScale; srcCanvas.height = nh * renderScale;
      const ctx = srcCanvas.getContext("2d");
      ctx.save(); ctx.translate(srcCanvas.width / 2, srcCanvas.height / 2);
      ctx.rotate(rot * Math.PI / 180);
      const dw = rot % 180 === 0 ? srcCanvas.width : srcCanvas.height;
      const dh = rot % 180 === 0 ? srcCanvas.height : srcCanvas.width;
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    } else {
      const page = await pdfDoc.getPage(actualPN);
      const vp = page.getViewport({ scale: renderScale, rotation: rot });
      srcCssW = vp.width / renderScale; srcCssH = vp.height / renderScale;
      srcCanvas = document.createElement("canvas");
      srcCanvas.width = vp.width; srcCanvas.height = vp.height;
      await page.render({ canvasContext: srcCanvas.getContext("2d"), viewport: vp }).promise;
    }

    // Bake annotations (excluding crop helpers)
    savePageAnnotations();
    if (pageAnnotations[actualPN]) {
      const tempFc = new fabric.StaticCanvas(null, { width: srcCssW, height: srcCssH });
      await new Promise(resolve => tempFc.loadFromJSON(pageAnnotations[actualPN], resolve));
      tempFc.renderAll();
      srcCanvas.getContext("2d").drawImage(tempFc.getElement(), 0, 0, srcCssW, srcCssH, 0, 0, srcCanvas.width, srcCanvas.height);
      tempFc.dispose();
    }

    // Map fabric coords (zoomed CSS) to source canvas
    const sx = srcCanvas.width / (srcCssW * zoom);
    const sy = srcCanvas.height / (srcCssH * zoom);

    let result;
    let natW, natH;

    if (currentTool === "crop") {
      const cx = x1 * sx, cy = y1 * sy, cw = (x2 - x1) * sx, ch = (y2 - y1) * sy;
      result = document.createElement("canvas");
      result.width = Math.round(cw); result.height = Math.round(ch);
      result.getContext("2d").drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, result.width, result.height);
      natW = (x2 - x1) / zoom; natH = (y2 - y1) / zoom;
    } else if (currentTool === "hcut") {
      const cy1 = y1 * sy, cy2 = y2 * sy;
      result = document.createElement("canvas");
      result.width = srcCanvas.width; result.height = Math.round(srcCanvas.height - (cy2 - cy1));
      const ctx = result.getContext("2d");
      ctx.drawImage(srcCanvas, 0, 0, srcCanvas.width, cy1, 0, 0, srcCanvas.width, Math.round(cy1));
      ctx.drawImage(srcCanvas, 0, cy2, srcCanvas.width, srcCanvas.height - cy2, 0, Math.round(cy1), srcCanvas.width, srcCanvas.height - cy2);
      natW = srcCssW; natH = srcCssH - (y2 - y1) / zoom;
    } else if (currentTool === "vcut") {
      const cx1 = x1 * sx, cx2 = x2 * sx;
      result = document.createElement("canvas");
      result.width = Math.round(srcCanvas.width - (cx2 - cx1)); result.height = srcCanvas.height;
      const ctx = result.getContext("2d");
      ctx.drawImage(srcCanvas, 0, 0, cx1, srcCanvas.height, 0, 0, Math.round(cx1), srcCanvas.height);
      ctx.drawImage(srcCanvas, cx2, 0, srcCanvas.width - cx2, srcCanvas.height, Math.round(cx1), 0, srcCanvas.width - cx2, srcCanvas.height);
      natW = srcCssW - (x2 - x1) / zoom; natH = srcCssH;
    }

    modifiedPages[actualPN] = { dataURL: result.toDataURL("image/jpeg", 0.95), naturalWidth: natW, naturalHeight: natH };
    pageRotations[actualPN] = 0; // rotation is now baked in
    delete pageAnnotations[actualPN]; undoStacks[actualPN] = []; redoStacks[actualPN] = [];

    cancelCrop();
    await renderPage(); await renderThumbnails(); scheduleSave();
    updateUndoRedoButtons();
  }

  // ── Page-level undo/redo (for crop/cut/rotate operations) ───────────
  function getPageUndoStack() {
    const k = getActualPageNum(currentPage);
    if (!pageUndoStacks[k]) pageUndoStacks[k] = [];
    return pageUndoStacks[k];
  }
  function getPageRedoStack() {
    const k = getActualPageNum(currentPage);
    if (!pageRedoStacks[k]) pageRedoStacks[k] = [];
    return pageRedoStacks[k];
  }

  function savePageSnapshot() {
    const actualPN = getActualPageNum(currentPage);
    const snapshot = {
      mod: modifiedPages[actualPN] ? JSON.parse(JSON.stringify(modifiedPages[actualPN])) : null,
      annot: pageAnnotations[actualPN] || null,
      rot: pageRotations[actualPN] || 0,
      fabricState: fc ? JSON.stringify(fc.toJSON()) : null
    };
    getPageUndoStack().push(snapshot);
    if (getPageUndoStack().length > 20) getPageUndoStack().shift();
    getPageRedoStack().length = 0; // clear redo on new action
  }

  async function undoPageOperation() {
    const stack = getPageUndoStack();
    if (stack.length === 0) return false;
    const actualPN = getActualPageNum(currentPage);

    // Save current state to redo stack
    const currentSnapshot = {
      mod: modifiedPages[actualPN] ? JSON.parse(JSON.stringify(modifiedPages[actualPN])) : null,
      annot: pageAnnotations[actualPN] || null,
      rot: pageRotations[actualPN] || 0,
      fabricState: fc ? JSON.stringify(fc.toJSON()) : null
    };
    getPageRedoStack().push(currentSnapshot);

    // Restore previous state
    const snapshot = stack.pop();
    if (snapshot.mod) modifiedPages[actualPN] = snapshot.mod;
    else delete modifiedPages[actualPN];
    if (snapshot.annot) pageAnnotations[actualPN] = snapshot.annot;
    else delete pageAnnotations[actualPN];
    pageRotations[actualPN] = snapshot.rot;

    // Re-initialize fabric undo stacks for this page
    if (snapshot.fabricState) {
      undoStacks[actualPN] = [snapshot.fabricState];
      redoStacks[actualPN] = [];
    }

    await renderPage(); await renderThumbnails(); scheduleSave();
    updateUndoRedoButtons();
    return true;
  }

  async function redoPageOperation() {
    const stack = getPageRedoStack();
    if (stack.length === 0) return false;
    const actualPN = getActualPageNum(currentPage);

    // Save current state to undo stack
    const currentSnapshot = {
      mod: modifiedPages[actualPN] ? JSON.parse(JSON.stringify(modifiedPages[actualPN])) : null,
      annot: pageAnnotations[actualPN] || null,
      rot: pageRotations[actualPN] || 0,
      fabricState: fc ? JSON.stringify(fc.toJSON()) : null
    };
    getPageUndoStack().push(currentSnapshot);

    // Restore redo state
    const snapshot = stack.pop();
    if (snapshot.mod) modifiedPages[actualPN] = snapshot.mod;
    else delete modifiedPages[actualPN];
    if (snapshot.annot) pageAnnotations[actualPN] = snapshot.annot;
    else delete pageAnnotations[actualPN];
    pageRotations[actualPN] = snapshot.rot;

    if (snapshot.fabricState) {
      undoStacks[actualPN] = [snapshot.fabricState];
      redoStacks[actualPN] = [];
    }

    await renderPage(); await renderThumbnails(); scheduleSave();
    updateUndoRedoButtons();
    return true;
  }

  // ── Undo / Redo ───────────────────────────────────────────────────────
  function saveUndo() {
    const state = JSON.stringify(fc.toJSON());
    const stack = getUndoStack();
    if (stack.length > 0 && stack[stack.length - 1] === state) return;
    stack.push(state); if (stack.length > 80) stack.shift();
    getRedoStack().length = 0; updateUndoRedoButtons();
  }
  function updateUndoRedoButtons() {
    undoBtn.disabled = getUndoStack().length <= 1 && getPageUndoStack().length === 0;
    redoBtn.disabled = getRedoStack().length === 0 && getPageRedoStack().length === 0;
  }

  undoBtn.onclick = async () => {
    const s = getUndoStack();
    if (s.length > 1) {
      // Regular fabric undo
      getRedoStack().push(s.pop()); restoreState(s[s.length - 1]);
    } else {
      // Try page-level undo (crop/cut/rotate)
      await undoPageOperation();
    }
  };
  redoBtn.onclick = async () => {
    const r = getRedoStack();
    if (r.length > 0) {
      // Regular fabric redo
      const st = r.pop(); getUndoStack().push(st); restoreState(st);
    } else {
      // Try page-level redo
      await redoPageOperation();
    }
  };
  function restoreState(json) {
    suppressUndo = true;
    fc.loadFromJSON(json, () => { fc.renderAll(); applyTool(); suppressUndo = false; updateUndoRedoButtons(); });
  }
  clearBtn.onclick = () => { if (!fc) return; fc.clear(); fc.renderAll(); saveUndo(); };

  // ── Properties panel ────────────────────────────────────────────────
  function showPropsPanel(obj) {
    if (!propsPanel || !obj) return;
    prePropMode = false;
    const titleEl = document.getElementById("spSettingsTitle");
    if (titleEl) titleEl.textContent = "Properties";
    const spArea = document.getElementById("shapePresetsArea");
    if (spArea) spArea.style.display = "none";
    // Panel is always visible — no display toggling needed

    // For groups, read properties from the first visible child
    let source = obj;
    if (obj.type === "group" && obj._objects && obj._objects.length > 0) {
      source = obj._objects[0];
    }

    propStroke.value = source.stroke ? rgbToHex(source.stroke) : "#000000";

    const hasFill = source.fill && source.fill !== "transparent" && source.fill !== "";
    propNoFill.checked = !hasFill;
    propFill.value = hasFill ? rgbToHex(source.fill) : "#ffffff";
    propFill.disabled = propNoFill.checked;

    propStrokeWidth.value = source.strokeWidth || 0;
    propStrokeWidthVal.textContent = source.strokeWidth || 0;

    propOpacity.value = Math.round((obj.opacity || 1) * 100);
    propOpacityVal.textContent = Math.round((obj.opacity || 1) * 100) + "%";

    const rx = source.rx || 0;
    propRadius.value = rx;
    propRadiusVal.textContent = rx;
    const isRect = source.type === "rect";
    propRadius.closest(".prop-group").style.display = isRect ? "flex" : "none";

    const dash = source.strokeDashArray ? source.strokeDashArray.join(",") : "";
    propDash.value = dash;

    const isText = obj.type === "i-text" || obj.type === "text" || obj.type === "textbox";
    propTextGroup.style.display = isText ? "flex" : "none";
    if (isText) {
      propFontSize.value = obj.fontSize || 16;
      propFontSizeVal.textContent = obj.fontSize || 16;
    }
  }

  function hidePropsPanel() {
    prePropMode = false;
    // Don't hide the panel — it's permanent. Just reset title and hide shape presets area.
    const titleEl = document.getElementById("spSettingsTitle");
    if (titleEl) titleEl.textContent = "Settings";
    const spArea = document.getElementById("shapePresetsArea");
    if (spArea) spArea.style.display = "none";
  }

  function rgbToHex(color) {
    if (!color) return "#000000";
    if (color.startsWith("#")) return color.length === 7 ? color : "#000000";
    if (color.startsWith("rgb")) {
      const m = color.match(/(\d+)/g);
      if (m && m.length >= 3) {
        return "#" + ((1 << 24) + (parseInt(m[0]) << 16) + (parseInt(m[1]) << 8) + parseInt(m[2])).toString(16).slice(1);
      }
    }
    return "#000000";
  }

  function applyPropToSelected(setter) {
    if (!fc) return;
    const obj = fc.getActiveObject();
    if (!obj) return;
    setter(obj);
    obj.dirty = true;
    obj.objectCaching = false;
    // Propagate to group children
    if (obj.type === "group" && obj._objects) {
      obj._objects.forEach(child => { setter(child); child.dirty = true; });
    }
    obj.setCoords();
    fc.requestRenderAll();
    scheduleSave();
  }

  // Wire up property inputs
  if (propStroke) propStroke.addEventListener("input", () => {
    applyPropToSelected(o => o.set("stroke", propStroke.value));
  });
  if (propFill) propFill.addEventListener("input", () => {
    if (!propNoFill.checked) applyPropToSelected(o => o.set("fill", propFill.value));
  });
  if (propNoFill) propNoFill.addEventListener("change", () => {
    propFill.disabled = propNoFill.checked;
    applyPropToSelected(o => o.set("fill", propNoFill.checked ? "transparent" : propFill.value));
  });
  if (propStrokeWidth) propStrokeWidth.addEventListener("input", () => {
    propStrokeWidthVal.textContent = propStrokeWidth.value;
    applyPropToSelected(o => o.set("strokeWidth", parseInt(propStrokeWidth.value)));
  });
  if (propOpacity) propOpacity.addEventListener("input", () => {
    propOpacityVal.textContent = propOpacity.value + "%";
    applyPropToSelected(o => o.set("opacity", parseInt(propOpacity.value) / 100));
  });
  if (propRadius) propRadius.addEventListener("input", () => {
    propRadiusVal.textContent = propRadius.value;
    applyPropToSelected(o => { o.set("rx", parseInt(propRadius.value)); o.set("ry", parseInt(propRadius.value)); });
  });
  if (propDash) propDash.addEventListener("change", () => {
    const val = propDash.value ? propDash.value.split(",").map(Number) : [];
    applyPropToSelected(o => o.set("strokeDashArray", val.length > 0 ? val : null));
  });
  if (propFontSize) propFontSize.addEventListener("input", () => {
    propFontSizeVal.textContent = propFontSize.value;
    applyPropToSelected(o => o.set("fontSize", parseInt(propFontSize.value)));
  });
  if (propsClose) propsClose.addEventListener("click", hidePropsPanel);

  // Auto-save to shape defaults when in pre-placement mode
  function onPropChange() {
    if (prePropMode && selectedShapeType) {
      saveCurrentAsShapeDefault();
    }
  }
  [propStroke, propFill, propNoFill, propStrokeWidth, propOpacity, propRadius, propDash].forEach(el => {
    if (el) el.addEventListener("input", onPropChange);
    if (el) el.addEventListener("change", onPropChange);
  });

  // ── Keyboard shortcuts ────────────────────────────────────────────────
  document.addEventListener("keydown", e => {
    if (!document.getElementById("panel-pdf").classList.contains("active")) return;
    if (["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName)) return;
    if (fc && fc.getActiveObject() && fc.getActiveObject().isEditing) return;
    const k = e.key.toLowerCase();
    if (k === "v") activateTool("select");
    else if (k === "t") activateTool("text");
    else if (k === "h") activateTool("highlight");
    else if (k === "a") activateTool("arrow");
    else if (k === "r" || k === "s") activateTool("shape");
    else if (k === "g") activateTool("textcallout");
    else if (k === "d") activateTool("draw");
    else if (k === "e") activateTool("eraser");
    else if (k === "c" && !e.ctrlKey && !e.metaKey) activateTool("crop");
    else if (k === "z" && (e.ctrlKey||e.metaKey) && e.shiftKey) { e.preventDefault(); redoBtn.click(); }
    else if (k === "z" && (e.ctrlKey||e.metaKey)) { e.preventDefault(); undoBtn.click(); }
    else if (k === "y" && (e.ctrlKey||e.metaKey)) { e.preventDefault(); redoBtn.click(); }
    else if (k === "delete" || k === "backspace") {
      if (fc && fc.getActiveObject()) {
        const active = fc.getActiveObject();
        if (active.type === "activeSelection") {
          active.getObjects().forEach(o => fc.remove(o));
          fc.discardActiveObject();
        } else {
          fc.remove(active);
          fc.discardActiveObject();
        }
        fc.renderAll();
      }
    }
    else if (k === "arrowleft" || k === "arrowup") { if (currentPage > 1) goToPage(currentPage - 1); }
    else if (k === "arrowright" || k === "arrowdown") { if (currentPage < getActiveTotalPages()) goToPage(currentPage + 1); }
    else if (k === "escape") cancelCrop();
  });

  colorInput.addEventListener("input", () => { if (fc && fc.isDrawingMode) fc.freeDrawingBrush.color = colorInput.value; });
  strokeSel.addEventListener("change", () => { if (fc && fc.isDrawingMode) fc.freeDrawingBrush.width = parseInt(strokeSel.value); });

  // ── Download with Save As ─────────────────────────────────────────────
  dlBtn.onclick = async () => {
    if (!pdfDoc) return;
    savePageAnnotations();

    // Prompt user for filename
    const entry = fileList.find(f => f.id === currentFileId);
    const defaultName = (entry ? entry.name : "edited") + ".pdf";
    const fileName = prompt("Save as:", defaultName);
    if (!fileName) return; // cancelled

    const { jsPDF } = window.jspdf;
    const renderScale = 2;
    let pdf = null;
    const activePages = getActivePages();

    for (let idx = 0; idx < activePages.length; idx++) {
      const actualPN = activePages[idx];
      const rot = pageRotations[actualPN] || 0;
      const mod = modifiedPages[actualPN];
      let offCanvas, cssW, cssH;

      if (mod) {
        const img = new Image(); img.src = mod.dataURL;
        await new Promise(r => { img.onload = r; });
        let nw = mod.naturalWidth, nh = mod.naturalHeight;
        if (rot === 90 || rot === 270) { const t = nw; nw = nh; nh = t; }
        cssW = nw; cssH = nh;
        offCanvas = document.createElement("canvas");
        offCanvas.width = nw * renderScale; offCanvas.height = nh * renderScale;
        const ctx = offCanvas.getContext("2d");
        ctx.save(); ctx.translate(offCanvas.width / 2, offCanvas.height / 2);
        ctx.rotate(rot * Math.PI / 180);
        const dw = rot % 180 === 0 ? offCanvas.width : offCanvas.height;
        const dh = rot % 180 === 0 ? offCanvas.height : offCanvas.width;
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh); ctx.restore();
      } else {
        const page = await pdfDoc.getPage(actualPN);
        const vp = page.getViewport({ scale: renderScale, rotation: rot });
        cssW = vp.width / renderScale; cssH = vp.height / renderScale;
        offCanvas = document.createElement("canvas");
        offCanvas.width = vp.width; offCanvas.height = vp.height;
        await page.render({ canvasContext: offCanvas.getContext("2d"), viewport: vp }).promise;
      }

      if (pageAnnotations[actualPN]) {
        const tempFc = new fabric.StaticCanvas(null, { width: cssW, height: cssH });
        await new Promise(resolve => tempFc.loadFromJSON(pageAnnotations[actualPN], resolve));
        tempFc.renderAll();
        offCanvas.getContext("2d").drawImage(tempFc.getElement(), 0, 0, cssW, cssH, 0, 0, offCanvas.width, offCanvas.height);
        tempFc.dispose();
      }

      const imgData = offCanvas.toDataURL("image/jpeg", 0.95);
      const orient = cssW > cssH ? "landscape" : "portrait";
      if (idx === 0) pdf = new jsPDF({ orientation: orient, unit: "pt", format: [cssW, cssH] });
      else pdf.addPage([cssW, cssH], orient);
      pdf.addImage(imgData, "JPEG", 0, 0, cssW, cssH);
    }

    if (pdf) pdf.save(fileName.endsWith(".pdf") ? fileName : fileName + ".pdf");
  };

  // ── Public API ────────────────────────────────────────────────────────
  window.loadCaptureIntoEditor = async function(url) {
    try {
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      await openNewFile(new Uint8Array(buf), "Capture " + new Date().toLocaleTimeString());
    } catch (e) { console.error("Failed to load capture:", e); }
  };
})();
