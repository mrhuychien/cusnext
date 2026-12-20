# -*- coding: utf-8 -*-
"""Đơn hàng của khách = Sales Invoice NHÁP (cùng quy ước với npp → vận hành xử lý 1 luồng).

Tạo/sửa/xoá ở server (không để client gọi frappe.client.*): tài khoản portal KHÔNG cần
DocType permission nào; mọi method tự kiểm phạm vi bằng `require_customer()` rồi mới
`ignore_permissions`.
- Giá: ERPNext tự áp theo bảng giá của khách (price_list_of) + pricing rule/khuyến mãi.
- ĐVT: form đặt theo THÙNG (catalog.order_uom); `qty` = số lượng theo ĐVT gửi lên, ERPNext tự
  quy đổi sang ĐVT kho (KHÔNG tự nhân hệ số).
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import cint, flt, getdate, today

from . import stock, visibility
from ._utils import default_company, guard_manager, price_list_of, require_customer, si_fields, system_context

NOTE_FIELD = "custom_cus_note"
MAX_QTY = 9999
# Nhóm trạng thái hoá đơn (ERPNext) cho bộ lọc danh sách đơn.
STATUS_GROUPS = {
    "Unpaid": ("Unpaid", "Partly Paid", "Unpaid and Discounted", "Partly Paid and Discounted"),
    "Paid": ("Paid",),
    "Overdue": ("Overdue", "Overdue and Discounted"),
}

# Field vận chuyển do HỆ THỐNG CHÍNH quản lý (cusnext chỉ ĐỌC, có thì hiện) → key trả về client.
SHIPPING_FIELDS = {
    "custom_trạng_thái_vận_chuyển": "delivery_status",
    "custom_hình_thức_vận_chuyển": "shipping_type",
    "custom_chuyến_xe": "trip",
    "custom_xe": "vehicle",
    "custom_tên_lái_xe": "driver",
    "custom_điện_thoại_lái_xe": "driver_phone",
}


def _valid_uoms(item_code: str) -> set:
    stock_uom = frappe.db.get_value("Item", item_code, "stock_uom")
    return {stock_uom, *frappe.get_all(
        "UOM Conversion Detail", filters={"parenttype": "Item", "parent": item_code}, pluck="uom")}


def _apply_items(si, items) -> None:
    """Thay TOÀN BỘ dòng hàng của SI bằng `items` = [{item_code, qty, uom}].

    Chặn cả sản phẩm đang bị ẨN với khách / kênh (api/visibility.py) — ẩn trên form mà không
    chặn ở đây thì vẫn đặt lách qua API được."""
    if isinstance(items, str):
        items = frappe.parse_json(items)
    wanted = []
    for row in items or []:
        code = (row.get("item_code") or "").strip()
        qty = cint(row.get("qty"))
        if not code or qty <= 0:
            continue
        if qty > MAX_QTY:
            frappe.throw(_("Số lượng quá lớn: {0}").format(code))
        item = frappe.db.get_value(
            "Item", code, ["disabled", "is_sales_item", "stock_uom", "item_group"], as_dict=True)
        if not item or item.disabled or not item.is_sales_item:
            frappe.throw(_("Sản phẩm không tồn tại hoặc đã ngừng bán: {0}").format(code))
        wanted.append((code, qty, row, item))
    hidden = visibility.hidden_codes(
        si.customer, [{"item_code": code, "item_group": item.item_group} for code, _q, _r, item in wanted])
    if hidden:
        frappe.throw(_("Sản phẩm không áp dụng cho khách hàng này: {0}").format(", ".join(sorted(hidden))))

    si.set("items", [])
    for code, qty, row, item in wanted:
        uom = (row.get("uom") or "").strip() or item.stock_uom
        if uom not in _valid_uoms(code):
            frappe.throw(_("Đơn vị {0} không áp dụng cho sản phẩm {1}").format(uom, code))
        si.append("items", {"item_code": code, "qty": qty, "uom": uom})
    if not si.get("items"):
        frappe.throw(_("Đơn hàng trống — số lượng phải lớn hơn 0."))


def _set_note(si, note) -> None:
    if note is not None and si.meta.has_field(NOTE_FIELD):
        si.set(NOTE_FIELD, (note or "").strip())


def _own_invoice(invoice: str, customer: str):
    """Sales Invoice thuộc `customer` (else throw). Không lộ sự tồn tại của đơn khách khác."""
    if not invoice or frappe.db.get_value("Sales Invoice", invoice, "customer") != customer:
        frappe.throw(_("Không tìm thấy đơn: {0}").format(invoice or ""), frappe.PermissionError)
    return frappe.get_doc("Sales Invoice", invoice)


@frappe.whitelist(methods=["POST"])
def create_order(items, note: str | None = None, customer: str | None = None) -> dict:
    """Tạo Sales Invoice nháp cho khách của user hiện tại (quản trị: đặt hộ `customer`).

    Args:
        items: JSON list {"item_code": str, "qty": int, "uom": str}.
        note:  ghi chú của khách (tuỳ chọn).
    Returns: {"name", "grand_total"}
    """
    customer = require_customer(customer)
    si = _insert_invoice(customer, items, note)
    return {"name": si.name, "grand_total": flt(si.grand_total)}


def _insert_invoice(customer: str, items, note):
    """Dựng + lưu 1 Sales Invoice NHÁP cho `customer` (người gọi đã kiểm phạm vi khách)."""
    company = default_company()
    price_list = price_list_of(customer)

    si = frappe.new_doc("Sales Invoice")
    si.customer = customer
    si.company = company
    si.selling_price_list = price_list
    si.currency = frappe.db.get_value("Price List", price_list, "currency") or "VND"
    si.posting_date = today()
    si.due_date = _due_date(customer, company)
    _set_note(si, note)
    _apply_items(si, items)
    with system_context() as user:          # xem _utils.system_context: vì sao ignore_permissions chưa đủ
        si.insert(ignore_permissions=True)
        # Người ĐẶT vẫn là user thật (không để "Administrator" đứng tên đơn của khách).
        si.db_set({"owner": user, "modified_by": user}, update_modified=False)
    return si


def _due_date(customer: str, company: str):
    """Hạn thanh toán theo điều khoản của khách (Payment Terms / credit days); lỗi → hôm nay."""
    try:
        from erpnext.accounts.party import get_due_date

        return get_due_date(today(), "Customer", customer, company) or today()
    except Exception:
        return today()


@frappe.whitelist(methods=["POST"])
def update_order(invoice: str, items, note: str | None = None, customer: str | None = None) -> dict:
    """Sửa đơn NHÁP (thay toàn bộ dòng hàng / ghi chú). `note=None` = giữ nguyên ghi chú."""
    customer = require_customer(customer)
    si = _own_invoice(invoice, customer)
    if si.docstatus != 0:
        frappe.throw(_("Đơn đã chốt hoặc đã huỷ — không sửa được."))
    _apply_items(si, items)
    _set_note(si, note)
    with system_context() as user:
        si.save(ignore_permissions=True)
        si.db_set("modified_by", user, update_modified=False)
    return {"name": si.name, "grand_total": flt(si.grand_total)}


@frappe.whitelist(methods=["POST"])
def delete_order(invoice: str, customer: str | None = None) -> dict:
    """Xoá đơn NHÁP của chính khách."""
    customer = require_customer(customer)
    si = _own_invoice(invoice, customer)
    if si.docstatus != 0:
        frappe.throw(_("Đơn đã chốt hoặc đã huỷ — không xoá được."))
    with system_context():
        frappe.delete_doc("Sales Invoice", si.name, ignore_permissions=True)
    return {"name": invoice}


@frappe.whitelist()
def list_orders(status: str | None = None, from_date: str | None = None, to_date: str | None = None,
                start: int = 0, limit: int = 20, customer: str | None = None) -> dict:
    """Danh sách đơn của khách (mới nhất trước), phân trang.

    status: "Draft" | "Unpaid" | "Paid" | "Overdue" | None (tất cả, trừ đơn đã huỷ).
    Returns: {"rows": [{name, posting_date, grand_total, status, docstatus, is_return,
                        delivery_status?, trip?}], "has_more": bool}
    """
    customer = require_customer(customer)
    start = max(0, cint(start))
    limit = max(1, min(cint(limit) or 20, 100))
    cond = ["customer = %(customer)s", "docstatus < 2", "IFNULL(is_opening, 'No') != 'Yes'"]
    params: dict = {"customer": customer, "limit": limit + 1, "start": start}
    if status == "Draft":
        cond.append("docstatus = 0")
    elif status in STATUS_GROUPS:
        cond.append("docstatus = 1 AND status IN %(statuses)s")
        params["statuses"] = STATUS_GROUPS[status]
    if from_date:
        cond.append("posting_date >= %(from_date)s")
        params["from_date"] = getdate(from_date)
    if to_date:
        cond.append("posting_date <= %(to_date)s")
        params["to_date"] = getdate(to_date)
    soft = si_fields("custom_trạng_thái_vận_chuyển", "custom_chuyến_xe")
    soft_cols = "".join(f", `{f}`" for f in soft)
    # Đơn của 1 khách, mới nhất trước; lấy dư 1 dòng để biết còn trang sau.
    rows = frappe.db.sql(
        f"""SELECT name, posting_date, grand_total, status, docstatus, is_return{soft_cols}
            FROM `tabSales Invoice`
            WHERE {' AND '.join(cond)}
            ORDER BY posting_date DESC, creation DESC
            LIMIT %(limit)s OFFSET %(start)s""",
        params, as_dict=True)
    has_more = len(rows) > limit
    out = []
    for r in rows[:limit]:
        row = {"name": r["name"], "posting_date": str(r["posting_date"]),
               "grand_total": flt(r["grand_total"]), "status": r["status"],
               "docstatus": r["docstatus"], "is_return": cint(r.get("is_return"))}
        for f in soft:
            row[SHIPPING_FIELDS[f]] = r.get(f)
        out.append(row)
    return {"rows": out, "has_more": has_more}


@frappe.whitelist()
def get_order(name: str, customer: str | None = None) -> dict:
    """Chi tiết 1 đơn của khách: header + dòng hàng + vận chuyển (nếu site có) + ghi chú."""
    customer = require_customer(customer)
    si = _own_invoice(name, customer)
    shipping = {key: si.get(f) for f, key in SHIPPING_FIELDS.items() if si.meta.has_field(f)}
    return {
        "name": si.name, "customer": si.customer, "customer_name": si.customer_name,
        "posting_date": str(si.posting_date), "due_date": str(si.due_date) if si.due_date else None,
        "status": si.status, "docstatus": si.docstatus, "is_return": cint(si.is_return),
        "total_qty": flt(si.total_qty), "net_total": flt(si.net_total),
        "total_taxes_and_charges": flt(si.total_taxes_and_charges),
        "discount_amount": flt(si.discount_amount),
        "grand_total": flt(si.grand_total), "outstanding_amount": flt(si.outstanding_amount),
        "note": si.get(NOTE_FIELD) if si.meta.has_field(NOTE_FIELD) else None,
        "shipping": shipping,
        "items": [{"item_code": d.item_code, "item_name": d.item_name, "qty": flt(d.qty), "uom": d.uom,
                   "rate": flt(d.rate), "price_list_rate": flt(d.price_list_rate),
                   "amount": flt(d.amount)} for d in si.items],
    }


# ─── QUẢN TRỊ: làm đơn rồi GÁN cho 1 khách bất kỳ (#/lam-don) ────────────
# Màn này không dùng đơn giá → các method dưới đây KHÔNG trả tiền / giá (giá vẫn do ERPNext
# áp theo bảng giá của khách được gán khi lưu đơn).
def _staff_customer(customer: str) -> str:
    """Khách được gán đơn: phải tồn tại và chưa bị vô hiệu."""
    if not customer or not frappe.db.exists("Customer", {"name": customer, "disabled": 0}):
        frappe.throw(_("Khách hàng không hợp lệ: {0}").format(customer or ""))
    return customer


def _staff_draft(invoice: str):
    """Đơn NHÁP bất kỳ (quản trị) — else throw."""
    if not invoice or not frappe.db.exists("Sales Invoice", invoice):
        frappe.throw(_("Không tìm thấy đơn: {0}").format(invoice or ""))
    si = frappe.get_doc("Sales Invoice", invoice)
    if si.docstatus != 0:
        frappe.throw(_("Đơn đã chốt hoặc đã huỷ — không sửa được."))
    return si


@frappe.whitelist(methods=["POST"])
def staff_save_order(customer: str, items, note: str | None = None, invoice: str | None = None) -> dict:
    """Quản trị làm đơn và gán cho khách `customer`; có `invoice` = sửa đơn nháp đó.

    Sửa mà ĐỔI KHÁCH: tạo đơn nháp mới cho khách mới rồi xoá đơn cũ (cùng 1 giao dịch) — không
    sửa trường customer tại chỗ, vì tên khách / địa chỉ / bảng giá / hạn thanh toán của đơn cũ
    đều suy từ khách cũ và ERPNext không tự tính lại hết.

    Args:
        items: JSON list {"item_code", "qty", "uom"} — thay toàn bộ dòng hàng.
    Returns: {"name", "customer", "customer_name", "replaced": <tên đơn cũ bị thay> | None,
              "short": [dòng vượt tồn kho lúc lưu — xem _shortages]}
    """
    guard_manager()
    customer = _staff_customer(customer)
    replaced = None
    old = _staff_draft(invoice) if invoice else None
    if old and old.customer == customer:
        _apply_items(old, items)
        _set_note(old, note)
        with system_context() as user:
            old.save(ignore_permissions=True)
            old.db_set("modified_by", user, update_modified=False)
        si = old
    else:
        si = _insert_invoice(customer, items, note)
        if old:                              # đổi khách → bỏ đơn nháp của khách cũ
            replaced = old.name
            with system_context():
                frappe.delete_doc("Sales Invoice", old.name, ignore_permissions=True)
    return {"name": si.name, "customer": si.customer, "customer_name": si.customer_name,
            "replaced": replaced, "short": _shortages(si)}


def _shortages(si) -> list[dict]:
    """Dòng của đơn VƯỢT tồn kho tại lúc lưu (chỉ báo, không chặn) — theo ĐVT của dòng.

    Returns: [{item_code, item_name, uom, qty, stock, short}]  stock = tồn quy ra <uom>, làm tròn xuống.
    """
    need: dict = {}
    for d in si.items:
        n = need.setdefault(d.item_code, {"item_name": d.item_name, "uom": d.uom, "qty": 0.0,
                                          "stock_qty": 0.0, "cf": flt(d.conversion_factor) or 1.0})
        n["qty"] += flt(d.qty)
        n["stock_qty"] += flt(d.stock_qty)
    on_hand = stock.stock_map(list(need), stock.resolve(si.company)["warehouses"])
    out = []
    for code, n in need.items():
        if code in on_hand and n["stock_qty"] > on_hand[code] + 1e-6:
            have = int((on_hand[code] + 1e-6) // n["cf"])
            out.append({"item_code": code, "item_name": n["item_name"], "uom": n["uom"],
                        "qty": n["qty"], "stock": have, "short": n["qty"] - have})
    return out


@frappe.whitelist()
def staff_get_order(name: str) -> dict:
    """Đơn nháp để quản trị sửa ở màn Làm đơn — không cần biết trước khách, không trả giá.

    Returns: {"name", "customer", "customer_name", "note", "items": [{item_code, item_name, qty, uom}]}
    """
    guard_manager()
    si = _staff_draft(name)
    return {
        "name": si.name, "customer": si.customer, "customer_name": si.customer_name,
        "note": si.get(NOTE_FIELD) if si.meta.has_field(NOTE_FIELD) else None,
        "items": [{"item_code": d.item_code, "item_name": d.item_name, "qty": flt(d.qty), "uom": d.uom}
                  for d in si.items],
    }


@frappe.whitelist(methods=["POST"])
def staff_delete_order(invoice: str) -> dict:
    """Quản trị xoá 1 đơn NHÁP (của khách bất kỳ)."""
    guard_manager()
    si = _staff_draft(invoice)
    with system_context():
        frappe.delete_doc("Sales Invoice", si.name, ignore_permissions=True)
    return {"name": invoice}

