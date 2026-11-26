import { toolHead } from './toolhead.js';

// ขั้น 2: มีแค่แถวหัวข้อ กระดานและแป้นเลขมาในขั้น 3
export function render(root) {
  root.innerHTML = toolHead('ซูโดกุ');
}
