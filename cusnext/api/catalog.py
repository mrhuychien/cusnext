# -*- coding: utf-8 -*-
"""Danh mục đặt hàng theo BẢNG GIÁ của khách (mỗi kênh một bảng giá).

Khác npp (danh sách mã + 1 bảng giá hardcode): cusnext phục vụ mọi kênh nên danh mục =
mọi Item đang bán CÓ GIÁ trong bảng giá của khách, gom theo Item Group, cho chọn ĐVT.
Giá ở đây là giá NIÊM YẾT để hiển thị — giá cuối do ERPNext áp khi tạo đơn (orders.py).
"""

from __future__ import annotations

import frappe
from frappe.utils import flt

from ._utils import price_list_of, require_customer

PREFERRED_UOM = "Thùng"   # ĐVT đặt hàng mặc định nếu Item có khai (đổi: site_config cusnext_order_uom)


@frappe.whitelist()
def items(customer: str | None = None) -> dict:
    """Danh mục + giá cho khách hiện tại (quản trị truyền `customer` để đặt hộ).

    Returns: {
      "price_list", "currency",
      "groups": [item_group, ...]            # nhiều mặt hàng trước
      "items":  [{item_code, item_name, image, item_group, stock_uom, default_uom,
                  uoms: [{uom, cf, rate}]}]  # rate = giá niêm yết cho 1 <uom>
    }
    """
    customer = require_customer(customer)
    price_list = price_list_of(customer)

    # Giá còn hiệu lực của bảng giá; ưu tiên dòng giá riêng của khách, rồi dòng mới nhất.
    price_rows = frappe.db.sql(
        """SELECT item_code, IFNULL(uom, '') AS uom, price_list_rate
           FROM `tabItem Price`
           WHERE price_list = %(pl)s AND selling = 1
             AND (IFNULL(customer, '') = '' OR customer = %(c)s)
             AND (valid_from IS NULL OR valid_from <= CURDATE())
             AND (valid_upto IS NULL OR valid_upto >= CURDATE())
           ORDER BY (IFNULL(customer, '') = %(c)s) DESC, valid_from DESC, modified DESC""",
        {"pl": price_list, "c": customer}, as_dict=True)
    prices: dict = {}
    for p in price_rows:
        prices.setdefault(p["item_code"], {}).setdefault(p["uom"], flt(p["price_list_rate"]))

    out = {"price_list": price_list,
           "currency": frappe.db.get_value("Price List", price_list, "currency") or "VND",
           "groups": [], "items": []}
    if not prices:
        return out

    codes = tuple(prices)
    item_rows = frappe.get_all(
        "Item",
        filters={"name": ["in", codes], "disabled": 0, "is_sales_item": 1, "has_variants": 0},
        fields=["name", "item_name", "image", "item_group", "stock_uom", "sales_uom"],
        order_by="item_group asc, item_name asc")
    # Hệ số quy đổi ĐVT của các item (1 query).
    conv: dict = {}
    for r in frappe.get_all(
            "UOM Conversion Detail",
            filters={"parenttype": "Item", "parent": ["in", codes]},
            fields=["parent", "uom", "conversion_factor"], order_by="idx asc"):
        if flt(r["conversion_factor"]) > 0:
            conv.setdefault(r["parent"], {})[r["uom"]] = flt(r["conversion_factor"])

    preferred = frappe.conf.get("cusnext_order_uom") or PREFERRED_UOM
    group_count: dict = {}
    for it in item_rows:
        code, stock_uom = it["name"], it["stock_uom"]
        factors = {stock_uom: 1.0, **conv.get(code, {})}
        factors[stock_uom] = 1.0
        item_prices = prices[code]
        # Giá cho 1 đơn vị KHO: dòng giá không ĐVT / theo ĐVT kho; không có thì suy từ ĐVT khác.
        base = item_prices.get("", item_prices.get(stock_uom))
        if base is None:
            base = next((rate / factors[u] for u, rate in item_prices.items() if u in factors), 0.0)
        uoms = [{"uom": u, "cf": cf, "rate": flt(item_prices.get(u, base * cf))}
                for u, cf in factors.items()]
        uoms.sort(key=lambda x: -x["cf"])   # ĐVT lớn (thùng) trước
        if it.get("sales_uom") in factors:
            default_uom = it["sales_uom"]
        elif preferred in factors:
            default_uom = preferred
        else:
            default_uom = stock_uom
        group = it.get("item_group") or "Khác"
        group_count[group] = group_count.get(group, 0) + 1
        out["items"].append({
            "item_code": code, "item_name": it["item_name"] or code, "image": it.get("image"),
            "item_group": group, "stock_uom": stock_uom, "default_uom": default_uom, "uoms": uoms,
        })
    out["groups"] = sorted(group_count, key=lambda g: (-group_count[g], g))
    return out
