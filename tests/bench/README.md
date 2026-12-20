# Thử trên bench Frappe + ERPNext v16 THẬT

`tests/auth_check.py` và `tests/visibility_check.py` chạy trên Frappe giả — nhanh, nhưng **không**
bắt được lỗi chỉ ERPNext thật mới có. Ví dụ đã dính: khách không role không tạo được đơn vì
ERPNext kiểm quyền đọc Account bất kể `ignore_permissions` (xem `_utils.system_context`). Bộ ở
thư mục này chạy app thật qua HTTP và trình duyệt thật trên một site thử.

| File | Việc |
|---|---|
| `seed.py` | Dữ liệu mẫu: công ty, 5 sản phẩm (Thùng / Hộp) **có tồn kho** ở kho "Thành phẩm - HGC" (nhập bằng phiếu kho; Finished Goods / Stores cũng có hàng để làm nhiễu), bảng giá `TỈNH` + `MT`, kênh `NPP` + `MT`, 3 khách, user quản lý; có npp thì thêm `custom_quycach` + tài khoản NPP thử |
| `real_check.py` | ~55 bước qua HTTP: quản trị, tài khoản + đăng nhập link, danh mục, đặt / sửa / xoá đơn bằng **khách không role**, ẩn / hiện, thu hồi |
| `real_ui.js` | Playwright trên server thật: quản lý ẩn nhóm + 1 mã → khách mở link → form chỉ còn mã được hiện → đặt đơn |
| `real_ui_lamdon.js` | Playwright: quản trị làm giỏ → gán khách → không lộ giá → sửa / đổi khách / xoá đơn |
| `real_ui_tonkho.js` | Playwright: thẻ ghi tồn, đặt vượt tồn → báo thiếu trên thẻ / khối danh sách / bảng xác nhận / sau khi lưu |
| `stock_config_check.py` | Tồn kho theo từng cách khai kho (mặc định, gõ lệch tên, sai tên, `*`, kho nhóm) — cả cusnext lẫn npp; tự ghi site_config + restart rồi trả lại |
| `reset.sh` | Dọn dữ liệu thử giữa các lượt |

## Dựng site thử (1 lần)

Cần MariaDB, 2 Redis (cache 13000, queue 11000), Python 3.14, Node ≥ 24.

```bash
bench init --frappe-branch version-16 frappe-bench && cd frappe-bench
bench get-app erpnext --branch version-16
bench get-app /đường/dẫn/nextnpp && bench get-app /đường/dẫn/cusnext
bench new-site test.localhost --admin-password admin --db-root-password root
bench --site test.localhost install-app erpnext npp cusnext
bench build --app frappe          # cần frappe-web.bundle cho trang /cus
(cd sites && ../env/bin/python /đường/dẫn/cusnext/tests/bench/seed.py test.localhost)
bench --site test.localhost serve --port 8000
```

`bench` từ chối chạy bằng **root**. Trong container chỉ có root thì dựng tay: clone `frappe` +
`erpnext` vào `apps/`, `uv venv env` + `uv pip install -e apps/*`, viết `sites/apps.txt` và
`sites/common_site_config.json` (db_host, redis_cache, redis_queue), rồi gọi lệnh Frappe trực tiếp
từ thư mục `sites/`: `../env/bin/python -m frappe.utils.bench_helper frappe --site <site> <lệnh>`.

## Chạy

```bash
tests/bench/reset.sh <db_name>
env/bin/python /đường/dẫn/cusnext/tests/bench/real_check.py http://127.0.0.1:8000
tests/bench/reset.sh <db_name>
node /đường/dẫn/cusnext/tests/bench/real_ui.js        # cần playwright + chromium
tests/bench/reset.sh <db_name>
node /đường/dẫn/cusnext/tests/bench/real_ui_lamdon.js
tests/bench/reset.sh <db_name>
node /đường/dẫn/cusnext/tests/bench/real_ui_tonkho.js
```

npp có bộ thử riêng trên cùng bench này: `nextnpp/tests/bench/` (tài khoản NPP + ẩn / hiện qua `/npp`).
