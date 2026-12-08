import { icon } from '../icons.js';
import { toolHead } from './toolhead.js';

// สแกนเอกสาร · ขั้นที่ 1: หน้า S1 เริ่มสแกน (ถ่าย/เลือกรูป → S2/S3 ทำในขั้นถัดไป)
// ไม่เก็บภาพลง localStorage/IndexedDB: ภาพอยู่ในหน่วยความจำเท่านั้น
export function render(root) {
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
    <input type="file" class="scan-file" data-input="camera" accept="image/*" capture="environment">
    <input type="file" class="scan-file" data-input="library" accept="image/*" multiple>`;

  for (const btn of root.querySelectorAll('[data-pick]')) {
    btn.addEventListener('click', () => root.querySelector(`[data-input="${btn.dataset.pick}"]`).click());
  }
  for (const input of root.querySelectorAll('.scan-file')) {
    input.addEventListener('change', () => {
      // ขั้นที่ 2 จะรับไฟล์ไปทำต่อ ตอนนี้ล้างค่าไว้ให้เลือกซ้ำได้
      input.value = '';
    });
  }
}
