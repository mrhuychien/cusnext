# -*- coding: utf-8 -*-
"""Cài đặt: tạo Custom Field mà portal cần — CHỈ khi chưa có.

Không dùng fixtures vì 2 field trên User dùng chung với app npp (xem hooks.py).
Idempotent: chạy lại bao nhiêu lần cũng được; field đã tồn tại thì KHÔNG sửa.
Fieldname ASCII (label có dấu) — xem skill frappe-app-shipping-gotchas #3.
"""

from __future__ import annotations

import frappe

MODULE = "Cus Portal"

CUSTOM_FIELDS = {
    "User": [
        {
            "fieldname": "custom_customer",
            "label": "Khách hàng (Customer)",
            "fieldtype": "Link",
            "options": "Customer",
            "insert_after": "last_name",
            "no_copy": 1,
            "description": "Liên kết tài khoản đăng nhập với Customer. Portal lọc toàn bộ dữ liệu theo field này.",
        },
        {
            "fieldname": "custom_portal_login_hash",
            "label": "Portal login hash",
            "fieldtype": "Data",
            "insert_after": "custom_customer",
            "hidden": 1,
            "read_only": 1,
            "no_copy": 1,
            "search_index": 1,
            "description": "SHA-256 của khoá đăng nhập bằng link/QR (portal). Không sửa tay.",
        },
    ],
    "Sales Invoice": [
        {
            "fieldname": "custom_cus_note",
            "label": "Ghi chú từ khách hàng",
            "fieldtype": "Small Text",
            "insert_after": "remarks",
            "description": "Khách để lại ghi chú khi đặt đơn trên Cus Portal (/cus).",
        },
    ],
}


def ensure_custom_fields() -> None:
    """Tạo các Custom Field còn thiếu. Gọi từ after_install / after_migrate."""
    from frappe.custom.doctype.custom_field.custom_field import create_custom_field

    for doctype, fields in CUSTOM_FIELDS.items():
        if not frappe.db.exists("DocType", doctype):
            continue  # vd site chưa cài ERPNext → bỏ qua Sales Invoice
        meta = frappe.get_meta(doctype)
        for df in fields:
            if meta.has_field(df["fieldname"]):
                continue  # đã có (npp tạo trước, hoặc lần migrate trước) → không đụng
            if df.get("insert_after") and not meta.has_field(df["insert_after"]):
                df = {k: v for k, v in df.items() if k != "insert_after"}
            create_custom_field(doctype, {**df, "module": MODULE}, is_system_generated=False)
    frappe.clear_cache(doctype="User")
