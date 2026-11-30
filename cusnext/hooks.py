# -*- coding: utf-8 -*-
"""Frappe hooks for Cus Portal (cusnext)."""

from . import __version__ as app_version  # noqa: F401

app_name = "cusnext"
app_title = "Cus Portal"
app_publisher = "Hoang Giang JSC"
app_description = "Customer ordering & sales portal (all channels) for Hoang Giang JSC"
app_email = "chien@1nguoi.com"
app_license = "MIT"

# Asset chỉ nạp trong www/cus.html (không chèn vào Desk / website chung).
app_include_css = []
app_include_js = []
web_include_css = []
web_include_js = []

# ─────────────────────────────────────────────────────────────────────
# Custom Field — KHÔNG ship qua fixtures.
# Lý do: `User.custom_customer` và `User.custom_portal_login_hash` DÙNG CHUNG với
# app npp (cùng site). Hai app cùng ship 1 Custom Field qua fixtures sẽ giành nhau
# bản ghi (module đổi qua lại, export-fixtures của app kia gom nhầm). Vì vậy cusnext
# chỉ TẠO field khi CHƯA có (cusnext/setup.py), chạy sau install + mỗi lần migrate.
# ─────────────────────────────────────────────────────────────────────
after_install = "cusnext.setup.ensure_custom_fields"
after_migrate = ["cusnext.setup.ensure_custom_fields"]
