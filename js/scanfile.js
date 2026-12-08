// สแกนเอกสาร: กติกาชื่อไฟล์ + เขียน PDF เอง (ไม่ใช้ไลบรารี) · ไม่แตะ DOM เพื่อทดสอบด้วย node ได้

export const DOC_TYPES = ['ใบเสร็จ', 'ใบกำกับภาษี', 'ใบรับรองแพทย์', 'อื่น ๆ'];
export const OTHER = 'อื่น ๆ';

const pad = n => String(n).padStart(2, '0');
export const dateStamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const BAD = /[\/\\:*?"<>|]/g;
export const sanitize = s => s.replace(BAD, '').trim();

// ชื่อที่เติมให้อัตโนมัติ (ไม่มีนามสกุล): {ประเภท}_{ชื่อ}_{YYYY-MM-DD}
export function autoBase({ type, other = '', owner = '', date = new Date() }) {
  const t = type === OTHER ? (sanitize(other) || 'เอกสาร') : type;
  const o = sanitize(owner);
  return [t, o, dateStamp(date)].filter(Boolean).join('_');
}

// ชื่อในช่อง → ชื่อไฟล์จริง
// pdf: ไฟล์เดียว เติม .pdf ถ้าไม่มี · png หรือ pdf แยก: หน้าละไฟล์ _1, _2 … (หน้าเดียวไม่เติมเลข)
// split: pdf แยกหน้าละไฟล์ (png แยกเสมอ)
export function fileNames(input, format, pageCount, split = false) {
  const base = sanitize(input).replace(/\.(pdf|png)$/i, '').trim() || 'เอกสาร';
  if (format === 'pdf' && !split) return [`${base}.pdf`];
  if (pageCount <= 1) return [`${base}.${format}`];
  return Array.from({ length: pageCount }, (_, i) => `${base}_${i + 1}.${format}`);
}

// ช่องชื่อไฟล์แสดงอะไร: pdf มีนามสกุล, png ไม่มี
export const displayName = (base, format, multi = false) => (format === 'pdf' && !multi) ? `${base}.pdf` : base;

/* ---------- PDF ---------- */
// pages: [{ jpeg: Uint8Array, w, h }] → Uint8Array ของไฟล์ PDF
// A4 595×842pt แนวตามสัดส่วนภาพ ภาพพอดีหน้า (ไม่ยืด) อยู่กลางหน้า พื้นขาว
export function buildPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  let size = 0;
  const offsets = [];
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); size += b.length; };
  const obj = (n, body) => { offsets[n] = size; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };

  const n = pages.length;
  // หมายเลขอ็อบเจกต์: 1 catalog, 2 pages, แล้วหน้าละ 3 ตัว (page, image, content)
  const pageId = i => 3 + i * 3, imgId = i => 4 + i * 3, cntId = i => 5 + i * 3;

  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`));

  pages.forEach((p, i) => {
    const land = p.w > p.h;
    const W = land ? 842 : 595, H = land ? 595 : 842;
    const k = Math.min(W / p.w, H / p.h);
    const dw = +(p.w * k).toFixed(2), dh = +(p.h * k).toFixed(2);
    const x = +((W - dw) / 2).toFixed(2), y = +((H - dh) / 2).toFixed(2);
    const content = `q ${dw} 0 0 ${dh} ${x} ${y} cm /Im0 Do Q`;
    obj(pageId(i), () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${imgId(i)} 0 R >> >> /Contents ${cntId(i)} 0 R >>`));
    obj(imgId(i), () => {
      put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      put(p.jpeg);
      put('\nendstream');
    });
    obj(cntId(i), () => put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  });

  const total = 3 + n * 3;
  const xref = size;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) put(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
