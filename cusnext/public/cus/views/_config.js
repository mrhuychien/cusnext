// ════════════════════════════════════════════════════════════════════════
// CUS CONFIG — form đặt hàng (cùng form với npp: 2 tab, đặt theo thùng).
// Sửa file này khi đổi danh mục / thứ tự sản phẩm trên form. Giá & quy cách lấy từ ERPNext
// theo bảng giá của khách; mã bị ẩn với khách / kênh (#/ql-sp) hoặc không có trên ERP sẽ tự
// không hiện. Màn "Hiển thị sản phẩm" của quản lý cũng dùng đúng danh sách này.
// ════════════════════════════════════════════════════════════════════════

// SĐT Zalo nhận đơn (site_config `cusnext_zalo_phone` nếu có sẽ thay giá trị này).
export const ZALO_PHONE = '0965028868';

// ─── Tab & danh sách mã trên form đặt hàng ────────────────────────────
// Giữ ĐỒNG BỘ với npp/public/npp/views/_config.js (ITEM_GROUPS) khi thêm / bớt mã.
export const ITEM_GROUPS = {
    traditional: {
        label: 'Truyền Thống',
        icon: '🏮',
        item_group_name: 'Hàng truyền thống',
        items: [
            'BXRM','BXSD','BXMC','BXCR','SDKD','RMKD',
            'LX','LD','LC','LS','LK','H15','HG20','H25','H24 X','H24 D','H24 C','H24 K','H24 S',
            'TC24','TCT','TVI','BX','CĐ','T250','Mix510','Mix900','TX170','TX300','SR170',
            'SR300','TH170','TH300','TX510','SR510','TH510','TX900','SR900','TH900','TIV','TRE',
            '5S','TX5S','TH5S','SR5S',
            'Vỉ ăn thử trái cây','Vỉ ăn thử thượng hạng','Vỉ ăn thử trà xanh','Vỉ ăn thử sầu riêng',
        ],
    },
    tet: {
        label: 'Hàng Tết',
        icon: '🧧',
        item_group_name: 'Hàng Tết',
        items: [
            'KNPQ','SMKH','KHTL','TLT','TLN',
            'TVV','NVP','NVL','STL','SVTV',
            'MDTC','TSV','BSV','HDN','TVR','THSV','THHD','THHM','CVTT',
            'PL','CĐTT','CLV','SL','ĐTL','ĐTT','ĐTN','BCT','HDT',
        ],
    },
};

/** Mọi mã trên form (theo thứ tự tab), không trùng. */
export const ALL_CODES = [...new Set(Object.values(ITEM_GROUPS).flatMap((g) => g.items))];

// ─── Display name cleaning rules ──────────────────────────────────────
export const STRIP_PATTERNS = [
    /Bánh đậu xanh hương vị/gi,
    /Bánh đậu xanh/gi,
    /Bánh đậu/gi,
    /RVHG/gi,
];

export function cleanItemName(name) {
    let s = String(name || '');
    for (const p of STRIP_PATTERNS) s = s.replace(p, '');
    return s.trim();
}
