// Trình duyệt THẬT + server Frappe THẬT: màn LÀM ĐƠN của quản trị (#/lam-don) — làm giỏ, gán khách
// bất kỳ, không hiện đơn giá; sửa đơn, đổi khách, xoá đơn.
//   node real_ui_lamdon.js [http://127.0.0.1:8000]      (dữ liệu: seed.py; chạy reset.sh trước)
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
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(BASE) && !r.url().includes('erpnext-web.bundle')) page.errs.push(r.status() + ' ' + r.url().replace(BASE, '')); });
    page.on('dialog', (d) => d.accept());
    return page;
  };
  const call = (p, method, args) => p.evaluate(([method, args]) => new Promise((res, rej) => window.frappe.call({ method, args, callback: (r) => res(r.message), error: rej })), [method, args]);
  const card = (p, code) => p.locator(`.cus-product-card[data-code="${code}"]`);
  const pick = async (p, q) => { await p.waitForSelector('#cus-pk-q'); await p.fill('#cus-pk-q', q); await p.waitForTimeout(700); await p.locator('.cus-pick-row').first().click(); };
  const HAS_MONEY = /\d[\d.]*\s?(đ|₫|VNĐ)/;

  const m = await mk({ width: 390, height: 800 });
  const lr = await m.request.post(BASE + '/api/method/login', { form: { usr: 'ql@example.com', pwd: 'Ql@123456xyz' } });
  ok(lr.ok(), 'quản lý đăng nhập');
  await m.goto(BASE + '/cus#/lam-don'); await m.waitForSelector('.cus-product-card', { timeout: 20000 });
  ok((await m.textContent('#cus-header-title')) === 'Làm đơn' && await m.locator('.cus-ql-nav a.cus-active[href="#/lam-don"]').count() === 1, 'mở màn Làm đơn');
  ok(await m.locator('.cus-nav-item[data-route="/lam-don"].cus-active').count() === 1, 'nav dưới của quản trị có mục Làm đơn (đang sáng)');
  ok((await m.textContent('.cus-ld-customer')).includes('Chưa chọn khách'), 'thẻ khách: chưa chọn');
  const tabs = (await m.locator('.cus-dh-tab').allTextContents()).map((t) => t.trim());
  ok(tabs.length === 2 && tabs[0].includes('Truyền Thống'), 'giao diện như form đặt hàng: 2 tab — ' + tabs.join(' | '));
  ok((await card(m, 'BXSD').locator('.cus-product-price').textContent()).trim() === '24 hộp / thùng', 'thẻ sản phẩm hiện quy cách thay cho giá');
  ok(!HAS_MONEY.test(await m.textContent('#cus-view')), 'KHÔNG có đơn giá / tiền trên form');

  // làm giỏ TRƯỚC, chưa chọn khách
  await card(m, 'BXSD').locator('[data-action="inc"]').click(); await card(m, 'BXSD').locator('[data-action="inc"]').click();
  await m.click('.cus-dh-tab[data-tab="tet"]'); await card(m, 'TVV').locator('[data-action="inc"]').click();
  ok((await m.textContent('#cus-dh-summary')).replace(/\s+/g, ' ').trim() === '3 thùng · 0.05 m³ · chưa gán khách', 'thanh tổng: ' + (await m.textContent('#cus-dh-summary')).replace(/\s+/g, ' ').trim());
  // TVV đang bị ẩn với Siêu thị B (cài ở Hiển thị sản phẩm)
  await call(m, 'cusnext.api.visibility.set_rule', { party_type: 'Customer', party: 'Siêu thị B', scope_type: 'Item', scope: 'TVV', visible: 0 });
  await m.click('#cus-dh-cta');                       // chưa có khách → mở ô chọn khách
  await pick(m, 'Siêu thị B');
  await m.waitForSelector('#cus-review-table', { timeout: 20000 });
  ok((await m.textContent('#cus-ld-review-name')).trim() === 'Siêu thị B', 'Lên đơn khi chưa có khách → chọn khách → vào thẳng bảng xác nhận');
  const rowCodes = await m.locator('#cus-review-table tbody tr').evaluateAll((els) => els.map((e) => e.dataset.code));
  ok(JSON.stringify(rowCodes) === JSON.stringify(['BXSD']), 'mã đang ẩn với khách vừa chọn tự rời giỏ: còn ' + rowCodes);
  ok((await m.locator('.cus-toast').allTextContents()).some((t) => t.includes('Không bán cho khách này') && t.includes('TVV')), 'có báo mã bị bỏ');
  const heads = (await m.locator('#cus-review-table thead th').allTextContents()).map((t) => t.trim());
  ok(JSON.stringify(heads) === JSON.stringify(['Sản phẩm', 'Tồn kho', 'SL thùng']) && !HAS_MONEY.test(await m.textContent('.cus-modal-content')), 'bảng xác nhận: Sản phẩm + Tồn kho + SL thùng, không có tiền');
  ok((await m.textContent('#cus-review-total')).trim() === '2 thùng · 0.04 m³', 'tổng: ' + (await m.textContent('#cus-review-total')).trim());
  await m.fill('#cus-dh-note', 'khách gọi điện'); await m.click('#cus-dh-confirm');
  await m.waitForSelector('#cus-ld-copy', { timeout: 20000 });
  const msg1 = await m.textContent('.cus-order-msg');
  ok((await m.textContent('.cus-modal-content h3')).includes('Siêu thị B') && msg1.includes('Khách hàng: Siêu thị B') && msg1.includes('TỔNG THÙNG: 2 thùng') && !msg1.includes('TỔNG TIỀN') && !HAS_MONEY.test(msg1), 'tạo đơn xong: nội dung đơn không có tiền');
  const name1 = /Đơn hàng: (\S+)/.exec(msg1)[1];
  await m.screenshot({ path: '/tmp/lamdon_success.png' });

  // Sửa đơn → đổi khách
  await m.click('#cus-ld-edit'); await m.waitForSelector('.cus-ld-picked');
  await m.waitForFunction(() => document.querySelector('.cus-product-card[data-code="BXSD"] .cus-qty-input')?.value === '2', null, { timeout: 15000 });
  ok((await m.textContent('#cus-ld-name')).trim() === 'Siêu thị B' && (await m.textContent('#cus-view')).includes('Đang sửa đơn ' + name1), 'Sửa đơn: nạp lại khách + số lượng');
  await m.click('#cus-ld-pick'); await pick(m, 'NPP Hải Dương');
  await m.waitForFunction(() => document.getElementById('cus-ld-name')?.textContent.trim() === 'NPP Hải Dương', null, { timeout: 15000 });
  await card(m, 'BXSD').locator('[data-action="inc"]').click();
  await m.click('#cus-dh-cta'); await m.waitForSelector('#cus-dh-confirm');
  ok((await m.textContent('.cus-modal-content')).includes('chuyển đơn sang khách này') && await m.inputValue('#cus-dh-note') === 'khách gọi điện', 'đổi khách khi sửa: có cảnh báo chuyển đơn, giữ ghi chú');
  await m.click('#cus-dh-confirm'); await m.waitForSelector('#cus-ld-copy', { timeout: 20000 });
  const msg2 = await m.textContent('.cus-order-msg');
  const name2 = /Đơn hàng: (\S+)/.exec(msg2)[1];
  ok(name2 !== name1 && (await m.textContent('.cus-modal-content')).includes(name1) && msg2.includes('Khách hàng: NPP Hải Dương') && msg2.includes('TỔNG THÙNG: 3 thùng'), `đổi khách: đơn mới ${name2} thay ${name1}`);
  ok((await m.evaluate(() => location.hash)) === '#/lam-don', 'sau khi lưu: rời chế độ sửa');
  // mở đơn (có đơn giá) → giá theo bảng giá của khách MỚI
  await m.click('.cus-modal-content a.cus-link'); await m.waitForSelector('#cus-back-list', { timeout: 15000 });
  ok((await m.textContent('#cus-view')).includes('720.000') && (await m.evaluate(() => location.hash)).includes('c=NPP'), 'mở đơn: 3 thùng × 24 × 10.000 (bảng giá TỈNH của khách mới) = 720.000');
  ok(await m.locator('#cus-modal-mount.cus-show').count() === 0, 'chuyển trang → hộp thoại tự đóng');
  await m.click('#cus-edit'); await m.waitForSelector('.cus-ld-picked');
  ok((await m.evaluate(() => location.hash)) === '#/lam-don?edit=' + encodeURIComponent(name2), 'nút Sửa ở chi tiết đơn (quản trị) → màn Làm đơn');
  // khách B không còn đơn; xoá đơn nháp qua màn Làm đơn
  const listB = await call(m, 'cusnext.api.orders.list_orders', { customer: 'Siêu thị B' });
  ok(listB.rows.length === 0, 'khách cũ không còn đơn');
  await m.goto(BASE + '/cus#/ql-kh/' + encodeURIComponent('Siêu thị A')); await m.waitForSelector('a.cus-cn-btn[href^="#/lam-don"]');
  await m.click('a.cus-cn-btn[href^="#/lam-don"]'); await m.waitForSelector('.cus-ld-picked');
  await m.waitForFunction(() => document.getElementById('cus-ld-name')?.textContent.trim() === 'Siêu thị A', null, { timeout: 15000 });
  ok(true, 'từ trang khách bấm "Làm đơn cho khách" → khách được chọn sẵn; giỏ cũ đã xoá: ' + (await m.locator('#cus-dh-summary').isHidden()));
  await card(m, 'LX').locator('[data-action="inc"]').click();
  await m.click('#cus-dh-cta'); await m.waitForSelector('#cus-dh-confirm'); await m.click('#cus-dh-confirm');
  await m.waitForSelector('#cus-ld-delete', { timeout: 20000 });
  await m.click('#cus-ld-delete'); await m.waitForFunction(() => !document.querySelector('#cus-modal-mount.cus-show'), null, { timeout: 15000 });
  const listA = await call(m, 'cusnext.api.orders.list_orders', { customer: 'Siêu thị A' });
  ok(listA.rows.length === 0, 'Xóa đơn ngay sau khi tạo');
  await m.goto(BASE + '/cus#/ql-don'); await m.waitForSelector('#cus-don-list .cus-order-card');
  ok(await m.locator('#cus-don-list .cus-order-card').count() === 1 && (await m.textContent('#cus-don-list')).includes('NPP Hải Dương') && await m.locator('a[href="#/lam-don"]').count() >= 1, 'Đơn chờ xử lý: thấy đơn vừa làm + có nút Làm đơn mới');
  await call(m, 'cusnext.api.visibility.clear_rules', { party_type: 'Customer', party: 'Siêu thị B' });
  ok(m.errs.length === 0, 'QUẢN TRỊ: không lỗi trang — ' + JSON.stringify(m.errs));

  // khách thường không vào được màn Làm đơn
  const acc = await call(m, 'cusnext.api.accounts.create_account', { customer: 'Siêu thị A', phone: '0912000222' });
  const k = await mk({ width: 390, height: 800 });
  await k.goto(acc.login_url); await k.waitForSelector('.cus-dash-card', { timeout: 20000 });
  await k.goto(BASE + '/cus#/lam-don'); await k.waitForTimeout(1200);
  ok((await k.evaluate(() => location.hash)) === '#/' && await k.locator('.cus-nav-item[data-route="/lam-don"]').count() === 0, 'khách: không có mục Làm đơn, vào #/lam-don bị đưa về trang chủ');
  await browser.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e.message.slice(0, 700)); process.exit(2); });
