// ĐẶT HÀNG — CÙNG FORM với npp (npp/public/npp/views/dat-hang.js): 2 tab Truyền Thống / Hàng Tết,
// đặt theo THÙNG, giá/thùng + quy cách, tổng "thùng · tiền · m³", review → gửi → tin nhắn Zalo.
// Khác npp: dữ liệu qua cusnext.api.* (tài khoản khách không cần quyền DocType), giá theo bảng
// giá của khách, sản phẩm bị ẩn với khách / kênh (#/ql-sp) không hiện.

import { html } from '../lib/dom.js';
import { formatNumber, escapeHtml, debounce } from '../lib/format.js';
import * as api from '../lib/api.js';
import { showToast } from '../components/toast.js';
import { showLoading, hideLoading } from '../components/loading.js';
import { showModal, closeModal } from '../components/modal.js';
import { openNumpad } from '../components/numpad.js';
import { emptyState } from '../components/empty-state.js';
import { actAs, actAsBar, withC } from '../components/ql-nav.js';
import { ITEM_GROUPS, ALL_CODES, ZALO_PHONE, cleanItemName } from './_config.js';

const MAX_QTY = 999;

// Trạng thái giỏ — sống qua các lần đổi route (rời trang rồi quay lại vẫn còn giỏ).
const QTY = {};          // item_code → số thùng
let ITEMS = {};          // item_code → item (catalog.items)
let cartOwner = null;    // khách của giỏ hiện tại ('' = chính mình) — đổi khách thì xoá giỏ
let activeTab = null;    // key trong ITEM_GROUPS
let editingOrder = null; // tên đơn nháp đang sửa (null = tạo đơn mới)
let editNote = '';       // ghi chú nạp sẵn khi sửa
let customer = '';       // khách đang đặt hộ (quản trị), '' = chính mình

// URL an toàn để đặt trong url('…') của thuộc tính style. Sản phẩm chưa có ảnh → để nền xám của
// .cus-product-img (file fallback-thumbnail.gif mà npp trỏ tới không còn trong Frappe v16 → 404).
const cssUrl = (u) => encodeURI(String(u)).replace(/['"()\\]/g, (ch) => '%' + ch.charCodeAt(0).toString(16));
const clearCart = () => { Object.keys(QTY).forEach((k) => delete QTY[k]); };
const args = (extra = {}) => api.clean({ customer, ...extra });
const unitOf = (it) => String(it.order_uom || 'thùng').toLowerCase();
const codesOf = (tabKey) => ITEM_GROUPS[tabKey].items.filter((c) => ITEMS[c]);
const visibleTabs = () => Object.keys(ITEM_GROUPS).filter((k) => codesOf(k).length);

/** "270.000đ /thùng (24 hộp)" — như npp. */
function priceLabel(it) {
    const pack = it.per_case !== 1 ? ` (${formatNumber(it.per_case)} ${String(it.stock_uom).toLowerCase()})` : '';
    return `${formatNumber(it.case_rate)}đ /${unitOf(it)}${pack}`;
}

export async function render({ container, query }) {
    const ctx = window.CUS_CONTEXT || {};
    customer = actAs(query);
    if (!customer && !ctx.customer) {
        container.innerHTML = emptyState({ icon: '🔒', title: 'Tài khoản chưa gán khách hàng',
            message: 'Vui lòng liên hệ quản trị.' });
        return;
    }
    if (cartOwner !== customer) {   // đổi khách (đặt hộ) → giỏ & danh mục của khách khác
        clearCart();
        editingOrder = null; editNote = ''; activeTab = null;
        cartOwner = customer;
    }

    container.innerHTML = '<div class="cus-skeleton" style="height:320px;"></div>';
    try {
        // Luôn tải mới (1 request): cài đặt ẩn / hiện và giá có hiệu lực ngay khi mở form.
        const catalog = await api.m('catalog.items', args({ codes: JSON.stringify(ALL_CODES) }));
        ITEMS = Object.fromEntries(catalog.items.map((it) => [it.item_code, it]));
    } catch (err) {
        container.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được danh mục', message: err.message });
        return;
    }

    // Chế độ sửa: /dat-hang?edit=<đơn nháp> → nạp số lượng của đơn vào giỏ.
    const editName = query.edit || null;
    if (editName) {
        if (editingOrder !== editName) {
            editingOrder = editName;
            await prefillFromOrder(editName);
        }
    } else if (editingOrder) {      // rời chế độ sửa → không tạo nhầm đơn mới từ đơn cũ
        editingOrder = null; editNote = ''; clearCart();
    }

    const tabs = visibleTabs();
    if (!tabs.length) {
        container.innerHTML = actAsBar(customer) + emptyState({
            icon: '📭', title: 'Chưa có sản phẩm', message: 'Hiện chưa có sản phẩm nào để đặt. Vui lòng liên hệ quản trị.' });
        return;
    }
    if (!tabs.includes(activeTab)) activeTab = tabs[0];

    container.innerHTML = html`
        ${actAsBar(customer)}
        ${editingOrder ? html`<div class="cus-card" style="margin-bottom:12px;border-left:3px solid var(--cus-season-1);">
            <i class="fas fa-pen"></i> Đang sửa đơn <strong>${escapeHtml(editingOrder)}</strong> —
            chỉnh số lượng rồi bấm <strong>Cập nhật đơn</strong>.
        </div>` : ''}
        <div class="cus-dh-tabs">
            ${tabs.map((key) => html`
                <button class="cus-dh-tab ${key === activeTab ? 'cus-active' : ''}" data-tab="${key}" type="button">
                    ${ITEM_GROUPS[key].icon} ${ITEM_GROUPS[key].label}
                </button>
            `).join('')}
        </div>
        <div class="cus-dh-search-wrap">
            <i class="fas fa-search"></i>
            <input id="cus-dh-search" class="cus-dh-search" placeholder="Tìm sản phẩm..." />
        </div>
        <div class="cus-dh-grid" id="cus-dh-grid"></div>
        <div class="cus-dh-summary" id="cus-dh-summary" hidden></div>
        <button class="cus-dh-cta" id="cus-dh-cta" type="button">
            ${editingOrder ? '<i class="fas fa-save"></i> Cập nhật đơn' : '<i class="fas fa-paper-plane"></i> Lên đơn hàng'}
        </button>
    `;

    container.querySelectorAll('.cus-dh-tab').forEach((btn) => {
        btn.addEventListener('click', () => switchTab(container, btn.dataset.tab));
    });
    document.getElementById('cus-dh-search').addEventListener('input', debounce((e) => filterCards(e.target.value), 250));
    document.getElementById('cus-dh-cta').addEventListener('click', openOrderReview);

    // +/- và chạm ô số lượng (mở BÀN PHÍM SỐ riêng, không dùng bàn phím hệ thống) — delegated.
    const grid = document.getElementById('cus-dh-grid');
    grid.addEventListener('click', (e) => {
        const card = e.target.closest('.cus-product-card');
        if (!card) return;
        const code = card.dataset.code;
        const input = card.querySelector('.cus-qty-input');
        const btn = e.target.closest('.cus-qty-btn');
        if (btn) {
            setQty(code, (QTY[code] || 0) + (btn.dataset.action === 'inc' ? 1 : -1), input);
            return;
        }
        if (e.target.closest('.cus-qty-input')) {
            const it = ITEMS[code];
            input.blur();
            openNumpad({
                title: cleanItemName(it.item_name), unit: unitOf(it), max: MAX_QTY, value: QTY[code] || 0,
                subtitle: it.case_rate ? `${formatNumber(it.case_rate)}đ / ${unitOf(it)}` : '',
                onChange: (n) => setQty(code, n, input),
                onDone: (n) => setQty(code, n, input),
            });
        }
    });

    renderGrid();
}

function setQty(code, v, input) {
    v = Math.min(MAX_QTY, Math.max(0, parseInt(v, 10) || 0));
    QTY[code] = v;
    if (input) input.value = v;
    updateSummary();
}

async function prefillFromOrder(name) {
    try {
        const doc = await api.m('orders.get_order', args({ name }));
        if (doc.docstatus !== 0) throw new Error('Đơn đã chốt — không sửa được.');
        // Mã của đơn nằm NGOÀI danh sách tab (mã cũ đã bỏ khỏi form) → nạp thêm để gửi không sót.
        const extra = [...new Set(doc.items.map((l) => l.item_code))].filter((c) => !ITEMS[c]);
        if (extra.length) {
            try {
                const more = await api.m('catalog.items', args({ codes: JSON.stringify(extra) }));
                more.items.forEach((it) => { ITEMS[it.item_code] = it; });
            } catch { /* không nạp được → các mã đó bị bỏ, báo bên dưới */ }
        }
        clearCart();
        doc.items.forEach((l) => {
            if (ITEMS[l.item_code]) QTY[l.item_code] = (QTY[l.item_code] || 0) + (parseInt(l.qty, 10) || 0);
        });
        const missing = [...new Set(doc.items.filter((l) => !ITEMS[l.item_code]).map((l) => l.item_code))];
        if (missing.length) showToast(`Sản phẩm không còn bán cho quý khách, đã bỏ khỏi đơn: ${missing.join(', ')}`, 'warning', 6000);
        editNote = doc.note || '';
    } catch (err) {
        showToast('Không tải được đơn để sửa: ' + (err.message || ''), 'error');
        editingOrder = null;
        location.hash = withC('#/dat-hang', customer);
    }
}

function renderGrid() {
    const grid = document.getElementById('cus-dh-grid');
    grid.innerHTML = codesOf(activeTab).map((code) => {
        const it = ITEMS[code];
        return html`
            <div class="cus-product-card" data-code="${escapeHtml(code)}">
                <div class="cus-product-img" ${it.image ? `style="background-image:url('${cssUrl(it.image)}');"` : ''}></div>
                <h6>${escapeHtml(cleanItemName(it.item_name))}</h6>
                <div class="cus-product-price">${escapeHtml(priceLabel(it))}</div>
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

function switchTab(container, key) {
    activeTab = key;
    container.querySelectorAll('.cus-dh-tab').forEach((b) => b.classList.toggle('cus-active', b.dataset.tab === key));
    renderGrid();
}

function filterCards(term) {
    term = term.toLowerCase().trim();
    document.querySelectorAll('#cus-dh-grid .cus-product-card').forEach((card) => {
        card.style.display = card.textContent.toLowerCase().includes(term) ? '' : 'none';
    });
}

// Giỏ gồm MỌI tab (đổi tab không mất số đã nhập).
function buildRows() {
    const rows = [];
    for (const [code, q] of Object.entries(QTY)) {
        const it = ITEMS[code];
        if (!q || !it) continue;
        rows.push({ code, name: cleanItemName(it.item_name), qty: q, uom: it.order_uom,
                    rate: it.case_rate, amount: q * it.case_rate, volume: q * (it.case_volume || 0) });
    }
    return rows;
}

function calcTotals(rows = buildRows()) {
    return {
        qty: rows.reduce((s, r) => s + r.qty, 0),
        amount: rows.reduce((s, r) => s + r.amount, 0),
        volume: rows.reduce((s, r) => s + r.volume, 0),
    };
}

const totalText = (t) => `${t.qty} thùng · ${formatNumber(t.amount)}đ · ${t.volume.toFixed(2)} m³`;

function updateSummary() {
    const sum = document.getElementById('cus-dh-summary');
    if (!sum) return;
    const t = calcTotals();
    if (t.qty <= 0) { sum.hidden = true; return; }
    sum.hidden = false;
    sum.innerHTML = html`<strong>${t.qty}</strong> thùng · <strong>${formatNumber(t.amount)}đ</strong> · <strong>${t.volume.toFixed(2)} m³</strong>`;
}

// ─── Bước 2: review đơn — sửa số lượng ngay, tổng tiền cập nhật realtime ───
function openOrderReview() {
    const rows = buildRows();
    if (!rows.length) return showToast('Chọn ít nhất 1 sản phẩm', 'warning');

    const body = html`
        <table class="cus-table" id="cus-review-table">
            <thead><tr>
                <th>Sản phẩm</th>
                <th class="cus-text-center">SL thùng</th>
                <th class="cus-text-end">Giá/thùng</th>
                <th class="cus-text-end">Tiền</th>
            </tr></thead>
            <tbody>
                ${rows.map((r) => html`<tr data-code="${escapeHtml(r.code)}">
                    <td data-label="Sản phẩm">${escapeHtml(r.name)}</td>
                    <td data-label="SL thùng" class="cus-text-center">
                        <div class="cus-qty-control">
                            <button class="cus-qty-btn" data-act="dec" type="button">−</button>
                            <input class="cus-qty-input cus-review-qty" type="text" inputmode="none" readonly size="1" value="${r.qty}">
                            <button class="cus-qty-btn" data-act="inc" type="button">+</button>
                        </div>
                    </td>
                    <td data-label="Giá/thùng" class="cus-text-end">${formatNumber(r.rate)}đ</td>
                    <td data-label="Tiền" class="cus-text-end cus-review-amt">${formatNumber(r.amount)}đ</td>
                </tr>`).join('')}
            </tbody>
        </table>
        <div class="cus-card cus-mt-3 cus-flex cus-justify-between">
            <span>Tổng (giá niêm yết):</span>
            <strong id="cus-review-total">${totalText(calcTotals(rows))}</strong>
        </div>
        <div class="cus-mt-3">
            <label for="cus-dh-note" class="cus-text-sm cus-font-bold">Ghi chú (tuỳ chọn)</label>
            <textarea id="cus-dh-note" class="cus-textarea cus-mt-2" rows="2"
                      placeholder="VD: Giao trước 9h sáng, ưu tiên hàng Tết..."></textarea>
        </div>
        <p class="cus-text-sm cus-text-muted cus-mt-2 cus-text-center">
            * Giá cuối sẽ tự động áp khuyến mãi còn hiệu lực
        </p>
    `;
    const footer = html`<button class="cus-btn-primary" id="cus-dh-confirm" type="button">
        <i class="fas fa-check"></i> ${editingOrder ? 'Cập nhật đơn' : 'Gửi đơn hàng'}
    </button>`;
    showModal({ title: editingOrder ? `Cập nhật đơn ${escapeHtml(editingOrder)}` : 'Xác nhận đơn hàng', body, footer });

    const noteEl = document.getElementById('cus-dh-note');
    if (noteEl && editNote) noteEl.value = editNote;

    // Sửa SL ngay trong bảng review → cập nhật giỏ + tổng + ô số lượng trên lưới phía sau.
    const table = document.getElementById('cus-review-table');
    const sync = (tr, v) => {
        const code = tr.dataset.code;
        setQty(code, v);
        tr.querySelector('.cus-review-qty').value = QTY[code];
        tr.querySelector('.cus-review-amt').textContent = formatNumber(QTY[code] * ITEMS[code].case_rate) + 'đ';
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
            subtitle: it.case_rate ? `${formatNumber(it.case_rate)}đ / ${unitOf(it)}` : '',
            onChange: (n) => sync(tr, n), onDone: (n) => sync(tr, n),
        });
    });

    document.getElementById('cus-dh-confirm').addEventListener('click', (e) => {
        const finalRows = buildRows();
        if (!finalRows.length) return showToast('Chọn ít nhất 1 sản phẩm', 'warning');
        submitOrder(finalRows, e.currentTarget);
    });
}

// ─── Bước 3: gửi đơn → modal thành công (Zalo / quản lý / sửa / xóa) ──────
async function submitOrder(rows, btn) {
    if (btn.disabled) return;       // chống bấm 2 lần → 2 đơn
    btn.disabled = true;
    const isEdit = !!editingOrder;
    showLoading(isEdit ? 'Đang cập nhật đơn...' : 'Đang tạo đơn...');
    try {
        const note = (document.getElementById('cus-dh-note')?.value || '').trim();
        const totals = calcTotals(rows);   // chốt tổng TRƯỚC khi xoá giỏ
        const items = JSON.stringify(rows.map((r) => ({ item_code: r.code, qty: r.qty, uom: r.uom })));
        const inv = isEdit
            ? await api.m('orders.update_order', args({ invoice: editingOrder, items, note }))
            : await api.m('orders.create_order', args({ items, note }));

        editingOrder = null; editNote = '';
        clearCart();
        api.store.invalidate(`dashboard:${customer}`);
        document.querySelectorAll('#cus-dh-grid .cus-qty-input').forEach((i) => { i.value = 0; });
        updateSummary();
        showToast(isEdit ? `Đã cập nhật đơn ${inv.name}` : `Đã tạo đơn ${inv.name}`, 'success');
        showSuccessModal(inv.name, rows, totals);
    } catch (err) {
        btn.disabled = false;
        showToast('Lỗi: ' + (err.message || (isEdit ? 'Không cập nhật được đơn' : 'Không tạo được đơn')), 'error', 6000);
    } finally {
        hideLoading();   // LUÔN tắt spinner
    }
}

function categoryLabelOf(code) {
    for (const g of Object.values(ITEM_GROUPS)) {
        if ((g.items || []).includes(code)) return (g.item_group_name || g.label || 'Khác');
    }
    // Mã đã bỏ khỏi tab nhưng còn trong đơn nháp cũ → theo nhóm hàng trên ERP
    return (ITEMS[code] && ITEMS[code].item_group) || 'Khác';
}

function buildZaloMessage(name, rows, totals) {
    const ctx = window.CUS_CONTEXT || {};
    const who = customer || ctx.customerName || ctx.customer || '';
    const groups = {};
    let counter = 1;
    rows.forEach((r) => {
        if (!r.qty) return;
        const label = categoryLabelOf(r.code).toUpperCase();
        (groups[label] = groups[label] || []).push(`${counter++}. ${r.name}: ${r.qty} thùng`);
    });
    const line = '-----------------------------------';
    let msg = `📦 ĐƠN ĐẶT HÀNG\nNgày: ${new Date().toLocaleDateString('vi-VN')}\nKhách hàng: ${who}\n${line}`;
    for (const [label, lines] of Object.entries(groups)) msg += `\n${label}:\n${lines.join('\n')}\n${line}`;
    msg += `\nTỔNG THÙNG: ${totals.qty} thùng\nTHỂ TÍCH: ${totals.volume.toFixed(2)} m³\nTỔNG TIỀN: ${formatNumber(totals.amount)} VNĐ\n\nĐơn hàng: ${name}`;
    return msg;
}

function showSuccessModal(name, rows, totals) {
    const msg = buildZaloMessage(name, rows, totals);
    const body = html`
        <pre class="cus-order-msg">${escapeHtml(msg)}</pre>
        <div class="cus-btn-grid cus-mt-3">
            <button class="cus-btn-primary" id="cus-su-zalo" type="button"><i class="fas fa-copy"></i> Sao chép &amp; gửi Zalo</button>
            <button class="cus-btn-primary" id="cus-su-manage" type="button"><i class="fas fa-list"></i> Quản lý đơn</button>
            <button class="cus-btn-primary" id="cus-su-edit" type="button"><i class="fas fa-pen"></i> Sửa đơn</button>
            <button class="cus-btn-danger" id="cus-su-delete" type="button"><i class="fas fa-trash"></i> Xóa đơn</button>
        </div>
    `;
    showModal({ title: '✅ Đặt hàng thành công', body });
    document.getElementById('cus-su-zalo').addEventListener('click', () => copyZalo(msg));
    document.getElementById('cus-su-manage').addEventListener('click', () => {
        closeModal(); location.hash = withC('#/don-hang', customer);
    });
    document.getElementById('cus-su-edit').addEventListener('click', () => {
        closeModal(); location.hash = withC('#/dat-hang', customer, 'edit=' + encodeURIComponent(name));
    });
    document.getElementById('cus-su-delete').addEventListener('click', async () => {
        if (!confirm(`Xóa đơn ${name}?`)) return;
        showLoading('Đang xóa đơn...');
        try {
            await api.m('orders.delete_order', args({ invoice: name }));
            api.store.invalidate(`dashboard:${customer}`);
            closeModal();
            showToast('Đã xóa đơn', 'success');
            location.hash = withC('#/don-hang', customer);
        } catch (err) {
            showToast('Lỗi xóa: ' + (err.message || ''), 'error');
        } finally {
            hideLoading();
        }
    });
}

async function copyZalo(text) {
    let ok = false;
    try {
        if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; }
    } catch { /* rơi xuống cách cũ */ }
    if (!ok) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        ta.remove();
    }
    if (!ok) return showToast('Lỗi sao chép', 'error');
    const phone = (window.CUS_CONTEXT || {}).zaloPhone || ZALO_PHONE;
    showToast('Đã sao chép — mở Zalo...', 'success');
    if (phone) window.open(`https://zalo.me/${encodeURIComponent(phone)}`, '_blank');
}
