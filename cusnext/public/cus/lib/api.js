// Bọc frappe.call() thành Promise + chuẩn hoá lỗi. Cus Portal KHÔNG gọi frappe.client.*
// (tài khoản khách không có DocType permission) — mọi thứ đi qua method cusnext.api.*.

import * as store from './store.js';

// Body JSON của response lỗi. Nhận CẢ 2 dạng frappe.call (website.js) đưa ra:
//  - jqXHR (fail của $.ajax; Frappe < 16.50 không gọi opts.error, 403/500 cũng chỉ tới đây)
//  - body ĐÃ PARSE {exc_type, _server_messages, …} (Frappe ≥ 16.50)
function errorBody(x) {
    if (!x || typeof x !== 'object') return {};
    if (x.responseJSON && typeof x.responseJSON === 'object') return x.responseJSON;
    if ('readyState' in x || 'responseText' in x) {
        try { return JSON.parse(x.responseText || '{}') || {}; } catch { return {}; }
    }
    return x;
}

// Thông điệp đọc được: ưu tiên _server_messages (frappe.throw — tiếng Việt), rồi exception.
function errorMessage(xhr) {
    const j = errorBody(xhr);
    let msg = '';
    try {
        msg = JSON.parse(j._server_messages || '[]').map((m) => {
            try { return JSON.parse(m).message; } catch { return m; }
        }).filter(Boolean).join('; ');
    } catch { /* _server_messages hỏng → dùng trường khác */ }
    msg = String(msg || '').replace(/<[^>]*>/g, '');
    return msg || j.exception || j.exc || xhr?.statusText || 'Lỗi máy chủ';
}

export function call(method, args = {}) {
    return new Promise((resolve, reject) => {
        if (typeof window.frappe?.call !== 'function') {
            return reject(new Error('Chưa sẵn sàng — hãy tải lại trang.'));
        }
        const fail = (x) => reject(new Error(String(errorMessage(x)).slice(0, 500)));
        const req = window.frappe.call({
            method,
            args,
            callback: (r) => resolve(r?.message),
            error: fail,
        });
        // Mọi phản hồi lỗi đều qua fail của jqXHR — thiếu nhánh này Promise treo, nút kẹt "⏳".
        if (req && typeof req.fail === 'function') req.fail(fail);
    });
}

const M = 'cusnext.api.';
/** Gọi method của app: api.m('orders.create_order', {...}). */
export const m = (name, args) => call(M + name, args);

/** Bỏ các khoá rỗng (null/undefined/'') trước khi gửi. */
export function clean(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) if (v !== null && v !== undefined && v !== '') out[k] = v;
    return out;
}

// ─── Bản có cache (TTL) cho dữ liệu đọc nhiều ─────────────────────────────
export const cached = {
    dashboard(customer) {
        return store.ensure(`dashboard:${customer || ''}`, () => m('dashboard.summary', clean({ customer })), store.TTL.SHORT);
    },
    /** Danh mục form đặt hàng của 1 khách cho danh sách mã `codes` (views/_config.js). */
    catalog(customer, codes) {
        return store.ensure(`catalog:${customer || ''}`,
            () => m('catalog.items', clean({ customer, codes: JSON.stringify(codes) })), store.TTL.MEDIUM);
    },
    channels() {
        return store.ensure('channels', () => m('accounts.channels'), store.TTL.MEDIUM);
    },
};

export { store };
