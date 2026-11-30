// Chart.js lazy-load từ CDN đúng 1 lần (dùng chung cho mọi view có biểu đồ).

let chartLib = null;
let pending = null;

export function loadChartLib() {
    if (chartLib) return Promise.resolve(chartLib);
    if (window.Chart) { chartLib = window.Chart; return Promise.resolve(chartLib); }
    if (pending) return pending;
    pending = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js';
        s.onload = () => { chartLib = window.Chart; resolve(chartLib); };
        s.onerror = () => { pending = null; reject(new Error('Không tải được thư viện biểu đồ')); };
        document.head.appendChild(s);
    });
    return pending;
}

/** Màu chủ đạo theo mùa đang chọn (đọc CSS variable). */
export function seasonColor(name = '--cus-season-1', fallback = '#3b82f6') {
    const app = document.getElementById('cus-app');
    const v = app ? getComputedStyle(app).getPropertyValue(name).trim() : '';
    return v || fallback;
}

export const PALETTE = ['#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#64748b'];
