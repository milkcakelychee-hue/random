import { toolHead } from './toolhead.js';
import { icon } from '../icons.js';
import { getSudoku, setSudoku } from '../storage.js';
import { generate, conflicts, filledCount, isSolved, difficultyOf, PEERS } from '../sudoku.js';

const PENCIL = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/></svg>';
const ERASE = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z"/><path d="m18 9-6 6"/><path d="m12 9 6 6"/></svg>';
const UNDO = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const CHECK = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
const RESTART = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';

export function render(root) {
  const saved = getSudoku();
  const game = generate(saved.level);
  const valid = Array.isArray(saved.grid) && saved.grid.length === 81 && saved.grid.every((v, i) => !game.puzzle[i] || v === game.puzzle[i]);
  const s = {
    level: saved.level,
    grid: valid ? saved.grid.slice() : game.puzzle.slice(),
    notes: valid && Array.isArray(saved.notes) && saved.notes.length === 81 ? saved.notes.slice() : Array(81).fill(''),
    sel: -1,
    pencil: false,
    check: !!saved.check,
    history: [],
  };
  const given = i => game.puzzle[i] !== 0;
  const save = () => setSudoku({ level: s.level, grid: s.grid, notes: s.notes, check: s.check });
  // เก็บสถานะก่อนแก้ไว้ย้อนกลับ (ในหน่วยความจำ)
  const snap = () => { s.history.push({ grid: s.grid.slice(), notes: s.notes.slice(), sel: s.sel }); if (s.history.length > 300) s.history.shift(); };
  save();

  root.innerHTML = `
    ${toolHead('ซูโดกุ')}
    <div class="sdk-meta">
      <span><span class="sdk-level">ด่าน ${s.level}</span> <span class="sdk-diff">${game.difficulty.label}</span></span>
      <span class="sdk-count"></span>
    </div>
    <div class="sdk-board" role="grid" aria-label="กระดานซูโดกุ">
      ${Array.from({ length: 81 }, (_, i) => `<button type="button" class="sdk-cell" data-i="${i}"></button>`).join('')}
    </div>
    <div class="sdk-tools">
      <button type="button" class="sdk-tool" data-act="pencil" aria-pressed="false">${PENCIL}ดินสอ</button>
      <button type="button" class="sdk-tool" data-act="erase">${ERASE}ลบ</button>
      <button type="button" class="sdk-tool" data-act="undo">${UNDO}ย้อน</button>
      <button type="button" class="sdk-tool" data-act="check" aria-pressed="false">${CHECK}ตรวจ</button>
      <button type="button" class="sdk-tool" data-act="restart">${RESTART}เริ่มใหม่</button>
    </div>
    <div class="sdk-pad" role="group" aria-label="แป้นตัวเลข">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" class="sdk-key surface" data-n="${n}">${n}</button>`).join('')}
    </div>
    <div class="scrim sdk-win-scrim" hidden>
      <div class="sdk-win" role="dialog" aria-modal="true" aria-labelledby="sdk-win-title">
        <span class="sdk-win-check">${icon('check', 28, 2.2)}</span>
        <span class="sdk-win-level">ด่าน ${s.level}</span>
        <h2 id="sdk-win-title" class="sdk-win-title">ผ่านด่านแล้ว</h2>
        <button type="button" class="sdk-win-next">ด่านถัดไป (${s.level + 1} · ${difficultyOf(s.level + 1).label})</button>
      </div>
    </div>`;

  const cells = [...root.querySelectorAll('.sdk-cell')];
  const count = root.querySelector('.sdk-count');
  const pencilBtn = root.querySelector('[data-act="pencil"]');
  const undoBtn = root.querySelector('[data-act="undo"]');
  const checkBtn = root.querySelector('[data-act="check"]');

  function paint() {
    const bad = conflicts(s.grid);
    const selVal = s.sel >= 0 ? s.grid[s.sel] : 0;
    const peers = s.sel >= 0 ? new Set(PEERS[s.sel]) : new Set();
    cells.forEach((el, i) => {
      const v = s.grid[i];
      el.className = 'sdk-cell'
        + (given(i) ? ' given' : '')
        + (i === s.sel ? ' sel' : peers.has(i) ? ' peer' : '')
        + (i !== s.sel && selVal && v === selVal ? ' same' : '')
        + (bad.has(i) ? ' bad' : '')
        + (s.check && v && !given(i) && v === game.solution[i] ? ' ok' : '');
      if (v) el.textContent = v;
      else if (s.notes[i]) el.innerHTML = `<span class="sdk-notes">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<span>${s.notes[i].includes(n) ? n : ''}</span>`).join('')}</span>`;
      else el.textContent = '';
    });
    count.textContent = `เติมแล้ว ${filledCount(s.grid)} / 81`;
    pencilBtn.classList.toggle('on', s.pencil);
    pencilBtn.setAttribute('aria-pressed', s.pencil);
    checkBtn.classList.toggle('on', s.check);
    checkBtn.setAttribute('aria-pressed', s.check);
    undoBtn.disabled = !s.history.length;
  }

  function input(n) {
    const i = s.sel;
    if (i < 0 || given(i)) return;
    if (s.pencil) {
      if (s.grid[i]) return;
      snap();
      const set = new Set(s.notes[i]);
      set.has(String(n)) ? set.delete(String(n)) : set.add(String(n));
      s.notes[i] = [...set].sort().join('');
    } else {
      snap();
      s.grid[i] = s.grid[i] === n ? 0 : n;
      s.notes[i] = '';
      // ใส่เลขแล้วลบโน้ตเลขเดียวกันในช่องข้างเคียง
      if (s.grid[i]) for (const p of PEERS[i]) s.notes[p] = s.notes[p].replace(String(n), '');
    }
    save(); paint();
    if (isSolved(s.grid)) win();
  }

  // ผ่านด่าน: ขึ้นด่านถัดไปในที่เก็บทันที (ปิดแอปตอนนี้ก็ไม่ต้องเล่นซ้ำ)
  function win() {
    s.sel = -1; paint();
    root.querySelector('.sdk-board').classList.add('solved');
    setSudoku({ level: s.level + 1, grid: null, notes: null });
    root.querySelector('.sdk-win-scrim').hidden = false;
  }
  root.querySelector('.sdk-win-next').addEventListener('click', () => render(root));

  root.querySelector('.sdk-board').addEventListener('click', e => {
    const c = e.target.closest('.sdk-cell');
    if (!c || !root.querySelector('.sdk-win-scrim').hidden) return;
    s.sel = +c.dataset.i;
    paint();
  });
  root.querySelector('.sdk-pad').addEventListener('click', e => {
    const k = e.target.closest('.sdk-key');
    if (k) input(+k.dataset.n);
  });
  root.querySelector('.sdk-tools').addEventListener('click', e => {
    const b = e.target.closest('.sdk-tool');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'pencil') s.pencil = !s.pencil;
    if (act === 'erase' && s.sel >= 0 && !given(s.sel) && (s.grid[s.sel] || s.notes[s.sel])) { snap(); s.grid[s.sel] = 0; s.notes[s.sel] = ''; save(); }
    if (act === 'undo' && s.history.length) { const h = s.history.pop(); s.grid = h.grid; s.notes = h.notes; s.sel = h.sel; save(); }
    if (act === 'check') { s.check = !s.check; save(); }
    if (act === 'restart') { snap(); s.grid = game.puzzle.slice(); s.notes = Array(81).fill(''); s.sel = -1; save(); }
    paint();
  });

  paint();
}
