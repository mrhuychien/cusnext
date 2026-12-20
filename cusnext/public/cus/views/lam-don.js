// QUẢN TRỊ — LÀM ĐƠN rồi GÁN cho 1 khách bất kỳ. Giao diện như form đặt hàng (2 tab, đặt theo
// thùng, bàn phím số, xác nhận), thêm phần chọn khách và KHÔNG hiện đơn giá / tiền.
// Chọn hàng trước hay chọn khách trước đều được. Chọn khách xong thì mã đang bị ẩn với khách đó
// (#/ql-sp) tự rời khỏi form và giỏ. Giá do ERPNext áp theo bảng giá của khách khi lưu đơn.
// TỒN KHO: mỗi thẻ ghi số tồn (quy ra thùng); mã hết hàng / đặt vượt tồn được đánh dấu và liệt kê ở
// khối "Thiếu hàng so với tồn kho" — CHỈ BÁO, không chặn lên đơn (cusnext/api/stock.py).
// Server: cusnext.api.catalog.staff_items · orders.staff_save_order / staff_get_order / staff_delete_order.

import { html } from '../lib/dom.js';
import { formatNumber, escapeHtml, debounce } from '../lib/format.js';
import * as api from '../lib/api.js';
import { showToast } from '../components/toast.js';
import { showLoading, hideLoading } from '../components/loading.js';
import { showModal, closeModal } from '../components/modal.js';
import { openNumpad } from '../components/numpad.js';
import { emptyState } from '../components/empty-state.js';
import { qlNav } from '../components/ql-nav.js';
import { pickCustomer } from '../components/account-ui.js';
import { ITEM_GROUPS, ALL_CODES, cleanItemName } from './_config.js';

const MAX_QTY = 999;

// Trạng thái — sống qua các lần đổi route (rời trang rồi quay lại vẫn còn giỏ + khách đang chọn).
const QTY = {};          // item_code → số thùng
let ITEMS = {};          // item_code → item (catalog.staff_items)
let picked = null;       // khách được gán: { customer, customer_name, customer_group }
let activeTab = null;
let editing = null;      // tên đơn nháp đang sửa
let editCustomer = null; // khách của đơn đang sửa (để báo khi đổi khách)
let note = '';           // ghi chú đang soạn / nạp từ đơn đang sửa
let containerEl = null;
let stockWarehouses = [];  // các kho được cộng tồn (server trả) — ghi rõ trên form
let stockMissing = [];     // tên kho khai báo mà ERP không có (server trả) — báo trên form

const cssUrl = (u) => encodeURI(String(u)).replace(/['"()\\]/g, (ch) => '%' + ch.charCodeAt(0).toString(16));
const clearCart = () => { Object.keys(QTY).forEach((k) => delete QTY[k]); };
const unitOf = (it) => String(it.order_uom || 'thùng').toLowerCase();
const codesOf = (tabKey) => ITEM_GROUPS[tabKey].items.filter((c) => ITEMS[c]);
const visibleTabs = () => Object.keys(ITEM_GROUPS).filter((k) => codesOf(k).length);
/** "24 hộp / thùng" — quy cách thay cho dòng giá của form đặt hàng. */
const packLabel = (it) => (it.per_case !== 1
    ? `${formatNumber(it.per_case)} ${String(it.stock_uom).toLowerCase()} / ${unitOf(it)}` : `Đặt theo ${unitOf(it)}`);

// ─── Tồn kho (stock_cases = tồn quy ra ĐVT đặt; null = sản phẩm không quản lý tồn) ───────────
/** Số thùng NGUYÊN còn trong kho, hoặc null nếu không quản lý tồn. */
const stockOf = (it) => (it.stock_cases == null ? null : Math.max(0, Math.floor(it.stock_cases + 1e-9)));
/** Số thùng đặt VƯỢT tồn của 1 mã (0 = đủ hàng / không quản lý tồn). */
function shortOf(code) {
    const it = ITEMS[code];
    const have = it ? stockOf(it) : null;
    return have == null ? 0 : Math.max(0, (QTY[code] || 0) - have);
}
/** Dòng tồn kho trên thẻ / bảng: { text, cls } — cls: '' | 'cus-ld-out' (hết hàng) | 'cus-ld-short' (đặt vượt tồn). */
function stockInfo(code) {
    const it = ITEMS[code];
    const have = stockOf(it);
    if (have == null) return { text: '', cls: '' };
    const unit = unitOf(it);
    const short = shortOf(code);
    if (short > 0) return { text: `Tồn ${formatNumber(have)} ${unit} · thiếu ${formatNumber(short)}`, cls: 'cus-ld-short' };
    if (have === 0) return { text: 'Hết hàng', cls: 'cus-ld-out' };
    return { text: `Tồn ${formatNumber(have)} ${unit}`, cls: '' };
}
/** Các mã trong giỏ đang đặt vượt tồn: [{code, name, qty, have, short, unit}]. */
function shortRows() {
    return Object.keys(QTY).filter((c) => QTY[c] && ITEMS[c] && shortOf(c) > 0).map((c) => ({
        code: c, name: cleanItemName(ITEMS[c].item_name), qty: QTY[c], have: stockOf(ITEMS[c]),
        short: shortOf(c), unit: unitOf(ITEMS[c]) }));
}
/** Khối cảnh báo "Thiếu hàng so với tồn kho" ('' nếu giỏ đủ hàng). */
function shortBlock(rows = shortRows()) {
    if (!rows.length) return '';
    return html`<div class="cus-ld-shortbox">
        <div class="cus-font-bold">⚠️ Thiếu hàng so với tồn kho (${formatNumber(rows.length)} mã)</div>
        <ul>${rows.map((r) => html`<li><strong>${escapeHtml(r.name)}</strong> <span class="cus-text-muted">${escapeHtml(r.code)}</span>
            — đặt ${formatNumber(r.qty)}, tồn ${formatNumber(r.have)}, <strong>thiếu ${formatNumber(r.short)} ${escapeHtml(r.unit)}</strong></li>`).join('')}</ul>
    </div>`;
}
/** Ghi chú phạm vi tồn kho: tồn đang cộng ở kho nào (để số trên form đối chiếu được với ERP).
 *  Không tìm thấy kho nào → báo đỏ, form không hiện số tồn (server không trả số). */
function stockNote() {
    const lost = stockMissing.length ? `Không tìm thấy kho ${stockMissing.join(', ')} trên ERP` : '';
    if (!stockWarehouses.length) {
        if (!lost) return '';
        return html`<div class="cus-ld-stocknote cus-ld-stockwarn" id="cus-ld-stocknote">
            ⚠️ ${escapeHtml(lost)} — chưa tính được tồn kho. Báo quản trị hệ thống kiểm tra tên kho.</div>`;
    }
    if (!Object.values(ITEMS).some((it) => it.stock_cases != null)) return '';
    const n = stockWarehouses.length;
    const names = n <= 3 ? stockWarehouses.join(', ') : `${stockWarehouses.slice(0, 3).join(', ')}… (${formatNumber(n)} kho)`;
    return html`<div class="cus-ld-stocknote" id="cus-ld-stocknote" title="${escapeHtml(stockWarehouses.join(', '))}">
        <i class="fas fa-warehouse"></i> Tồn kho tính theo: ${escapeHtml(names)} · chỉ để báo thiếu hàng, không chặn lên đơn${lost
        ? html`<span class="cus-ld-stockwarn"> · ⚠️ ${escapeHtml(lost)}</span>` : ''}</div>`;
}
/** Vẽ lại dòng tồn + viền cảnh báo của 1 thẻ sản phẩm sau khi đổi số lượng. */
function paintStock(code) {
    const card = document.querySelector(`#cus-dh-grid .cus-product-card[data-code="${CSS.escape(code)}"]`);
    if (!card) return;
    const info = stockInfo(code);
    card.classList.toggle('cus-ld-card-short', info.cls === 'cus-ld-short');
    const el = card.querySelector('.cus-ld-stock');
    if (el) { el.textContent = info.text; el.className = 'cus-ld-stock ' + info.cls; }
}

function resetAll() {
    clearCart();
    picked = null; editing = null; editCustomer = null; note = ''; activeTab = null;
}

export async function render({ container, query }) {
    containerEl = container;
    container.innerHTML = qlNav('ld') + '<div class="cus-skeleton" style="height:320px;"></div>';

    // Sửa đơn nháp: #/lam-don?edit=<đơn> → nạp khách + giỏ + ghi chú của đơn (1 lần cho mỗi đơn).
    const editName = query.edit || null;
    if (editName) {
        if (editing !== editName && !(await loadOrder(editName))) return;
    } else if (editing) {             // rời chế độ sửa → không tạo nhầm đơn mới từ đơn cũ
        resetAll();
    }
    // #/lam-don?c=<khách> (từ trang chi tiết khách) → chọn sẵn khách đó.
    if (!editing && query.c && (!picked || picked.customer !== query.c)) {
        try {
            const info = await api.m('manager.customer_info', { customer: query.c });
            picked = { customer: info.customer, customer_name: info.customer_name, customer_group: info.channel };
        } catch (err) {
            showToast(err.message, 'error', 6000);
        }
    }
    await refresh();
}

async function loadOrder(name) {
    try {
        const doc = await api.m('orders.staff_get_order', { name });
        clearCart();
        doc.items.forEach((l) => { QTY[l.item_code] = (QTY[l.item_code] || 0) + (parseInt(l.qty, 10) || 0); });
        picked = { customer: doc.customer, customer_name: doc.customer_name, customer_group: '' };
        editing = name; editCustomer = doc.customer; note = doc.note || ''; activeTab = null;
        return true;
    } catch (err) {
        resetAll();
        showToast('Không mở được đơn để sửa: ' + (err.message || ''), 'error', 6000);
        location.hash = '#/lam-don';
        return false;
    }
}

/** Tải danh mục theo khách đang chọn (chưa chọn = mọi mã) rồi vẽ lại. Mã không còn hợp lệ rời giỏ. */
async function refresh() {
    try {
        // Mã của đơn đang sửa nằm ngoài danh sách tab (mã cũ) vẫn phải tải để gửi không sót.
        const codes = [...new Set([...ALL_CODES, ...Object.keys(QTY)])];
        const cat = await api.m('catalog.staff_items', api.clean({
            codes: JSON.stringify(codes), customer: picked ? picked.customer : '' }));
        ITEMS = Object.fromEntries(cat.items.map((it) => [it.item_code, it]));
        stockWarehouses = cat.stock_warehouses || [];
        stockMissing = cat.stock_missing || [];
    } catch (err) {
        containerEl.innerHTML = qlNav('ld') + emptyState({ icon: '⚠️', title: 'Không tải được danh mục', message: err.message });
        return;
    }
    const dropped = Object.keys(QTY).filter((c) => QTY[c] && !ITEMS[c]);
    dropped.forEach((c) => delete QTY[c]);
    if (dropped.length) {
        showToast(`${picked ? 'Không bán cho khách này' : 'Sản phẩm không còn bán'}, đã bỏ khỏi đơn: ${dropped.join(', ')}`, 'warning', 7000);
    }
    draw();
}

function customerCard() {
    if (!picked) {
        return html`<div class="cus-card cus-ld-customer">
            <div class="cus-ld-who">
                <div class="cus-cn-flabel">Gán đơn cho khách</div>
                <div class="cus-text-muted">Chưa chọn khách — có thể chọn hàng trước, gán khách sau.</div>
            </div>
            <button class="cus-btn-primary cus-ld-pick" id="cus-ld-pick" type="button"><i class="fas fa-user-plus"></i> Chọn khách</button>
        </div>`;
    }
    return html`<div class="cus-card cus-ld-customer cus-ld-picked">
        <div class="cus-ld-who">
            <div class="cus-cn-flabel">Gán đơn cho khách</div>
            <div class="cus-font-bold" id="cus-ld-name">${escapeHtml(picked.customer_name)}</div>
            <div class="cus-text-sm cus-text-muted">${escapeHtml(picked.customer)}${picked.customer_group ? ' · ' + escapeHtml(picked.customer_group) : ''}</div>
        </div>
        <button class="cus-cn-btn cus-ld-pick" id="cus-ld-pick" type="button"><i class="fas fa-right-left"></i> Đổi khách</button>
    </div>`;
}

function draw() {
    const tabs = visibleTabs();
    // Chưa có tab đang chọn (mới vào / vừa nạp đơn để sửa) → mở tab ĐANG CÓ HÀNG trong giỏ trước.
    if (!tabs.includes(activeTab)) activeTab = tabs.find((k) => codesOf(k).some((c) => QTY[c])) || tabs[0] || null;
    containerEl.innerHTML = html`
        ${qlNav('ld')}
        ${editing ? html`<div class="cus-card" style="margin-bottom:12px;border-left:3px solid var(--cus-season-1);">
            <i class="fas fa-pen"></i> Đang sửa đơn <strong>${escapeHtml(editing)}</strong>.
            Đổi khách = chuyển đơn sang khách khác (đơn sẽ được cấp số mới).
            <a class="cus-link" href="#/lam-don">Bỏ sửa, làm đơn mới</a>
        </div>` : ''}
        ${customerCard()}
        ${stockNote()}
        <div id="cus-ld-shortlist" class="cus-mt-3"></div>
        ${tabs.length ? html`
            <div class="cus-dh-tabs cus-mt-3">
                ${tabs.map((key) => html`
                    <button class="cus-dh-tab ${key === activeTab ? 'cus-active' : ''}" data-tab="${key}" type="button">
                        ${ITEM_GROUPS[key].icon} ${ITEM_GROUPS[key].label}
                    </button>`).join('')}
            </div>
            <div class="cus-dh-search-wrap">
                <i class="fas fa-search"></i>
                <input id="cus-dh-search" class="cus-dh-search" placeholder="Tìm sản phẩm..." />
            </div>
            <div class="cus-dh-grid" id="cus-dh-grid"></div>
            <div class="cus-dh-summary" id="cus-dh-summary" hidden></div>
            <button class="cus-dh-cta" id="cus-dh-cta" type="button">
                ${editing ? '<i class="fas fa-save"></i> Cập nhật đơn' : '<i class="fas fa-paper-plane"></i> Lên đơn hàng'}
            </button>`
            : emptyState({ icon: '📭', title: 'Không có sản phẩm',
                message: picked ? 'Mọi sản phẩm đang bị ẩn với khách này (xem Hiển thị sản phẩm).' : 'Chưa có sản phẩm nào đang bán.' })}
    `;
    document.getElementById('cus-ld-pick').addEventListener('click', () => choose());
    if (!tabs.length) return;

    containerEl.querySelectorAll('.cus-dh-tab').forEach((btn) => btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        containerEl.querySelectorAll('.cus-dh-tab').forEach((b) => b.classList.toggle('cus-active', b === btn));
        renderGrid();
    }));
    document.getElementById('cus-dh-search').addEventListener('input', debounce((e) => filterCards(e.target.value), 250));
    document.getElementById('cus-dh-cta').addEventListener('click', openReview);

    document.getElementById('cus-dh-grid').addEventListener('click', (e) => {
        const card = e.target.closest('.cus-product-card');
        if (!card) return;
        const code = card.dataset.code;
        const input = card.querySelector('.cus-qty-input');
        const btn = e.target.closest('.cus-qty-btn');
        if (btn) return setQty(code, (QTY[code] || 0) + (btn.dataset.action === 'inc' ? 1 : -1), input);
        if (e.target.closest('.cus-qty-input')) {
            const it = ITEMS[code];
            input.blur();
            openNumpad({
                title: cleanItemName(it.item_name), unit: unitOf(it), max: MAX_QTY, value: QTY[code] || 0,
                subtitle: packLabel(it),
                onChange: (n) => setQty(code, n, input), onDone: (n) => setQty(code, n, input),
            });
        }
    });
    renderGrid();
}

/** Mở ô chọn khách; `then` chạy sau khi đã gán khách và tải lại danh mục theo khách đó. */
function choose(then) {
    pickCustomer({ title: 'Gán đơn cho khách…' }, async (c) => {
        closeModal();
        picked = { customer: c.customer, customer_name: c.customer_name, customer_group: c.customer_group };
        await refresh();
        if (then) then();
    });
}

function setQty(code, v, input) {
    v = Math.min(MAX_QTY, Math.max(0, parseInt(v, 10) || 0));
    QTY[code] = v;
    if (input) input.value = v;
    paintStock(code);
    updateSummary();
}

function renderGrid() {
    const grid = document.getElementById('cus-dh-grid');
    grid.innerHTML = codesOf(activeTab).map((code) => {
        const it = ITEMS[code];
        const st = stockInfo(code);
        return html`
            <div class="cus-product-card ${st.cls === 'cus-ld-short' ? 'cus-ld-card-short' : ''}" data-code="${escapeHtml(code)}">
                <div class="cus-product-img" ${it.image ? `style="background-image:url('${cssUrl(it.image)}');"` : ''}></div>
                <h6>${escapeHtml(cleanItemName(it.item_name))}</h6>
                <div class="cus-product-price">${escapeHtml(packLabel(it))}</div>
                <div class="cus-ld-stock ${st.cls}">${escapeHtml(st.text)}</div>
                <div class="cus-qty-control">
                    <button class="cus-qty-btn" data-action="dec" type="button" aria-label="Giảm">−</button>
                    <input class="cus-qty-input" type="text" inputmode="none" readonly size="1" value="${QTY[code] || 0}" aria-label="Số lượng">
                    <button class="cus-qty-btn" data-action="inc" type="button" aria-label="Tăng">+</button>
                </div>
            </div>`;
    }).join('');
    const search = document.getElementById('cus-dh-search');
    if (search && search.value) filterCards(search.value);
    updateSummary();
}

function filterCards(term) {
    term = term.toLowerCase().trim();
    document.querySelectorAll('#cus-dh-grid .cus-product-card').forEach((card) => {
        card.style.display = card.textContent.toLowerCase().includes(term) ? '' : 'none';
    });
}

// Giỏ gồm MỌI tab (kể cả mã cũ của đơn đang sửa không còn nằm trong tab nào).
function buildRows() {
    const rows = [];
    for (const [code, q] of Object.entries(QTY)) {
        const it = ITEMS[code];
        if (!q || !it) continue;
        rows.push({ code, name: cleanItemName(it.item_name), qty: q, uom: it.order_uom, volume: q * (it.case_volume || 0) });
    }
    return rows;
}

function calcTotals(rows = buildRows()) {
    return { qty: rows.reduce((s, r) => s + r.qty, 0), volume: rows.reduce((s, r) => s + r.volume, 0) };
}

const totalText = (t) => `${t.qty} thùng · ${t.volume.toFixed(2)} m³`;

function updateSummary() {
    const sum = document.getElementById('cus-dh-summary');
    if (!sum) return;
    const short = shortRows();
    const box = document.getElementById('cus-ld-shortlist');
    if (box) box.innerHTML = shortBlock(short);
    const t = calcTotals();
    if (t.qty <= 0) { sum.hidden = true; return; }
    sum.hidden = false;
    sum.innerHTML = html`<strong>${t.qty}</strong> thùng · <strong>${t.volume.toFixed(2)} m³</strong>${picked
        ? ` · ${escapeHtml(picked.customer_name)}` : ' · <span class="cus-ld-warn">chưa gán khách</span>'}${short.length
        ? ` · <span class="cus-ld-warn">⚠️ thiếu ${formatNumber(short.length)} mã</span>` : ''}`;
}

// ─── Xác nhận: khách được gán + sửa số lượng ngay trong bảng ──────────────
function openReview() {
    if (!buildRows().length) return showToast('Chọn ít nhất 1 sản phẩm', 'warning');
    if (!picked) {                         // làm giỏ trước → tới đây mới bắt chọn khách
        showToast('Chọn khách để gán đơn', 'info');
        return choose(() => { if (buildRows().length) openReview(); });
    }
    const rows = buildRows();
    const moving = editing && editCustomer && editCustomer !== picked.customer;
    const body = html`
        <div class="cus-card cus-ld-customer cus-ld-picked">
            <div class="cus-ld-who">
                <div class="cus-cn-flabel">Gán đơn cho khách</div>
                <div class="cus-font-bold" id="cus-ld-review-name">${escapeHtml(picked.customer_name)}</div>
                <div class="cus-text-sm cus-text-muted">${escapeHtml(picked.customer)}${picked.customer_group ? ' · ' + escapeHtml(picked.customer_group) : ''}</div>
            </div>
            <button class="cus-cn-btn cus-ld-pick" id="cus-ld-repick" type="button"><i class="fas fa-right-left"></i> Đổi khách</button>
        </div>
        ${moving ? '<div class="cus-callout cus-mt-3">Đơn đang sửa thuộc khách khác — lưu sẽ <strong>chuyển đơn sang khách này</strong> và cấp số đơn mới.</div>' : ''}
        <div id="cus-ld-review-short" class="cus-mt-3">${shortBlock()}</div>
        <table class="cus-table cus-mt-3" id="cus-review-table">
            <thead><tr><th>Sản phẩm</th><th class="cus-text-center">Tồn kho</th><th class="cus-text-center">SL thùng</th></tr></thead>
            <tbody>
                ${rows.map((r) => html`<tr data-code="${escapeHtml(r.code)}">
                    <td data-label="Sản phẩm">${escapeHtml(r.name)}</td>
                    <td data-label="Tồn kho" class="cus-text-center"><span class="cus-ld-stock cus-review-stock ${stockInfo(r.code).cls}">${escapeHtml(stockInfo(r.code).text || '—')}</span></td>
                    <td data-label="SL thùng" class="cus-text-center">
                        <div class="cus-qty-control">
                            <button class="cus-qty-btn" data-act="dec" type="button">−</button>
                            <input class="cus-qty-input cus-review-qty" type="text" inputmode="none" readonly size="1" value="${r.qty}">
                            <button class="cus-qty-btn" data-act="inc" type="button">+</button>
                        </div>
                    </td>
                </tr>`).join('')}
            </tbody>
        </table>
        <div class="cus-card cus-mt-3 cus-flex cus-justify-between">
            <span>Tổng:</span>
            <strong id="cus-review-total">${totalText(calcTotals(rows))}</strong>
        </div>
        <div class="cus-mt-3">
            <label for="cus-dh-note" class="cus-text-sm cus-font-bold">Ghi chú (tuỳ chọn)</label>
            <textarea id="cus-dh-note" class="cus-textarea cus-mt-2" rows="2"
                      placeholder="VD: Giao trước 9h sáng, khách đặt qua điện thoại..."></textarea>
        </div>
    `;
    const footer = html`<button class="cus-btn-primary" id="cus-dh-confirm" type="button">
        <i class="fas fa-check"></i> ${editing ? 'Cập nhật đơn' : 'Tạo đơn cho khách này'}
    </button>`;
    showModal({ title: editing ? `Cập nhật đơn ${escapeHtml(editing)}` : 'Xác nhận đơn hàng', body, footer });

    const noteEl = document.getElementById('cus-dh-note');
    noteEl.value = note;
    noteEl.addEventListener('input', () => { note = noteEl.value; });   // đổi khách rồi mở lại không mất ghi chú
    document.getElementById('cus-ld-repick').addEventListener('click', () => choose(() => { if (buildRows().length) openReview(); }));

    const table = document.getElementById('cus-review-table');
    const sync = (tr, v) => {
        const code = tr.dataset.code;
        setQty(code, v);
        tr.querySelector('.cus-review-qty').value = QTY[code];
        const info = stockInfo(code);
        const stEl = tr.querySelector('.cus-review-stock');
        stEl.textContent = info.text || '—'; stEl.className = 'cus-ld-stock cus-review-stock ' + info.cls;
        document.getElementById('cus-ld-review-short').innerHTML = shortBlock();
        document.getElementById('cus-review-total').textContent = totalText(calcTotals());
        const gridInput = document.querySelector(`#cus-dh-grid .cus-product-card[data-code="${CSS.escape(code)}"] .cus-qty-input`);
        if (gridInput) gridInput.value = QTY[code];
    };
    table.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-code]');
        if (!tr) return;
        const code = tr.dataset.code;
        const btn = e.target.closest('.cus-qty-btn');
        if (btn) return sync(tr, (QTY[code] || 0) + (btn.dataset.act === 'inc' ? 1 : -1));
        const input = e.target.closest('.cus-review-qty');
        if (!input) return;
        const it = ITEMS[code];
        input.blur();
        openNumpad({
            title: cleanItemName(it.item_name), unit: unitOf(it), max: MAX_QTY, value: QTY[code] || 0,
            subtitle: packLabel(it), onChange: (n) => sync(tr, n), onDone: (n) => sync(tr, n),
        });
    });
    document.getElementById('cus-dh-confirm').addEventListener('click', (e) => {
        const finalRows = buildRows();
        if (!finalRows.length) return showToast('Chọn ít nhất 1 sản phẩm', 'warning');
        submit(finalRows, e.currentTarget);
    });
}

async function submit(rows, btn) {
    if (btn.disabled) return;       // chống bấm 2 lần → 2 đơn
    btn.disabled = true;
    const isEdit = !!editing;
    showLoading(isEdit ? 'Đang cập nhật đơn...' : 'Đang tạo đơn...');
    try {
        const who = { ...picked };
        const totals = calcTotals(rows);
        const saved = await api.m('orders.staff_save_order', api.clean({
            customer: who.customer, note: note.trim(), invoice: editing || '',
            items: JSON.stringify(rows.map((r) => ({ item_code: r.code, qty: r.qty, uom: r.uom }))),
        }));
        resetAll();
        api.store.invalidate();
        showToast(isEdit ? `Đã cập nhật đơn ${saved.name}` : `Đã tạo đơn ${saved.name} cho ${saved.customer_name}`, 'success');
        draw();                           // form về trạng thái trống phía sau hộp thoại
        if (isEdit && location.hash.includes('edit=')) history.replaceState(null, '', '#/lam-don');
        showSuccess(saved, who, rows, totals);
    } catch (err) {
        btn.disabled = false;
        showToast('Lỗi: ' + (err.message || 'Không lưu được đơn'), 'error', 7000);
    } finally {
        hideLoading();
    }
}

function categoryLabelOf(code) {
    for (const g of Object.values(ITEM_GROUPS)) {
        if ((g.items || []).includes(code)) return (g.item_group_name || g.label || 'Khác');
    }
    return 'Khác';
}

/** Nội dung đơn để gửi khách / kho — cùng mẫu form đặt hàng, KHÔNG có tiền. */
function buildMessage(saved, rows, totals) {
    const groups = {};
    let n = 1;
    rows.forEach((r) => {
        const label = categoryLabelOf(r.code).toUpperCase();
        (groups[label] = groups[label] || []).push(`${n++}. ${r.name}: ${r.qty} thùng`);
    });
    const line = '-----------------------------------';
    let msg = `📦 ĐƠN ĐẶT HÀNG\nNgày: ${new Date().toLocaleDateString('vi-VN')}\nKhách hàng: ${saved.customer_name}\n${line}`;
    for (const [label, lines] of Object.entries(groups)) msg += `\n${label}:\n${lines.join('\n')}\n${line}`;
    msg += `\nTỔNG THÙNG: ${totals.qty} thùng\nTHỂ TÍCH: ${totals.volume.toFixed(2)} m³\n\nĐơn hàng: ${saved.name}`;
    return msg;
}

function showSuccess(saved, who, rows, totals) {
    const msg = buildMessage(saved, rows, totals);
    const body = html`
        ${saved.replaced ? `<div class="cus-callout">Đơn cũ <strong>${escapeHtml(saved.replaced)}</strong> đã được thay bằng đơn này (đổi khách).</div>` : ''}
        ${(saved.short || []).length ? html`<div class="cus-ld-shortbox ${saved.replaced ? 'cus-mt-3' : ''}" id="cus-ld-saved-short">
            <div class="cus-font-bold">⚠️ Đơn có ${formatNumber(saved.short.length)} mã thiếu hàng so với tồn kho</div>
            <ul>${saved.short.map((r) => html`<li><strong>${escapeHtml(cleanItemName(r.item_name || r.item_code))}</strong> <span class="cus-text-muted">${escapeHtml(r.item_code)}</span>
                — đặt ${formatNumber(r.qty)}, tồn ${formatNumber(r.stock)}, <strong>thiếu ${formatNumber(r.short)} ${escapeHtml(String(r.uom || '').toLowerCase())}</strong></li>`).join('')}</ul>
        </div>` : ''}
        <pre class="cus-order-msg ${saved.replaced || (saved.short || []).length ? 'cus-mt-3' : ''}">${escapeHtml(msg)}</pre>
        <div class="cus-btn-grid cus-mt-3">
            <button class="cus-btn-primary" id="cus-ld-copy" type="button"><i class="fas fa-copy"></i> Sao chép đơn</button>
            <button class="cus-btn-primary" id="cus-ld-new" type="button"><i class="fas fa-plus"></i> Làm đơn khác</button>
            <button class="cus-btn-primary" id="cus-ld-edit" type="button"><i class="fas fa-pen"></i> Sửa đơn</button>
            <button class="cus-btn-danger" id="cus-ld-delete" type="button"><i class="fas fa-trash"></i> Xóa đơn</button>
        </div>
        <p class="cus-text-sm cus-text-center cus-mt-3">
            <a class="cus-link" href="#/don-hang/${encodeURIComponent(saved.name)}?c=${encodeURIComponent(saved.customer)}">Mở đơn ${escapeHtml(saved.name)} (có đơn giá)</a>
        </p>
    `;
    showModal({ title: `✅ Đã lên đơn cho ${escapeHtml(who.customer_name)}`, body });
    document.getElementById('cus-ld-copy').addEventListener('click', async () => {
        let ok = false;
        try {
            if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(msg); ok = true; }
        } catch { /* rơi xuống cách cũ */ }
        if (!ok) {
            const ta = document.createElement('textarea');
            ta.value = msg;
            document.body.appendChild(ta);
            ta.select();
            try { ok = document.execCommand('copy'); } catch { ok = false; }
            ta.remove();
        }
        showToast(ok ? 'Đã sao chép nội dung đơn' : 'Lỗi sao chép', ok ? 'success' : 'error');
    });
    document.getElementById('cus-ld-new').addEventListener('click', () => closeModal());
    document.getElementById('cus-ld-edit').addEventListener('click', () => {
        closeModal(); location.hash = '#/lam-don?edit=' + encodeURIComponent(saved.name);
    });
    document.getElementById('cus-ld-delete').addEventListener('click', async () => {
        if (!confirm(`Xóa đơn ${saved.name}?`)) return;
        showLoading('Đang xóa đơn...');
        try {
            await api.m('orders.staff_delete_order', { invoice: saved.name });
            api.store.invalidate();
            closeModal();
            showToast('Đã xóa đơn', 'success');
        } catch (err) {
            showToast('Lỗi xóa: ' + (err.message || ''), 'error');
        } finally {
            hideLoading();
        }
    });
}
