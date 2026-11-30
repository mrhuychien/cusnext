# -*- coding: utf-8 -*-
"""Luật ẨN / HIỆN sản phẩm — phần THUẦN (không import frappe) để kiểm được không cần bench.

Một luật = {party_type, party, scope_type, scope, visible}:
  party_type: "Customer Group" (kênh) | "Customer"
  scope_type: "Item Group" (nhóm sản phẩm, tính cả nhóm con) | "Item"
Không luật nào khớp → HIỆN.

Nhiều luật cùng khớp → luật CỤ THỂ nhất thắng, xét lần lượt:
  1. Luật của KHÁCH thắng luật của kênh   (cài riêng cho khách luôn đè cài chung của kênh)
  2. Luật theo SẢN PHẨM thắng luật theo nhóm sản phẩm
  3. Nhóm sản phẩm GẦN hơn (nhóm con) thắng nhóm cha
"""

from __future__ import annotations

PARTY_CUSTOMER = "Customer"
PARTY_GROUP = "Customer Group"
SCOPE_ITEM = "Item"
SCOPE_GROUP = "Item Group"


def group_chain(group: str | None, parent_of: dict) -> list:
    """[nhóm, nhóm cha, nhóm ông, …] — gần trước. `parent_of`: nhóm → nhóm cha."""
    chain, seen = [], set()
    while group and group not in seen:      # `seen` chống vòng lặp nếu cây hỏng
        chain.append(group)
        seen.add(group)
        group = parent_of.get(group)
    return chain


def effective(rules, customer, customer_group, item_code, chain, skip=None) -> tuple:
    """Trạng thái hiệu lực của 1 sản phẩm (hoặc 1 nhóm sản phẩm khi item_code=None).

    Args:
        rules: iterable luật (dict).
        customer / customer_group: đối tượng đang xét (customer=None khi xét ở cấp kênh).
        item_code: mã sản phẩm, hoặc None khi xét 1 nhóm sản phẩm.
        chain: group_chain() của nhóm sản phẩm.
        skip: luật bỏ qua (dùng để hỏi "nếu KHÔNG có luật này thì sao?").
    Returns: (visible: bool, rule: dict | None) — rule = luật quyết định (None = mặc định hiện).
    """
    best, best_key = None, None
    for r in rules:
        if skip is not None and r is skip:
            continue
        if r["party_type"] == PARTY_CUSTOMER:
            if not customer or r["party"] != customer:
                continue
            party_rank = 2
        elif r["party_type"] == PARTY_GROUP:
            if not customer_group or r["party"] != customer_group:
                continue
            party_rank = 1
        else:
            continue
        if r["scope_type"] == SCOPE_ITEM:
            if not item_code or r["scope"] != item_code:
                continue
            scope_key = (2, 0)
        elif r["scope_type"] == SCOPE_GROUP:
            if r["scope"] not in chain:
                continue
            scope_key = (1, -chain.index(r["scope"]))
        else:
            continue
        key = (party_rank, *scope_key)
        if best_key is None or key > best_key:
            best, best_key = r, key
    return (bool(best["visible"]) if best else True), best


def own_rule(rules, party_type, party, scope_type, scope):
    """Luật đặt ĐÚNG tại (đối tượng, phạm vi) này, hoặc None."""
    for r in rules:
        if (r["party_type"], r["party"], r["scope_type"], r["scope"]) == (party_type, party, scope_type, scope):
            return r
    return None
