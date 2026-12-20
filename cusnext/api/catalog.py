# -*- coding: utf-8 -*-
"""Danh mục cho form ĐẶT HÀNG — cùng form với npp: đặt theo THÙNG, giá/thùng + quy cách,
thể tích (m³). Khác npp ở 2 điểm (vì cusnext phục vụ mọi kênh):
- Giá lấy theo BẢNG GIÁ CỦA KHÁCH (khách → kênh → mặc định), không hardcode 1 bảng giá.
- Sản phẩm bị ẩn với khách / kênh (api/visibility.py) không xuất hiện.

Danh sách mã + chia tab do client gửi lên (public/cus/views/_config.js — sửa ở đó khi đổi
danh mục). Giá ở đây là giá NIÊM YẾT để hiển thị; giá cuối do ERPNext áp khi tạo đơn.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import flt

from . import stock, visibility
from ._utils import default_company, guard_manager, price_list_of, require_customer

ORDER_UOM = "Thùng"                    # ĐVT đặt hàng (đổi: site_config cusnext_order_uom)
VOLUME_FIELD = "custom_thể_tích"       # cm³ / 1 đơn vị kho (hộp) — field của hệ thống chính, có thì dùng
MAX_CODES = 500


def _parse_codes(codes) -> list[str]:
    if isinstance(codes, str):
        codes = frappe.parse_json(codes)
    out = []
    for c in codes or []:
        c = str(c or "").strip()
        if c and c not in out:
            out.append(c)
    if len(out) > MAX_CODES:
        frappe.throw(_("Quá nhiều mã sản phẩm."))
    return out


@frappe.whitelist()
def items(codes, customer: str | None = None) -> dict:
    """Thông tin đặt hàng của các mã `codes` cho khách hiện tại (quản trị truyền `customer`).

    Returns: {
      "price_list", "currency",
      "items": [{item_code, item_name, image, item_group, stock_uom,
                 order_uom,      # ĐVT đặt: "Thùng" nếu Item có khai quy đổi, không thì ĐVT kho
                 per_case,       # quy cách: số <stock_uom> trong 1 <order_uom>
                 case_rate,      # giá niêm yết cho 1 <order_uom>
                 case_volume}]   # m³ cho 1 <order_uom> (0 nếu chưa có dữ liệu thể tích)
    }  Mã không tồn tại / ngừng bán / bị ẩn với khách → không có trong kết quả.
    """
    customer = require_customer(customer)
    price_list = price_list_of(customer)
    out = {"price_list": price_list,
           "currency": frappe.db.get_value("Price List", price_list, "currency") or "VND",
           "items": []}
    codes = _parse_codes(codes)
    if not codes:
        return out

    fields = ["name", "item_name", "image", "item_group", "stock_uom", "standard_rate"]
    has_volume = frappe.get_meta("Item").has_field(VOLUME_FIELD)
    if has_volume:
        fields.append(VOLUME_FIELD)
    rows = frappe.get_all(
        "Item", filters={"name": ["in", codes], "disabled": 0, "is_sales_item": 1, "has_variants": 0},
        fields=fields)
    hidden = visibility.hidden_codes(customer, rows)
    rows = [r for r in rows if r["name"] not in hidden]
    if not rows:
        return out
    names = tuple(r["name"] for r in rows)

    # Giá còn hiệu lực của bảng giá; ưu tiên dòng giá riêng của khách, rồi dòng mới nhất.
    prices: dict = {}
    for p in frappe.db.sql(
        """SELECT item_code, IFNULL(uom, '') AS uom, price_list_rate
           FROM `tabItem Price`
           WHERE price_list = %(pl)s AND selling = 1 AND item_code IN %(codes)s
             AND (IFNULL(customer, '') = '' OR customer = %(c)s)
             AND (valid_from IS NULL OR valid_from <= CURDATE())
             AND (valid_upto IS NULL OR valid_upto >= CURDATE())
           ORDER BY (IFNULL(customer, '') = %(c)s) DESC, valid_from DESC, modified DESC""",
            {"pl": price_list, "c": customer, "codes": names}, as_dict=True):
        prices.setdefault(p["item_code"], {}).setdefault(p["uom"], flt(p["price_list_rate"]))

    # Hệ số quy đổi ĐVT của các item (1 query).
    conv: dict = {}
    for r in frappe.get_all(
            "UOM Conversion Detail", filters={"parenttype": "Item", "parent": ["in", names]},
            fields=["parent", "uom", "conversion_factor"]):
        if flt(r["conversion_factor"]) > 0:
            conv.setdefault(r["parent"], {})[r["uom"]] = flt(r["conversion_factor"])

    order_uom_pref = frappe.conf.get("cusnext_order_uom") or ORDER_UOM
    for it in rows:
        code, stock_uom = it["name"], it["stock_uom"]
        factors = {**conv.get(code, {}), stock_uom: 1.0}
        order_uom = order_uom_pref if order_uom_pref in factors else stock_uom
        per_case = factors[order_uom]
        item_prices = prices.get(code, {})
        # Giá cho 1 đơn vị KHO: dòng giá không ĐVT / theo ĐVT kho → suy từ ĐVT khác → standard_rate.
        base = item_prices.get("", item_prices.get(stock_uom))
        if base is None:
            base = next((rate / factors[u] for u, rate in item_prices.items() if u in factors),
                        flt(it.get("standard_rate")))
        out["items"].append({
            "item_code": code, "item_name": it["item_name"] or code, "image": it.get("image"),
            "item_group": it.get("item_group") or "", "stock_uom": stock_uom,
            "order_uom": order_uom, "per_case": per_case,
            "case_rate": flt(item_prices.get(order_uom, base * per_case)),
            "case_volume": (flt(it.get(VOLUME_FIELD)) * per_case / 1_000_000) if has_volume else 0.0,
        })
    return out


@frappe.whitelist()
def staff_items(codes, customer: str | None = None) -> dict:
    """Danh mục cho màn LÀM ĐƠN của quản trị (#/lam-don) — KHÔNG có giá.

    Chưa chọn khách (`customer` trống): mọi mã đang bán trong `codes` (làm giỏ trước, gán khách sau).
    Đã chọn khách: bỏ thêm các mã đang bị ẩn với khách đó (api/visibility.py).

    Kèm TỒN KHO để màn hình báo mã thiếu hàng (api/stock.py): `stock_cases` = tồn quy ra ĐVT đặt
    (thùng), None nếu sản phẩm không quản lý tồn.

    Returns: {"items": [{item_code, item_name, image, item_group, stock_uom, order_uom, per_case,
                         case_volume, stock_cases}],
              "stock_warehouses": [kho được cộng tồn], "stock_missing": [tên kho khai báo không tìm thấy]}
    """
    guard_manager()
    if customer and not frappe.db.exists("Customer", customer):
        frappe.throw(_("Khách hàng không tồn tại: {0}").format(customer))
    company = default_company()
    wh = stock.resolve(company)
    scope = {"stock_warehouses": wh["warehouses"], "stock_missing": wh["missing"]}
    codes = _parse_codes(codes)
    if not codes:
        return {"items": [], **scope}
    fields = ["name", "item_name", "image", "item_group", "stock_uom"]
    has_volume = frappe.get_meta("Item").has_field(VOLUME_FIELD)
    if has_volume:
        fields.append(VOLUME_FIELD)
    rows = frappe.get_all(
        "Item", filters={"name": ["in", codes], "disabled": 0, "is_sales_item": 1, "has_variants": 0},
        fields=fields)
    if customer:
        hidden = visibility.hidden_codes(customer, rows)
        rows = [r for r in rows if r["name"] not in hidden]
    if not rows:
        return {"items": [], **scope}
    conv: dict = {}
    for r in frappe.get_all(
            "UOM Conversion Detail",
            filters={"parenttype": "Item", "parent": ["in", [r["name"] for r in rows]]},
            fields=["parent", "uom", "conversion_factor"]):
        if flt(r["conversion_factor"]) > 0:
            conv.setdefault(r["parent"], {})[r["uom"]] = flt(r["conversion_factor"])
    order_uom_pref = frappe.conf.get("cusnext_order_uom") or ORDER_UOM
    on_hand = stock.stock_map([r["name"] for r in rows], wh["warehouses"])
    out = []
    for it in rows:
        factors = {**conv.get(it["name"], {}), it["stock_uom"]: 1.0}
        order_uom = order_uom_pref if order_uom_pref in factors else it["stock_uom"]
        per_case = factors[order_uom]
        out.append({
            "item_code": it["name"], "item_name": it["item_name"] or it["name"], "image": it.get("image"),
            "item_group": it.get("item_group") or "", "stock_uom": it["stock_uom"],
            "order_uom": order_uom, "per_case": per_case,
            "case_volume": (flt(it.get(VOLUME_FIELD)) * per_case / 1_000_000) if has_volume else 0.0,
            "stock_cases": (on_hand[it["name"]] / per_case) if it["name"] in on_hand else None,
        })
    return {"items": out, **scope}

