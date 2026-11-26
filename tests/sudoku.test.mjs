// รัน: node tests/sudoku.test.mjs
import { generate, difficultyOf, countSolutions, conflicts, isSolved, PEERS } from '../js/sudoku.js';

let fail = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want), ok = g === w;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  →  ${g}${ok ? '' : `  (ต้องเป็น ${w})`}`);
};
const validFull = g => {
  for (let i = 0; i < 81; i++) if (!g[i] || PEERS[i].some(p => g[p] === g[i])) return false;
  return true;
};

eq('ช่องข้างเคียงมี 20 ช่อง', PEERS[40].length, 20);
eq('ความยาก ด่าน 1 / 10 / 11 / 30 / 31', [1, 10, 11, 30, 31].map(l => difficultyOf(l).label), ['ง่าย', 'ง่าย', 'ปานกลาง', 'ปานกลาง', 'ยาก']);

const t0 = Date.now();
for (const level of [1, 2, 12, 31, 50, 100]) {
  const g = generate(level);
  const givens = g.puzzle.filter(Boolean).length;
  eq(`ด่าน ${level}: เฉลยถูกกติกา`, validFull(g.solution), true);
  eq(`ด่าน ${level}: โจทย์ตรงกับเฉลย`, g.puzzle.every((v, i) => !v || v === g.solution[i]), true);
  eq(`ด่าน ${level}: คำตอบเดียว`, countSolutions(g.puzzle.slice(), 2), 1);
  eq(`ด่าน ${level}: เลขโจทย์ ≈ เป้า ${g.difficulty.givens} (ได้ ${givens})`, givens >= g.difficulty.givens && givens <= g.difficulty.givens + 6, true);
}
const ms = Date.now() - t0;
eq(`สร้าง 6 ด่านเร็วพอ (${ms} ms, ต่ำกว่า 3000)`, ms < 3000, true);

eq('ด่านเดิมได้โจทย์เดิม', generate(12).puzzle.join(''), generate(12).puzzle.join(''));
eq('ด่านต่างกันได้โจทย์ต่างกัน', generate(12).puzzle.join('') !== generate(13).puzzle.join(''), true);

const g = generate(5);
const grid = g.puzzle.slice();
const empty = grid.indexOf(0);
const r = Math.floor(empty / 9);
const rowVal = grid.slice(r * 9, r * 9 + 9).find(Boolean);
grid[empty] = rowVal;
eq('ใส่เลขซ้ำในแถว → ฟ้องทั้ง 2 ช่อง', conflicts(grid).has(empty) && conflicts(grid).size === 2, true);
eq('โจทย์เปล่าไม่มีเลขซ้ำ', conflicts(g.puzzle).size, 0);
eq('ยังไม่ครบ → ยังไม่ผ่าน', isSolved(g.puzzle), false);
eq('เติมตามเฉลย → ผ่าน', isSolved(g.solution), true);

console.log(fail ? `\n${fail} ข้อไม่ผ่าน` : '\nผ่านทุกข้อ');
process.exit(fail ? 1 : 0);
