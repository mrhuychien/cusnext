# -*- coding: utf-8 -*-
"""Trang chủ của khách: 1 endpoint gom đủ số liệu (ít round-trip trên mạng di động)."""

from __future__ import annotations

import frappe
from frappe.utils import cint, flt, get_first_day, getdate

from ._utils import require_customer, si_fields
from .outstanding import debt_breakdown, gl_balance


@frappe.whitelist()
def summary(customer: str | None = None) -> dict:
    """Số liệu trang chủ: công nợ, đơn nháp / đang giao, doanh số tháng, 5 đơn gần nhất."""
    customer = require_customer(customer)
    today = getdate()
    month_start = get_first_day(today)

    balance = gl_balance(customer)
    unpaid = frappe.db.sql(
        """SELECT name, posting_date, due_date, outstanding_amount FROM `tabSales Invoice`
           WHERE customer=%s AND docstatus=1 AND outstanding_amount > 0""",
        (customer,), as_dict=True)
    debt = debt_breakdown(balance, unpaid, today)

    draft_count = frappe.db.count("Sales Invoice", {"customer": customer, "docstatus": 0})

    # Đơn đang giao — theo field trạng thái vận chuyển của hệ thống chính (site chưa có → 0).
    shipping_count = 0
    status_field = si_fields("custom_trạng_thái_vận_chuyển")
    if status_field:
        shipping_count = frappe.db.sql(
            f"""SELECT COUNT(*) FROM `tabSales Invoice`
                WHERE customer=%s AND docstatus=1 AND `{status_field[0]}` IN ('Chờ xử lý', 'Đang giao')""",
            (customer,))[0][0] or 0

    # Doanh số tháng này (loại hoá đơn opening — không phải bán hàng thật).
    month = frappe.db.sql(
        """SELECT COUNT(*) AS cnt, COALESCE(SUM(grand_total), 0) AS revenue
           FROM `tabSales Invoice`
           WHERE customer=%s AND docstatus=1 AND posting_date BETWEEN %s AND %s
             AND IFNULL(is_opening, 'No') != 'Yes'""",
        (customer, month_start, today), as_dict=True)[0]

    recent = frappe.db.sql(
        """SELECT name, posting_date, grand_total, status, docstatus FROM `tabSales Invoice`
           WHERE customer=%s AND docstatus < 2 AND IFNULL(is_opening, 'No') != 'Yes'
           ORDER BY posting_date DESC, creation DESC LIMIT 5""",
        (customer,), as_dict=True)

    return {
        "balance": balance,
        "overdue": debt["overdue"],
        "overdue_count": sum(1 for i in debt["invoices"] if i["days_overdue"] > 0),
        "draft_count": cint(draft_count),
        "shipping_count": cint(shipping_count),
        "month_count": cint(month["cnt"]),
        "month_revenue": flt(month["revenue"]),
        "recent": [{"name": r["name"], "posting_date": str(r["posting_date"]),
                    "grand_total": flt(r["grand_total"]), "status": r["status"],
                    "docstatus": r["docstatus"]} for r in recent],
    }
