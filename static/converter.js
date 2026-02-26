// ── Image Converter tab ──────────────────────────────────────────────────
(function () {
  const drop = document.getElementById("cvDrop");
  const input = document.getElementById("cvFileInput");
  const fileList = document.getElementById("cvFileList");
  const target = document.getElementById("cvTarget");
  const qual = document.getElementById("cvQual");
  const qualVal = document.getElementById("cvQualVal");
  const qualRow = document.getElementById("cvQualRow");
  const btn = document.getElementById("cvBtn");
  const status = document.getElementById("cvStatus");

  let files = [];
  const LOSSY = new Set(["jpeg", "webp", "heic", "avif"]);

  function updateQual() { qualRow.classList.toggle("hidden", !LOSSY.has(target.value)); }
  target.addEventListener("change", updateQual);
  updateQual();
  qual.oninput = () => qualVal.textContent = qual.value;

  drop.onclick = () => input.click();
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); add(e.dataTransfer.files); };
  input.onchange = () => { add(input.files); input.value = ""; };

  function add(list) {
    for (const f of list)
      if (!files.some(sf => sf.name === f.name && sf.size === f.size)) files.push(f);
    render();
  }

  function render() {
    fileList.innerHTML = "";
    files.forEach((f, i) => {
      const ext = f.name.split(".").pop().toUpperCase();
      const d = document.createElement("div");
      d.className = "file-tag";
      d.innerHTML = `<span class="badge">${ext}</span><span class="name">${f.name}</span>` +
        `<span class="remove" data-i="${i}">&times;</span>`;
      fileList.appendChild(d);
    });
    fileList.querySelectorAll(".remove").forEach(el =>
      el.onclick = () => { files.splice(+el.dataset.i, 1); render(); });
    btn.disabled = files.length === 0;
    status.innerHTML = ""; status.className = "status";
  }

  btn.onclick = async () => {
    if (!files.length) return;
    btn.disabled = true;
    show('<span class="spinner"></span> Converting...', false);
    const fd = new FormData();
    files.forEach(f => fd.append("files", f));
    fd.append("format", target.value);
    fd.append("quality", qual.value);
    try {
      const res = await fetch("/convert", { method: "POST", body: fd });
      if (!res.ok) { show(await res.text(), true); btn.disabled = false; return; }
      const ct = res.headers.get("content-type") || "";
      const blob = await res.blob();
      const errs = res.headers.get("x-errors");
      if (ct.includes("zip")) {
        dl(blob, "converted.zip");
        show("Converted " + files.length + " files — zip downloaded" +
          (errs ? "<br><small style='color:#ff8'>" + errs + "</small>" : ""), false);
      } else {
        const name = res.headers.get("x-filename") || "converted";
        dl(blob, name);
        show("Downloaded " + name +
          (errs ? "<br><small style='color:#ff8'>" + errs + "</small>" : ""), false);
      }
    } catch (e) { show("Failed: " + e.message, true); }
    btn.disabled = false;
  };

  function dl(blob, name) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = name; a.click(); URL.revokeObjectURL(a.href);
  }
  function show(msg, err) {
    status.className = "status " + (err ? "error" : "ok"); status.innerHTML = msg;
  }
})();
