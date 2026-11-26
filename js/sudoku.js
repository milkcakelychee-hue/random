// ซูโดกุ: สร้างโจทย์ตามเลขด่าน (ด่านเดิมได้โจทย์เดิมเสมอ · คำตอบเดียว) + ตรวจเลขซ้ำ · ไม่แตะ DOM

// ความยากตามด่าน · givens = จำนวนเลขโจทย์ที่ตั้งเป้า (เหลือมากกว่านี้ได้ถ้าเอาออกแล้วคำตอบไม่เดียว)
export function difficultyOf(level) {
  if (level <= 10) return { key: 'easy', label: 'ง่าย', givens: 40 };
  if (level <= 30) return { key: 'medium', label: 'ปานกลาง', givens: 32 };
  return { key: 'hard', label: 'ยาก', givens: 27 };
}

// สุ่มแบบกำหนดเมล็ดได้ (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (arr, rand) => {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
};

// ช่องที่อยู่แถว/คอลัมน์/กล่องเดียวกัน (ไม่รวมตัวเอง)
export const PEERS = Array.from({ length: 81 }, (_, i) => {
  const r = Math.floor(i / 9), c = i % 9, br = r - (r % 3), bc = c - (c % 3);
  const s = new Set();
  for (let k = 0; k < 9; k++) { s.add(r * 9 + k); s.add(k * 9 + c); }
  for (let y = br; y < br + 3; y++) for (let x = bc; x < bc + 3; x++) s.add(y * 9 + x);
  s.delete(i);
  return [...s];
});

const canPlace = (g, i, v) => PEERS[i].every(p => g[p] !== v);

function fill(g, rand) {
  const i = g.indexOf(0);
  if (i < 0) return true;
  for (const v of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rand)) {
    if (canPlace(g, i, v)) { g[i] = v; if (fill(g, rand)) return true; }
  }
  g[i] = 0;
  return false;
}

// นับคำตอบ (หยุดเมื่อถึง limit) · เลือกช่องที่มีตัวเลือกน้อยสุดก่อนเพื่อให้เร็ว
export function countSolutions(g, limit = 2) {
  let best = -1, bestOpts = null;
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue;
    const opts = [];
    for (let v = 1; v <= 9; v++) if (canPlace(g, i, v)) opts.push(v);
    if (!opts.length) return 0;
    if (!bestOpts || opts.length < bestOpts.length) { best = i; bestOpts = opts; if (opts.length === 1) break; }
  }
  if (best < 0) return 1;
  let n = 0;
  for (const v of bestOpts) {
    g[best] = v;
    n += countSolutions(g, limit - n);
    if (n >= limit) break;
  }
  g[best] = 0;
  return n;
}

// โจทย์ของด่าน: { level, difficulty, puzzle: number[81] (0 = ว่าง), solution: number[81] }
export function generate(level) {
  const rand = rng(level * 2654435761 + 12345);
  const solution = Array(81).fill(0);
  fill(solution, rand);
  const puzzle = solution.slice();
  const diff = difficultyOf(level);
  let givens = 81;
  for (const i of shuffle([...Array(81).keys()], rand)) {
    if (givens <= diff.givens) break;
    const keep = puzzle[i];
    puzzle[i] = 0;
    if (countSolutions(puzzle.slice(), 2) !== 1) puzzle[i] = keep;
    else givens--;
  }
  return { level, difficulty: diff, puzzle, solution };
}

// ช่องที่มีเลขซ้ำกับช่องอื่นในแถว/คอลัมน์/กล่องเดียวกัน
export function conflicts(grid) {
  const out = new Set();
  for (let i = 0; i < 81; i++) {
    if (!grid[i]) continue;
    for (const p of PEERS[i]) if (grid[p] === grid[i]) { out.add(i); out.add(p); }
  }
  return out;
}

export const filledCount = grid => grid.filter(Boolean).length;
// ผ่านด่าน: เติมครบ 81 ช่องและไม่มีเลขซ้ำ (คำตอบเดียว จึงเท่ากับเฉลย)
export const isSolved = grid => filledCount(grid) === 81 && conflicts(grid).size === 0;
