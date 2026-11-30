# -*- coding: utf-8 -*-
"""ẨN / HIỆN sản phẩm, nhóm sản phẩm trên trang đặt hàng — theo nhóm khách hàng (kênh) hoặc
theo từng khách hàng.

- Luật lưu ở DocType `Cus Product Visibility`; thứ tự ưu tiên ở `_visibility_core.py` (thuần).
- `hidden_codes()` được catalog (lọc danh mục) VÀ orders (chặn đặt) cùng dùng → ẩn trên màn hình
  cũng là chặn ở server, không đặt lách qua API được.
- Method cài đặt: `guard_manager()` ở dòng đầu.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import cint

from . import _visibility_core as core
from ._utils import guard_manager

DOCTYPE = "Cus Product Visibility"
PARTY_TYPES = (core.PARTY_GROUP, core.PARTY_CUSTOMER)
SCOPE_TYPES = (core.SCOPE_GROUP, core.SCOPE_ITEM)


# ─── đọc luật ────────────────────────────────────────────────────────────
def _rules(customer: str | None, customer_group: str | None) -> list[dict]:
    """Mọi luật của 1 khách và/hoặc kênh của khách. Site chưa migrate (chưa có bảng) → không luật."""
    if not frappe.db.table_exists(DOCTYPE):
        return []
    out: list = []
    for party_type, party in ((core.PARTY_CUSTOMER, customer), (core.PARTY_GROUP, customer_group)):
        if party:
            out += frappe.get_all(
                DOCTYPE, filters={"party_type": party_type, "party": party},
                fields=["name", "party_type", "party", "scope_type", "scope", "visible"])
    return out


def _group_parents() -> dict:
    """Item Group → nhóm cha (cây nhóm hàng nhỏ → đọc cả bảng 1 lần)."""
    return {g["name"]: g["parent_item_group"] for g in frappe.get_all(
        "Item Group", fields=["name", "parent_item_group"])}


def hidden_codes(customer: str, items) -> set:
    """Tập mã sản phẩm bị ẨN với `customer`. items: [{item_code|name, item_group}]."""
    group = frappe.db.get_value("Customer", customer, "customer_group")
    rules = _rules(customer, group)
    if not rules:
        return set()
    parents = _group_parents()
    hidden = set()
    for it in items:
        code = it.get("item_code") or it.get("name")
        visible, _rule = core.effective(rules, customer, group, code,
                                        core.group_chain(it.get("item_group"), parents))
        if not visible:
            hidden.add(code)
    return hidden


# ─── quản trị cài đặt ────────────────────────────────────────────────────
def _target(party_type: str, party: str) -> tuple:
    """Kiểm đối tượng cài đặt → (customer, customer_group) dùng để tính hiệu lực."""
    if party_type not in PARTY_TYPES or not party or not frappe.db.exists(party_type, party):
        frappe.throw(_("Đối tượng cài đặt không hợp lệ: {0}").format(party or ""))
    if party_type == core.PARTY_CUSTOMER:
        return party, frappe.db.get_value("Customer", party, "customer_group")
    return None, party


def _source(rule, party_type: str, party: str, scope_type: str, scope: str) -> str:
    """Trạng thái của 1 dòng đến từ đâu: default | own | channel | group."""
    if not rule:
        return "default"
    if (rule["party_type"], rule["party"]) != (party_type, party):
        return "channel"            # đang cài cho khách, luật đến từ kênh của khách
    if (rule["scope_type"], rule["scope"]) != (scope_type, scope):
        return "group"              # luật của nhóm sản phẩm (cha) phủ xuống
    return "own"


@frappe.whitelist()
def get_settings(party_type: str, party: str, codes) -> dict:
    """Bảng ẩn/hiện của 1 kênh hoặc 1 khách cho danh sách mã `codes` (các mã trên form đặt hàng).

    Returns: {
      "party_type", "party", "party_name", "channel",   # channel = kênh của khách (khi cài cho khách)
      "own_rules": int,
      "items":  [{item_code, item_name, item_group, visible, source}],
      "groups": [{item_group, visible, source}]         # các nhóm sản phẩm của những mã trên
    }   source: "default" (chưa cài) | "own" (cài tại đây) | "channel" (theo kênh) | "group" (theo nhóm SP)
    """
    guard_manager()
    customer, group = _target(party_type, party)
    codes = _parse_codes(codes)
    rules = _rules(customer, group)
    parents = _group_parents()
    rows = frappe.get_all("Item", filters={"name": ["in", codes]},
                          fields=["name", "item_name", "item_group"]) if codes else []
    by_code = {r["name"]: r for r in rows}

    items, group_names = [], []
    for code in codes:                       # giữ thứ tự form đặt hàng
        it = by_code.get(code)
        if not it:
            continue
        chain = core.group_chain(it["item_group"], parents)
        visible, rule = core.effective(rules, customer, group, code, chain)
        items.append({"item_code": code, "item_name": it["item_name"] or code,
                      "item_group": it["item_group"], "visible": visible,
                      "source": _source(rule, party_type, party, core.SCOPE_ITEM, code)})
        if it["item_group"] and it["item_group"] not in group_names:
            group_names.append(it["item_group"])
    groups = []
    for g in group_names:
        visible, rule = core.effective(rules, customer, group, None, core.group_chain(g, parents))
        groups.append({"item_group": g, "visible": visible,
                       "source": _source(rule, party_type, party, core.SCOPE_GROUP, g)})

    name_field = "customer_name" if party_type == core.PARTY_CUSTOMER else "name"
    return {
        "party_type": party_type, "party": party,
        "party_name": frappe.db.get_value(party_type, party, name_field) or party,
        "channel": group if party_type == core.PARTY_CUSTOMER else None,
        "own_rules": sum(1 for r in rules if (r["party_type"], r["party"]) == (party_type, party)),
        "items": items, "groups": groups,
    }


def _parse_codes(codes) -> list[str]:
    if isinstance(codes, str):
        codes = frappe.parse_json(codes)
    out = []
    for c in codes or []:
        c = str(c or "").strip()
        if c and c not in out:
            out.append(c)
    if len(out) > 500:
        frappe.throw(_("Quá nhiều mã sản phẩm."))
    return out


@frappe.whitelist(methods=["POST"])
def set_rule(party_type: str, party: str, scope_type: str, scope: str, visible) -> dict:
    """Đặt 1 dòng (sản phẩm / nhóm sản phẩm) thành HIỆN hoặc ẨN cho 1 kênh / 1 khách.

    Chỉ lưu luật khi nó KHÁC trạng thái đang được thừa hưởng (từ kênh / nhóm sản phẩm / mặc định);
    trùng thì xoá luật riêng → bảng luật luôn gọn, dòng tự theo cấp trên khi cấp trên đổi.
    Returns: {"visible": bool, "stored": bool}
    """
    guard_manager()
    if not frappe.db.table_exists(DOCTYPE):
        frappe.throw(_("Chưa có bảng cài đặt hiển thị — hãy chạy bench migrate."))
    customer, group = _target(party_type, party)
    if scope_type not in SCOPE_TYPES or not scope or not frappe.db.exists(scope_type, scope):
        frappe.throw(_("Sản phẩm / nhóm sản phẩm không hợp lệ: {0}").format(scope or ""))
    visible = bool(cint(visible))

    rules = _rules(customer, group)
    own = core.own_rule(rules, party_type, party, scope_type, scope)
    parents = _group_parents()
    if scope_type == core.SCOPE_ITEM:
        item_code, chain = scope, core.group_chain(frappe.db.get_value("Item", scope, "item_group"), parents)
    else:
        item_code, chain = None, core.group_chain(scope, parents)
    inherited, _rule = core.effective(rules, customer, group, item_code, chain, skip=own)

    if visible == inherited:
        if own:
            frappe.delete_doc(DOCTYPE, own["name"], ignore_permissions=True)
        return {"visible": visible, "stored": False}
    if own:
        frappe.db.set_value(DOCTYPE, own["name"], "visible", 1 if visible else 0)
    else:
        doc = frappe.new_doc(DOCTYPE)
        doc.party_type, doc.party = party_type, party
        doc.scope_type, doc.scope = scope_type, scope
        doc.visible = 1 if visible else 0
        doc.insert(ignore_permissions=True)
    return {"visible": visible, "stored": True}


@frappe.whitelist(methods=["POST"])
def clear_rules(party_type: str, party: str) -> dict:
    """Xoá mọi cài đặt riêng của 1 kênh / 1 khách (về theo cấp trên / mặc định hiện)."""
    guard_manager()
    _target(party_type, party)
    if not frappe.db.table_exists(DOCTYPE):
        return {"deleted": 0}
    names = frappe.get_all(DOCTYPE, filters={"party_type": party_type, "party": party}, pluck="name")
    for name in names:
        frappe.delete_doc(DOCTYPE, name, ignore_permissions=True)
    return {"deleted": len(names)}


@frappe.whitelist()
def targets() -> list[dict]:
    """Các kênh / khách ĐANG có cài đặt riêng (để quản lý biết đã chỉnh ở đâu).

    Returns: [{party_type, party, party_name, hidden: int, shown: int}]
    """
    guard_manager()
    if not frappe.db.table_exists(DOCTYPE):
        return []
    agg: dict = {}
    for r in frappe.get_all(DOCTYPE, fields=["party_type", "party", "visible"]):
        t = agg.setdefault((r["party_type"], r["party"]), {"hidden": 0, "shown": 0})
        t["shown" if r["visible"] else "hidden"] += 1
    customers = [p for (pt, p) in agg if pt == core.PARTY_CUSTOMER]
    names = {c["name"]: c["customer_name"] for c in frappe.get_all(
        "Customer", filters={"name": ["in", customers]}, fields=["name", "customer_name"])} if customers else {}
    out = [{"party_type": pt, "party": p, "party_name": names.get(p, p), **t} for (pt, p), t in agg.items()]
    out.sort(key=lambda x: (x["party_type"] != core.PARTY_GROUP, x["party_name"]))
    return out
