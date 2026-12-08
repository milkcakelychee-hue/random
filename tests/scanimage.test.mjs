import { homography, applyH, detectCorners, warp, warpSize, applyFilters } from '../js/scanimage.js';

let fail = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fail++; console.log(`✗ ${msg} ${extra}`); } };
const img = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });

// homography ส่งจุดตรงตามที่กำหนด
const from = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 140 }, { x: 0, y: 140 }];
const to = [{ x: 30, y: 20 }, { x: 180, y: 40 }, { x: 170, y: 230 }, { x: 20, y: 210 }];
const H = homography(from, to);
from.forEach((p, i) => { const q = applyH(H, p.x, p.y); ok(Math.hypot(q.x - to[i].x, q.y - to[i].y) < 1e-6, 'homography จุดที่ ' + i); });

// วาดกระดาษเอียงสว่างบนโต๊ะเข้ม แล้วหามุม
const W = 200, Hh = 256, pic = img(W, Hh);
const inside = (x, y, q) => q.every((a, i) => { const b = q[(i + 1) % 4]; return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0; });
for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
  const v = inside(x + 0.5, y + 0.5, to) ? 235 : 60 + ((x * 7 + y * 3) % 20);
  const i = (y * W + x) * 4; pic.data[i] = pic.data[i + 1] = pic.data[i + 2] = v; pic.data[i + 3] = 255;
}
const c = detectCorners(pic);
ok(c, 'หามุมเจอ');
if (c) c.forEach((p, i) => ok(Math.hypot(p.x - to[i].x, p.y - to[i].y) < 5, 'มุมที่ ' + i + ' ใกล้จริง', JSON.stringify(p)));

// ภาพเรียบสีเดียว → หาไม่เจอ (ให้ใช้กรอบเต็มภาพ)
const flat = img(100, 100); flat.data.fill(128);
ok(detectCorners(flat) === null, 'ภาพเรียบ → null');

// ดัดภาพ: กระดาษที่ดัดแล้วต้องสว่างเกือบทั้งหมด
const sz = warpSize(to, 1000);
const out = warp(pic, to, img(sz.w, sz.h));
let bright = 0; for (let i = 0; i < out.data.length; i += 4) if (out.data[i] > 200) bright++;
ok(bright / (sz.w * sz.h) > 0.97, 'ดัดแล้วได้แต่กระดาษ', bright / (sz.w * sz.h));
ok(warpSize(to, 50).w <= 50 && warpSize(to, 50).h <= 50, 'จำกัดด้านยาว');

// ขาวดำ: พื้นที่มีเงาไล่ระดับกลายเป็นขาว ตัวหนังสือเข้ม
const doc = img(120, 120);
for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) {
  const shade = 150 + x * 0.6;               // พื้นกระดาษมีเงา
  const ink = (y > 50 && y < 56 && x > 20 && x < 100);
  const v = ink ? 40 : shade; const i = (y * 120 + x) * 4;
  doc.data[i] = v; doc.data[i + 1] = v * 0.95; doc.data[i + 2] = v * 0.9; doc.data[i + 3] = 255;
}
applyFilters(doc, { filter: 'bw', sharpness: 30, contrast: 20 });
const px = (x, y) => doc.data[(y * 120 + x) * 4];
ok(px(5, 10) > 235 && px(115, 10) > 235, 'พื้นเงาเป็นขาว', `${px(5, 10)} ${px(115, 10)}`);
ok(px(60, 53) < 60, 'ตัวหนังสือดำ', px(60, 53));
ok(doc.data[(10 * 120 + 5) * 4] === doc.data[(10 * 120 + 5) * 4 + 2], 'ขาวดำไม่มีสี');

// สีเดิม คอนทราสต์ 0 ความชัด 0 → ภาพไม่เปลี่ยน
const col = img(4, 4); for (let i = 0; i < col.data.length; i++) col.data[i] = (i * 37) % 256;
const before = Array.from(col.data);
for (let i = 3; i < before.length; i += 4) before[i] = 255;
applyFilters(col, { filter: 'color', sharpness: 0, contrast: 0 });
ok(Array.from(col.data).every((v, i) => Math.abs(v - before[i]) <= 1), 'สีเดิมค่า 0 ไม่เปลี่ยน');

console.log(fail ? `ไม่ผ่าน ${fail} ข้อ` : 'ผ่านทุกข้อ');
process.exit(fail ? 1 : 0);
