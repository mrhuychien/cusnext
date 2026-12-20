#!/usr/bin/env python3
"""Seed dữ liệu thử cho 1 site bench THỬ (không chạy trên site thật): công ty, ĐVT, nhóm hàng,
5 sản phẩm (có tồn kho), 2 bảng giá, 2 kênh, 3 khách, 1 user quản lý (ql@example.com / Ql@123456xyz);
có cài npp thì thêm field custom_quycach + tài khoản NPP thử.

    cd <bench>/sites && ../env/bin/python <repo>/tests/bench/seed.py <site>
Idempotent — chạy lại không tạo trùng. Xem tests/bench/README.md.
"""
import sys

import frappe


def ensure(doctype, name_filter, values):
    name = frappe.db.exists(doctype, name_filter)
    if name:
        return frappe.get_doc(doctype, name)
    doc = frappe.get_doc({"doctype": doctype, **values})
    doc.insert(ignore_permissions=True)
    return doc


def run():
    frappe.set_user("Administrator")
    if not frappe.db.exists("Company", "Công ty cổ phần Hoàng Giang"):
        from frappe.desk.page.setup_wizard.setup_wizard import setup_complete
        setup_complete({
            "language": "English", "country": "Vietnam", "timezone": "Asia/Ho_Chi_Minh", "currency": "VND",
            "full_name": "Admin", "email": "admin@example.com", "password": "admin",
            "company_name": "Công ty cổ phần Hoàng Giang", "company_abbr": "HG",
            "chart_of_accounts": "Standard", "fy_start_date": "2026-01-01", "fy_end_date": "2026-12-31",
            "domains": ["Distribution"], "company_tagline": "x", "bank_account": "Ngân hàng",
        })
        frappe.db.commit()
    for u in ("Thùng", "Hộp"):
        ensure("UOM", u, {"uom_name": u})
    for g in ("Hàng truyền thống", "Hàng Tết"):
        ensure("Item Group", g, {"item_group_name": g, "parent_item_group": "All Item Groups", "is_group": 0})
    for pl in ("TỈNH", "MT"):
        ensure("Price List", pl, {"price_list_name": pl, "selling": 1, "currency": "VND", "enabled": 1})
    for cg, pl in (("NPP", "TỈNH"), ("MT", "MT")):
        d = ensure("Customer Group", cg, {"customer_group_name": cg, "parent_customer_group": "All Customer Groups", "is_group": 0})
        frappe.db.set_value("Customer Group", d.name, "default_price_list", pl)
    items = [("BXSD", "Bánh đậu xanh hương vị Sầu riêng RVHG", "Hàng truyền thống", 24, 10000),
             ("LX", "Bánh đậu xanh Lá Xanh", "Hàng truyền thống", 30, 9000),
             ("H15", "Hộp 15", "Hàng truyền thống", 0, 50000),          # không khai Thùng
             ("KNPQ", "Khay Ngũ Phúc Quý", "Hàng Tết", 10, 100000),
             ("TVV", "Tết Vạn Vị", "Hàng Tết", 12, 110000)]
    has_vol = frappe.get_meta("Item").has_field("custom_thể_tích")
    for code, name, group, per_case, price in items:
        if not frappe.db.exists("Item", code):
            doc = frappe.get_doc({"doctype": "Item", "item_code": code, "item_name": name, "item_group": group,
                                  "stock_uom": "Hộp", "is_stock_item": 0, "is_sales_item": 1,
                                  "uoms": ([{"uom": "Thùng", "conversion_factor": per_case}] if per_case else [])})
            if has_vol:
                doc.set("custom_thể_tích", 800)
            doc.insert(ignore_permissions=True)
        for pl, mult in (("TỈNH", 1.0), ("MT", 1.2)):
            if not frappe.db.exists("Item Price", {"item_code": code, "price_list": pl}):
                frappe.get_doc({"doctype": "Item Price", "item_code": code, "price_list": pl,
                                "price_list_rate": price * mult, "selling": 1}).insert(ignore_permissions=True)
    for cname, cg in (("Siêu thị A", "MT"), ("Siêu thị B", "MT"), ("NPP Hải Dương", "NPP")):
        if not frappe.db.exists("Customer", {"customer_name": cname}):
            frappe.get_doc({"doctype": "Customer", "customer_name": cname, "customer_group": cg,
                            "customer_type": "Company", "territory": "All Territories"}).insert(ignore_permissions=True)
    if not frappe.db.exists("User", "ql@example.com"):
        u = frappe.get_doc({"doctype": "User", "email": "ql@example.com", "first_name": "Quản Lý",
                            "send_welcome_email": 0, "new_password": "Ql@123456xyz", "enabled": 1})
        u.insert(ignore_permissions=True)
        u.add_roles("Sales Manager")
    _seed_stock()
    _seed_npp_extras()
    frappe.db.commit()
    print("customers:", frappe.get_all("Customer", fields=["name", "customer_name", "customer_group"]))
    print("installed:", frappe.get_installed_apps())


TP_WAREHOUSE = "Thành phẩm - HGC"   # kho thành phẩm — tên đúng như trên site thật (api/stock.py)


def _seed_stock():
    """5 mã mẫu thành hàng CÓ quản lý tồn + nhập kho. Kho thành phẩm "Thành phẩm - HGC" mang bộ số mà
    real_*_tonkho dùng: BXSD 168 hộp = 7 thùng (24) · LX 60 = 2 thùng (30) · H15 0 · KNPQ 5 hộp =
    0 thùng (10) · TVV 240 = 20 thùng (12). Các kho KHÁC cũng có hàng (Finished Goods, Stores) để
    chứng minh màn Làm đơn CHỈ cộng kho thành phẩm (cộng nhầm thì BXSD ra 14 thùng)."""
    _ensure_tp_warehouse()
    fg, st = "Finished Goods - HG", "Stores - HG"
    want = {"BXSD": {TP_WAREHOUSE: 168, fg: 150, st: 24}, "LX": {TP_WAREHOUSE: 60, fg: 60},
            "H15": {}, "KNPQ": {TP_WAREHOUSE: 5, fg: 5}, "TVV": {TP_WAREHOUSE: 240, fg: 240}}
    for code in want:
        if not frappe.db.get_value("Item", code, "is_stock_item"):
            it = frappe.get_doc("Item", code)
            it.is_stock_item = 1
            it.valuation_rate = 5000
            it.save(ignore_permissions=True)
    rows = []
    for code, by_wh in want.items():
        for wh, qty in by_wh.items():
            have = frappe.db.get_value("Bin", {"item_code": code, "warehouse": wh}, "actual_qty") or 0
            if qty - have > 0:
                rows.append({"item_code": code, "qty": qty - have, "t_warehouse": wh, "basic_rate": 5000})
    if rows:
        se = frappe.get_doc({"doctype": "Stock Entry", "stock_entry_type": "Material Receipt",
                             "purpose": "Material Receipt", "company": "Công ty cổ phần Hoàng Giang", "items": rows})
        se.insert(ignore_permissions=True)
        se.submit()


def _ensure_tp_warehouse():
    """Kho "Thành phẩm - HGC". Công ty thử viết tắt HG nên ERPNext đặt tên "Thành phẩm - HG" → đổi tên
    bằng SQL ngay khi vừa tạo (chưa có chứng từ nào trỏ tới) để khớp đúng tên trên site thật."""
    if frappe.db.exists("Warehouse", TP_WAREHOUSE):
        return
    w = frappe.get_doc({"doctype": "Warehouse", "warehouse_name": "Thành phẩm",
                        "company": "Công ty cổ phần Hoàng Giang", "parent_warehouse": "All Warehouses - HG"})
    w.insert(ignore_permissions=True)
    frappe.db.sql("UPDATE `tabWarehouse` SET name=%s WHERE name=%s", (TP_WAREHOUSE, w.name))
    frappe.clear_cache(doctype="Warehouse")


def _seed_npp_extras():
    """Thứ npp cần trên site thử (bỏ qua nếu chưa cài npp): field Item.custom_quycach (trên site thật do
    ERP chính quản lý) và 1 tài khoản NPP có role đọc được Item / Item Price / Sales Invoice / Account."""
    if "npp" not in frappe.get_installed_apps():
        return
    from frappe.custom.doctype.custom_field.custom_field import create_custom_field
    if not frappe.get_meta("Item").has_field("custom_quycach"):
        create_custom_field("Item", {"fieldname": "custom_quycach", "label": "Quy cách", "fieldtype": "Int",
                                     "insert_after": "stock_uom"})
    for code, n in (("BXSD", 24), ("LX", 30), ("H15", 1), ("KNPQ", 10), ("TVV", 12)):
        frappe.db.set_value("Item", code, "custom_quycach", n)
    email = "npp-test@example.com"
    if not frappe.db.exists("User", email):
        u = frappe.get_doc({"doctype": "User", "email": email, "first_name": "NPP Thử", "send_welcome_email": 0,
                            "new_password": "Npp@123456xyz", "enabled": 1})
        u.insert(ignore_permissions=True)
        u.add_roles("Sales User", "Accounts User", "Sales Master Manager")
    frappe.db.set_value("User", email, "custom_customer", "NPP Hải Dương")


if __name__ == "__main__":
    frappe.init(sys.argv[1], sites_path=".")
    frappe.connect()
    try:
        run()
    finally:
        frappe.destroy()
