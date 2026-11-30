// Hash-based router with named routes, params, and query string support.
// Routes match the form: '/path/:param/...' against location.hash.

import { parseQuery } from './format.js';

const routes = [];     // { pattern: RegExp, paramNames: string[], handler }
let currentPath = null;
let onBeforeNavigate = null;

function compile(pattern) {
    const paramNames = [];
    const regexStr = pattern
        .replace(/\//g, '\\/')
        .replace(/:([^/]+)/g, (_, name) => { paramNames.push(name); return '([^/?]+)'; });
    return { regex: new RegExp(`^${regexStr}$`), paramNames };
}

export function add(pattern, handler) {
    const { regex, paramNames } = compile(pattern);
    routes.push({ regex, paramNames, handler });
}

export function setBeforeNavigate(fn) {
    onBeforeNavigate = fn;
}

export function navigate(path, replace = false) {
    const target = path.startsWith('#') ? path : `#${path}`;
    if (replace) location.replace(target);
    else location.hash = target.slice(1);
}

function parseHash() {
    const raw = location.hash.slice(1) || '/';
    const [path, qs = ''] = raw.split('?');
    return { path: path || '/', query: parseQuery(qs) };
}

async function dispatch() {
    const { path, query } = parseHash();
    currentPath = path;

    for (const { regex, paramNames, handler } of routes) {
        const m = path.match(regex);
        if (!m) continue;
        const params = {};
        paramNames.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
        if (onBeforeNavigate) {
            try { await onBeforeNavigate({ path, params, query }); } catch (e) { console.error(e); }
        }
        try {
            await handler({ path, params, query });
        } catch (err) {
            console.error('Route handler error:', err);
        }
        return;
    }
    // Không khớp route nào. Có thể tab mở TRƯỚC khi deploy route mới (shell cũ) → tải lại
    // đúng 1 lần cho path này (cờ sessionStorage chống lặp) rồi mới về trang chủ.
    const flag = 'cus_heal:' + path;
    let healed = true;
    try { healed = !!sessionStorage.getItem(flag); if (!healed) sessionStorage.setItem(flag, '1'); } catch { /* storage bị chặn → coi như đã thử */ }
    if (!healed) { location.reload(); return; }
    navigate('/', true);
}

export function start() {
    window.addEventListener('hashchange', dispatch);
    // Vẽ lần đầu ĐÚNG 1 lần: module chạy khi trang đang 'interactive' (trước DOMContentLoaded) —
    // vừa gọi ngay vừa nghe DOMContentLoaded thì mọi view render 2 lần, gọi API gấp đôi.
    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', dispatch, { once: true });
    else dispatch();
}

export function currentRoute() { return parseHash(); }

/** Vẽ lại route hiện tại (nút Làm mới). */
export function reload() { return dispatch(); }
