# -*- coding: utf-8 -*-
"""Web Page route handler cho /cus (SPA shell)."""

from __future__ import annotations

import frappe
from frappe import _

from cusnext.api._utils import is_manager

no_cache = 1  # SPA shell — không cache phía server

# PHẢI khớp `const BUILD` trong public/cus/shell.js (phát hiện shell cũ do cache CDN —
# skill frappe-portal-spa, Luật vàng #2). Đổi cả hai mỗi lần thay đổi shell/route.
SHELL_BUILD = "2026.11.30-2"


def get_context(context: dict) -> dict:
    """Bơm ngữ cảnh server-side cho SPA. Guest → /cus-login (tự đăng nhập lại bằng khoá
    link/QR đã lưu trên máy; không có khoá thì trang đó dẫn sang /login)."""
    if frappe.session.user == "Guest":
        frappe.local.flags.redirect_location = "/cus-login"
        raise frappe.Redirect

    user = frappe.db.get_value(
        "User", frappe.session.user, ["custom_customer", "first_name", "full_name"], as_dict=True) or {}
    customer = user.get("custom_customer")
    cust = (frappe.db.get_value("Customer", customer, ["customer_name", "customer_group"], as_dict=True)
            if customer else None) or {}

    context.update({
        "title": _("Cus Portal"),
        "user": frappe.session.user,
        "user_full_name": user.get("full_name") or user.get("first_name") or "",
        "customer": customer or "",
        "customer_name": cust.get("customer_name") or "",
        "channel": cust.get("customer_group") or "",
        "is_manager": 1 if is_manager() else 0,
        "zalo_phone": frappe.conf.get("cusnext_zalo_phone") or "",
        "shell_build": SHELL_BUILD,
        "no_cache": 1,
    })
    return context
