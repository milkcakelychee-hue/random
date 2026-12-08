import { icon } from '../icons.js';
import { toolHead } from './toolhead.js';
import { getPrefs, setPrefs } from '../storage.js';
import { DOC_TYPES, OTHER, autoBase, fileNames, displayName, buildPdf } from '../scanfile.js';

// สแกนเอกสาร: S1 เริ่ม → (S2 ปรับมุม: ขั้นที่ 4) → S3 หน้าเอกสาร → (S4 ปรับภาพ: ขั้นที่ 6) → (S5 ส่งออก: ขั้นที่ 3)
// ภาพอยู่ในหน่วยความจำเท่านั้น ห้ามเก็บลง localStorage / IndexedDB

const MAX_SIDE = 2000;   // ด้านยาวสุดของภาพที่ใช้ทำงาน/ส่งออก
const THUMB_SIDE = 480;  // รูปย่อในตาราง

// สถานะของเอกสารที่กำลังทำ (หายเมื่อปิดแอป)
const doc = { pages: [], filter: null };
let nextId = 1;
let view = 'start';      // 'start' | 'pages' | 'export'
let busy = false;

export function render(root) {
  if (!doc.filter) doc.filter = getPrefs().scanLastFilter === 'color' ? 'color' : 'bw';
  if (view === 'export' && doc.pages.length) renderExport(root);
  else if (view === 'pages' && doc.pages.length) renderPages(root);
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
  const thumb = drawScaled(full, THUMB_SIDE);
  const thumbBlob = await toBlob(thumb, 'image/jpeg', 0.85);
  full.width = full.height = thumb.width = thumb.height = 0;   // คืนหน่วยความจำ canvas (สำคัญบน iOS)
  return {
    id: nextId++,
    originalBlob: blob,
    thumbUrl: URL.createObjectURL(thumbBlob),
    corners: null, rotation: 0,
    sharpness: 30, contrast: null,
  };
}

function freePage(p) { URL.revokeObjectURL(p.thumbUrl); }

function clearDoc() {
  doc.pages.forEach(freePage);
  doc.pages = [];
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
          try { doc.pages.push(await makePage(f)); } catch {}
        }
      } finally {
        busy = false;
        root.classList.remove('is-busy');
      }
      if (doc.pages.length) { view = 'pages'; renderPages(root); }
    });
  }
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
    <header class="scan-top">
      <button type="button" class="scan-cancel">ยกเลิก</button>
    </header>
    <h1 class="title-md scan-title">เอกสาร <span>(${n} หน้า)</span></h1>
    <div class="seg seg-2 scan-seg" role="group" aria-label="ฟิลเตอร์">
      <button type="button" class="seg-btn ${doc.filter === 'color' ? 'is-on' : ''}" data-filter="color">สีเดิม</button>
      <button type="button" class="seg-btn ${doc.filter === 'bw' ? 'is-on' : ''}" data-filter="bw">ขาวดำ</button>
    </div>
    <div class="scan-grid">
      ${doc.pages.map((p, i) => `
        <div class="scan-thumb surface" data-id="${p.id}">
          <img src="${p.thumbUrl}" alt="หน้า ${i + 1}" class="scan-img f-${doc.filter}" draggable="false">
          <span class="scan-num">${i + 1}</span>
          <button type="button" class="scan-del" aria-label="ลบหน้า ${i + 1}"><span>${icon('trash', 16, 2)}</span></button>
        </div>`).join('')}
      <button type="button" class="scan-add">
        <span class="scan-plus">${icon('plus', 22, 2)}</span>เพิ่มหน้า
      </button>
    </div>
    <p class="scan-hint">แตะเพื่อปรับภาพ · กดค้างแล้วลากเพื่อเรียงหน้า</p>
    <div class="scan-bar"><button type="button" class="scan-btn primary scan-next">ถัดไป</button></div>
    <div class="scrim" hidden>
      <div class="pop scan-pick" role="dialog" aria-modal="true" tabindex="-1">
        <button type="button" class="scan-btn primary" data-pick="camera">${icon('camera', 20, 2)}ถ่ายเอกสาร</button>
        <button type="button" class="scan-btn surface" data-pick="library">${icon('image', 20, 2)}เลือกจากรูปภาพ</button>
        <button type="button" class="pop-cancel">ยกเลิก</button>
      </div>
      <div class="pop scan-confirm" role="dialog" aria-modal="true" aria-labelledby="discard-title" tabindex="-1">
        <h2 id="discard-title" class="pop-title">ทิ้งเอกสารนี้ไหม?</h2>
        <button type="button" class="pop-danger">ทิ้ง</button>
        <button type="button" class="pop-cancel">กลับไปแก้ต่อ</button>
      </div>
    </div>
    ${fileInputs}`;
  document.body.classList.add('scan-pages');
  wireInputs(root);

  // ฟิลเตอร์ใช้กับทุกหน้า และจำไว้ครั้งหน้า
  for (const b of root.querySelectorAll('[data-filter]')) {
    b.addEventListener('click', () => {
      doc.filter = b.dataset.filter;
      setPrefs({ scanLastFilter: doc.filter });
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

  root.querySelector('.scan-add').addEventListener('click', () => open(pickPop));
  root.querySelector('.scan-cancel').addEventListener('click', () => open(confirmPop));
  root.querySelector('.pop-danger').addEventListener('click', () => {
    close(); clearDoc(); built = null; out.type = DOC_TYPES[0]; out.other = ''; out.edited = false; view = 'start'; leavePages(); renderStart(root);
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

  wireReorder(root);
}

function leavePages() { document.body.classList.remove('scan-pages', 'modal-open'); }
window.addEventListener('hashchange', () => { if (location.hash !== '#/scan') document.body.classList.remove('scan-pages'); });

/* ---------- กดค้างแล้วลากเพื่อเรียง ---------- */

function wireReorder(root) {
  const grid = root.querySelector('.scan-grid');
  const HOLD_MS = 350, SLOP = 8;
  let timer = null, drag = null, start = null;

  const thumbs = () => [...grid.querySelectorAll('.scan-thumb')];

  grid.addEventListener('pointerdown', e => {
    const t = e.target.closest('.scan-thumb');
    if (!t || e.target.closest('.scan-del')) return;
    start = { x: e.clientX, y: e.clientY, el: t, id: e.pointerId };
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
      // ขั้นที่ 6: แตะรูปย่อ → S4 ปรับภาพ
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
const out = { type: DOC_TYPES[0], other: '', name: null, edited: false, format: null };
let built = null;   // { key, files: Blob[] } หรือ { key, promise }

const decode = blob => loadImage(blob);

// สร้างข้อมูลไฟล์ (ไม่รวมชื่อ) ไว้ก่อนแตะ เพื่อให้ navigator.share ยังอยู่ในจังหวะแตะของผู้ใช้
async function buildBlobs(format) {
  if (format === 'pdf') {
    const pages = [];
    for (const p of doc.pages) {
      const img = await decode(p.originalBlob);
      const c = drawScaled(img, MAX_SIDE);
      const jpeg = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.8)).arrayBuffer());
      pages.push({ jpeg, w: c.width, h: c.height });
      c.width = c.height = 0;
    }
    return [new Blob([buildPdf(pages)], { type: 'application/pdf' })];
  }
  const blobs = [];
  for (const p of doc.pages) {
    const img = await decode(p.originalBlob);
    const c = drawScaled(img, MAX_SIDE);
    blobs.push(await toBlob(c, 'image/png'));
    c.width = c.height = 0;
  }
  return blobs;
}

const buildKey = () => out.format + ':' + doc.pages.map(p => p.id).join(',');

function ensureBuilt(onReady) {
  const key = buildKey();
  if (built && built.key === key) {
    if (built.files) return built.files;
    built.promise.then(() => built && built.key === key && onReady());
    return null;
  }
  const job = { key };
  job.promise = buildBlobs(out.format).then(f => { job.files = f; if (built === job) onReady(); });
  built = job;
  return null;
}

function renderExport(root) {
  document.body.classList.add('scan-pages');
  if (!out.format) out.format = getPrefs().scanLastFormat === 'png' ? 'png' : 'pdf';
  const owner = getPrefs().fileOwnerName;
  const n = doc.pages.length;
  if (!out.edited) out.name = autoBase({ type: out.type, other: out.other, owner });
  const F = out.format.toUpperCase();
  const names = fileNames(out.name, out.format, n);

  root.innerHTML = `
    <header class="tool-head"><button type="button" class="back-btn surface scan-back" aria-label="ย้อนกลับ">${icon('arrow-left', 22)}</button></header>
    <h1 class="title-md scan-title">ส่งออก ${F}</h1>
    <p class="scan-sub">${n} หน้า</p>
    <p class="scan-label">รูปแบบไฟล์</p>
    <div class="seg seg-2" role="group" aria-label="รูปแบบไฟล์">
      <button type="button" class="seg-btn ${out.format === 'pdf' ? 'is-on' : ''}" data-format="pdf">PDF</button>
      <button type="button" class="seg-btn ${out.format === 'png' ? 'is-on' : ''}" data-format="png">PNG</button>
    </div>
    <p class="scan-label">ประเภทเอกสาร</p>
    <div class="scan-types">
      ${DOC_TYPES.map(t => `<button type="button" class="scan-type ${t === out.type ? 'is-on' : ''}" data-type="${t}">${t}</button>`).join('')}
    </div>
    ${out.type === OTHER ? `<input type="text" class="surface scan-field scan-other" placeholder="พิมพ์ประเภทเอกสาร" value="${esc(out.other)}" autocomplete="off" enterkeyhint="done">` : ''}
    <p class="scan-label">ชื่อไฟล์</p>
    <input type="text" class="surface scan-field scan-name" value="${esc(displayName(out.name, out.format))}" autocomplete="off" enterkeyhint="done" spellcheck="false">
    ${out.format === 'png' && n > 1 ? `<p class="scan-note scan-count">ได้ ${n} ไฟล์ · ${esc(names[0])} ถึง _${n}.png</p>` : ''}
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
      nameEl.value = displayName(out.name, out.format);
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
    if (c) c.textContent = `ได้ ${n} ไฟล์ · ${fileNames(out.name, 'png', n)[0]} ถึง _${n}.png`;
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
    const names = fileNames(out.name, out.format, n);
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
    finish(root);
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

// ส่งออกเสร็จ → ล้างทุกอย่าง กลับ S1
function finish(root) {
  clearDoc();
  built = null;
  out.type = DOC_TYPES[0]; out.other = ''; out.name = null; out.edited = false; out.format = null;
  view = 'start';
  leavePages();
  renderStart(root);
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
