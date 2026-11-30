# -*- coding: utf-8 -*-
"""QUẢN TRỊ bán hàng — mọi khách, MỌI KÊNH (kênh = Customer Group của khách).

Mọi method gọi `guard_manager()` ở dòng đầu. Suite channel-aware: 1 bộ method phục vụ
mọi kênh, kênh chọn bằng tham số `channel` (None = tất cả) — không copy N bản theo kênh.

Quy tắc số liệu (skill frappe-sales-analytics):
- Doanh số loại hoá đơn opening; CÔNG NỢ giữ opening (số dư GL).
- So kỳ period-aligned: kỳ này [đầu tháng N-1 tháng trước … hôm nay], kỳ trước lùi đúng N tháng.
- Quy kênh theo ROSTER: hoá đơn tính vào kênh HIỆN TẠI của khách (đổi nhóm khách → lịch sử
  chạy theo). Gộp bằng JOIN/GROUP BY, không N+1.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import add_months, cint, flt, get_first_day, getdate

from ._utils import guard_manager, price_list_of

SORTS = {
    "revenue": "revenue DESC, c.customer_name ASC",
    "debt": "debt DESC, c.customer_name ASC",
    "name": "c.customer_name ASC",
    "recent": "last_order DESC, c.customer_name ASC",
}


def _period(months) -> tuple:
    months = max(1, min(cint(months) or 3, 36))
    today = getdate()
    start = get_first_day(add_months(today, -(months - 1)))
    return months, start, today, add_months(start, -months), add_months(today, -months)


def _channel_cond(channel: str | None, params: dict, alias: str = "c") -> str:
    if not channel:
        return ""
    params["channel"] = channel
    return f" AND {alias}.customer_group = %(channel)s"


def _growth(cur: float, prev: float):
    return ((cur - prev) / prev * 100) if prev else None


@frappe.whitelist()
def overview(months: int = 3, channel: str | None = None) -> dict:
    """Tổng quan điều hành: KPI toàn bộ + bảng theo kênh + xu hướng tháng + top khách.

    Returns: {
      "months", "channel", "from_date", "to_date",
      "totals":   {revenue, prev_revenue, growth_pct, orders, buyers, customers, accounts,
                   debt, pending_orders, pending_amount},
      "channels": [{channel, customers, accounts, revenue, prev_revenue, growth_pct,
                    orders, buyers, debt}],
      "monthly":  [{month, revenue, count}],
      "top_customers": [{customer, customer_name, channel, revenue, orders}]
    }
    """
    guard_manager()
    months, start, today, prev_start, prev_end = _period(months)
    params: dict = {"start": start, "end": today, "prev_start": prev_start, "prev_end": prev_end}
    ch = _channel_cond(channel, params)

    # Khách đang hoạt động theo kênh.
    roster = frappe.db.sql(
        f"""SELECT IFNULL(c.customer_group, '') AS channel, COUNT(*) AS customers
            FROM `tabCustomer` c WHERE c.disabled = 0{ch}
            GROUP BY IFNULL(c.customer_group, '')""",
        params, as_dict=True)
    # Số tài khoản portal (User đã gán khách) theo kênh.
    accounts = {r["channel"]: cint(r["n"]) for r in frappe.db.sql(
        f"""SELECT IFNULL(c.customer_group, '') AS channel, COUNT(*) AS n
            FROM `tabUser` u JOIN `tabCustomer` c ON c.name = u.custom_customer
            WHERE c.disabled = 0{ch}
            GROUP BY IFNULL(c.customer_group, '')""",
        params, as_dict=True)}

    def rev_by_channel(s_key: str, e_key: str) -> dict:
        return {r["channel"]: r for r in frappe.db.sql(
            f"""SELECT IFNULL(c.customer_group, '') AS channel,
                       COALESCE(SUM(si.grand_total), 0) AS revenue,
                       COUNT(*) AS orders, COUNT(DISTINCT si.customer) AS buyers
                FROM `tabSales Invoice` si JOIN `tabCustomer` c ON c.name = si.customer
                WHERE si.docstatus = 1 AND si.posting_date BETWEEN %({s_key})s AND %({e_key})s
                  AND IFNULL(si.is_opening, 'No') != 'Yes' AND c.disabled = 0{ch}
                GROUP BY IFNULL(c.customer_group, '')""",
            params, as_dict=True)}

    cur, prev = rev_by_channel("start", "end"), rev_by_channel("prev_start", "prev_end")

    # Công nợ GL theo kênh (giữ opening).
    debt = {r["channel"]: flt(r["debt"]) for r in frappe.db.sql(
        f"""SELECT IFNULL(c.customer_group, '') AS channel, COALESCE(SUM(g.debit - g.credit), 0) AS debt
            FROM `tabGL Entry` g JOIN `tabCustomer` c ON c.name = g.party
            WHERE g.is_cancelled = 0 AND g.party_type = 'Customer' AND c.disabled = 0{ch}
            GROUP BY IFNULL(c.customer_group, '')""",
        params, as_dict=True)}

    channels = []
    for r in roster:
        k = r["channel"]
        c, p = cur.get(k) or {}, prev.get(k) or {}
        channels.append({
            "channel": k or "(Chưa phân kênh)", "channel_key": k,
            "customers": cint(r["customers"]), "accounts": accounts.get(k, 0),
            "revenue": flt(c.get("revenue")), "prev_revenue": flt(p.get("revenue")),
            "growth_pct": _growth(flt(c.get("revenue")), flt(p.get("revenue"))),
            "orders": cint(c.get("orders")), "buyers": cint(c.get("buyers")),
            "debt": debt.get(k, 0.0),
        })
    channels.sort(key=lambda x: -x["revenue"])

    # Đơn nháp đang chờ xử lý (khách đặt trên portal chưa được chốt).
    pending = frappe.db.sql(
        f"""SELECT COUNT(*) AS n, COALESCE(SUM(si.grand_total), 0) AS amount
            FROM `tabSales Invoice` si JOIN `tabCustomer` c ON c.name = si.customer
            WHERE si.docstatus = 0{ch}""", params, as_dict=True)[0]

    rev, prev_rev = sum(x["revenue"] for x in channels), sum(x["prev_revenue"] for x in channels)
    totals = {
        "revenue": rev, "prev_revenue": prev_rev, "growth_pct": _growth(rev, prev_rev),
        "orders": sum(x["orders"] for x in channels), "buyers": sum(x["buyers"] for x in channels),
        "customers": sum(x["customers"] for x in channels),
        "accounts": sum(x["accounts"] for x in channels),
        "debt": sum(x["debt"] for x in channels),
        "pending_orders": cint(pending["n"]), "pending_amount": flt(pending["amount"]),
    }

    # Xu hướng theo tháng (tối thiểu 6 tháng để thấy đường).
    t_months = max(months, 6)
    params["t_start"] = get_first_day(add_months(today, -(t_months - 1)))
    by_month = {r["m"]: r for r in frappe.db.sql(
        f"""SELECT DATE_FORMAT(si.posting_date, '%%m/%%Y') AS m,
                   COALESCE(SUM(si.grand_total), 0) AS revenue, COUNT(*) AS cnt
            FROM `tabSales Invoice` si JOIN `tabCustomer` c ON c.name = si.customer
            WHERE si.docstatus = 1 AND si.posting_date BETWEEN %(t_start)s AND %(end)s
              AND IFNULL(si.is_opening, 'No') != 'Yes' AND c.disabled = 0{ch}
            GROUP BY DATE_FORMAT(si.posting_date, '%%m/%%Y')""",
        params, as_dict=True)}
    monthly = []
    for offset in range(t_months - 1, -1, -1):
        key = getdate(add_months(today, -offset)).strftime("%m/%Y")
        r = by_month.get(key)
        monthly.append({"month": key, "revenue": flt(r["revenue"]) if r else 0.0,
                        "count": cint(r["cnt"]) if r else 0})

    top = frappe.db.sql(
        f"""SELECT si.customer, c.customer_name, IFNULL(c.customer_group, '') AS channel,
                   COALESCE(SUM(si.grand_total), 0) AS revenue, COUNT(*) AS orders
            FROM `tabSales Invoice` si JOIN `tabCustomer` c ON c.name = si.customer
            WHERE si.docstatus = 1 AND si.posting_date BETWEEN %(start)s AND %(end)s
              AND IFNULL(si.is_opening, 'No') != 'Yes' AND c.disabled = 0{ch}
            GROUP BY si.customer, c.customer_name, c.customer_group
            ORDER BY revenue DESC LIMIT 10""",
        params, as_dict=True)

    return {
        "months": months, "channel": channel or "", "from_date": str(start), "to_date": str(today),
        "totals": totals, "channels": channels, "monthly": monthly,
        "top_customers": [{"customer": t["customer"], "customer_name": t["customer_name"],
                           "channel": t["channel"], "revenue": flt(t["revenue"]),
                           "orders": cint(t["orders"])} for t in top],
    }


@frappe.whitelist()
def customers(channel: str | None = None, q: str | None = None, months: int = 3,
              sort: str = "revenue", start: int = 0, limit: int = 30) -> dict:
    """Danh sách khách (mọi kênh hoặc 1 kênh) kèm doanh số kỳ, công nợ, đơn gần nhất, số tài khoản.

    Returns: {"rows": [{customer, customer_name, channel, territory, revenue, orders, debt,
                        last_order, accounts}], "total": int, "months": int}
    """
    guard_manager()
    months, period_start, today, _ps, _pe = _period(months)
    start = max(0, cint(start))
    limit = max(1, min(cint(limit) or 30, 200))
    params: dict = {"start": period_start, "end": today, "limit": limit, "offset": start}
    where = "c.disabled = 0" + _channel_cond(channel, params)
    q = (q or "").strip()
    if q:
        where += " AND (c.name LIKE %(q)s OR c.customer_name LIKE %(q)s OR c.tax_id LIKE %(q)s)"
        params["q"] = f"%{q}%"

    total = frappe.db.sql(f"SELECT COUNT(*) FROM `tabCustomer` c WHERE {where}", params)[0][0]
    # Mỗi phép gộp là 1 bảng dẫn xuất theo khách → LEFT JOIN, không N+1.
    rows = frappe.db.sql(
        f"""SELECT c.name AS customer, c.customer_name, IFNULL(c.customer_group, '') AS channel,
                   c.territory,
                   COALESCE(r.revenue, 0) AS revenue, COALESCE(r.orders, 0) AS orders,
                   COALESCE(d.debt, 0) AS debt, lo.last_order, COALESCE(a.accounts, 0) AS accounts
            FROM `tabCustomer` c
            LEFT JOIN (SELECT customer, SUM(grand_total) AS revenue, COUNT(*) AS orders
                         FROM `tabSales Invoice`
                        WHERE docstatus = 1 AND posting_date BETWEEN %(start)s AND %(end)s
                          AND IFNULL(is_opening, 'No') != 'Yes'
                        GROUP BY customer) r ON r.customer = c.name
            LEFT JOIN (SELECT party, SUM(debit - credit) AS debt FROM `tabGL Entry`
                        WHERE is_cancelled = 0 AND party_type = 'Customer'
                        GROUP BY party) d ON d.party = c.name
            LEFT JOIN (SELECT customer, MAX(posting_date) AS last_order FROM `tabSales Invoice`
                        WHERE docstatus = 1 AND IFNULL(is_opening, 'No') != 'Yes'
                        GROUP BY customer) lo ON lo.customer = c.name
            LEFT JOIN (SELECT custom_customer, COUNT(*) AS accounts FROM `tabUser`
                        WHERE IFNULL(custom_customer, '') != ''
                        GROUP BY custom_customer) a ON a.custom_customer = c.name
            WHERE {where}
            ORDER BY {SORTS.get(sort, SORTS['revenue'])}
            LIMIT %(limit)s OFFSET %(offset)s""",
        params, as_dict=True)
    return {
        "months": months, "total": cint(total),
        "rows": [{"customer": r["customer"], "customer_name": r["customer_name"],
                  "channel": r["channel"], "territory": r["territory"],
                  "revenue": flt(r["revenue"]), "orders": cint(r["orders"]), "debt": flt(r["debt"]),
                  "last_order": str(r["last_order"]) if r["last_order"] else None,
                  "accounts": cint(r["accounts"])} for r in rows],
    }


@frappe.whitelist()
def customer_info(customer: str) -> dict:
    """Thông tin 1 khách cho trang chi tiết (số liệu lấy từ các endpoint self-view với
    tham số `customer`)."""
    guard_manager()
    c = frappe.db.get_value(
        "Customer", customer,
        ["name", "customer_name", "customer_group", "territory", "tax_id", "mobile_no",
         "primary_address", "disabled"], as_dict=True)
    if not c:
        frappe.throw(_("Khách hàng không tồn tại: {0}").format(customer or ""))
    try:
        price_list = price_list_of(customer)
    except Exception:
        price_list = None
    return {"customer": c.name, "customer_name": c.customer_name, "channel": c.customer_group or "",
            "territory": c.territory, "tax_id": c.tax_id, "mobile_no": c.mobile_no,
            "address": frappe.utils.strip_html(c.primary_address or "").strip(),
            "disabled": cint(c.disabled), "price_list": price_list}


@frappe.whitelist()
def pending_orders(channel: str | None = None, limit: int = 50) -> list[dict]:
    """Đơn NHÁP đang chờ xử lý của mọi khách (mới nhất trước)."""
    guard_manager()
    params: dict = {"limit": max(1, min(cint(limit) or 50, 200))}
    ch = _channel_cond(channel, params)
    rows = frappe.db.sql(
        f"""SELECT si.name, si.customer, c.customer_name, IFNULL(c.customer_group, '') AS channel,
                   si.posting_date, si.grand_total, si.creation
            FROM `tabSales Invoice` si JOIN `tabCustomer` c ON c.name = si.customer
            WHERE si.docstatus = 0{ch}
            ORDER BY si.creation DESC LIMIT %(limit)s""",
        params, as_dict=True)
    return [{"name": r["name"], "customer": r["customer"], "customer_name": r["customer_name"],
             "channel": r["channel"], "posting_date": str(r["posting_date"]),
             "grand_total": flt(r["grand_total"]), "creation": str(r["creation"])} for r in rows]
