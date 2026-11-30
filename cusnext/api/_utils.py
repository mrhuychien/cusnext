# -*- coding: utf-8 -*-
"""Helper dùng chung cho mọi endpoint của Cus Portal.

Hai tầng quyền (skill frappe-app-shipping-gotchas — cô lập dữ liệu đa-khách):
- self-view   : `require_customer()` ÉP về Customer của chính user (User.custom_customer).
- manager-view: `guard_manager()` — role quản lý mới xem/ghi dữ liệu MỌI khách, MỌI kênh.
"""

from __future__ import annotations

import frappe
from frappe import _

# Role quản trị portal: xem dữ liệu mọi khách + tạo tài khoản / khách hàng.
MANAGER_ROLES = {"Sales Manager", "Accounts Manager", "System Manager"}


def is_manager(user: str | None = None) -> bool:
    """`user` (mặc định: user hiện tại) có role quản trị portal hay không."""
    return bool(MANAGER_ROLES & set(frappe.get_roles(user or frappe.session.user)))


def guard_manager() -> None:
    """Dòng đầu của mọi method quản trị."""
    if frappe.session.user == "Guest":
        frappe.throw(_("Vui lòng đăng nhập."), frappe.PermissionError)
    if not is_manager():
        frappe.throw(_("Chỉ quản trị mới dùng được chức năng này."), frappe.PermissionError)


def require_customer(customer: str | None = None) -> str:
    """Customer dùng cho endpoint self-view.

    - User thường: LUÔN trả custom_customer của chính họ; tham số `customer` bị bỏ qua
      → không xem trộm được khách khác.
    - Quản trị: được truyền `customer` để xem thay / đặt hộ 1 khách.
    """
    if frappe.session.user == "Guest":
        frappe.throw(_("Vui lòng đăng nhập."), frappe.PermissionError)

    if customer and is_manager():
        if not frappe.db.exists("Customer", customer):
            frappe.throw(_("Khách hàng không tồn tại: {0}").format(customer))
        return customer

    own = frappe.db.get_value("User", frappe.session.user, "custom_customer")
    if not own:
        frappe.throw(
            _("Tài khoản chưa được gán khách hàng. Vui lòng liên hệ quản trị."),
            frappe.PermissionError,
        )
    return own


def default_company() -> str:
    """Công ty xuất hoá đơn: site_config `cusnext_company` → Global Defaults."""
    company = (frappe.conf.get("cusnext_company")
               or frappe.db.get_single_value("Global Defaults", "default_company")
               or frappe.defaults.get_global_default("company"))
    if not company:
        frappe.throw(_("Chưa cấu hình công ty mặc định (Global Defaults)."))
    return company


def price_list_of(customer: str) -> str:
    """Bảng giá bán của khách: Customer → Customer Group → Selling Settings.

    Mỗi kênh thường có bảng giá riêng (đặt ở Customer Group) — đây là điểm khác chính
    so với npp (npp hardcode 1 bảng giá)."""
    pl = frappe.db.get_value("Customer", customer, "default_price_list")
    if not pl:
        group = frappe.db.get_value("Customer", customer, "customer_group")
        if group:
            pl = frappe.db.get_value("Customer Group", group, "default_price_list")
    if not pl:
        pl = (frappe.conf.get("cusnext_price_list")
              or frappe.db.get_single_value("Selling Settings", "selling_price_list"))
    if not pl:
        frappe.throw(_("Khách hàng chưa có bảng giá. Vui lòng liên hệ quản trị."))
    return pl


def si_fields(*fieldnames: str) -> list[str]:
    """Chỉ giữ những field Sales Invoice ĐANG CÓ trên site (field vận chuyển do hệ thống
    chính quản lý — site chưa có thì bỏ qua, không nổ `Unknown column`)."""
    meta = frappe.get_meta("Sales Invoice")
    return [f for f in fieldnames if meta.has_field(f)]
