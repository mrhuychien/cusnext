#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Kiểm luồng ĐĂNG NHẬP LINK/QR + QUYỀN quản trị tài khoản — chạy code API thật trên bộ
giả Frappe (tests/fakefrappe.py), không cần bench:

    python3 tests/auth_check.py            # thoát 0 = đạt

Không kiểm: SQL báo cáo, template, cookie/phiên thật của Frappe → xem tests/smoke.md.
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import fakefrappe  # noqa: E402

APP = os.environ.get("APP", "cusnext")
s = fakefrappe.install(os.path.dirname(HERE))
frappe = sys.modules["frappe"]
auth = __import__(f"{APP}.api.auth", fromlist=["x"])
accounts = __import__(f"{APP}.api.accounts", fromlist=["x"])
GROUP = accounts.CHANNEL_GROUP or "MT"     # npp khoá về 1 nhóm khách

fails = 0


def ok(cond, msg):
    global fails
    print(("PASS " if cond else "FAIL ") + msg)
    fails += 0 if cond else 1


def raises(exc, fn, *a, **k):
    try:
        fn(*a, **k)
    except exc:
        return True
    except Exception as e:  # noqa: BLE001
        print("   (ném sai loại lỗi:", type(e).__name__, e, ")")
        return False
    return False


def as_user(u):
    s.session_user = u


# ── dữ liệu nền ──────────────────────────────────────────────────────────
s.docs["Customer Group"] = {GROUP: {"is_group": 0}, "Khác": {"is_group": 0}}
s.docs["Customer"] = {
    "KH-1": {"customer_name": "Khách Một", "customer_group": GROUP, "disabled": 0},
    "KH-2": {"customer_name": "Khách Hai", "customer_group": GROUP, "disabled": 0},
    "KH-OFF": {"customer_name": "Đã khoá", "customer_group": GROUP, "disabled": 1},
    "KH-KHAC": {"customer_name": "Kênh khác", "customer_group": "Khác", "disabled": 0},
}
s.docs["User"] = {
    "ql@x.vn": {"enabled": 1, "user_type": "System User", "full_name": "Quản Lý"},
    "nv@x.vn": {"enabled": 1, "user_type": "System User", "full_name": "Nhân viên thường"},
    "web-ql@x.vn": {"enabled": 1, "user_type": "Website User", "full_name": "QL web", "custom_customer": "KH-1"},
    # tài khoản portal hợp lệ có sẵn — đích thao tác cho các ca "người gọi không có quyền"
    "kh0@kh.local": {"enabled": 1, "user_type": "Website User", "full_name": "Khách sẵn", "custom_customer": "KH-1"},
}
PORTAL = "kh0@kh.local"
s.roles = {"ql@x.vn": {"Sales Manager"}, "nv@x.vn": {"Sales User"}, "web-ql@x.vn": {"Accounts Manager"}}

# ── 1. chỉ quản trị mới gọi được method tài khoản ────────────────────────
# Đích là tài khoản portal HỢP LỆ → chỉ có guard quyền mới chặn được (bỏ guard là test đỏ).
for who in ("Guest", "nv@x.vn", PORTAL):
    as_user(who)
    ok(raises(frappe.PermissionError, accounts.create_account, "KH-1"), f"{who}: create_account bị chặn")
    ok(raises(frappe.PermissionError, accounts.create_customer, "X", GROUP), f"{who}: create_customer bị chặn")
    ok(raises(frappe.PermissionError, accounts.login_link, PORTAL), f"{who}: login_link bị chặn")
    ok(raises(frappe.PermissionError, accounts.reset_login_link, PORTAL), f"{who}: reset_login_link bị chặn")
    ok(raises(frappe.PermissionError, accounts.set_active, PORTAL, 0), f"{who}: set_active bị chặn")
    ok(raises(frappe.PermissionError, accounts.assign_customer, PORTAL, "KH-2"), f"{who}: assign_customer bị chặn")
    ok(raises(frappe.PermissionError, accounts.list_accounts), f"{who}: list_accounts bị chặn")
    ok(raises(frappe.PermissionError, accounts.search_customers), f"{who}: search_customers bị chặn")
    ok(raises(frappe.PermissionError, accounts.channels), f"{who}: channels bị chặn")
    ok(raises(frappe.PermissionError, accounts.territories), f"{who}: territories bị chặn")
ok(s.docs["User"][PORTAL] == {"enabled": 1, "user_type": "Website User", "full_name": "Khách sẵn",
                              "custom_customer": "KH-1"} and not s.auth and not s.cleared,
   "tài khoản đích không bị đổi gì bởi người không có quyền")
ok(not s.inserts, "không có bản ghi nào bị tạo bởi người không có quyền")

# ── 2. quản trị tạo tài khoản cho khách có sẵn ───────────────────────────
as_user("ql@x.vn")
a = accounts.create_account("KH-1", full_name="Chị Lan", phone="0912 345 678")
u = s.docs["User"][a["user"]]
ok(a["user"] == "0912345678@kh.local" or a["user"].startswith("0912345678@"), "email sinh từ SĐT: " + a["user"])
ok(u["custom_customer"] == "KH-1" and u["user_type"] == "Website User" and u["enabled"] == 1,
   "user mới: gán đúng khách, Website User, đang bật")
ok(u.get("username") == "0912345678" and u.get("send_welcome_email") == 0, "username = SĐT, không gửi mail chào")
page = auth.LOGIN_PAGE
ok(a["login_url"].startswith(f"https://erp.test{page}#k="), "login_url dạng <site>" + page + "#k=…")
key = a["login_url"].split("#k=")[1]
ok(len(key) >= 32 and key not in str(u), "khoá ≥ 32 ký tự và KHÔNG lưu dạng rõ trên User")
ok(u["custom_portal_login_hash"] == auth._hash(key), "User chỉ lưu SHA-256 của khoá")
ok(raises(frappe.ValidationError, accounts.create_account, "KH-1", phone="0912345678"), "trùng SĐT bị chặn")
ok(raises(frappe.ValidationError, accounts.create_account, "KH-OFF"), "khách disabled: không tạo tài khoản")
ok(raises(frappe.ValidationError, accounts.create_account, "KH-KHONG-CO"), "khách không tồn tại bị chặn")
b = accounts.create_account("KH-1")     # không SĐT, không tên
ok(s.docs["User"][b["user"]]["first_name"] == "Khách Một" and b["user"].endswith("@kh.local"),
   "không nhập gì: tên = tên khách, email tự sinh: " + b["user"])
c = accounts.create_account("KH-1")
ok(c["user"] != b["user"], "1 khách nhiều tài khoản: email không trùng — " + c["user"])

# ── 3. đăng nhập bằng khoá ───────────────────────────────────────────────
as_user("Guest")
r = auth.login_with_key(key)
ok(r["user"] == a["user"] and s.logins == [a["user"]], "khoá đúng → login_as đúng user")
ok(auth.login_with_key.allow_guest and auth.login_with_key.methods == ["POST"], "login_with_key: guest, POST-only")
as_user("Guest")
for bad in ("", "x", key[:-1] + ("A" if key[-1] != "A" else "B"), key + "x", "a" * 500):
    ok(raises(frappe.AuthenticationError, auth.login_with_key, bad), f"khoá sai ({len(bad)} ký tự) → 401")
ok(s.logins == [a["user"]], "khoá sai không tạo phiên nào")

# ── 4. xem lại / cấp lại / khoá ──────────────────────────────────────────
as_user("ql@x.vn")
ok(accounts.login_link(a["user"])["login_url"] == a["login_url"], "login_link trả lại ĐÚNG link cũ (không đổi khoá)")
new = accounts.reset_login_link(a["user"])
key2 = new["login_url"].split("#k=")[1]
ok(key2 != key and a["user"] in s.cleared, "reset: khoá mới + đăng xuất mọi phiên")
as_user("Guest")
ok(raises(frappe.AuthenticationError, auth.login_with_key, key), "sau reset: khoá CŨ chết")
ok(auth.login_with_key(key2)["user"] == a["user"], "sau reset: khoá mới dùng được")
as_user("ql@x.vn")
s.cleared.clear()
accounts.set_active(a["user"], 0)
ok(s.docs["User"][a["user"]]["enabled"] == 0 and a["user"] in s.cleared, "khoá tài khoản: enabled=0 + đăng xuất")
as_user("Guest")
ok(raises(frappe.AuthenticationError, auth.login_with_key, key2), "tài khoản bị khoá: link không vào được")
as_user("ql@x.vn")
accounts.set_active(a["user"], 1)
as_user("Guest")
ok(auth.login_with_key(key2)["user"] == a["user"], "mở khoá: link dùng lại được")

# ── 5. KHÔNG leo thang quyền qua link ────────────────────────────────────
as_user("ql@x.vn")
for internal in ("ql@x.vn", "nv@x.vn", "web-ql@x.vn", "Administrator"):
    ok(raises((frappe.PermissionError, frappe.ValidationError), accounts.login_link, internal),
       f"không cấp link cho tài khoản nội bộ: {internal}")
    ok(raises((frappe.PermissionError, frappe.ValidationError), accounts.set_active, internal, 0),
       f"không khoá được tài khoản nội bộ: {internal}")
    ok(raises((frappe.PermissionError, frappe.ValidationError), accounts.assign_customer, internal, "KH-2"),
       f"không gán lại tài khoản nội bộ: {internal}")
# Dù hash bị ghi tay lên tài khoản nội bộ, link vẫn không đăng nhập được.
for internal, row in (("ql@x.vn", {}), ("web-ql@x.vn", {})):
    k = "K" * 32 + internal[:3]
    s.docs["User"][internal]["custom_portal_login_hash"] = auth._hash(k)
    as_user("Guest")
    ok(raises(frappe.AuthenticationError, auth.login_with_key, k), f"hash ghi tay lên {internal}: vẫn bị chặn")
# Khách lên chức quản trị → link cũ chết.
s.roles[a["user"]] = {"Sales Manager"}
as_user("Guest")
ok(raises(frappe.AuthenticationError, auth.login_with_key, key2), "tài khoản được cấp role quản trị: link chết")
s.roles.pop(a["user"])
# Bị gỡ khách → link chết.
s.docs["User"][a["user"]]["custom_customer"] = None
ok(raises(frappe.AuthenticationError, auth.login_with_key, key2), "tài khoản không còn gán khách: link chết")
s.docs["User"][a["user"]]["custom_customer"] = "KH-1"

# ── 6. gán sang khách khác ───────────────────────────────────────────────
as_user("ql@x.vn")
s.cleared.clear()
accounts.assign_customer(a["user"], "KH-2")
ok(s.docs["User"][a["user"]]["custom_customer"] == "KH-2" and a["user"] in s.cleared,
   "assign_customer: đổi khách + đăng xuất phiên cũ")
ok(raises(frappe.ValidationError, accounts.assign_customer, a["user"], "KH-OFF"), "không gán sang khách disabled")

# ── 7. tạo khách hàng mới ────────────────────────────────────────────────
r = accounts.create_customer("Đại lý Mới", GROUP, phone="0977000111", tax_id="0109", address="Số 1 Hàng Bài")
cust = s.docs["Customer"][r["customer"]]
ok(cust["customer_name"] == "Đại lý Mới" and cust["customer_group"] == GROUP and cust["mobile_no"] == "0977000111",
   "create_customer: đúng tên / kênh / SĐT")
ok(cust.get("address_line1") == "Số 1 Hàng Bài" and cust.get("city") and cust.get("country"),
   "create_customer: đủ city + country để ERPNext tạo Address")
acc_user = r["account"]["user"]
ok(s.docs["User"][acc_user]["custom_customer"] == r["customer"], "create_customer: tài khoản gán vào khách vừa tạo")
as_user("Guest")
ok(auth.login_with_key(r["account"]["login_url"].split("#k=")[1])["user"] == acc_user, "link của khách mới đăng nhập được")
as_user("ql@x.vn")
ok(raises(frappe.ValidationError, accounts.create_customer, "", GROUP), "thiếu tên khách bị chặn")
ok(raises(frappe.ValidationError, accounts.create_customer, "Trùng MST", GROUP, tax_id="0109"), "trùng MST bị chặn")
r2 = accounts.create_customer("Không tài khoản", GROUP, with_account=0)
ok(r2["account"] is None, "with_account=0: chỉ tạo khách")
if accounts.CHANNEL_GROUP:
    r3 = accounts.create_customer("Ép kênh", "Khác", with_account=0)
    ok(s.docs["Customer"][r3["customer"]]["customer_group"] == accounts.CHANNEL_GROUP,
       "app khoá kênh: khách mới LUÔN vào nhóm " + accounts.CHANNEL_GROUP)
    ok(raises(frappe.ValidationError, accounts.create_account, "KH-KHAC"), "app khoá kênh: không tạo tài khoản cho khách kênh khác")
else:
    ok(raises(frappe.ValidationError, accounts.create_customer, "Sai kênh", "Không có"), "kênh không tồn tại bị chặn")

# ── 8. thiếu custom field (chưa migrate) → báo rõ, không tạo dở ──────────
s.meta["User"].fields.discard("custom_portal_login_hash")
n_users = len(s.docs["User"])
ok(raises(frappe.ValidationError, accounts.create_account, "KH-1", phone="0900000001"), "chưa migrate: create_account báo lỗi")
ok(len(s.docs["User"]) == n_users, "chưa migrate: KHÔNG tạo user dở dang")
as_user("Guest")
ok(raises(frappe.AuthenticationError, auth.login_with_key, key2), "chưa migrate: login_with_key trả 401, không nổ")

print(f"\n{fails} FAIL" if fails else "\nALL PASS")
sys.exit(1 if fails else 0)
