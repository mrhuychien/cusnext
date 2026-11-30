# -*- coding: utf-8 -*-
"""Thống kê mua hàng của 1 khách (self-view; quản trị truyền `customer` để xem thay).

Quy tắc số liệu (skill frappe-sales-analytics):
- Doanh số LOẠI hoá đơn opening (IFNULL(is_opening,'No') != 'Yes').
- So kỳ PERIOD-ALIGNED: kỳ này tính đến hôm nay, kỳ trước lùi đúng N tháng, cùng số ngày.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, cint, flt, get_first_day, getdate

from ._utils import require_customer


@frappe.whitelist()
def summary(months: int = 12, customer: str | None = None) -> dict:
    """KPI + doanh số theo tháng + cơ cấu nhóm hàng + top sản phẩm, N tháng gần nhất.

    Returns: {
      "months", "kpi": {revenue, order_count, avg_order_value, prev_revenue, growth_pct},
      "monthly": [{month: "mm/YYYY", revenue, count}],
      "groups":  [{item_group, amount}],
      "top_items": [{item_code, item_name, stock_uom, qty, amount}]   # qty theo ĐVT kho
    }
    """
    customer = require_customer(customer)
    months = max(1, min(cint(months) or 12, 36))
    today = getdate()
    start = get_first_day(add_months(today, -(months - 1)))
    prev_start, prev_end = add_months(start, -months), add_months(today, -months)

    def revenue(s, e) -> tuple:
        r = frappe.db.sql(
            """SELECT COUNT(*), COALESCE(SUM(grand_total), 0) FROM `tabSales Invoice`
               WHERE customer=%s AND docstatus=1 AND posting_date BETWEEN %s AND %s
                 AND IFNULL(is_opening, 'No') != 'Yes'""", (customer, s, e))[0]
        return cint(r[0]), flt(r[1])

    count, rev = revenue(start, today)
    _prev_count, prev_rev = revenue(prev_start, prev_end)

    by_month = {r["m"]: r for r in frappe.db.sql(
        """SELECT DATE_FORMAT(posting_date, '%%m/%%Y') AS m,
                  COUNT(*) AS cnt, COALESCE(SUM(grand_total), 0) AS revenue
           FROM `tabSales Invoice`
           WHERE customer=%s AND docstatus=1 AND posting_date BETWEEN %s AND %s
             AND IFNULL(is_opening, 'No') != 'Yes'
           GROUP BY DATE_FORMAT(posting_date, '%%m/%%Y')""",
        (customer, start, today), as_dict=True)}
    monthly = []
    for offset in range(months - 1, -1, -1):
        key = getdate(add_months(today, -offset)).strftime("%m/%Y")
        r = by_month.get(key)
        monthly.append({"month": key, "revenue": flt(r["revenue"]) if r else 0.0,
                        "count": cint(r["cnt"]) if r else 0})

    # Dòng hàng: amount (chưa thuế) theo nhóm hàng / theo mã.
    groups = frappe.db.sql(
        """SELECT i.item_group, COALESCE(SUM(sii.amount), 0) AS amount
           FROM `tabSales Invoice Item` sii
           JOIN `tabSales Invoice` si ON sii.parent = si.name
           JOIN `tabItem` i ON sii.item_code = i.name
           WHERE si.customer=%s AND si.docstatus=1 AND si.posting_date BETWEEN %s AND %s
             AND IFNULL(si.is_opening, 'No') != 'Yes'
           GROUP BY i.item_group ORDER BY amount DESC""",
        (customer, start, today), as_dict=True)
    top = frappe.db.sql(
        """SELECT sii.item_code, MAX(sii.item_name) AS item_name, i.stock_uom,
                  COALESCE(SUM(sii.stock_qty), 0) AS qty, COALESCE(SUM(sii.amount), 0) AS amount
           FROM `tabSales Invoice Item` sii
           JOIN `tabSales Invoice` si ON sii.parent = si.name
           JOIN `tabItem` i ON sii.item_code = i.name
           WHERE si.customer=%s AND si.docstatus=1 AND si.posting_date BETWEEN %s AND %s
             AND IFNULL(si.is_opening, 'No') != 'Yes'
           GROUP BY sii.item_code, i.stock_uom ORDER BY amount DESC LIMIT 10""",
        (customer, start, today), as_dict=True)

    return {
        "months": months,
        "kpi": {"revenue": rev, "order_count": count,
                "avg_order_value": (rev / count) if count else 0.0,
                "prev_revenue": prev_rev,
                "growth_pct": ((rev - prev_rev) / prev_rev * 100) if prev_rev else None},
        "monthly": monthly,
        "groups": [{"item_group": g["item_group"], "amount": flt(g["amount"])} for g in groups],
        "top_items": [{"item_code": t["item_code"], "item_name": t["item_name"],
                       "stock_uom": t["stock_uom"], "qty": flt(t["qty"]),
                       "amount": flt(t["amount"])} for t in top],
    }
