# -*- coding: utf-8 -*-
"""QUẢN TRỊ tài khoản khách hàng: tạo user đăng nhập bằng link/QR, gán vào Customer
có sẵn, hoặc tạo Customer mới ngay từ portal.

Mọi method gọi `guard_manager()` ở dòng đầu. `ignore_permissions=True` chỉ dùng SAU guard
(role quản trị không nhất thiết có quyền ghi User trên Desk).

Phạm vi thao tác: CHỈ "tài khoản portal" — Website User, không có role quản trị. Method
nhận `user` từ client luôn qua `_portal_user()` → không khoá / đổi link / gán lại được
tài khoản nội bộ (chặn leo thang quyền qua link đăng nhập).
"""

from __future__ import annotations

import re

import frappe
from frappe import _
from frappe.utils import cint

from . import auth
from ._utils import guard_manager, is_manager

EMAIL_DOMAIN = "kh.local"     # email giả cho tài khoản không có email thật (User bắt buộc email)
LOGIN_PAGE = auth.LOGIN_PAGE
CHANNEL_GROUP = None          # None = mọi kênh. (npp đặt "NPP" để khoá về 1 nhóm khách.)


# ─── helpers ─────────────────────────────────────────────────────────────
def _customer_filters() -> dict:
    f = {"disabled": 0}
    if CHANNEL_GROUP:
        f["customer_group"] = CHANNEL_GROUP
    return f


def _assert_customer(customer: str) -> str:
    """Customer hợp lệ (tồn tại, chưa disabled, đúng kênh nếu app khoá kênh)."""
    if not customer or not frappe.db.exists("Customer", {"name": customer, **_customer_filters()}):
        frappe.throw(_("Khách hàng không hợp lệ: {0}").format(customer or ""))
    return customer


def _portal_user(user: str) -> str:
    """`user` phải là tài khoản portal (không phải tài khoản nội bộ) — else throw."""
    if not user or user in ("Administrator", "Guest") or not frappe.db.exists("User", user):
        frappe.throw(_("Tài khoản không tồn tại: {0}").format(user or ""))
    if frappe.db.get_value("User", user, "user_type") != "Website User" or is_manager(user):
        frappe.throw(_("Không thao tác được trên tài khoản nội bộ."), frappe.PermissionError)
    customer = frappe.db.get_value("User", user, "custom_customer")
    if CHANNEL_GROUP and customer and frappe.db.get_value(
            "Customer", customer, "customer_group") != CHANNEL_GROUP:
        frappe.throw(_("Tài khoản không thuộc kênh này."), frappe.PermissionError)
    return user


def _digits(phone: str | None) -> str:
    return re.sub(r"\D", "", phone or "")


def _link_payload(user: str, key: str) -> dict:
    return {"user": user, "login_url": auth.login_url(key, LOGIN_PAGE)}


def _logout(user: str) -> None:
    """Đăng xuất mọi phiên của user (sau khi khoá / đổi link). Lỗi ở đây không huỷ thao tác."""
    try:
        from frappe.sessions import clear_sessions

        clear_sessions(user=user, force=True)
    except Exception:
        frappe.log_error("cusnext.accounts: clear_sessions", frappe.get_traceback())


def _new_user(customer: str, full_name: str, phone: str | None, email: str | None) -> str:
    """Tạo User portal (Website User, không role, không mật khẩu) gắn với `customer`."""
    digits = _digits(phone)
    # SĐT lưu dạng CHỈ CHỮ SỐ (username + mobile_no) → "0912 345 678" và "0912345678" là một.
    if digits and any(frappe.db.exists("User", f) for f in (
            {"username": digits}, {"mobile_no": digits}, {"mobile_no": (phone or "").strip()})):
        frappe.throw(_("Số điện thoại đã dùng cho tài khoản khác: {0}").format(digits))
    email = (email or "").strip().lower()
    if not email:
        base = digits or re.sub(r"[^a-z0-9]+", "-", frappe.scrub(customer)).strip("-_") or "kh"
        email = f"{base}@{EMAIL_DOMAIN}"
        n = 1
        while frappe.db.exists("User", email):   # khách có nhiều tài khoản → thêm hậu tố
            n += 1
            email = f"{base}-{n}@{EMAIL_DOMAIN}"
    elif frappe.db.exists("User", email):
        frappe.throw(_("Email đã có tài khoản: {0}").format(email))

    u = frappe.new_doc("User")
    u.email = email
    u.first_name = full_name
    u.enabled = 1
    u.user_type = "Website User"   # không role → không vào được Desk (/app)
    u.send_welcome_email = 0
    if digits:
        u.mobile_no = digits
        u.username = digits
    u.set("custom_customer", customer)
    u.flags.ignore_permissions = True
    u.flags.no_welcome_mail = True
    u.insert(ignore_permissions=True)
    return u.name


# ─── đọc ─────────────────────────────────────────────────────────────────
@frappe.whitelist()
def channels() -> list[dict]:
    """Danh sách kênh (Customer Group lá) + số khách đang hoạt động — cho ô chọn kênh."""
    guard_manager()
    filters = {"is_group": 0}
    if CHANNEL_GROUP:
        filters["name"] = CHANNEL_GROUP
    groups = frappe.get_all("Customer Group", filters=filters, pluck="name", order_by="name asc")
    # Đếm khách theo nhóm (1 query, không N+1).
    counts = dict(frappe.db.sql(
        "SELECT customer_group, COUNT(*) FROM `tabCustomer` WHERE disabled=0 GROUP BY customer_group"))
    return [{"name": g, "customers": cint(counts.get(g))} for g in groups]


@frappe.whitelist()
def territories() -> list[str]:
    """Danh sách Territory lá — cho form tạo khách hàng."""
    guard_manager()
    return frappe.get_all("Territory", filters={"is_group": 0}, pluck="name", order_by="name asc")


@frappe.whitelist()
def search_customers(q: str | None = None, channel: str | None = None, limit: int = 20) -> list[dict]:
    """Tìm Customer có sẵn trên ERPNext để gán tài khoản (theo tên / mã / MST)."""
    guard_manager()
    limit = max(1, min(cint(limit) or 20, 50))
    cond, params = ["c.disabled = 0"], {}
    if CHANNEL_GROUP or channel:
        cond.append("c.customer_group = %(channel)s")
        params["channel"] = CHANNEL_GROUP or channel
    q = (q or "").strip()
    if q:
        cond.append("(c.name LIKE %(q)s OR c.customer_name LIKE %(q)s OR c.tax_id LIKE %(q)s)")
        params["q"] = f"%{q}%"
    params["limit"] = limit
    # Kèm số tài khoản portal đã gán cho từng khách.
    return frappe.db.sql(
        f"""SELECT c.name AS customer, c.customer_name, c.customer_group, c.territory,
                   (SELECT COUNT(*) FROM `tabUser` u WHERE u.custom_customer = c.name) AS accounts
            FROM `tabCustomer` c
            WHERE {' AND '.join(cond)}
            ORDER BY c.customer_name ASC LIMIT %(limit)s""",
        params, as_dict=True)


@frappe.whitelist()
def list_accounts(q: str | None = None, channel: str | None = None, customer: str | None = None,
                  start: int = 0, limit: int = 50) -> dict:
    """Tài khoản portal (User đã gán Customer). Lọc theo từ khoá / kênh / 1 khách.

    Returns: {"rows": [{user, full_name, mobile_no, enabled, last_active, has_link,
                        customer, customer_name, customer_group}], "total": int}
    """
    guard_manager()
    start = max(0, cint(start))
    limit = max(1, min(cint(limit) or 50, 200))
    has_hash = frappe.get_meta("User").has_field(auth.HASH_FIELD)
    cond = ["IFNULL(u.custom_customer, '') != ''", "u.user_type = 'Website User'"]
    params: dict = {}
    if CHANNEL_GROUP or channel:
        cond.append("c.customer_group = %(channel)s")
        params["channel"] = CHANNEL_GROUP or channel
    if customer:
        cond.append("u.custom_customer = %(customer)s")
        params["customer"] = customer
    q = (q or "").strip()
    if q:
        cond.append("(u.full_name LIKE %(q)s OR u.mobile_no LIKE %(q)s OR u.name LIKE %(q)s"
                    " OR c.customer_name LIKE %(q)s OR c.name LIKE %(q)s)")
        params["q"] = f"%{q}%"
    where = " AND ".join(cond)
    link_col = f"(IFNULL(u.`{auth.HASH_FIELD}`, '') != '')" if has_hash else "0"
    total = frappe.db.sql(
        f"SELECT COUNT(*) FROM `tabUser` u JOIN `tabCustomer` c ON c.name = u.custom_customer WHERE {where}",
        params)[0][0]
    rows = frappe.db.sql(
        f"""SELECT u.name AS user, u.full_name, u.mobile_no, u.enabled, u.last_active,
                   {link_col} AS has_link,
                   c.name AS customer, c.customer_name, c.customer_group
            FROM `tabUser` u JOIN `tabCustomer` c ON c.name = u.custom_customer
            WHERE {where}
            ORDER BY u.creation DESC LIMIT %(limit)s OFFSET %(start)s""",
        {**params, "limit": limit, "start": start}, as_dict=True)
    for r in rows:
        r["last_active"] = str(r["last_active"]) if r.get("last_active") else None
        r["has_link"] = cint(r["has_link"])
    return {"rows": rows, "total": cint(total)}


# ─── ghi ─────────────────────────────────────────────────────────────────
@frappe.whitelist(methods=["POST"])
def create_account(customer: str, full_name: str | None = None, phone: str | None = None,
                   email: str | None = None) -> dict:
    """Tạo tài khoản đăng nhập cho 1 Customer CÓ SẴN + cấp link/QR đăng nhập.

    Args:
        customer:  mã Customer trên ERPNext.
        full_name: tên người dùng (mặc định = tên khách hàng).
        phone:     SĐT (tuỳ chọn) — lưu vào User.mobile_no.
        email:     email thật (tuỳ chọn) — không có thì sinh `<sđt|mã>@kh.local`.
    Returns: {user, login_url, customer, customer_name, full_name}
    """
    guard_manager()
    customer = _assert_customer(customer)
    auth._require_hash_field()
    customer_name = frappe.db.get_value("Customer", customer, "customer_name") or customer
    full_name = (full_name or "").strip() or customer_name
    user = _new_user(customer, full_name, phone, email)
    out = _link_payload(user, auth.issue_key(user))
    out.update({"customer": customer, "customer_name": customer_name, "full_name": full_name})
    return out


@frappe.whitelist(methods=["POST"])
def create_customer(customer_name: str, customer_group: str | None = None, territory: str | None = None,
                    phone: str | None = None, tax_id: str | None = None, address: str | None = None,
                    city: str | None = None, customer_type: str = "Company",
                    with_account=1, contact_name: str | None = None) -> dict:
    """Tạo Customer MỚI ngay từ quản trị (khi khách chưa có trên ERPNext); mặc định tạo
    luôn tài khoản + link/QR đăng nhập.

    Returns: {customer, customer_name, customer_group, account: {user, login_url}|None}
    """
    guard_manager()
    customer_name = (customer_name or "").strip()
    if not customer_name:
        frappe.throw(_("Vui lòng nhập tên khách hàng."))
    customer_group = CHANNEL_GROUP or (customer_group or "").strip()
    if not customer_group or not frappe.db.exists("Customer Group", {"name": customer_group, "is_group": 0}):
        frappe.throw(_("Vui lòng chọn kênh (nhóm khách hàng) hợp lệ."))
    if territory and not frappe.db.exists("Territory", territory):
        frappe.throw(_("Khu vực không tồn tại: {0}").format(territory))
    tax_id = (tax_id or "").strip()
    if tax_id and (dup := frappe.db.get_value("Customer", {"tax_id": tax_id}, "customer_name")):
        frappe.throw(_("Mã số thuế {0} đã thuộc khách hàng: {1}").format(tax_id, dup))
    make_account = cint(with_account)
    if make_account:
        auth._require_hash_field()

    c = frappe.new_doc("Customer")
    c.customer_name = customer_name
    c.customer_type = customer_type if customer_type in ("Company", "Individual", "Partnership") else "Company"
    c.customer_group = customer_group
    if territory:
        c.territory = territory
    if tax_id:
        c.tax_id = tax_id
    if _digits(phone):
        c.mobile_no = _digits(phone)         # ERPNext tự tạo Contact chính từ mobile_no
    address = (address or "").strip()
    if address:                               # ERPNext tự tạo Address chính (bắt buộc city + country)
        c.address_line1 = address
        c.city = (city or "").strip() or territory or address
        c.country = frappe.db.get_default("country") or "Vietnam"
    c.flags.ignore_permissions = True
    c.insert(ignore_permissions=True)

    account = None
    if make_account:
        user = _new_user(c.name, (contact_name or "").strip() or customer_name, phone, None)
        account = _link_payload(user, auth.issue_key(user))
    return {"customer": c.name, "customer_name": c.customer_name,
            "customer_group": c.customer_group, "account": account}


@frappe.whitelist()
def login_link(user: str) -> dict:
    """Xem lại link/QR đăng nhập hiện tại của 1 tài khoản (chưa có thì cấp mới)."""
    guard_manager()
    user = _portal_user(user)
    return _link_payload(user, auth.current_key(user) or auth.issue_key(user))


@frappe.whitelist(methods=["POST"])
def reset_login_link(user: str) -> dict:
    """Cấp LẠI link: link/QR cũ hết hiệu lực + đăng xuất mọi thiết bị của tài khoản."""
    guard_manager()
    user = _portal_user(user)
    out = _link_payload(user, auth.issue_key(user))
    _logout(user)
    return out


@frappe.whitelist(methods=["POST"])
def set_active(user: str, active) -> dict:
    """Khoá / mở tài khoản. Khoá → đăng xuất ngay mọi phiên."""
    guard_manager()
    user = _portal_user(user)
    active = 1 if cint(active) else 0
    frappe.db.set_value("User", user, "enabled", active)
    frappe.clear_cache(user=user)
    if not active:
        _logout(user)
    return {"user": user, "enabled": active}


@frappe.whitelist(methods=["POST"])
def assign_customer(user: str, customer: str) -> dict:
    """Gán (chuyển) tài khoản portal sang 1 Customer có sẵn. Đăng xuất phiên cũ để
    lần vào kế tiếp thấy đúng dữ liệu khách mới."""
    guard_manager()
    user = _portal_user(user)
    customer = _assert_customer(customer)
    frappe.db.set_value("User", user, "custom_customer", customer)
    frappe.clear_cache(user=user)
    _logout(user)
    return {"user": user, "customer": customer,
            "customer_name": frappe.db.get_value("Customer", customer, "customer_name")}
