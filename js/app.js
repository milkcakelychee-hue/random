import { APP_VERSION } from './version.js';
import { icon } from './icons.js';
import * as home from './pages/home.js';
import * as compare from './pages/compare.js';
import * as discount from './pages/discount.js';
import * as convert from './pages/convert.js';
import * as settings from './pages/settings.js';
import * as sudoku from './pages/sudoku.js';
import * as scan from './pages/scan.js';

// เส้นทาง → หน้า และแท็บที่เลือก
const ROUTES = {
  '/':         { page: home,     tab: 'calc' },
  '/compare':  { page: compare,  tab: 'calc' },
  '/discount': { page: discount, tab: 'calc' },
  '/convert':  { page: convert,  tab: 'calc' },
  '/sudoku':   { page: sudoku,   tab: 'calc' },
  '/scan':     { page: scan,     tab: 'calc' },
  '/settings': { page: settings, tab: 'settings' },
};

const app = document.getElementById('app');
app.innerHTML = `
  <main id="view"></main>
  <nav class="tabbar" aria-label="เมนูหลัก">
    <button type="button" class="tab" data-tab="calc" data-href="#/">${icon('calculator', 22)}<span>คำนวณ</span></button>
    <button type="button" class="tab" data-tab="settings" data-href="#/settings">${icon('sliders-horizontal', 22)}<span>ตั้งค่า</span></button>
  </nav>`;
const view = document.getElementById('view');

function route() {
  const path = location.hash.replace(/^#/, '') || '/';
  const r = ROUTES[path] || ROUTES['/'];
  document.body.classList.remove('kb-open', 'modal-open');
  view.className = `page page-${path === '/' ? 'home' : path.slice(1)}`;
  r.page.render(view);
  for (const t of document.querySelectorAll('.tab')) {
    const on = t.dataset.tab === r.tab;
    t.classList.toggle('is-active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

// ปุ่มนำทางเป็น <button data-href> (ไม่ใช้ <a> เพื่อกันหน้าต่าง peek ตอนกดค้างบน iPhone)
document.addEventListener('click', e => {
  const b = e.target.closest('[data-href]');
  if (b) location.hash = b.dataset.href;
});
// iOS Safari ใส่สถานะ :active ให้ปุ่มก็ต่อเมื่อมี touch listener
document.addEventListener('touchstart', () => {}, { passive: true });
// ล็อกการถ่างซูมบน iOS (Safari ไม่สน user-scalable=no เสมอไป)
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, e => e.preventDefault(), { passive: false });
}
route();

// ซ่อนเมนูล่างเมื่อช่องกรอกโฟกัส (แป้นพิมพ์เปิด)
const isField = el => el && el.matches && el.matches('input, textarea');
document.addEventListener('focusin', e => { if (isField(e.target)) document.body.classList.add('kb-open'); });
document.addEventListener('focusout', () => {
  setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove('kb-open'); }, 0);
});

if ('serviceWorker' in navigator) {
  // อัปเดตตัวเอง: เช็กของใหม่ทุกครั้งที่แอปกลับมาอยู่หน้าจอ ถ้ามี service worker ใหม่เข้าคุม ให้รีโหลดหน้าเอง
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return; // ติดตั้งครั้งแรกไม่ต้องรีโหลด
    reloading = true;
    location.reload();
  });
  const start = () => {
    navigator.serviceWorker.register(`./sw.js?v=${APP_VERSION}`, { updateViaCache: 'none' })
      .then(reg => {
        const check = () => reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
        window.addEventListener('focus', check);
        window.addEventListener('online', check);
      })
      .catch(() => {});
  };
  // ลงทะเบียนหลังหน้าโหลดเสร็จ (ถ้าโหลดเสร็จไปแล้วก็เริ่มเลย)
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
}
