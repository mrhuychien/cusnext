# Smoke test — Cus Portal trên site thật

Chạy sau `migrate → build → restart`. `tests/auth_check.py` và thử trình duyệt với API giả đã
phủ luồng quyền + giao diện; các mục dưới đây là phần **chỉ site thật mới kiểm được** (SQL,
template, phiên / cookie của Frappe, dữ liệu ERPNext).

## 0. Sau cài

- [ ] `bench --site <site> console` → `frappe.get_meta("User").has_field("custom_portal_login_hash")` = True,
      `…has_field("custom_customer")` = True, `frappe.get_meta("Sales Invoice").has_field("custom_cus_note")` = True.
- [ ] Nếu site có npp: Custom Field `User-custom_customer` vẫn `module = NPP Portal` (cusnext không đụng).
- [ ] Mở `/cus` khi chưa đăng nhập → về `/cus-login` → có nút "Đăng nhập bằng mật khẩu".

## 1. Quản trị — tài khoản (role Sales Manager)

- [ ] `/cus` vào thẳng `#/quan-ly`; số Doanh số / Công nợ khớp báo cáo ERPNext cùng kỳ.
- [ ] `#/ql-tk` → "Tạo tài khoản cho khách có sẵn" → tìm khách → tạo → hiện QR + link.
- [ ] Desk › User: user mới là **Website User**, không role, `custom_customer` đúng khách.
- [ ] "Tạo khách hàng mới" (có SĐT + địa chỉ) → Desk › Customer có đúng nhóm, Contact và Address chính.
- [ ] Tạo trùng SĐT / trùng MST → báo lỗi tiếng Việt, không tạo bản ghi dở.

## 2. Đăng nhập link / QR + giữ phiên

- [ ] Quét QR bằng điện thoại (Chrome/Safari) → vào `/cus`, thanh địa chỉ không còn khoá.
- [ ] Mở link trong trình duyệt **của Zalo** → vào được; nếu báo "chặn cookie" thì ghi nhận máy / app.
- [ ] Đóng trình duyệt, mở lại `/cus` → vẫn đăng nhập.
- [ ] **Giữ phiên**: Desk › User › tài khoản khách › "Log out from all devices" (hoặc xoá cookie `sid`)
      → mở lại `/cus#/don-hang` → tự đăng nhập lại và về đúng trang Đơn hàng.
- [ ] Quản trị bấm thử link ngay trên máy đang đăng nhập quản trị → chuyển sang tài khoản khách (không lỗi 400).
- [ ] "Cấp lại link" → link cũ báo hết hiệu lực; máy khách cũ bị đăng xuất.
- [ ] "Khoá" → máy khách bị đăng xuất, link không vào được; "Mở khoá" → link cũ dùng lại được.
- [ ] Khách bấm Đăng xuất → về `/cus-login`, không tự vào lại.

## 3. Khách — đặt hàng (cùng form npp)

- [ ] Form có 2 tab Truyền Thống / Hàng Tết, thứ tự sản phẩm như `/npp`; thẻ ghi "…đ /thùng (N hộp)".
- [ ] Giá/thùng đúng **bảng giá của kênh** khách (đổi `Customer Group.default_price_list` → giá đổi theo);
      so 3 mã với `/npp` của một NPP dùng cùng bảng giá → trùng giá.
- [ ] Thanh tổng "N thùng · …đ · … m³": m³ khớp `/npp` cho cùng giỏ hàng.
- [ ] Đặt 2 thùng → Sales Invoice nháp có dòng `qty=2, uom=Thùng`, `stock_qty` đúng hệ số; đúng
      company / bảng giá / hạn thanh toán theo điều khoản khách; `custom_cus_note` có ghi chú.
- [ ] Pricing Rule đang chạy được áp (tổng tiền trên đơn = ERPNext tính).
- [ ] Tin nhắn sau khi đặt: chia nhóm, TỔNG THÙNG / THỂ TÍCH / TỔNG TIỀN; "Sao chép & gửi Zalo" mở đúng số.
- [ ] Tài khoản khách **không có role nào** tạo được đơn (không báo "User don't have permissions to
      select/read this account"); Desk › Sales Invoice: `owner` là tài khoản khách, không phải Administrator.
- [ ] Sửa đơn nháp → dòng hàng được thay; xoá đơn nháp → mất khỏi Desk.
- [ ] Đơn đã submit: không có nút Sửa / Xoá; gọi thẳng `update_order` bị từ chối.

## 3b. Quản trị — ẩn / hiện sản phẩm (`#/ql-sp`)

- [ ] Sau migrate có DocType `Cus Product Visibility`; `#/ql-sp` mở được, mặc định mọi công tắc bật.
- [ ] Chọn 1 kênh → tắt "Cả nhóm: Hàng Tết" → khách thuộc kênh đó mất tab Hàng Tết trên form
      (khách chỉ cần bấm lại tab Đặt hàng, không phải tải lại trang); khách kênh khác không đổi.
- [ ] Trong kênh đó bật lại riêng 1 mã Tết → khách thấy lại tab Tết với đúng 1 mã.
- [ ] Chọn 1 khách của kênh đó → dòng đang ẩn ghi "theo kênh"; bật 1 mã → chỉ khách này thấy mã đó.
- [ ] Khách bị ẩn mã X gọi thẳng `cusnext.api.orders.create_order` với mã X → "Sản phẩm không áp dụng…".
- [ ] "Xoá cài đặt riêng" của khách → khách về theo kênh. Desk › Cus Product Visibility chỉ còn luật của kênh.
- [ ] Item Group trên ERP của các mã trong tab Tết đúng là "Hàng Tết" (hoặc nhóm con) — nếu mã nằm
      nhóm khác thì công tắc "Cả nhóm" không phủ mã đó (dòng nhóm trên màn hình cho thấy mã thuộc nhóm nào).

## 3c. Quản trị — làm đơn gán cho khách (`#/lam-don`)

- [ ] Vào `#/lam-don`: form như Đặt hàng nhưng thẻ sản phẩm ghi quy cách, **không có giá / tiền** ở
      thẻ, thanh tổng, bảng xác nhận, nội dung đơn sau khi tạo.
- [ ] Chọn hàng trước → "Lên đơn hàng" → hỏi khách → chọn 1 khách bất kỳ (kênh nào cũng được) → tạo đơn.
      Desk › Sales Invoice: đơn nháp đúng khách, đúng **bảng giá của khách đó**, `owner` là người làm đơn.
- [ ] Giỏ có mã đang ẩn với khách được chọn → mã đó rời giỏ, có thông báo.
- [ ] "Sửa đơn" → đổi số lượng, giữ khách → cùng số đơn. Đổi sang khách khác → đơn mới, đơn cũ biến mất.
- [ ] Tài khoản khách gọi `cusnext.api.orders.staff_save_order` → 403; không thấy mục Làm đơn.
- [ ] **Tồn kho**: dòng "Tồn kho tính theo: …" ghi **Thành phẩm - HGC** (báo đỏ "Không tìm thấy kho" →
      tên kho trên ERP khác hẳn → khai `cusnext_stock_warehouses`, restart). Chọn 3 mã, so "Tồn N thùng" trên thẻ với báo cáo tồn kho ERP
      (tồn ĐVT kho ÷ hệ số Thùng, làm tròn xuống).
- [ ] Đặt 1 mã vượt tồn → thẻ viền đỏ "thiếu N", khối "Thiếu hàng so với tồn kho" liệt kê mã đó, bảng xác
      nhận có cột Tồn kho; vẫn tạo được đơn và hộp thoại sau khi tạo báo lại mã thiếu.

## 4. Cô lập dữ liệu (2 tài khoản của 2 khách khác nhau)

- [ ] Khách A mở `#/don-hang/<đơn của B>` → "Không tìm thấy đơn".
- [ ] Console trình duyệt khách A: `frappe.call({method:'cusnext.api.dashboard.summary', args:{customer:'<B>'}})` → trả số của **A**.
- [ ] Khách A gọi `cusnext.api.manager.overview` / `cusnext.api.accounts.list_accounts` → 403.
- [ ] Khách A mở `/app` → không vào được Desk.

## 5. Số liệu

- [ ] Công nợ trang chủ = `#/cong-no` = Accounts Receivable của khách.
- [ ] `#/quan-ly`: tổng các kênh = tổng toàn bộ; lọc 1 kênh ra đúng dòng kênh đó.
- [ ] `#/ql-kh` sắp theo Công nợ → khớp top nợ trên ERPNext.

## 6. Cache / phiên bản

- [ ] Sau deploy, F5 thường là thấy bản mới (không cần Ctrl+Shift+R).
- [ ] Không thấy băng đỏ "đang chạy bản cũ do cache"; nếu thấy → xem skill `frappe-portal-spa`
      (`references/stale-shell-defense.md`).
