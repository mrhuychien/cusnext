# Cus Portal (cusnext)

Trang **đặt hàng & quản trị bán hàng cho TẤT CẢ khách hàng trên MỌI kênh** của Công ty Cổ phần
Hoàng Giang. Anh em với [nextnpp](https://github.com/mrhuychien/nextnpp) (portal riêng kênh NPP):
cùng kiến trúc, cùng giao diện, nhưng không khoá vào một nhóm khách.

| | nextnpp (`/npp`) | cusnext (`/cus`) |
|---|---|---|
| Khách | Customer Group = `NPP` | Mọi Customer, mọi Customer Group (kênh) |
| Bảng giá | 1 bảng giá cố định | Theo khách → theo kênh → mặc định Selling Settings |
| Form đặt hàng | 2 tab, đặt theo thùng | **Cùng form** (2 tab, thùng, giá/thùng + quy cách, m³, tin Zalo) |
| Sản phẩm hiển thị | Mọi mã trong danh sách | Quản lý ẩn / hiện theo kênh hoặc theo từng khách |
| Quyền dữ liệu của khách | `frappe.client.*` + DocPerm | Chỉ qua `cusnext.api.*` — tài khoản khách **không cần role nào** |

## Cài đặt

```bash
cd ~/frappe-bench
bench get-app cusnext git@github.com:mrhuychien/cusnext.git
bench --site <site> install-app cusnext
bench --site <site> migrate
bench build --app cusnext
bench restart
```

Truy cập: `https://<site>/cus`

Chạy cùng site với `npp` được: hai app dùng chung `User.custom_customer` và
`User.custom_portal_login_hash`. cusnext **không** ship Custom Field qua fixtures mà tạo khi còn
thiếu (`cusnext/setup.py`, chạy sau install và mỗi lần migrate) nên không giành field với npp.

## Màn hình

**Khách hàng** (tài khoản gán 1 Customer)

| Route | Nội dung |
|---|---|
| `/cus#/` | Trang chủ: công nợ, đơn chờ / đang giao, doanh số tháng, đơn gần đây |
| `/cus#/dat-hang` | Đặt hàng — cùng form npp: tab Truyền Thống / Hàng Tết, đặt theo thùng, bàn phím số, xác nhận, tin Zalo, sửa đơn nháp |
| `/cus#/don-hang` | Danh sách đơn (lọc trạng thái / ngày) + chi tiết, vận chuyển, sửa / xoá đơn nháp |
| `/cus#/cong-no` | Số dư, trong hạn / quá hạn, tuổi nợ, hoá đơn còn nợ, sổ công nợ |
| `/cus#/thong-ke` | KPI, doanh số theo tháng, cơ cấu nhóm hàng, top sản phẩm |

**Quản trị** (role `Sales Manager` / `Accounts Manager` / `System Manager`)

| Route | Nội dung |
|---|---|
| `/cus#/quan-ly` | Tổng quan mọi kênh: doanh số, so kỳ, công nợ, đơn chờ, bảng theo kênh, top khách |
| `/cus#/lam-don` | **Làm đơn**: dựng đơn như form đặt hàng rồi gán cho khách bất kỳ — không hiện đơn giá; sửa đơn nháp, đổi khách |
| `/cus#/ql-kh` | Khách hàng mọi kênh (lọc kênh, tìm, sắp xếp) → chi tiết: xem thay, làm đơn cho khách |
| `/cus#/ql-tk` | **Tài khoản khách**: tạo cho khách có sẵn, tạo khách mới, link + QR, cấp lại, khoá, gán khách |
| `/cus#/ql-sp` | **Hiển thị sản phẩm**: ẩn / hiện sản phẩm, nhóm sản phẩm theo kênh hoặc theo từng khách |
| `/cus#/ql-don` | Đơn nháp đang chờ xử lý của mọi khách |

## Tài khoản khách: đăng nhập bằng link / QR

Quản trị tạo tài khoản ở `/cus#/ql-tk` (hoặc trong trang chi tiết khách):

1. **Khách đã có trên ERPNext** → "Tạo tài khoản cho khách có sẵn" → tìm Customer → tạo.
2. **Khách chưa có** → "Tạo khách hàng mới": nhập tên, kênh, khu vực, SĐT, MST, địa chỉ →
   tạo Customer (kèm Contact / Address chính) và tài khoản trong một bước.

Mỗi tài khoản nhận một **link** `https://<site>/cus-login#k=<khoá>` và **mã QR** của link đó.
Khách mở link / quét QR là vào thẳng, không mật khẩu.

- **Giữ phiên đăng nhập**: máy đã mở link lưu khoá lại; khi phiên Frappe hết hạn
  (System Settings › Session Expiry, mặc định 240 giờ không hoạt động), `/cus` tự đăng nhập lại
  bằng khoá đã lưu — khách không phải quét lại.
- **Link tương đương mật khẩu.** Lộ link / khách đổi máy → "Cấp lại link": link cũ chết, mọi thiết
  bị bị đăng xuất. "Khoá" tài khoản cũng đăng xuất ngay.
- Link **chỉ** đăng nhập được tài khoản portal (Website User, không role quản trị, đã gán
  Customer). Tài khoản nội bộ không bao giờ đăng nhập / bị thao tác qua chức năng này.
- Lưu trữ: User chỉ giữ SHA-256 của khoá (`custom_portal_login_hash`); bản mã hoá của khoá nằm
  trong `__Auth` (để quản trị xem lại link). Khoá nằm sau dấu `#` nên không vào log máy chủ.
- `login_with_key` giới hạn 30 lượt / 5 phút / IP.

## Form đặt hàng & ẩn / hiện sản phẩm

**Danh sách sản phẩm trên form** (2 tab, thứ tự mã) nằm ở `cusnext/public/cus/views/_config.js`
— giữ đồng bộ với `npp/public/npp/views/_config.js` khi thêm / bớt mã. Giá/thùng, quy cách và
thể tích lấy từ ERPNext theo bảng giá của khách; mã không có trên ERP hoặc đã ngừng bán tự không
hiện. Đơn vị đặt là **Thùng** (Item phải khai quy đổi Thùng; chưa khai thì đặt theo đơn vị kho).

**Ẩn / hiện** (`/cus#/ql-sp`, hoặc nút "Ẩn / hiện sản phẩm" trong trang chi tiết khách): chọn một
kênh (nhóm khách hàng) hoặc một khách, rồi gạt công tắc từng sản phẩm hoặc cả nhóm sản phẩm.

- Mặc định mọi sản phẩm đều **hiện**. Tab hết sản phẩm hiện thì tự biến mất khỏi form của khách.
- Thứ tự ưu tiên khi nhiều cài đặt cùng khớp: cài cho **khách** đè cài cho kênh → cài theo
  **sản phẩm** đè cài theo nhóm sản phẩm → nhóm sản phẩm con đè nhóm cha.
- Ẩn là chặn thật: sản phẩm bị ẩn cũng **không đặt được** qua API (`orders.py` kiểm lại).
- Chỉ lưu cài đặt khi nó khác trạng thái đang thừa hưởng; "Xoá cài đặt riêng" đưa kênh / khách
  về theo cấp trên. Luật lưu ở DocType `Cus Product Visibility` (xem / sửa trên Desk cũng được).
- Quản trị đặt hàng hộ cũng thấy đúng danh mục khách thấy.
- **`/npp` dùng chung bộ luật này** (`npp/api/hienthi.py`, màn `/npp#/ql-ht`): cài cho kênh NPP hay cho
  1 NPP ở app nào thì cả hai portal đều theo. Đừng đổi tên DocType / chữ ký `hidden_codes()`,
  `get_settings()`, `set_rule()`, `clear_rules()`, `targets()` mà không sửa npp.

## Làm đơn và gán cho khách bất kỳ (`/cus#/lam-don`)

Dành cho quản trị nhập đơn thay khách (khách gọi điện, nhắn Zalo…). Giao diện là form đặt hàng
(2 tab, đặt theo thùng, bàn phím số, bảng xác nhận) cộng thẻ **"Gán đơn cho khách"**; **không
hiện đơn giá hay tiền** — thẻ sản phẩm ghi quy cách, tổng ghi "thùng · m³".

- Chọn hàng trước hay chọn khách trước đều được; bấm "Lên đơn hàng" khi chưa có khách thì hỏi khách.
- Chọn khách xong, mã đang bị ẩn với khách đó (`#/ql-sp`) tự rời form và giỏ, có báo.
- Đơn tạo ra là Sales Invoice nháp của khách được gán; giá do ERPNext áp theo **bảng giá của khách đó**.
- Sửa đơn nháp ngay tại màn này (từ hộp thoại sau khi tạo, hoặc nút "Sửa" ở chi tiết đơn khi quản
  trị xem thay khách). **Đổi khách khi sửa** = tạo đơn mới cho khách mới và xoá đơn cũ trong một
  lần lưu (đơn có số mới) — không sửa khách tại chỗ, vì địa chỉ / bảng giá / hạn thanh toán của
  đơn cũ đều theo khách cũ.
- Server (`catalog.staff_items`, `orders.staff_*`) chỉ cho role quản trị và không trả về giá.

**Tồn kho và mã thiếu hàng.** Mỗi thẻ sản phẩm ghi tồn quy ra thùng nguyên ("Tồn 7 thùng", "Hết hàng").
Mã đặt vượt tồn được viền đỏ, ghi "thiếu N", và liệt kê ở khối **"Thiếu hàng so với tồn kho"** trên form,
trong bảng xác nhận (có cột Tồn kho), và trong hộp thoại sau khi lưu (server tính lại lúc lưu).

- **Chỉ báo, không chặn**: đơn vượt tồn vẫn lưu được. Nội dung đơn để sao chép không chứa cảnh báo.
- Tồn = tồn thực tế (`Bin.actual_qty`) **chỉ ở kho thành phẩm "Thành phẩm - HGC"** — form ghi rõ
  đang tính theo kho nào. Tên kho được khớp không phân biệt hoa thường, dấu, khoảng trắng và `-` / `_`.
  Đổi kho: `site_config.json` → `"cusnext_stock_warehouses": ["Tên kho 1", "Tên kho 2"]` (kho nhóm = cộng các kho
  con; `"*"` = mọi kho của công ty) rồi `bench restart`.
- Không tìm thấy kho trên ERP → form báo đỏ "Không tìm thấy kho …", **không hiện số tồn** (không
  báo "Hết hàng" giả, cũng không lặng lẽ cộng kho khác).
- HG"]` rồi `bench restart`.
- Không trừ số đang nằm trong các đơn nháp khác, không giữ hàng. Tồn lẻ dưới 1 thùng tính là hết hàng.
- Sản phẩm không quản lý tồn (`is_stock_item = 0`) không hiện tồn, không báo thiếu.

## Cấu hình (tuỳ chọn, `site_config.json`)

| Khoá | Ý nghĩa | Mặc định |
|---|---|---|
| `cusnext_company` | Công ty xuất hoá đơn | Global Defaults › Default Company |
| `cusnext_price_list` | Bảng giá khi khách và kênh đều không có | Selling Settings › Default Price List |
| `cusnext_order_uom` | ĐVT đặt hàng (Item phải khai quy đổi) | `Thùng` |
| `cusnext_stock_warehouses` | Kho dùng để tính tồn ở màn Làm đơn (`"*"` = mọi kho) | `Thành phẩm - HGC` |
| `cusnext_zalo_phone` | SĐT Zalo nhận đơn (nút "Sao chép & gửi Zalo") | số trong `_config.js` |

Bảng giá của khách: `Customer.default_price_list` → `Customer Group.default_price_list` → mặc định.
**Mỗi kênh nên đặt bảng giá ở Customer Group.**

## Quy ước dữ liệu

- **Đơn hàng = Sales Invoice nháp** (như npp) → vận hành xử lý một luồng. Giá do ERPNext áp theo
  bảng giá + Pricing Rule.
- Bước ghi Sales Invoice chạy trong `_utils.system_context()` (quyền hệ thống, sau khi app đã tự
  kiểm phạm vi khách): ERPNext v16 kiểm quyền đọc Account của người đăng nhập bất kể
  `ignore_permissions`, mà tài khoản khách không có role. `owner` của đơn vẫn là tài khoản khách.
- Danh mục đặt hàng không cache ở trình duyệt: đổi giá / ẩn hiện có hiệu lực ngay lần mở form kế tiếp.
- Ghi chú của khách: `Sales Invoice.custom_cus_note`.
- Thể tích (m³) đọc từ `Item.custom_thể_tích` (cm³ / đơn vị kho) nếu site có; không có thì 0.
- Field vận chuyển (`custom_trạng_thái_vận_chuyển`, `custom_chuyến_xe`, …) do hệ thống chính quản
  lý; cusnext chỉ **đọc nếu site có**.
- Doanh số loại hoá đơn opening; công nợ = số dư GL (giữ opening); so kỳ cùng số ngày.
- Kênh của hoá đơn tính theo nhóm khách **hiện tại** của khách.

## Cấu trúc

```
cusnext/
├── api/            # whitelisted method (mỗi method kiểm quyền ở dòng đầu)
│   ├── _utils.py       require_customer (self-view) · guard_manager · price_list_of
│   ├── auth.py         đăng nhập link/QR
│   ├── accounts.py     quản trị tài khoản + tạo khách hàng
│   ├── catalog.py · orders.py · dashboard.py · outstanding.py · analytics.py
│   ├── visibility.py   ẩn / hiện sản phẩm theo kênh / khách (+ _visibility_core.py thuần)
│   ├── stock.py        tồn kho cho màn Làm đơn (báo mã thiếu hàng)
│   └── manager.py      số liệu mọi kênh
├── cus_portal/doctype/cus_product_visibility/   # luật ẩn / hiện
├── setup.py        # tạo Custom Field còn thiếu
├── www/            # cus.html/.py (SPA shell) · cus-login.html (đăng nhập link/QR)
└── public/cus/     # SPA vanilla JS, không build: shell.js · lib/ · components/ · views/
tests/
├── auth_check.py        # luồng đăng nhập + quyền, chạy không cần bench
├── visibility_check.py  # thứ tự ưu tiên ẩn / hiện + API cài đặt, không cần bench
├── bench/               # thử trên Frappe + ERPNext v16 THẬT (HTTP + trình duyệt) — xem bench/README.md
└── smoke.md        # checklist thử tay trên site thật
```

## Kiểm trước khi ship

```bash
python3 -m py_compile cusnext/*.py cusnext/api/*.py cusnext/www/*.py
for f in cusnext/public/cus/shell.js cusnext/public/cus/{lib,components,views}/*.js; do node --check "$f"; done
python3 -B tests/auth_check.py && python3 -B tests/visibility_check.py
```

Hai bộ trên chạy trên Frappe giả — **không thay được lượt thử trên bench thật** (`tests/bench/`):
lỗi "khách không role không tạo được đơn" chỉ ERPNext thật mới lộ. Trước khi phát hành thay đổi ở
`orders.py` / `catalog.py` / quyền, chạy `tests/bench/real_check.py` và `real_ui.js`.

Thêm shared module (`lib/`, `components/`) → **thêm vào import map** trong `www/cus.html`.
Sửa shell / thêm route → đổi `BUILD` (`shell.js`) **và** `SHELL_BUILD` (`www/cus.py`) cho khớp.

## License

MIT — private app.
