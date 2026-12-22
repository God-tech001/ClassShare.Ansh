// Files Supabase mein save hoti hain, isliye har device par dikhti hain.
const BUCKET = "class-files";
const MAX_BYTES = 50 * 1024 * 1024; // Supabase free plan limit
const EXPIRE_MS = 15 * 24 * 60 * 60 * 1000;
const sb = window.supabase && window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentMode = "upload", currentClass = 9, picked = [];
const $ = id => document.getElementById(id);

function publicUrl(path, downloadName) {
  return sb.storage.from(BUCKET).getPublicUrl(path, downloadName ? { download: downloadName } : undefined).data.publicUrl;
}
function formatSize(n) { return n < 1024*1024 ? `${Math.max(1,Math.round(n/1024))} KB` : `${(n/1024/1024).toFixed(1)} MB`; }
function iconFor(type) {
  if ((type||"").startsWith("image/")) return "🖼️";
  if ((type||"").startsWith("video/")) return "🎬";
  if ((type||"").startsWith("audio/")) return "🎵";
  if ((type||"").includes("pdf")) return "📕";
  if ((type||"").includes("presentation") || (type||"").includes("powerpoint")) return "📊";
  return "📄";
}
function show(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.add("hidden"));
  $(id).classList.remove("hidden");
  window.scrollTo({top:0,behavior:"smooth"});
}
// Login stays saved in this browser. It ends only when the password is changed
// (the SQL deletes the old sessions) or the browser data is cleared.
let loggedIn = false;
function uploadAccess() { return loggedIn; }
async function checkLogin() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return (loggedIn = false);
  const { error } = await sb.auth.getUser(); // asks the server if this login is still valid
  // No internet is not a logout: keep the saved login
  if (error && error.name !== "AuthRetryableFetchError") {
    await sb.auth.signOut({ scope: "local" });
    return (loggedIn = false);
  }
  return (loggedIn = true);
}
function goClasses(mode) {
  currentMode = mode;
  $("modeBadge").textContent = mode === "upload" ? "UPLOAD MODE" : "VIEW MODE";
  show("classes");
}
$("uploadHome").onclick = async () => {
  if (await checkLogin()) goClasses("upload");
  else { $("passcode").value = ""; $("passError").textContent = ""; show("password"); }
};
$("seenHome").onclick = () => goClasses("seen");
$("homeBrand").onclick = e => { e.preventDefault(); show("home"); };
document.querySelectorAll("[data-home]").forEach(b => b.onclick = () => show("home"));
$("passwordForm").onsubmit = async e => {
  e.preventDefault();
  $("passError").textContent = "Checking…";
  const { error } = await sb.auth.signInWithPassword({ email: TEACHER_EMAIL, password: $("passcode").value });
  if (error) { $("passError").textContent = `Login nahi hua: ${error.message}`; return; }
  loggedIn = true;
  $("passError").textContent = "";
  goClasses("upload");
};
document.querySelectorAll("[data-class]").forEach(b => b.onclick = () => openClass(Number(b.dataset.class)));
$("backClasses").onclick = () => goClasses(currentMode);

async function openClass(classNo) {
  currentClass = classNo;
  $("classHeading").textContent = `Class ${classNo}`;
  $("classEyebrow").textContent = `CLASS ${classNo} FOLDER`;
  $("libraryMode").textContent = currentMode.toUpperCase();
  $("librarySub").textContent = currentMode === "upload" ? "Upload new learning material or manage existing files." : "Browse and open the files for this class.";
  $("uploadPanel").classList.toggle("hidden", currentMode !== "upload");
  $("filePicker").value = ""; picked = []; renderPicked();
  show("library");
  if (currentMode === "upload") await cleanExpired();
  await renderList();
}
$("filePicker").onchange = () => {
  picked = [...$("filePicker").files];
  renderPicked();
};
function renderPicked() {
  const tooBig = picked.filter(f => f.size > MAX_BYTES);
  $("chosenFiles").textContent = picked.length
    ? picked.map(f => `${f.name} (${formatSize(f.size)})${f.size > MAX_BYTES ? " — TOO LARGE" : ""}`).join(" · ")
    : "";
  $("saveFiles").disabled = !picked.length || tooBig.length > 0;
  $("uploadStatus").textContent = tooBig.length ? "One or more files exceed the 50 MB limit. Remove them and choose again." : `${picked.length} file(s) selected`;
};
$("saveFiles").onclick = async () => {
  if (!uploadAccess()) { alert("Password dobara daalein."); show("password"); return; }
  if (picked.some(f => f.size > MAX_BYTES)) return;
  const btn = $("saveFiles"), classNo = currentClass; btn.disabled = true; btn.textContent = "Uploading…";
  let saved = 0;
  try {
    for (const file of picked) {
      $("uploadStatus").textContent = `Uploading ${saved + 1}/${picked.length}: ${file.name}`;
      const ext = file.name.includes(".") ? file.name.split(".").pop().replace(/[^a-z0-9]/gi, "") : "bin";
      const path = `${classNo}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const type = file.type || "application/octet-stream";
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: type });
      if (up.error) throw up.error;
      const row = await sb.from("class_files").insert({ class_no: classNo, name: file.name, type, size: file.size, path });
      if (row.error) { await sb.storage.from(BUCKET).remove([path]); throw row.error; }
      saved++;
    }
    $("uploadStatus").textContent = `${saved} file(s) upload ho gayi.`;
    picked = []; $("filePicker").value = ""; $("chosenFiles").textContent = "";
  } catch (err) {
    picked = picked.slice(saved); // retry only what is left
    $("uploadStatus").textContent = `${saved} upload hui. Error: ${err.message}`;
    btn.disabled = false;
  }
  btn.innerHTML = 'Upload files <span>→</span>';
  await renderList();
};
// Runs only for the logged-in teacher: removes expired files from storage and the list.
async function cleanExpired() {
  const { data } = await sb.from("class_files").select("id,path").lte("expires_at", new Date().toISOString());
  if (!data || !data.length) return;
  const removed = await sb.storage.from(BUCKET).remove(data.map(f => f.path));
  if (!removed.error) await sb.from("class_files").delete().in("id", data.map(f => f.id));
}
function closeFileViewer() {
  const modal = $("fileViewer");
  if (!modal) return;
  modal.classList.add("hidden");
  document.body.classList.remove("viewer-open");
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  if ((document.fullscreenElement || document.webkitFullscreenElement) && exit) exit.call(document);
  $("viewerContent").replaceChildren();
}
function addDownloadLink(url) {
  const link = document.createElement("a");
  link.href = url; link.className = "viewer-download";
  link.textContent = "Download file";
  return link;
}
// Must run directly inside the click, before any await.
function enterFullscreen(el) {
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!request) return; // e.g. iPhone: the CSS still fills the whole page
  const result = request.call(el);
  if (result && result.catch) result.catch(() => {});
}

// Photo zoom: pinch / mouse wheel / double tap, drag to move, +/- buttons.
function makeZoomable(url, alt) {
  const box = document.createElement("div"); box.className = "zoom-box";
  const img = document.createElement("img"); img.src = url; img.alt = alt; img.draggable = false;
  const controls = document.createElement("div"); controls.className = "zoom-controls";
  let s = 1, x = 0, y = 0;
  const MAX = 6;
  const apply = () => {
    const mx = Math.max(0, img.clientWidth * s - box.clientWidth) / 2 + img.clientWidth * 0.1;
    const my = Math.max(0, img.clientHeight * s - box.clientHeight) / 2 + img.clientHeight * 0.1;
    if (s <= 1) { x = 0; y = 0; } else { x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y)); }
    img.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    box.classList.toggle("zoomed", s > 1);
  };
  // Zoom by "factor", keeping the point (cx, cy) under the finger / mouse still.
  const zoomAt = (factor, cx, cy) => {
    const next = Math.min(MAX, Math.max(1, s * factor)), k = next / s;
    x = cx - (cx - x) * k; y = cy - (cy - y) * k; s = next; apply();
  };
  const centerOf = e => { const r = box.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  [["＋", 1.5], ["−", 1 / 1.5], ["⟲", 0]].forEach(([label, f]) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label;
    b.setAttribute("aria-label", f > 1 ? "Zoom in" : f ? "Zoom out" : "Reset zoom");
    b.onpointerdown = e => e.stopPropagation();
    b.onclick = () => f ? zoomAt(f, 0, 0) : (s = 1, apply());
    controls.append(b);
  });
  const pointers = new Map(); let lastDist = 0, moved = false;
  box.onpointerdown = e => { box.setPointerCapture(e.pointerId); pointers.set(e.pointerId, e); moved = false; lastDist = 0; };
  box.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId); pointers.set(e.pointerId, e);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (lastDist) { const [cx, cy] = centerOf({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }); zoomAt(d / lastDist, cx, cy); }
      lastDist = d; moved = true;
    } else if (s > 1) {
      x += e.clientX - prev.clientX; y += e.clientY - prev.clientY; moved = true; apply();
    }
  };
  box.onpointerup = box.onpointercancel = e => { pointers.delete(e.pointerId); lastDist = 0; };
  box.onwheel = e => { e.preventDefault(); const [cx, cy] = centerOf(e); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, cx, cy); };
  box.ondblclick = e => { if (s > 1) { s = 1; apply(); } else { const [cx, cy] = centerOf(e); zoomAt(2.5, cx, cy); } };
  img.onload = apply;
  box.append(img, controls);
  return box;
}

function openFileViewer(file) {
  const modal = $("fileViewer"), content = $("viewerContent");
  content.replaceChildren();
  $("viewerTitle").textContent = file.name;
  const type = (file.type || "").toLowerCase();
  const ext = file.name.split(".").pop().toLowerCase();
  const url = publicUrl(file.path);
  const note = document.createElement("p"); note.className = "viewer-note";
  const download = addDownloadLink(publicUrl(file.path, file.name));

  if (type.startsWith("image/") || ["png","jpg","jpeg","gif","webp","bmp","svg"].includes(ext)) {
    content.append(makeZoomable(url, file.name));
  } else if (type.startsWith("video/") || ["mp4","webm","ogg","ogv","mov","m4v"].includes(ext)) {
    const video = document.createElement("video"); video.controls = true; video.playsInline = true; video.preload = "auto"; video.className = "viewer-media";
    video.setAttribute("controlsList", "nofullscreen"); // viewer is already full screen
    content.append(video, note);
    note.hidden = true;
    video.onerror = () => { note.textContent = "Video load nahi hua. Internet check karein, ya MP4 (H.264 + AAC) use karein."; note.hidden = false; };
    video.src = url;
    video.play().catch(() => {});
  } else if (type.startsWith("audio/") || ["mp3","wav","ogg","m4a","aac","flac"].includes(ext)) {
    const audio = document.createElement("audio"); audio.src = url; audio.controls = true; audio.autoplay = true; audio.className = "viewer-audio";
    content.append(audio, download);
  } else if (type === "application/pdf" || ext === "pdf") {
    const frame = document.createElement("iframe"); frame.src = url; frame.title = file.name; frame.className = "viewer-frame";
    content.append(frame, download);
  } else if (["txt","md","csv","json","js","css","html","xml"].includes(ext) || type.startsWith("text/")) {
    const pre = document.createElement("pre"); pre.className = "viewer-text";
    content.append(pre, download);
    fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); }).then(text => { pre.textContent = text; }).catch(() => { pre.textContent = "This text file could not be displayed."; });
  } else {
    const panel = document.createElement("div"); panel.className = "unsupported-file";
    const icon = document.createElement("div"); icon.textContent = iconFor(type); icon.className = "unsupported-icon";
    const heading = document.createElement("b"); heading.textContent = "Is file ko browser mein directly preview nahi kiya ja sakta.";
    const detail = document.createElement("p");
    detail.textContent = "PowerPoint, Word aur kuch special formats ko dekhne ke liye file download karke compatible app mein kholna hoga.";
    panel.append(icon, heading, detail, download);
    content.append(panel);
  }
  modal.classList.remove("hidden");
  document.body.classList.add("viewer-open");
  enterFullscreen(modal);
}

async function renderList() {
  const classNo = currentClass;
  $("fileCount").textContent = "LOADING…";
  $("fileList").replaceChildren();
  const { data: files, error } = await sb.from("class_files").select("*").eq("class_no", classNo)
    .gt("expires_at", new Date().toISOString()).order("uploaded_at", { ascending: false });
  if (classNo !== currentClass) return;
  if (error) { $("fileCount").textContent = "ERROR"; $("fileList").textContent = `Files load nahi hui: ${error.message}`; return; }
  $("fileCount").textContent = `${files.length} FILE${files.length===1?"":"S"}`;
  const list = $("fileList"); list.replaceChildren();
  if (!files.length) {
    const empty = document.createElement("div"); empty.className = "empty";
    empty.innerHTML = "<span>▤</span><b>No files yet</b><small>Upload files to see them here.</small>";
    list.append(empty); return;
  }
  for (const f of files) {
    const row = document.createElement("div"); row.className = "file-row";
    const ico = document.createElement("div"); ico.className = "file-icon"; ico.textContent = iconFor(f.type);
    const meta = document.createElement("div"); meta.className = "file-meta";
    const name = document.createElement("b"); name.textContent = f.name;
    const small = document.createElement("small"); small.textContent = `${formatSize(f.size)} · Expires ${new Date(f.expires_at).toLocaleString()}`;
    meta.append(name, small);
    const actions = document.createElement("div"); actions.className = "file-actions";
    const open = document.createElement("button");
    open.type = "button"; open.textContent = "Open";
    open.onclick = () => openFileViewer(f);
    actions.append(open);
    if (currentMode === "upload") {
      const del = document.createElement("button"); del.textContent = "⋮ Delete";
      del.onclick = async () => {
        if (!uploadAccess()) { alert("Password dobara daalein."); show("password"); return; }
        if (!confirm(`Delete "${f.name}" for all devices?`)) return;
        const removed = await sb.storage.from(BUCKET).remove([f.path]);
        const result = removed.error ? removed : await sb.from("class_files").delete().eq("id", f.id);
        if (result.error) alert(`Delete nahi hua: ${result.error.message}`);
        await renderList();
      };
      actions.append(del);
    }
    row.append(ico, meta, actions); list.append(row);
  }
}

$("closeViewer").onclick = closeFileViewer;
["fullscreenchange", "webkitfullscreenchange"].forEach(name => document.addEventListener(name, () => {
  if (!document.fullscreenElement && !document.webkitFullscreenElement) closeFileViewer();
}));
$("fileViewer").addEventListener("click", e => { if (e.target === $("fileViewer")) closeFileViewer(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeFileViewer(); });

if (!sb) alert("Supabase load nahi hua. Internet check karke page reload karein.");
else checkLogin();
