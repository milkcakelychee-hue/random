import { icon } from '../icons.js';
import { toolHead } from './toolhead.js';
import { getPrefs, setPrefs } from '../storage.js';
import { DOC_TYPES, OTHER, autoBase, fileNames, displayName, buildPdf } from '../scanfile.js';
import { detectCorners, fullCorners, warp, warpSize, applyFilters, DEFAULT_SHARPNESS, defaultContrast } from '../scanimage.js';

// สแกนเอกสาร: S1 เริ่ม → S2 ปรับมุม → S3 หน้าเอกสาร ⇄ S4 ปรับภาพ → S5 ส่งออก
// ภาพอยู่ในหน่วยความจำเท่านั้น ห้ามเก็บลง localStorage / IndexedDB

const MAX_SIDE = 2000;   // ด้านยาวสุดของภาพที่ใช้ทำงาน/ส่งออก
const THUMB_SIDE = 480;  // รูปย่อในตาราง

// สถานะของเอกสารที่กำลังทำ (หายเมื่อปิดแอป)
const doc = { pages: [], filter: null };
let nextId = 1;
let view = 'start';      // 'start' | 'corners' | 'pages' | 'adjust' | 'export'
const queue = [];        // หน้าที่เพิ่งถ่าย/เลือก รอปรับมุมทีละหน้า
let editing = null;      // { page, isNew, source } ของหน้า S2 / { page } ของ S4
let busy = false;
let selecting = false;   // โหมดเลือกหน้าเพื่อส่งออก
const selected = new Set();
// หน้าที่จะส่งออก: ที่เลือกไว้ (เรียงตามเอกสาร) หรือทั้งหมด
const exportPages = () => selecting ? doc.pages.filter(p => selected.has(p.id)) : doc.pages;
const anySent = () => doc.pages.some(p => p.sent);

export function render(root) {
  if (!doc.filter) doc.filter = getPrefs().scanLastFilter === 'color' ? 'color' : 'bw';
  if (view === 'corners' && editing) renderCorners(root);
  else if (view === 'adjust' && editing && doc.pages.includes(editing.page)) renderAdjust(root);
  else if (view === 'export' && doc.pages.length) renderExport(root);
  else if (doc.pages.length) { view = 'pages'; renderPages(root); }
  else { view = 'start'; renderStart(root); }
}

/* ---------- โหลดภาพ ---------- */

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('โหลดภาพไม่ได้')); };
    img.src = url;   // iOS หมุนตาม EXIF ให้เองตอนวาด
  });
}

function drawScaled(img, maxSide) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

const toBlob = (canvas, type, q) => new Promise(r => canvas.toBlob(r, type, q));

async function makePage(file) {
  const img = await loadImage(file);
  const full = drawScaled(img, MAX_SIDE);
  const blob = await toBlob(full, 'image/jpeg', 0.92);
  // หาขอบบนภาพย่อ แล้วขยายพิกัดกลับเป็นขนาดเต็ม
  const small = drawScaled(full, 256);
  const k = full.width / small.width;
  let found = null;
  try { found = detectCorners(small.getContext('2d').getImageData(0, 0, small.width, small.height)); } catch {}
  const page = {
    id: nextId++,
    originalBlob: blob,
    w: full.width, h: full.height,
    corners: found ? found.map(p => ({ x: Math.min(full.width, p.x * k), y: Math.min(full.height, p.y * k) })) : fullCorners(full.width, full.height),
    detected: !!found,
    rotation: 0,
    filter: doc.filter,
    sharpness: DEFAULT_SHARPNESS,
    contrast: defaultContrast(doc.filter),
    thumbUrl: null,
  };
  cacheSource(page, full.getContext('2d').getImageData(0, 0, full.width, full.height));
  small.width = small.height = full.width = full.height = 0;   // คืนหน่วยความจำ canvas (สำคัญบน iOS)
  return page;
}

/* ---------- ประมวลผลภาพของหน้า ---------- */

// เก็บพิกเซลต้นฉบับไว้แค่หน้าเดียว (หน้าที่กำลังแก้) เพื่อไม่ให้หน่วยความจำบวม
let srcCache = null;   // { id, data }
const cacheSource = (page, data) => { srcCache = { id: page.id, data }; };
async function sourceData(page) {
  if (srcCache && srcCache.id === page.id) return srcCache.data;
  const img = await loadImage(page.originalBlob);
  const c = drawScaled(img, MAX_SIDE);
  const data = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  c.width = c.height = 0;
  cacheSource(page, data);
  return data;
}

// ครอป+ดัด+หมุน (ยังไม่ใส่ฟิลเตอร์) → canvas
async function geometry(page, maxSide) {
  const src = await sourceData(page);
  const { w, h } = warpSize(page.corners, maxSide);
  const out = new ImageData(w, h);
  warp(src, page.corners, out);
  const rot = ((page.rotation % 360) + 360) % 360;
  const c = document.createElement('canvas');
  const side = rot === 90 || rot === 270;
  c.width = side ? h : w; c.height = side ? w : h;
  const ctx = c.getContext('2d');
  if (!rot) { ctx.putImageData(out, 0, 0); return c; }
  const tmp = document.createElement('canvas');
  tmp.width = w; tmp.height = h;
  tmp.getContext('2d').putImageData(out, 0, 0);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(rot * Math.PI / 180);
  ctx.drawImage(tmp, -w / 2, -h / 2);
  tmp.width = tmp.height = 0;
  return c;
}

const filterOpts = p => ({ filter: p.filter, sharpness: p.sharpness, contrast: p.contrast });

function filtered(geo, page) {
  const ctx = geo.getContext('2d');
  const d = ctx.getImageData(0, 0, geo.width, geo.height);
  applyFilters(d, filterOpts(page));
  ctx.putImageData(d, 0, 0);
  return geo;
}

const processed = async (page, maxSide) => filtered(await geometry(page, maxSide), page);

async function refreshThumb(page) {
  const c = await processed(page, THUMB_SIDE);
  const b = await toBlob(c, 'image/jpeg', 0.85);
  c.width = c.height = 0;
  if (page.thumbUrl) URL.revokeObjectURL(page.thumbUrl);
  page.thumbUrl = URL.createObjectURL(b);
}

function freePage(p) {
  if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
  if (srcCache && srcCache.id === p.id) srcCache = null;
}

function clearDoc() {
  doc.pages.forEach(freePage);
  doc.pages = [];
  queue.length = 0;
  editing = null;
  srcCache = null;
}

/* ---------- ตัวเลือกไฟล์ (ใช้ร่วมกันทุกหน้า) ---------- */

const fileInputs = `
  <input type="file" class="scan-file" data-input="camera" accept="image/*" capture="environment">
  <input type="file" class="scan-file" data-input="library" accept="image/*" multiple>`;

function wireInputs(root) {
  for (const input of root.querySelectorAll('.scan-file')) {
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = '';
      if (!files.length || busy) return;
      busy = true;
      root.classList.add('is-busy');
      try {
        for (const f of files) {
          try { queue.push({ page: await makePage(f), source: input.dataset.input }); } catch {}
        }
      } finally {
        busy = false;
        root.classList.remove('is-busy');
      }
      nextInQueue(root);
    });
  }
}

// ปรับมุมหน้าถัดไปในคิว หรือกลับไปหน้าเอกสาร
function nextInQueue(root) {
  const q = queue.shift();
  if (q) { editing = { page: q.page, isNew: true, source: q.source }; view = 'corners'; renderCorners(root); return; }
  editing = null;
  if (doc.pages.length) { view = 'pages'; renderPages(root); }
  else { view = 'start'; leavePages(); renderStart(root); }
}

const pick = (root, which) => root.querySelector(`[data-input="${which}"]`).click();

/* ---------- S1 เริ่มสแกน ---------- */

function renderStart(root) {
  root.innerHTML = `
    ${toolHead('สแกนเอกสาร')}
    <div class="surface scan-hero">
      ${icon('file-text', 72, 0.9)}
      <p>ถ่ายใบเสร็จหรือเอกสาร<br>แล้วส่งออกเป็น PDF</p>
    </div>
    <div class="scan-actions">
      <button type="button" class="scan-btn primary" data-pick="camera">${icon('camera', 20, 2)}ถ่ายเอกสาร</button>
      <button type="button" class="scan-btn surface" data-pick="library">${icon('image', 20, 2)}เลือกจากรูปภาพ</button>
    </div>
    ${fileInputs}`;
  for (const btn of root.querySelectorAll('[data-pick]')) {
    btn.addEventListener('click', () => pick(root, btn.dataset.pick));
  }
  wireInputs(root);
}

/* ---------- S3 หน้าเอกสาร ---------- */

function renderPages(root) {
  const n = doc.pages.length;
  root.innerHTML = `
    <header class="scan-top scan-top-2">
      <button type="button" class="scan-cancel">${anySent() ? 'เสร็จ' : 'ยกเลิก'}</button>
      ${n > 1 ? `<button type="button" class="scan-select">${selecting ? 'ยกเลิกเลือก' : 'เลือก'}</button>` : ''}
    </header>
    <h1 class="title-md scan-title">เอกสาร <span>(${n} หน้า)</span></h1>
    <div class="seg seg-2 scan-seg" role="group" aria-label="ฟิลเตอร์">
      <button type="button" class="seg-btn ${doc.filter === 'color' ? 'is-on' : ''}" data-filter="color">สีเดิม</button>
      <button type="button" class="seg-btn ${doc.filter === 'bw' ? 'is-on' : ''}" data-filter="bw">ขาวดำ</button>
    </div>
    <div class="scan-grid">
      ${doc.pages.map((p, i) => `
        <div class="scan-thumb surface ${selecting && selected.has(p.id) ? 'is-picked' : ''}" data-id="${p.id}">
          ${p.thumbUrl ? `<img src="${p.thumbUrl}" alt="หน้า ${i + 1}" class="scan-img" draggable="false">` : '<span class="scan-spin"></span>'}
          <span class="scan-num">${i + 1}</span>
          ${p.sent ? `<span class="scan-sent">${icon('check', 12, 3)}ส่งแล้ว</span>` : ''}
          ${selecting
            ? `<span class="scan-check" aria-hidden="true">${icon('check', 16, 3)}</span>`
            : `<button type="button" class="scan-del" aria-label="ลบหน้า ${i + 1}"><span>${icon('trash', 16, 2)}</span></button>`}
        </div>`).join('')}
      ${selecting ? '' : `<button type="button" class="scan-add">
        <span class="scan-plus">${icon('plus', 22, 2)}</span>เพิ่มหน้า
      </button>`}
    </div>
    <p class="scan-hint">${selecting ? 'แตะเลือกหน้าที่จะส่งออก' : 'แตะเพื่อปรับภาพ · กดค้างแล้วลากเพื่อเรียงหน้า'}</p>
    <div class="scan-bar"><button type="button" class="scan-btn primary scan-next" ${selecting && !selected.size ? 'disabled' : ''}>${selecting ? `ถัดไป (${selected.size} หน้า)` : 'ถัดไป'}</button></div>
    <div class="scrim" hidden>
      <div class="pop scan-pick" role="dialog" aria-modal="true" tabindex="-1">
        <button type="button" class="scan-btn primary" data-pick="camera">${icon('camera', 20, 2)}ถ่ายเอกสาร</button>
        <button type="button" class="scan-btn surface" data-pick="library">${icon('image', 20, 2)}เลือกจากรูปภาพ</button>
        <button type="button" class="pop-cancel">ยกเลิก</button>
      </div>
      <div class="pop scan-confirm" role="dialog" aria-modal="true" aria-labelledby="discard-title" tabindex="-1">
        ${anySent()
          ? `<div class="pop-head"><h2 id="discard-title" class="pop-title">ปิดเอกสารนี้ไหม?</h2><span class="pop-text">หน้าที่สแกนไว้จะถูกล้างออก</span></div>
             <button type="button" class="pop-danger">ปิดเอกสาร</button>`
          : `<h2 id="discard-title" class="pop-title">ทิ้งเอกสารนี้ไหม?</h2>
             <button type="button" class="pop-danger">ทิ้ง</button>`}
        <button type="button" class="pop-cancel">กลับไปแก้ต่อ</button>
      </div>
    </div>
    ${fileInputs}`;
  document.body.classList.add('scan-pages');
  wireInputs(root);

  // ฟิลเตอร์ใช้กับทุกหน้า และจำไว้ครั้งหน้า
  for (const b of root.querySelectorAll('[data-filter]')) {
    b.addEventListener('click', () => {
      if (doc.filter === b.dataset.filter) return;
      doc.filter = b.dataset.filter;
      setPrefs({ scanLastFilter: doc.filter });
      for (const p of doc.pages) { p.filter = doc.filter; p.contrast = defaultContrast(doc.filter); touch(p); }
      renderPages(root);
    });
  }

  // กล่องโต้ตอบ
  const scrim = root.querySelector('.scrim');
  const pickPop = root.querySelector('.scan-pick');
  const confirmPop = root.querySelector('.scan-confirm');
  const open = pop => {
    pickPop.hidden = pop !== pickPop; confirmPop.hidden = pop !== confirmPop;
    scrim.hidden = false; document.body.classList.add('modal-open'); pop.focus();
  };
  const close = () => { scrim.hidden = true; document.body.classList.remove('modal-open'); };
  scrim.addEventListener('click', e => { if (e.target === scrim) close(); });
  for (const c of root.querySelectorAll('.pop-cancel')) c.addEventListener('click', close);
  for (const btn of pickPop.querySelectorAll('[data-pick]')) {
    btn.addEventListener('click', () => { close(); pick(root, btn.dataset.pick); });
  }

  root.querySelector('.scan-add')?.addEventListener('click', () => open(pickPop));
  root.querySelector('.scan-select')?.addEventListener('click', () => {
    selecting = !selecting; selected.clear(); renderPages(root);
  });
  root.querySelector('.scan-cancel').addEventListener('click', () => open(confirmPop));
  root.querySelector('.pop-danger').addEventListener('click', () => {
    close(); clearDoc(); built = null; selecting = false; selected.clear(); out.type = DOC_TYPES[0]; out.other = ''; out.edited = false; out.split = false; out.format = null; out.name = null; view = 'start'; leavePages(); renderStart(root);
  });
  root.querySelector('.scan-next').addEventListener('click', () => {
    view = 'export'; renderExport(root);
  });

  // ลบหน้า: ถ้าไม่เหลือหน้า กลับ S1
  for (const del of root.querySelectorAll('.scan-del')) {
    del.addEventListener('click', e => {
      e.stopPropagation();
      const id = +del.closest('.scan-thumb').dataset.id;
      const i = doc.pages.findIndex(p => p.id === id);
      if (i < 0) return;
      freePage(doc.pages[i]);
      doc.pages.splice(i, 1);
      if (doc.pages.length) renderPages(root);
      else { view = 'start'; leavePages(); renderStart(root); }
    });
  }

  wireReorder(root, page => {
    if (selecting) {
      selected.has(page.id) ? selected.delete(page.id) : selected.add(page.id);
      renderPages(root);
      return;
    }
    editing = { page }; view = 'adjust'; renderAdjust(root);
  });
  refreshMissingThumbs(root);
}

function leavePages() { document.body.classList.remove('scan-pages', 'modal-open'); }
window.addEventListener('hashchange', () => { if (location.hash !== '#/scan') document.body.classList.remove('scan-pages'); });

/* ---------- กดค้างแล้วลากเพื่อเรียง ---------- */

function wireReorder(root, onTap) {
  const grid = root.querySelector('.scan-grid');
  const HOLD_MS = 350, SLOP = 8;
  let timer = null, drag = null, start = null;

  const thumbs = () => [...grid.querySelectorAll('.scan-thumb')];

  grid.addEventListener('pointerdown', e => {
    const t = e.target.closest('.scan-thumb');
    if (!t || e.target.closest('.scan-del')) return;
    start = { x: e.clientX, y: e.clientY, el: t, id: e.pointerId };
    if (selecting) return;   // โหมดเลือก: แตะอย่างเดียว ไม่ลากเรียง
    timer = setTimeout(() => {
      const r = t.getBoundingClientRect();
      drag = { el: t, dx: start.x - r.left, dy: start.y - r.top, w: r.width, h: r.height };
      try { grid.setPointerCapture(start.id); } catch {}
      t.classList.add('is-lifted');
      grid.classList.add('is-dragging');
      try { navigator.vibrate?.(10); } catch {}
    }, HOLD_MS);
  });

  const move = e => {
    if (!start) return;
    if (!drag) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) { clearTimeout(timer); start = null; }
      return;
    }
    e.preventDefault();
    const { el } = drag;
    el.style.transform = `translate(${e.clientX - start.x}px, ${e.clientY - start.y}px) scale(1.04)`;
    // หาช่องที่นิ้วอยู่ แล้วย้ายการ์ดไปตรงนั้น
    const over = thumbs().find(t => {
      if (t === el) return false;
      const r = t.getBoundingClientRect();
      return e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
    });
    if (over) {
      const list = thumbs();
      const before = list.indexOf(over) < list.indexOf(el) ? over : over.nextSibling;
      const r0 = el.getBoundingClientRect();
      grid.insertBefore(el, before);
      const r1 = el.getBoundingClientRect();
      // ให้การ์ดยังอยู่ใต้นิ้วหลังย้ายตำแหน่ง
      start.x += r1.left - r0.left; start.y += r1.top - r0.top;
      el.style.transform = `translate(${e.clientX - start.x}px, ${e.clientY - start.y}px) scale(1.04)`;
      renumber();
    }
  };

  const end = () => {
    clearTimeout(timer);
    const wasDrag = drag, tapped = start && !drag ? start.el : null;
    if (drag) {
      drag.el.classList.remove('is-lifted');
      drag.el.style.transform = '';
      grid.classList.remove('is-dragging');
      const order = thumbs().map(t => +t.dataset.id);
      doc.pages.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    drag = null; start = null;
    if (!wasDrag && tapped) {
      const pg = doc.pages.find(p => p.id === +tapped.dataset.id);
      if (pg) onTap(pg);
    }
  };

  const renumber = () => thumbs().forEach((t, i) => {
    t.querySelector('.scan-num').textContent = i + 1;
  });

  // touchmove ต้องไม่ passive เพื่อกันหน้าเลื่อนตอนลาก
  grid.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
  grid.addEventListener('pointermove', move);
  grid.addEventListener('pointerup', end);
  grid.addEventListener('pointercancel', end);
  grid.addEventListener('contextmenu', e => e.preventDefault());
}

/* ---------- S5 ตั้งชื่อและส่งออก ---------- */

// ตั้งค่าของหน้าส่งออก (อยู่ตลอดเอกสารนี้)
const out = { type: DOC_TYPES[0], other: '', name: null, edited: false, format: null, split: false };
let built = null;   // { key, files: Blob[] } หรือ { key, promise }


// สร้างข้อมูลไฟล์ (ไม่รวมชื่อ) ไว้ก่อนแตะ เพื่อให้ navigator.share ยังอยู่ในจังหวะแตะของผู้ใช้
async function buildBlobs(format, list, split) {
  if (format === 'pdf') {
    const pages = [];
    for (const p of list) {
      const c = await processed(p, MAX_SIDE);
      const jpeg = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.8)).arrayBuffer());
      pages.push({ jpeg, w: c.width, h: c.height });
      c.width = c.height = 0;
    }
    const pdf = arr => new Blob([buildPdf(arr)], { type: 'application/pdf' });
    return split ? pages.map(pg => pdf([pg])) : [pdf(pages)];
  }
  const blobs = [];
  for (const p of list) {
    const c = await processed(p, MAX_SIDE);
    blobs.push(await toBlob(c, 'image/png'));
    c.width = c.height = 0;
  }
  return blobs;
}

const splitOn = () => out.format === 'pdf' && out.split && exportPages().length > 1;
const buildKey = () => out.format + (splitOn() ? '/s' : '') + ':' + exportPages().map(p => p.id + '.' + (p.rev || 0)).join(',');

function ensureBuilt(onReady) {
  const key = buildKey();
  if (built && built.key === key) {
    if (built.files) return built.files;
    built.promise.then(() => built && built.key === key && onReady());
    return null;
  }
  const job = { key };
  job.promise = buildBlobs(out.format, exportPages().slice(), splitOn()).then(f => { job.files = f; if (built === job) onReady(); });
  built = job;
  return null;
}

function renderExport(root) {
  document.body.classList.add('scan-pages');
  if (!out.format) out.format = getPrefs().scanLastFormat === 'png' ? 'png' : 'pdf';
  const owner = getPrefs().fileOwnerName;
  const n = exportPages().length;
  const multi = () => out.format === 'png' || splitOn();
  if (!out.edited) out.name = autoBase({ type: out.type, other: out.other, owner });
  const F = out.format.toUpperCase();
  const names = fileNames(out.name, out.format, n, splitOn());
  const ext = out.format;

  root.innerHTML = `
    <header class="tool-head"><button type="button" class="back-btn surface scan-back" aria-label="ย้อนกลับ">${icon('arrow-left', 22)}</button></header>
    <h1 class="title-md scan-title">ส่งออก ${F}</h1>
    <p class="scan-sub">${n} หน้า</p>
    <p class="scan-label">รูปแบบไฟล์</p>
    <div class="seg seg-2" role="group" aria-label="รูปแบบไฟล์">
      <button type="button" class="seg-btn ${out.format === 'pdf' ? 'is-on' : ''}" data-format="pdf">PDF</button>
      <button type="button" class="seg-btn ${out.format === 'png' ? 'is-on' : ''}" data-format="png">PNG</button>
    </div>
    ${out.format === 'pdf' && n > 1 ? `
    <div class="seg seg-2 scan-split" role="group" aria-label="จำนวนไฟล์">
      <button type="button" class="seg-btn ${!out.split ? 'is-on' : ''}" data-split="0">รวมไฟล์เดียว</button>
      <button type="button" class="seg-btn ${out.split ? 'is-on' : ''}" data-split="1">แยกหน้าละไฟล์</button>
    </div>` : ''}
    <p class="scan-label">ประเภทเอกสาร</p>
    <div class="scan-types">
      ${DOC_TYPES.map(t => `<button type="button" class="scan-type ${t === out.type ? 'is-on' : ''}" data-type="${t}">${t}</button>`).join('')}
    </div>
    ${out.type === OTHER ? `<input type="text" class="surface scan-field scan-other" placeholder="พิมพ์ประเภทเอกสาร" value="${esc(out.other)}" autocomplete="off" enterkeyhint="done">` : ''}
    <p class="scan-label">ชื่อไฟล์</p>
    <input type="text" class="surface scan-field scan-name" value="${esc(displayName(out.name, out.format, multi() && n > 1))}" autocomplete="off" enterkeyhint="done" spellcheck="false">
    ${multi() && n > 1 ? `<p class="scan-note scan-count">ได้ ${n} ไฟล์ · ${esc(names[0])} ถึง _${n}.${ext}</p>` : ''}
    ${owner ? '' : '<p class="scan-note">ตั้งชื่อสำหรับไฟล์ได้ในหน้าตั้งค่า</p>'}
    <div class="scan-bar"><button type="button" class="scan-btn primary scan-export">${icon('share', 20, 2)}<span>ส่งออก ${F}</span></button></div>`;

  const exportBtn = root.querySelector('.scan-export');
  const label = exportBtn.querySelector('span');
  let waiting = false;   // ผู้ใช้แตะก่อนไฟล์เสร็จ → พอเสร็จให้แตะ "แชร์" อีกครั้ง
  const onReady = () => {
    if (!root.contains(exportBtn)) return;
    exportBtn.disabled = false;
    if (waiting) label.textContent = 'แชร์';
  };
  ensureBuilt(onReady);

  for (const b of root.querySelectorAll('[data-split]')) {
    b.addEventListener('click', () => {
      const v = b.dataset.split === '1';
      if (out.split === v) return;
      out.split = v; renderExport(root);
    });
  }
  root.querySelector('.scan-back').addEventListener('click', () => { view = 'pages'; renderPages(root); });

  for (const b of root.querySelectorAll('[data-format]')) {
    b.addEventListener('click', () => {
      if (out.format === b.dataset.format) return;
      out.format = b.dataset.format;
      setPrefs({ scanLastFormat: out.format });
      renderExport(root);
    });
  }
  for (const b of root.querySelectorAll('[data-type]')) {
    b.addEventListener('click', () => {
      out.type = b.dataset.type;
      out.edited = false;   // เปลี่ยนประเภท → เติมชื่อให้ใหม่
      renderExport(root);
      if (out.type === OTHER) root.querySelector('.scan-other')?.focus();
    });
  }
  const nameEl = root.querySelector('.scan-name');
  const other = root.querySelector('.scan-other');
  if (other) other.addEventListener('input', () => {
    out.other = other.value;
    if (!out.edited) {
      out.name = autoBase({ type: out.type, other: out.other, owner });
      nameEl.value = displayName(out.name, out.format, multi() && n > 1);
      updateCount();
    }
  });
  nameEl.addEventListener('input', () => {
    out.edited = true;
    out.name = nameEl.value.replace(/\.(pdf|png)$/i, '');
    updateCount();
  });
  for (const el of root.querySelectorAll('.scan-field')) {
    el.addEventListener('keydown', e => { if (e.key === 'Enter') el.blur(); });
  }
  function updateCount() {
    const c = root.querySelector('.scan-count');
    if (c) c.textContent = `ได้ ${n} ไฟล์ · ${fileNames(out.name, out.format, n, true)[0]} ถึง _${n}.${ext}`;
  }

  exportBtn.addEventListener('click', async () => {
    const blobs = built && built.key === buildKey() && built.files;
    if (!blobs) {
      waiting = true;
      exportBtn.disabled = true;
      label.textContent = 'กำลังสร้าง…';
      ensureBuilt(onReady);
      return;
    }
    const names = fileNames(out.name, out.format, n, splitOn());
    const sent = exportPages();
    const type = out.format === 'pdf' ? 'application/pdf' : 'image/png';
    const files = blobs.map((b, i) => new File([b], names[i], { type }));
    // ต้องเรียก share ทันทีในจังหวะแตะ (ห้ามมี await ก่อนหน้า)
    if (navigator.canShare && navigator.canShare({ files })) {
      try {
        await navigator.share({ files, title: names[0] });
      } catch (e) {
        if (e && e.name === 'AbortError') return;   // ผู้ใช้ปิดเมนูแชร์ → อยู่หน้าเดิม
        downloadAll(files);
      }
    } else {
      downloadAll(files);
    }
    // ส่งแล้ว: เก็บเอกสารไว้ต่อ ทำเครื่องหมายหน้าที่ส่ง แล้วกลับหน้าเอกสาร
    sent.forEach(p => { p.sent = true; });
    selecting = false; selected.clear();
    view = 'pages'; renderPages(root);
    toast(root, `ส่งออกแล้ว ${files.length} ไฟล์`);
  });
}

function downloadAll(files) {
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
}

function toast(root, text) {
  const t = document.createElement('div');
  t.className = 'scan-toast'; t.textContent = text;
  root.appendChild(t);
  setTimeout(() => t.classList.add('is-out'), 1800);
  setTimeout(() => t.remove(), 2200);
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- รูปย่อ ---------- */

// มีการแก้หน้า → รูปย่อเก่ายังแสดงจนกว่ารูปใหม่เสร็จ
function touch(p) { p.rev = (p.rev || 0) + 1; p.stale = true; }

let thumbJob = Promise.resolve();
function refreshMissingThumbs(root) {
  for (const p of doc.pages) {
    if (p.thumbUrl && !p.stale) continue;
    p.stale = false;
    const rev = p.rev;
    thumbJob = thumbJob.then(async () => {
      if (!doc.pages.includes(p)) return;
      try { await refreshThumb(p); } catch { return; }
      if (p.rev !== rev) return;
      const card = root.querySelector(`.scan-thumb[data-id="${p.id}"]`);
      if (!card) return;
      const old = card.querySelector('.scan-img, .scan-spin');
      const img = document.createElement('img');
      img.className = 'scan-img'; img.draggable = false; img.alt = '';
      img.src = p.thumbUrl;
      old ? old.replaceWith(img) : card.prepend(img);
    });
  }
}

/* ---------- S2 ปรับมุม ---------- */

function renderCorners(root) {
  const { page, isNew, source } = editing;
  document.body.classList.add('scan-pages');
  root.innerHTML = `
    <div class="scan-top"></div>
    <h1 class="title-md scan-title">ปรับมุม</h1>
    <p class="scan-sub">ลากมุมให้ตรงขอบกระดาษ</p>
    <div class="crop-stage">
      <canvas class="crop-img"></canvas>
      <svg class="crop-ov"><defs><mask id="crop-m"><rect width="100%" height="100%" fill="#fff"/><polygon class="crop-hole" fill="#000"/></mask></defs>
        <rect width="100%" height="100%" fill="rgba(10,10,10,.45)" mask="url(#crop-m)"/>
        <polygon class="crop-line" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>
      ${[0, 1, 2, 3].map(i => `<span class="crop-handle" data-i="${i}"><span></span></span>`).join('')}
      <canvas class="crop-loupe" width="192" height="192" hidden></canvas>
    </div>
    <div class="scan-bar scan-bar-2">
      <button type="button" class="scan-btn surface crop-retake">${isNew ? 'ถ่ายใหม่' : 'ยกเลิก'}</button>
      <button type="button" class="scan-btn primary crop-use">ใช้ภาพนี้</button>
    </div>
    ${fileInputs}`;
  wireInputs(root);

  const stage = root.querySelector('.crop-stage');
  const cv = root.querySelector('.crop-img');
  const loupe = root.querySelector('.crop-loupe');
  const handles = [...root.querySelectorAll('.crop-handle')];
  const hole = root.querySelector('.crop-hole'), line = root.querySelector('.crop-line');
  const corners = page.corners.map(p => ({ ...p }));
  let k = 1, ox = 0, oy = 0;   // พิกัดภาพ → พิกัดบนจอ

  const layout = async () => {
    const top = stage.getBoundingClientRect().top;
    const barH = root.querySelector('.scan-bar').getBoundingClientRect().height;
    const W = stage.clientWidth, H = Math.max(240, window.innerHeight - top - barH - 12);
    stage.style.height = H + 'px';
    k = Math.min(W / page.w, H / page.h);
    const dw = page.w * k, dh = page.h * k;
    ox = (W - dw) / 2; oy = (H - dh) / 2;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(dw * dpr); cv.height = Math.round(dh * dpr);
    Object.assign(cv.style, { width: dw + 'px', height: dh + 'px', left: ox + 'px', top: oy + 'px' });
    const src = await sourceData(page);
    const tmp = document.createElement('canvas');
    tmp.width = src.width; tmp.height = src.height;
    tmp.getContext('2d').putImageData(src, 0, 0);
    cv.getContext('2d').drawImage(tmp, 0, 0, cv.width, cv.height);
    tmp.width = tmp.height = 0;
    draw();
  };
  const scr = p => ({ x: ox + p.x * k, y: oy + p.y * k });
  const draw = () => {
    const pts = corners.map(scr);
    const str = pts.map(p => `${p.x},${p.y}`).join(' ');
    hole.setAttribute('points', str); line.setAttribute('points', str);
    handles.forEach((h, i) => { h.style.transform = `translate(${pts[i].x}px, ${pts[i].y}px)`; });
  };
  const showLoupe = (i) => {
    const p = scr(corners[i]);
    const L = 96, Z = 2.5;
    const dpr = cv.width / (page.w * k);
    let lx = p.x - L / 2, ly = p.y - L - 40;
    if (ly < 0) ly = p.y + 40;
    lx = Math.max(0, Math.min(stage.clientWidth - L, lx));
    Object.assign(loupe.style, { left: lx + 'px', top: ly + 'px' });
    loupe.hidden = false;
    const ctx = loupe.getContext('2d');
    const s = (L / Z) * dpr;   // ขนาดพื้นที่ต้นทางบน canvas
    const cx = (p.x - ox) * dpr, cy = (p.y - oy) * dpr;
    ctx.fillStyle = '#0A0A0A'; ctx.fillRect(0, 0, 192, 192);
    ctx.drawImage(cv, cx - s / 2, cy - s / 2, s, s, 0, 0, 192, 192);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(96, 96, 12, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#0A0A0A'; ctx.lineWidth = 1.5; ctx.stroke();
  };

  let active = -1, grab = null;
  stage.addEventListener('pointerdown', e => {
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    // จับมุมที่ใกล้นิ้วที่สุด ภายใน 44px
    let best = -1, bd = 44;
    corners.forEach((c, i) => { const p = scr(c); const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = i; } });
    if (best < 0) return;
    e.preventDefault();
    active = best;
    const p = scr(corners[best]);
    grab = { dx: p.x - x, dy: p.y - y };
    stage.setPointerCapture(e.pointerId);
    handles[best].classList.add('is-active');
    showLoupe(best);
  });
  stage.addEventListener('pointermove', e => {
    if (active < 0) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left + grab.dx, y = e.clientY - r.top + grab.dy;
    corners[active] = {
      x: Math.max(0, Math.min(page.w, (x - ox) / k)),
      y: Math.max(0, Math.min(page.h, (y - oy) / k)),
    };
    draw(); showLoupe(active);
  });
  const up = () => {
    if (active < 0) return;
    handles[active].classList.remove('is-active');
    active = -1; loupe.hidden = true;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('touchmove', e => e.preventDefault(), { passive: false });

  root.querySelector('.crop-retake').addEventListener('click', () => {
    if (isNew) {
      freePage(page);
      editing = null;
      pick(root, source);   // เปิดกล้อง/คลังภาพอีกครั้ง (ยังอยู่ในจังหวะแตะ)
      // ถ้าผู้ใช้ปิดตัวเลือกไปเฉย ๆ จะค้างหน้านี้ → กลับไปหน้าที่เหมาะเมื่อกลับมาที่แอป
      const back = () => { window.removeEventListener('focus', back); setTimeout(() => { if (!editing && !busy && view === 'corners') nextInQueue(root); }, 600); };
      window.addEventListener('focus', back);
    } else {
      view = 'adjust'; renderAdjust(root);
    }
  });
  root.querySelector('.crop-use').addEventListener('click', () => {
    page.corners = corners;
    if (isNew) { doc.pages.push(page); nextInQueue(root); }
    else { touch(page); view = 'adjust'; renderAdjust(root); }
  });

  layout();
}

/* ---------- S4 ปรับภาพ ---------- */

const PREVIEW_SIDE = 1100;

function renderAdjust(root) {
  const { page } = editing;
  document.body.classList.add('scan-pages');
  const i = doc.pages.indexOf(page);
  const before = JSON.stringify([page.rotation, page.filter, page.sharpness, page.contrast]);
  root.innerHTML = `
    <div class="scan-top adj-top">
      <h1 class="title-md">หน้า ${i + 1} <span class="adj-of">/ ${doc.pages.length}</span></h1>
      <div class="adj-tools">
        <button type="button" class="adj-ib" data-act="rotate" aria-label="หมุน">${icon('rotate-cw', 20, 2)}</button>
        <button type="button" class="adj-ib" data-act="crop" aria-label="ปรับมุมใหม่">${icon('crop', 20, 2)}</button>
        <button type="button" class="adj-ib" data-act="reset" aria-label="รีเซ็ต">${icon('rotate-ccw', 20, 2)}</button>
      </div>
    </div>
    <button type="button" class="surface adj-view" aria-label="ดูภาพใหญ่"><canvas class="adj-canvas"></canvas></button>
    <div class="seg seg-2 adj-seg" role="group" aria-label="ฟิลเตอร์">
      <button type="button" class="seg-btn" data-filter="color">สีเดิม</button>
      <button type="button" class="seg-btn" data-filter="bw">ขาวดำ</button>
    </div>
    <label class="surface adj-slider">
      <span class="adj-row"><span>ความชัด</span><b class="adj-val" data-for="sharpness"></b></span>
      <input type="range" class="adj-range" data-key="sharpness" min="0" max="100" step="1">
    </label>
    <label class="surface adj-slider">
      <span class="adj-row"><span>คอนทราสต์</span><b class="adj-val" data-for="contrast"></b></span>
      <input type="range" class="adj-range is-center" data-key="contrast" min="-50" max="50" step="1">
    </label>
    <div class="scan-bar"><button type="button" class="scan-btn primary adj-done">เสร็จ</button></div>`;

  const cv = root.querySelector('.adj-canvas');
  const box = root.querySelector('.adj-view');
  let base = null;   // ImageData หลังครอป/หมุน ก่อนฟิลเตอร์
  let raf = 0;

  const sync = () => {
    for (const b of root.querySelectorAll('[data-filter]')) b.classList.toggle('is-on', b.dataset.filter === page.filter);
    for (const r of root.querySelectorAll('.adj-range')) {
      const v = page[r.dataset.key];
      r.value = v;
      const min = +r.min, max = +r.max, pct = (v - min) / (max - min) * 100;
      if (r.classList.contains('is-center')) {
        const a = Math.min(50, pct), b = Math.max(50, pct);
        r.style.background = `linear-gradient(90deg, #D6D6DA ${a}%, var(--ink) ${a}%, var(--ink) ${b}%, #D6D6DA ${b}%)`;
      } else {
        r.style.background = `linear-gradient(90deg, var(--ink) ${pct}%, #D6D6DA ${pct}%)`;
      }
      root.querySelector(`[data-for="${r.dataset.key}"]`).textContent = r.dataset.key === 'contrast' && v > 0 ? `+${v}` : v;
    }
  };
  const paint = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!base) return;
      const d = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
      applyFilters(d, filterOpts(page));
      cv.getContext('2d').putImageData(d, 0, 0);
    });
  };
  const loadBase = async () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const maxSide = Math.min(PREVIEW_SIDE, Math.round(Math.max(box.clientWidth, box.clientHeight) * dpr));
    const g = await geometry(page, maxSide);
    if (!root.contains(cv)) { g.width = g.height = 0; return; }
    base = g.getContext('2d').getImageData(0, 0, g.width, g.height);
    cv.width = g.width; cv.height = g.height;
    g.width = g.height = 0;
    // ภาพพอดีกล่อง
    const k = Math.min((box.clientWidth - 32) / cv.width, (box.clientHeight - 32) / cv.height);
    cv.style.width = cv.width * k + 'px'; cv.style.height = cv.height * k + 'px';
    paint();
  };

  for (const b of root.querySelectorAll('[data-filter]')) {
    b.addEventListener('click', () => {
      if (page.filter === b.dataset.filter) return;
      page.filter = b.dataset.filter;
      page.contrast = defaultContrast(page.filter);
      sync(); paint();
    });
  }
  for (const r of root.querySelectorAll('.adj-range')) {
    r.addEventListener('input', () => { page[r.dataset.key] = +r.value; sync(); paint(); });
  }
  box.addEventListener('click', () => { if (base) openViewer(page, cv); });
  root.querySelector('[data-act="rotate"]').addEventListener('click', () => {
    page.rotation = (page.rotation + 90) % 360; loadBase();
  });
  root.querySelector('[data-act="crop"]').addEventListener('click', () => {
    editing = { page, isNew: false }; view = 'corners'; renderCorners(root);
  });
  root.querySelector('[data-act="reset"]').addEventListener('click', () => {
    page.rotation = 0; page.filter = doc.filter;
    page.sharpness = DEFAULT_SHARPNESS; page.contrast = defaultContrast(page.filter);
    sync(); loadBase();
  });
  root.querySelector('.adj-done').addEventListener('click', () => {
    if (JSON.stringify([page.rotation, page.filter, page.sharpness, page.contrast]) !== before) touch(page);
    editing = null; view = 'pages'; renderPages(root);
  });

  sync();
  loadBase();
}

/* ---------- ดูภาพใหญ่ (จาก S4) ---------- */
// เต็มจอ พื้นเข้ม · ถ่างสองนิ้วซูม · แตะสองครั้งซูม 2.5 เท่า/กลับ · ลากเลื่อนตอนซูม · แตะครั้งเดียวหรือปุ่ม × ปิด

function openViewer(page, previewCanvas) {
  const ov = document.createElement('div');
  ov.className = 'viewer';
  ov.innerHTML = `
    <img class="viewer-img" alt="" draggable="false">
    <button type="button" class="viewer-close" aria-label="ปิด">${icon('x', 22, 2)}</button>`;
  document.body.appendChild(ov);
  document.body.classList.add('modal-open');
  const img = ov.querySelector('.viewer-img');
  img.src = previewCanvas.toDataURL('image/jpeg', 0.9);
  // แทนด้วยภาพความละเอียดเต็มเมื่อพร้อม
  let fullUrl = null, closed = false;
  processed(page, MAX_SIDE).then(c => toBlob(c, 'image/jpeg', 0.9).then(b => {
    c.width = c.height = 0;
    if (closed) return;
    fullUrl = URL.createObjectURL(b); img.src = fullUrl;
  })).catch(() => {});

  let scale = 1, tx = 0, ty = 0;
  const apply = (anim) => {
    img.style.transition = anim ? 'transform .2s ease' : 'none';
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  };
  const clamp = () => {
    if (scale <= 1) { scale = 1; tx = ty = 0; return; }
    const mx = img.clientWidth * (scale - 1) / 2, my = img.clientHeight * (scale - 1) / 2;
    tx = Math.max(-mx, Math.min(mx, tx)); ty = Math.max(-my, Math.min(my, ty));
  };
  const close = () => {
    closed = true;
    if (fullUrl) URL.revokeObjectURL(fullUrl);
    ov.remove();
    document.body.classList.remove('modal-open');
  };
  ov.querySelector('.viewer-close').addEventListener('click', close);

  const pts = new Map();
  let start = null, moved = false, lastTap = 0, tapTimer = 0;
  ov.addEventListener('pointerdown', e => {
    if (e.target.closest('.viewer-close')) return;
    ov.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = pts.size > 1 ? true : false;
    start = snapshot();
  });
  const snapshot = () => {
    const p = [...pts.values()];
    const c = p.length > 1 ? { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 } : p[0];
    const d = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
    return { c, d, scale, tx, ty, n: p.length };
  };
  ov.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = snapshot();
    if (now.n !== start.n) { start = now; return; }
    const dx = now.c.x - start.c.x, dy = now.c.y - start.c.y;
    if (Math.hypot(dx, dy) > 6) moved = true;
    if (now.n > 1 && start.d) {
      scale = Math.max(1, Math.min(5, start.scale * now.d / start.d));
    }
    tx = start.tx + dx; ty = start.ty + dy;
    clamp(); apply(false);
  });
  const up = e => {
    pts.delete(e.pointerId);
    start = snapshot();
    if (pts.size || moved) return;
    const t = Date.now();
    if (t - lastTap < 300) {
      clearTimeout(tapTimer); lastTap = 0;
      if (scale > 1) { scale = 1; tx = ty = 0; }
      else {
        // ซูมเข้าตรงจุดที่แตะ
        const r = ov.getBoundingClientRect();
        scale = 2.5;
        tx = -(e.clientX - r.left - r.width / 2) * 1.5;
        ty = -(e.clientY - r.top - r.height / 2) * 1.5;
        clamp();
      }
      apply(true);
    } else {
      lastTap = t;
      tapTimer = setTimeout(() => { if (scale === 1) close(); }, 300);
    }
  };
  ov.addEventListener('pointerup', up);
  ov.addEventListener('pointercancel', e => { pts.delete(e.pointerId); });
  ov.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
}
