// อ่าน/เขียน localStorage ทั้งหมดอยู่ที่นี่ หน้าจอเรียกผ่านไฟล์นี้เท่านั้น
const KEY = 'random:prefs';
const DEFAULTS = {
  compareUnitA: 'ml',
  compareUnitB: 'ml',
  convertCategory: 'weight',   // 'weight' | 'volume' | 'length'
  convertFromUnit: 'kg',
  fileOwnerName: '',           // ชื่อสำหรับไฟล์สแกน
  scanLastFilter: 'bw',        // 'color' | 'bw'
  scanLastFormat: 'pdf',       // 'pdf' | 'png'
};

export function getPrefs() {
  try {
    const raw = localStorage.getItem(KEY);
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch { return { ...DEFAULTS }; }
}

export function setPrefs(patch) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...getPrefs(), ...patch })); } catch {}
}
// ไม่มี clearPrefs: แอปไม่มีปุ่มล้างค่า (ตัดออกตามดีไซน์)

// ซูโดกุ: ด่านปัจจุบัน + เกมที่เล่นค้าง { level, grid: number[81], notes: string[81] }
const SUDOKU_KEY = 'random:sudoku';
export function getSudoku() {
  try {
    const s = JSON.parse(localStorage.getItem(SUDOKU_KEY) || 'null');
    return s && Number.isInteger(s.level) && s.level >= 1 ? s : { level: 1, grid: null, notes: null };
  } catch { return { level: 1, grid: null, notes: null }; }
}
export function setSudoku(state) {
  try { localStorage.setItem(SUDOKU_KEY, JSON.stringify(state)); } catch {}
}
