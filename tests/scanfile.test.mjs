import { autoBase, fileNames, displayName, sanitize, dateStamp, buildPdf } from '../js/scanfile.js';

let fail = 0;
const eq = (got, want, msg) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fail++; console.log(`✗ ${msg}\n  ได้ ${g}\n  ควร ${w}`); }
};
const d = new Date(2026, 11, 8);

eq(dateStamp(d), '2026-12-08', 'วันที่');
eq(autoBase({ type: 'ใบเสร็จ', owner: 'ปาณิสรา', date: d }), 'ใบเสร็จ_ปาณิสรา_2026-12-08', 'ปกติ');
eq(autoBase({ type: 'ใบเสร็จ', owner: '', date: d }), 'ใบเสร็จ_2026-12-08', 'ไม่ได้ตั้งชื่อ');
eq(autoBase({ type: 'อื่น ๆ', other: 'ใบเสนอราคา', owner: 'ก', date: d }), 'ใบเสนอราคา_ก_2026-12-08', 'อื่น ๆ พิมพ์เอง');
eq(autoBase({ type: 'อื่น ๆ', other: '  ', date: d }), 'เอกสาร_2026-12-08', 'อื่น ๆ ว่าง');
eq(autoBase({ type: 'อื่น ๆ', other: 'a/b', owner: 'x:y', date: d }), 'ab_xy_2026-12-08', 'ตัดอักขระต้องห้ามในประเภทและชื่อ');
eq(sanitize('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij', 'sanitize');
eq(fileNames('ใบเสร็จ_2026-12-08', 'pdf', 3), ['ใบเสร็จ_2026-12-08.pdf'], 'pdf เติมนามสกุล');
eq(fileNames('abc.pdf', 'pdf', 1), ['abc.pdf'], 'pdf มีนามสกุลแล้ว');
eq(fileNames('a?b.PDF', 'pdf', 1), ['ab.pdf'], 'pdf แก้เอง ตัดอักขระ');
eq(fileNames('  ', 'pdf', 1), ['เอกสาร.pdf'], 'ชื่อว่าง');
eq(fileNames('x', 'png', 1), ['x.png'], 'png หน้าเดียว');
eq(fileNames('x.png', 'png', 3), ['x_1.png', 'x_2.png', 'x_3.png'], 'png หลายหน้า');
eq(fileNames('x.pdf', 'png', 2), ['x_1.png', 'x_2.png'], 'สลับเป็น png ตัด .pdf');
eq(displayName('x', 'pdf'), 'x.pdf', 'แสดง pdf');
eq(displayName('x', 'png'), 'x', 'แสดง png');

// PDF: โครงสร้างและตาราง xref ชี้ตรงตำแหน่ง
const jpeg = new Uint8Array([0xFF, 0xD8, 1, 2, 3, 0xFF, 0xD9]);
const pdf = buildPdf([{ jpeg, w: 1500, h: 2000 }, { jpeg, w: 2000, h: 1000 }]);
const txt = new TextDecoder('latin1').decode(pdf);
eq(txt.startsWith('%PDF-1.4'), true, 'หัว PDF');
eq(txt.trimEnd().endsWith('%%EOF'), true, 'ท้าย PDF');
eq((txt.match(/\/Type \/Page /g) || []).length, 2, 'จำนวนหน้า');
eq(txt.includes('/MediaBox [0 0 595 842]') && txt.includes('/MediaBox [0 0 842 595]'), true, 'A4 แนวตั้ง/แนวนอนตามภาพ');
const xrefAt = +txt.match(/startxref\n(\d+)/)[1];
eq(txt.slice(xrefAt, xrefAt + 4), 'xref', 'startxref ชี้ถูก');
const offs = [...txt.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => +m[1]);
eq(offs.every((o, i) => txt.slice(o).startsWith(`${i + 1} 0 obj`)), true, 'xref ทุกตัวชี้ถูก');
// ภาพ 2000×1000 บนแนวนอน 842×595: กว้างเต็ม 842 สูง 421 อยู่กลาง
eq(txt.includes('q 842 0 0 421 0 87 cm'), true, 'ภาพพอดีหน้า อยู่กลาง');

console.log(fail ? `ไม่ผ่าน ${fail} ข้อ` : 'ผ่านทุกข้อ');
process.exit(fail ? 1 : 0);
