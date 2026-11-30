# -*- coding: utf-8 -*-
"""Công nợ phải thu của khách (port phần lõi từ npp, bỏ chính sách riêng kênh NPP).

Nguồn chuẩn của "công nợ hiện tại" = số dư GL (debit − credit) theo party — GIỮ cả hoá đơn
opening (nợ thật). Tuổi nợ: phân bổ số dư GL vào các HĐ MỚI NHẤT còn outstanding (khoản
thu chưa đối trừ coi như đã trả HĐ cũ) — tránh cộng dồn outstanding của HĐ cũ đã được bù.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import add_days, cint, date_diff, flt, getdate

from ._utils import require_customer

_AGING_EMPTY = {"current": 0.0, "d1_30": 0.0, "d31_60": 0.0, "d61_90": 0.0, "over_90": 0.0}


def gl_balance(customer: str) -> float:
    """Số dư công nợ phải thu của 1 khách từ GL."""
    return flt(frappe.db.sql(
        "SELECT COALESCE(SUM(debit-credit),0) FROM `tabGL Entry` "
        "WHERE is_cancelled=0 AND party_type='Customer' AND party=%s",
        (customer,))[0][0] or 0)


def gl_balances(customers) -> dict:
    """Số dư công nợ GL theo TỪNG khách (1 query). customers: list/tuple mã KH."""
    customers = tuple(customers or ())
    if not customers:
        return {}
    return {r["k"]: flt(r["v"]) for r in frappe.db.sql(
        "SELECT party AS k, COALESCE(SUM(debit-credit),0) AS v FROM `tabGL Entry` "
        "WHERE is_cancelled=0 AND party_type='Customer' AND party IN %s GROUP BY party",
        (customers,), as_dict=True)}


def debt_breakdown(balance, invoices, today=None) -> dict:
    """Phân bổ `balance` (số dư GL) vào HĐ mới nhất rồi chia rổ tuổi nợ.

    invoices: [{name, posting_date, due_date, outstanding_amount}] (thứ tự bất kỳ).
    Returns: {overdue, in_term, buckets{current,d1_30,d31_60,d61_90,over_90}, invoices[...]}
    """
    today = today or getdate()
    balance = flt(balance)
    buckets = dict(_AGING_EMPTY)
    allocated = []
    remaining = balance
    for inv in sorted(invoices, key=lambda x: getdate(x["posting_date"]), reverse=True):
        if remaining <= 0:
            break
        out = flt(inv.get("outstanding_amount"))
        if out <= 0:
            continue
        alloc = min(out, remaining)
        remaining -= alloc
        due = getdate(inv["due_date"]) if inv.get("due_date") else add_days(getdate(inv["posting_date"]), 30)
        age = date_diff(today, due)
        allocated.append({"name": inv.get("name"), "posting_date": str(getdate(inv["posting_date"])),
                          "due_date": str(due), "amount": alloc, "days_overdue": max(0, age)})
        key = ("current" if age <= 0 else "d1_30" if age <= 30 else "d31_60" if age <= 60
               else "d61_90" if age <= 90 else "over_90")
        buckets[key] += alloc
    in_term = buckets["current"]
    return {"overdue": max(0.0, balance - in_term), "in_term": in_term,
            "buckets": buckets, "invoices": allocated}


@frappe.whitelist()
def summary(customer: str | None = None) -> dict:
    """Tổng quan công nợ của khách: số dư, trong hạn / quá hạn, rổ tuổi nợ, HĐ còn nợ.

    Returns: {balance, in_term, overdue, buckets, invoices: [{name, posting_date, due_date,
              amount, days_overdue}]}
    """
    customer = require_customer(customer)
    balance = gl_balance(customer)
    invoices = frappe.db.sql(
        """SELECT name, posting_date, due_date, outstanding_amount
           FROM `tabSales Invoice`
           WHERE customer=%s AND docstatus=1 AND outstanding_amount > 0""",
        (customer,), as_dict=True)
    bd = debt_breakdown(balance, invoices)
    return {"balance": balance, **bd}


@frappe.whitelist()
def ledger(customer: str | None = None, start: int = 0, limit: int = 30) -> dict:
    """Sổ công nợ (GL) của khách, MỚI NHẤT trước, kèm số dư luỹ kế sau từng bút toán.

    Returns: {"rows": [{posting_date, voucher_type, voucher_no, debit, credit, balance,
                        remarks}], "total": int, "balance": float}
    """
    customer = require_customer(customer)
    start = max(0, cint(start))
    limit = max(1, min(cint(limit) or 30, 200))
    # Gộp theo chứng từ (1 chứng từ có thể nhiều dòng GL cùng party).
    rows = frappe.db.sql(
        """SELECT posting_date, voucher_type, voucher_no,
                  SUM(debit) AS debit, SUM(credit) AS credit,
                  MIN(creation) AS created, MAX(remarks) AS remarks
           FROM `tabGL Entry`
           WHERE is_cancelled=0 AND party_type='Customer' AND party=%s
           GROUP BY posting_date, voucher_type, voucher_no
           ORDER BY posting_date ASC, created ASC""",
        (customer,), as_dict=True)
    running = 0.0
    for r in rows:
        running += flt(r["debit"]) - flt(r["credit"])
        r["balance"] = running
    page = list(reversed(rows))[start:start + limit]
    return {
        "rows": [{"posting_date": str(getdate(r["posting_date"])), "voucher_type": r["voucher_type"],
                  "voucher_no": r["voucher_no"], "debit": flt(r["debit"]), "credit": flt(r["credit"]),
                  "balance": flt(r["balance"]), "remarks": (r.get("remarks") or "")[:200]} for r in page],
        "total": len(rows), "balance": running,
    }


@frappe.whitelist()
def voucher_detail(voucher_type: str, voucher_no: str, customer: str | None = None) -> dict:
    """Chi tiết 1 chứng từ trong sổ công nợ. Bảo mật: khách phải là `party` của chứng từ."""
    customer = require_customer(customer)
    owns = frappe.db.exists("GL Entry", {
        "voucher_type": voucher_type, "voucher_no": voucher_no,
        "party_type": "Customer", "party": customer, "is_cancelled": 0})
    if not owns:
        frappe.throw(_("Không có quyền xem chứng từ này."), frappe.PermissionError)

    if voucher_type == "Sales Invoice":
        si = frappe.db.get_value(
            "Sales Invoice", voucher_no,
            ["name", "posting_date", "due_date", "status", "net_total", "grand_total",
             "outstanding_amount"], as_dict=True) or {}
        for k in ("posting_date", "due_date"):
            if si.get(k):
                si[k] = str(getdate(si[k]))
        items = frappe.get_all(
            "Sales Invoice Item", filters={"parent": voucher_no, "parenttype": "Sales Invoice"},
            fields=["item_code", "item_name", "qty", "uom", "rate", "amount"], order_by="idx asc")
        return {"voucher_type": voucher_type, "invoice": si, "items": items}

    if voucher_type == "Payment Entry":
        pe = frappe.db.get_value(
            "Payment Entry", voucher_no,
            ["name", "posting_date", "paid_amount", "reference_no", "mode_of_payment"], as_dict=True) or {}
        if pe.get("posting_date"):
            pe["posting_date"] = str(getdate(pe["posting_date"]))
        refs = frappe.get_all(
            "Payment Entry Reference", filters={"parent": voucher_no},
            fields=["reference_doctype", "reference_name", "allocated_amount"], order_by="idx asc")
        return {"voucher_type": voucher_type, "payment": pe, "references": refs}

    return {"voucher_type": voucher_type, "voucher_no": voucher_no}
