// สแกนเอกสาร: งานภาพล้วน ๆ บน ImageData-like ({ width, height, data }) ไม่แตะ DOM → ทดสอบด้วย node ได้
// หาขอบกระดาษ · ดัดภาพ (perspective) · ฟิลเตอร์ สีเดิม/ขาวดำ · ความชัด · คอนทราสต์

export const DEFAULT_SHARPNESS = 30;
export const defaultContrast = filter => (filter === 'bw' ? 20 : 0);

/* ---------- homography ---------- */

// แก้สมการ 8×8 ด้วย Gaussian elimination
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}

// H ที่ส่ง from[i] → to[i] (จุดละ {x,y} 4 จุด)
export function homography(from, to) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i], { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  return [...h, 1];
}

export const applyH = (h, x, y) => {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ขนาดภาพหลังดัด: ใช้ความยาวขอบเฉลี่ย แล้วย่อให้ด้านยาวไม่เกิน maxSide
export function warpSize(c, maxSide) {
  const w = (dist(c[0], c[1]) + dist(c[3], c[2])) / 2;
  const h = (dist(c[0], c[3]) + dist(c[1], c[2])) / 2;
  const k = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

// ดัดภาพ: corners = [บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย] เป็นพิกเซลของ src · out ต้องมี width/height/data
// ถ้า out เล็กกว่าพื้นที่ต้นทางมาก ใช้เฉลี่ยหลายจุด (2×2) ลดรอยหยัก
export function warp(src, corners, out) {
  const W = out.width, H = out.height;
  const h = homography(
    [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }],
    corners,
  );
  const sw = src.width, sh = src.height, s = src.data, o = out.data;
  const ratio = Math.max(dist(corners[0], corners[1]) / W, dist(corners[0], corners[3]) / H);
  const offs = ratio > 2 ? [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] : [[0.5, 0.5]];
  const inv = 1 / offs.length;
  let i = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i += 4) {
      let r = 0, g = 0, bl = 0;
      for (const [ox, oy] of offs) {
        const X = x + ox, Y = y + oy;
        const w = h[6] * X + h[7] * Y + h[8];
        let u = (h[0] * X + h[1] * Y + h[2]) / w - 0.5;
        let v = (h[3] * X + h[4] * Y + h[5]) / w - 0.5;
        if (u < 0) u = 0; else if (u > sw - 1) u = sw - 1;
        if (v < 0) v = 0; else if (v > sh - 1) v = sh - 1;
        const x0 = u | 0, y0 = v | 0, x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
        const fx = u - x0, fy = v - y0;
        const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        r += s[a] * w00 + s[b] * w10 + s[c] * w01 + s[d] * w11;
        g += s[a + 1] * w00 + s[b + 1] * w10 + s[c + 1] * w01 + s[d + 1] * w11;
        bl += s[a + 2] * w00 + s[b + 2] * w10 + s[c + 2] * w01 + s[d + 2] * w11;
      }
      o[i] = r * inv; o[i + 1] = g * inv; o[i + 2] = bl * inv; o[i + 3] = 255;
    }
  }
  return out;
}

export const fullCorners = (w, h) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];

/* ---------- หาขอบกระดาษ ---------- */
// ใช้กับภาพย่อ (ด้านยาว ~256px): กระดาษสว่างบนพื้นเข้มกว่า
// เทาเบลอ → Otsu → ก้อนสว่างที่ใหญ่สุด (ไม่นับที่แตะขอบภาพทุกด้าน) → มุมจากจุดสุดขั้ว
// คืนค่ามุมในพิกัดภาพย่อ หรือ null ถ้าหาไม่เจอ
export function detectCorners(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const b = boxBlur(g, w, h, 2);

  // Otsu
  const hist = new Array(256).fill(0);
  for (let i = 0; i < n; i++) hist[Math.min(255, b[i] | 0)]++;
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; th = t; }
  }

  // ก้อนสว่างที่ใหญ่สุด
  const lab = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let bestLabel = -1, bestSize = 0, label = 0;
  for (let i = 0; i < n; i++) {
    if (lab[i] !== -1 || b[i] <= th) continue;
    let sp = 0, size = 0;
    stack[sp++] = i; lab[i] = label;
    while (sp) {
      const p = stack[--sp]; size++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && lab[p - 1] === -1 && b[p - 1] > th) { lab[p - 1] = label; stack[sp++] = p - 1; }
      if (x < w - 1 && lab[p + 1] === -1 && b[p + 1] > th) { lab[p + 1] = label; stack[sp++] = p + 1; }
      if (y > 0 && lab[p - w] === -1 && b[p - w] > th) { lab[p - w] = label; stack[sp++] = p - w; }
      if (y < h - 1 && lab[p + w] === -1 && b[p + w] > th) { lab[p + w] = label; stack[sp++] = p + w; }
    }
    if (size > bestSize) { bestSize = size; bestLabel = label; }
    label++;
  }
  if (bestLabel < 0) return null;
  const frac = bestSize / n;
  if (frac < 0.12 || frac > 0.97) return null;

  // มุม = จุดสุดขั้วของ x+y และ x−y
  let tl = null, tr = null, br = null, bl = null;
  let mTL = Infinity, mTR = -Infinity, mBR = -Infinity, mBL = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (lab[y * w + x] !== bestLabel) continue;
    const s = x + y, d = x - y;
    if (s < mTL) { mTL = s; tl = { x, y }; }
    if (s > mBR) { mBR = s; br = { x: x + 1, y: y + 1 }; }
    if (d > mTR) { mTR = d; tr = { x: x + 1, y }; }
    if (d < mBL) { mBL = d; bl = { x, y: y + 1 }; }
  }
  const quad = [tl, tr, br, bl];
  // ต้องเป็นสี่เหลี่ยมที่สมเหตุสมผล (พื้นที่ใกล้กับก้อนที่เจอ)
  const area = Math.abs(quad.reduce((a, p, i) => { const q = quad[(i + 1) % 4]; return a + p.x * q.y - q.x * p.y; }, 0)) / 2;
  if (area < bestSize * 0.75 || area > bestSize * 1.4) return null;
  return quad;
}

/* ---------- ฟิลเตอร์ ---------- */

// box blur แยกแกน (ใช้ซ้ำในหาขอบและขาวดำ)
export function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / k;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / k;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

// ปรับภาพในที่ (in place): filter 'color' | 'bw', sharpness 0..100, contrast -50..50
export function applyFilters(img, { filter, sharpness, contrast }) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const chans = filter === 'bw' ? 1 : 3;
  const planes = [];

  if (filter === 'bw') {
    // ขาวดำแบบสแกน: หารด้วยพื้นหลังที่เบลอมาก ๆ ให้พื้นขาวเรียบ ตัวอักษรดำ (ไม่ตัดแข็งแบบ threshold)
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const r = Math.max(4, Math.round(Math.max(w, h) / 40));
    const bg = boxBlur(boxBlur(g, w, h, r), w, h, r);
    for (let i = 0; i < n; i++) {
      let v = (g[i] / Math.max(bg[i], 1)) * 255;
      // ยกพื้นเกือบขาวให้ขาวสนิท กดเงาให้เข้ม
      v = (v - 40) * (255 / 200);
      g[i] = v;
    }
    planes.push(g);
  } else {
    for (let c = 0; c < 3; c++) {
      const p = new Float32Array(n);
      for (let i = 0; i < n; i++) p[i] = data[i * 4 + c];
      planes.push(p);
    }
  }

  // ความชัด: unsharp mask (3×3)
  const amt = (sharpness / 100) * 1.6;
  if (amt > 0) {
    for (let c = 0; c < chans; c++) {
      const p = planes[c], bl = boxBlur(p, w, h, 1);
      for (let i = 0; i < n; i++) p[i] += amt * (p[i] - bl[i]);
    }
  }

  // คอนทราสต์รอบค่ากลาง 128
  const C = contrast * 2.2;
  const f = (259 * (C + 255)) / (255 * (259 - C));
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      let v = planes[chans === 1 ? 0 : c][i];
      v = f * (v - 128) + 128;
      data[i * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    data[i * 4 + 3] = 255;
  }
  return img;
}
