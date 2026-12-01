// Trình duyệt THẬT + server Frappe THẬT: màn Hiển thị sản phẩm và form của khách.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8000';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const mk = async (viewport) => {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    page.errs = [];
    page.on('pageerror', (e) => page.errs.push('pageerror: ' + e));
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) page.errs.push('console: ' + m.text().slice(0, 300)); });
    // erpnext-web.bundle.css 404 = site thử chưa build asset của erpnext (không liên quan app).
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(BASE) && !r.url().includes('erpnext-web.bundle')) page.errs.push(r.status() + ' ' + r.url().replace(BASE, '')); });
    page.on('dialog', (d) => d.accept());
    return page;
  };
  // ── quản lý đăng nhập bằng mật khẩu ──
  const m = await mk({ width: 1200, height: 900 });
  const lr = await m.request.post(BASE + '/api/method/login', { form: { usr: 'ql@example.com', pwd: 'Ql@123456xyz' } });
  ok(lr.ok(), 'quản lý đăng nhập');
  await m.goto(BASE + '/cus'); await m.waitForSelector('#cus-ql-kpis .cus-kpi-card', { timeout: 20000 });
  ok((await m.evaluate(() => location.hash)) === '#/quan-ly', 'vào /cus → #/quan-ly');
  await m.screenshot({ path: 'real_quanly.png' });
  await m.click('.cus-ql-nav a[href="#/ql-sp"]'); await m.waitForSelector('#cus-ht-channel');
  const opts = await m.locator('#cus-ht-channel option').allTextContents();
  ok(opts.some((o) => o.startsWith('MT')), 'ô chọn kênh có MT: ' + opts.join(' | '));
  await m.selectOption('#cus-ht-channel', 'MT'); await m.waitForSelector('.cus-switch', { timeout: 15000 });
  const rows0 = await m.locator('.cus-ht-row').count();
  ok(rows0 === 7 && await m.locator('.cus-switch.cus-on').count() === 7, `kênh MT: ${rows0} dòng, mặc định hiện hết`);
  await m.locator('.cus-switch[data-s="Hàng Tết"]').click();
  await m.waitForFunction(() => { const b = document.querySelector('.cus-switch[data-s="KNPQ"]'); return b && !b.classList.contains('cus-on'); }, null, { timeout: 15000 });
  ok(true, 'tắt "Cả nhóm: Hàng Tết" → KNPQ ẩn');
  await m.locator('.cus-switch[data-s="LX"]').click();
  await m.waitForFunction(() => { const b = document.querySelector('.cus-switch[data-s="LX"]'); return b && !b.classList.contains('cus-on'); }, null, { timeout: 15000 });
  ok((await m.textContent('#cus-ht-body')).includes('đang ẩn 3 / 5'), 'đếm đang ẩn 3 / 5');
  await m.screenshot({ path: 'real_hienthi.png', fullPage: true });
  // tạo tài khoản cho khách kênh MT qua giao diện
  await m.goto(BASE + '/cus#/ql-tk'); await m.waitForSelector('#cus-tk-new'); await m.click('#cus-tk-new');
  await m.waitForSelector('.cus-pick-row'); await m.fill('#cus-pk-q', 'Siêu thị A'); await m.waitForTimeout(700);
  await m.locator('.cus-pick-row').first().click(); await m.waitForSelector('#cus-na-save');
  await m.fill('#cus-na-phone', '0912000111'); await m.click('#cus-na-save'); await m.waitForSelector('#cus-acc-qr img', { timeout: 15000 });
  const link = await m.inputValue('#cus-acc-url');
  ok(link.startsWith(BASE + '/cus-login#k='), 'tạo tài khoản → link: ' + link.slice(0, 48) + '…');
  // chuyển trang khi hộp thoại còn mở → hộp thoại phải tự đóng (không che trang mới)
  await m.goto(BASE + '/cus#/ql-kh'); await m.waitForSelector('#cus-kh-list table');
  ok(await m.locator('#cus-modal-mount.cus-show').count() === 0, 'chuyển trang → hộp thoại tự đóng');
  await m.locator('#cus-kh-list tbody tr').first().click(); await m.waitForSelector('#cus-kd-newacc');
  ok(m.errs.length === 0, 'QUẢN LÝ: không lỗi trang — ' + JSON.stringify(m.errs));

  // ── khách mở link trên "điện thoại" ──
  const k = await mk({ width: 390, height: 800 });
  await k.goto(link); await k.waitForSelector('.cus-dash-card', { timeout: 20000 });
  ok(new URL(k.url()).pathname === '/cus' && !k.url().includes('k='), 'khách mở link → vào /cus');
  await k.click('.cus-nav-item[data-route="/dat-hang"]'); await k.waitForSelector('.cus-product-card', { timeout: 15000 });
  const tabs = (await k.locator('.cus-dh-tab').allTextContents()).map((t) => t.trim());
  const codes = await k.locator('.cus-product-card').evaluateAll((els) => els.map((e) => e.dataset.code));
  ok(tabs.length === 1 && tabs[0].includes('Truyền Thống'), 'form của khách: chỉ còn tab Truyền Thống — ' + tabs.join(' | '));
  ok(JSON.stringify(codes) === JSON.stringify(['BXSD', 'H15']), 'form của khách: LX bị ẩn, còn ' + codes);
  ok((await k.locator('.cus-product-card[data-code="BXSD"] .cus-product-price').textContent()).trim() === '288.000đ /thùng (24 hộp)', 'giá/thùng theo bảng giá MT');
  await k.screenshot({ path: 'real_form.png' });
  // đặt 1 đơn thật
  await k.locator('.cus-product-card[data-code="BXSD"] [data-action="inc"]').click();
  ok((await k.textContent('#cus-dh-summary')).replace(/\s+/g, ' ').trim() === '1 thùng · 288.000đ · 0.02 m³', 'thanh tổng: ' + (await k.textContent('#cus-dh-summary')).trim());
  await k.click('#cus-dh-cta'); await k.waitForSelector('#cus-dh-confirm'); await k.click('#cus-dh-confirm');
  await k.waitForSelector('#cus-su-zalo', { timeout: 20000 });
  ok((await k.textContent('.cus-order-msg')).includes('TỔNG TIỀN: 288.000 VNĐ'), 'KHÁCH KHÔNG ROLE ĐẶT ĐƯỢC ĐƠN trên ERPNext thật');
  await k.click('#cus-su-manage'); await k.waitForSelector('#cus-orders .cus-order-card');
  await k.locator('#cus-orders .cus-order-card').first().click(); await k.waitForSelector('#cus-back-list');
  ok((await k.textContent('#cus-view')).includes('288.000'), 'chi tiết đơn');
  for (const r of ['/cong-no', '/thong-ke', '/']) { await k.goto(BASE + '/cus#' + r); await k.waitForTimeout(1500); }
  // quản lý bật lại → khách bấm làm mới thấy lại
  await m.goto(BASE + '/cus#/ql-sp?k=MT'); await m.waitForSelector('#cus-ht-reset:not([disabled])'); await m.click('#cus-ht-reset');
  await m.waitForFunction(() => document.querySelectorAll('.cus-switch.cus-on').length === 7, null, { timeout: 15000 });
  // Khách KHÔNG tải lại trang: chỉ bấm sang tab Đặt hàng → thấy ngay cài đặt mới (không cache).
  await k.click('.cus-nav-item[data-route="/dat-hang"]'); await k.waitForSelector('.cus-product-card');
  await k.waitForFunction(() => document.querySelectorAll('.cus-dh-tab').length === 2, null, { timeout: 15000 });
  ok(true, 'quản lý xoá cài đặt → khách mở lại form (không tải lại trang) thấy đủ 2 tab');
  await m.goto(BASE + '/cus#/ql-sp?k=MT'); await m.waitForSelector('.cus-switch');
  await m.locator('.cus-switch[data-s="BXSD"]').click();
  await m.waitForFunction(() => { const b = document.querySelector('.cus-switch[data-s="BXSD"]'); return b && !b.classList.contains('cus-on'); }, null, { timeout: 15000 });
  await k.click('.cus-nav-item[data-route="/"]'); await k.waitForSelector('.cus-dash-card');
  await k.click('.cus-nav-item[data-route="/dat-hang"]'); await k.waitForSelector('.cus-product-card');
  await k.waitForFunction(() => !document.querySelector('.cus-product-card[data-code="BXSD"]'), null, { timeout: 15000 });
  ok(true, 'quản lý ẩn BXSD → khách mở lại form (không tải lại trang) không còn BXSD');
  const kerr = k.errs.filter((e) => !e.includes('cdn.jsdelivr') && !e.includes('fonts.g') && !e.includes('cdnjs') && !e.includes('ERR_'));
  ok(kerr.length === 0, 'KHÁCH: không lỗi trang — ' + JSON.stringify(kerr));
  await browser.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e.message.slice(0, 600)); process.exit(2); });
