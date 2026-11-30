#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Kiểm luật ẨN / HIỆN sản phẩm theo kênh / khách — không cần bench:

    python3 -B tests/visibility_check.py        # thoát 0 = đạt

Phần 1: thứ tự ưu tiên (cusnext/api/_visibility_core.py — thuần).
Phần 2: API cài đặt (cusnext/api/visibility.py) chạy thật trên bộ giả Frappe: quyền, lưu luật
        tối thiểu, đặt lại, hidden_codes() mà catalog + orders dùng.
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import fakefrappe  # noqa: E402

s = fakefrappe.install(os.path.dirname(HERE))
frappe = sys.modules["frappe"]
from cusnext.api import _visibility_core as core  # noqa: E402
from cusnext.api import visibility  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    print(("PASS " if cond else "FAIL ") + msg)
    fails += 0 if cond else 1


def raises(exc, fn, *a, **k):
    try:
        fn(*a, **k)
    except exc:
        return True
    except Exception as e:  # noqa: BLE001
        print("   (ném sai loại lỗi:", type(e).__name__, e, ")")
    return False


G, C, IG, IT = core.PARTY_GROUP, core.PARTY_CUSTOMER, core.SCOPE_GROUP, core.SCOPE_ITEM


def rule(pt, p, st, sc, visible):
    return {"party_type": pt, "party": p, "scope_type": st, "scope": sc, "visible": visible}


# ══ Phần 1: thứ tự ưu tiên ═══════════════════════════════════════════════
PARENTS = {"Hàng Tết": "Thành phẩm", "Hộp quà": "Hàng Tết", "Thành phẩm": None, "Hàng truyền thống": "Thành phẩm"}
chain = core.group_chain("Hộp quà", PARENTS)
ok(chain == ["Hộp quà", "Hàng Tết", "Thành phẩm"], "chuỗi nhóm: gần trước")
ok(core.group_chain("A", {"A": "B", "B": "A"}) == ["A", "B"], "cây nhóm bị vòng: không lặp vô hạn")


def vis(rules, customer="KH-1", group="MT", item="X", ch=chain):
    return core.effective(rules, customer, group, item, ch)[0]


ok(vis([]) is True, "không luật → HIỆN")
ok(vis([rule(G, "MT", IG, "Hàng Tết", 0)]) is False, "kênh ẩn nhóm cha → sản phẩm nhóm con cũng ẩn")
ok(vis([rule(G, "NPP", IG, "Hàng Tết", 0)]) is True, "luật của kênh KHÁC không ảnh hưởng")
ok(vis([rule(C, "KH-2", IT, "X", 0)]) is True, "luật của khách KHÁC không ảnh hưởng")
ok(vis([rule(G, "MT", IT, "Y", 0)]) is True, "luật của sản phẩm KHÁC không ảnh hưởng")
ok(vis([rule(G, "MT", IG, "Hàng truyền thống", 0)]) is True, "luật của nhóm KHÁC nhánh không ảnh hưởng")
ok(vis([rule(G, "MT", IG, "Hàng Tết", 0), rule(G, "MT", IT, "X", 1)]) is True,
   "cùng kênh: luật SẢN PHẨM (hiện) thắng luật nhóm (ẩn)")
ok(vis([rule(G, "MT", IG, "Hàng Tết", 1), rule(G, "MT", IT, "X", 0)]) is False,
   "cùng kênh: luật SẢN PHẨM (ẩn) thắng luật nhóm (hiện)")
ok(vis([rule(G, "MT", IG, "Thành phẩm", 0), rule(G, "MT", IG, "Hộp quà", 1)]) is True,
   "nhóm GẦN (con, hiện) thắng nhóm cha (ẩn)")
ok(vis([rule(G, "MT", IG, "Hộp quà", 0), rule(G, "MT", IG, "Thành phẩm", 1)]) is False,
   "nhóm GẦN (con, ẩn) thắng nhóm cha (hiện) — không phụ thuộc thứ tự luật")
ok(vis([rule(G, "MT", IT, "X", 0), rule(C, "KH-1", IG, "Hàng Tết", 1)]) is True,
   "luật của KHÁCH (theo nhóm, hiện) thắng luật của kênh (theo sản phẩm, ẩn)")
ok(vis([rule(C, "KH-1", IT, "X", 0), rule(G, "MT", IT, "X", 1)]) is False,
   "luật của KHÁCH (ẩn) thắng luật của kênh (hiện)")
ok(vis([rule(C, "KH-1", IT, "X", 0)], customer=None) is True, "xét ở cấp kênh: bỏ qua luật của khách")
ok(core.effective([rule(G, "MT", IG, "Hàng Tết", 0)], None, "MT", None, ["Hàng Tết", "Thành phẩm"])[0] is False,
   "xét 1 NHÓM sản phẩm (item_code=None): theo luật nhóm")
ok(core.effective([rule(G, "MT", IT, "X", 0)], None, "MT", None, ["Hàng Tết"])[0] is True,
   "xét 1 nhóm: luật theo sản phẩm không làm cả nhóm ẩn")
r_own = rule(G, "MT", IT, "X", 1)
ok(core.effective([rule(G, "MT", IG, "Hàng Tết", 0), r_own], None, "MT", "X", chain, skip=r_own)[0] is False,
   "skip: bỏ luật riêng ra để hỏi trạng thái thừa hưởng")

# ══ Phần 2: API cài đặt ══════════════════════════════════════════════════
DT = visibility.DOCTYPE
s.docs[DT] = {}
s.docs["Item Group"] = {k: {"parent_item_group": v} for k, v in PARENTS.items()}
s.docs["Item"] = {
    "TVV": {"item_name": "Tết Vạn Vị", "item_group": "Hộp quà"},
    "KNPQ": {"item_name": "Khay Phú Quý", "item_group": "Hàng Tết"},
    "LX": {"item_name": "Lá Xanh", "item_group": "Hàng truyền thống"},
}
s.docs["Customer Group"] = {"MT": {}, "NPP": {}}
s.docs["Customer"] = {"KH-MT": {"customer_name": "Siêu thị A", "customer_group": "MT"},
                      "KH-MT2": {"customer_name": "Siêu thị B", "customer_group": "MT"},
                      "KH-NPP": {"customer_name": "NPP C", "customer_group": "NPP"}}
s.docs["User"].update({"ql@x.vn": {"enabled": 1}, "kh@kh.local": {"enabled": 1, "custom_customer": "KH-MT"}})
s.roles = {"ql@x.vn": {"Sales Manager"}}
CODES = ["LX", "KNPQ", "TVV", "KHONG-CO"]
ITEMS = [{"item_code": c, "item_group": s.docs["Item"][c]["item_group"]} for c in ("LX", "KNPQ", "TVV")]


def hidden(customer):
    return visibility.hidden_codes(customer, ITEMS)


def n_rules():
    return len(s.docs[DT])


# quyền
for who in ("Guest", "kh@kh.local"):
    s.session_user = who
    ok(raises(frappe.PermissionError, visibility.get_settings, G, "MT", CODES), f"{who}: get_settings bị chặn")
    ok(raises(frappe.PermissionError, visibility.set_rule, G, "MT", IT, "LX", 0), f"{who}: set_rule bị chặn")
    ok(raises(frappe.PermissionError, visibility.clear_rules, G, "MT"), f"{who}: clear_rules bị chặn")
    ok(raises(frappe.PermissionError, visibility.targets), f"{who}: targets bị chặn")
ok(n_rules() == 0, "người không có quyền không tạo được luật nào")

s.session_user = "ql@x.vn"
ok(hidden("KH-MT") == set(), "chưa cài gì → không ẩn gì")
ok(raises(frappe.ValidationError, visibility.set_rule, "User", "ql@x.vn", IT, "LX", 0), "đối tượng lạ bị chặn")
ok(raises(frappe.ValidationError, visibility.set_rule, G, "KHONG-CO", IT, "LX", 0), "kênh không tồn tại bị chặn")
ok(raises(frappe.ValidationError, visibility.set_rule, G, "MT", IT, "KHONG-CO", 0), "sản phẩm không tồn tại bị chặn")
ok(raises(frappe.ValidationError, visibility.set_rule, G, "MT", "Customer", "KH-MT", 0), "phạm vi lạ bị chặn")

# kênh MT ẩn cả nhóm Hàng Tết
r = visibility.set_rule(G, "MT", IG, "Hàng Tết", 0)
ok(r == {"visible": False, "stored": True} and n_rules() == 1, "ẩn nhóm ở kênh → lưu 1 luật")
ok(hidden("KH-MT") == {"KNPQ", "TVV"} and hidden("KH-MT2") == {"KNPQ", "TVV"}, "mọi khách kênh MT: ẩn cả nhóm (gồm nhóm con)")
ok(hidden("KH-NPP") == set(), "khách kênh NPP không bị ảnh hưởng")
ok(visibility.set_rule(G, "MT", IG, "Hàng Tết", 0)["stored"] is True and n_rules() == 1, "đặt lại cùng giá trị: không sinh luật trùng")
# kênh MT mở riêng 1 sản phẩm trong nhóm đang ẩn
visibility.set_rule(G, "MT", IT, "TVV", 1)
ok(n_rules() == 2 and hidden("KH-MT") == {"KNPQ"}, "mở riêng 1 sản phẩm trong nhóm đang ẩn")
# khách KH-MT2 được mở cả nhóm (đè kênh)
visibility.set_rule(C, "KH-MT2", IG, "Hàng Tết", 1)
ok(hidden("KH-MT2") == set() and hidden("KH-MT") == {"KNPQ"}, "cài cho 1 khách đè cài của kênh, khách khác giữ nguyên")
# khách KH-MT ẩn thêm 1 sản phẩm truyền thống
visibility.set_rule(C, "KH-MT", IT, "LX", 0)
ok(hidden("KH-MT") == {"KNPQ", "LX"}, "khách ẩn riêng 1 sản phẩm")

st = visibility.get_settings(C, "KH-MT", CODES)
by = {i["item_code"]: i for i in st["items"]}
ok([i["item_code"] for i in st["items"]] == ["LX", "KNPQ", "TVV"], "get_settings: giữ thứ tự form, bỏ mã không tồn tại")
ok((by["LX"]["visible"], by["LX"]["source"]) == (False, "own"), "LX: ẩn — cài riêng tại khách")
ok((by["KNPQ"]["visible"], by["KNPQ"]["source"]) == (False, "channel"), "KNPQ: ẩn — theo kênh")
ok((by["TVV"]["visible"], by["TVV"]["source"]) == (True, "channel"), "TVV: hiện — theo luật mở riêng của kênh")
ok(st["channel"] == "MT" and st["party_name"] == "Siêu thị A" and st["own_rules"] == 1, "get_settings: tên, kênh, số luật riêng")
gs = {g["item_group"]: g for g in st["groups"]}
ok(gs["Hàng Tết"]["visible"] is False and gs["Hàng Tết"]["source"] == "channel", "nhóm Hàng Tết: ẩn theo kênh")
ok(gs["Hộp quà"]["visible"] is False, "nhóm con Hộp quà: ẩn theo nhóm cha")
ok(gs["Hàng truyền thống"] == {"item_group": "Hàng truyền thống", "visible": True, "source": "default"}, "nhóm chưa cài: hiện (mặc định)")
st_g = visibility.get_settings(G, "MT", CODES)
by_g = {i["item_code"]: i for i in st_g["items"]}
ok((by_g["KNPQ"]["visible"], by_g["KNPQ"]["source"]) == (False, "group"), "ở cấp kênh — KNPQ: ẩn theo nhóm sản phẩm")
ok((by_g["TVV"]["visible"], by_g["TVV"]["source"]) == (True, "own"), "ở cấp kênh — TVV: hiện, cài riêng")
ok(by_g["LX"]["visible"] is True and st_g["channel"] is None, "ở cấp kênh — không thấy luật của khách")

# luật tối thiểu: đặt về đúng trạng thái thừa hưởng → xoá luật riêng
n = n_rules()
r = visibility.set_rule(C, "KH-MT", IT, "LX", 1)
ok(r == {"visible": True, "stored": False} and n_rules() == n - 1 and hidden("KH-MT") == {"KNPQ"},
   "bật lại = trạng thái thừa hưởng → XOÁ luật riêng (không để luật thừa)")
r = visibility.set_rule(C, "KH-MT", IT, "KNPQ", 0)
ok(r["stored"] is False and n_rules() == n - 1, "đặt ẩn khi kênh đã ẩn → không lưu luật thừa")
visibility.set_rule(C, "KH-MT", IT, "KNPQ", 1)
ok(hidden("KH-MT") == set() and n_rules() == n, "khách mở riêng sản phẩm kênh đang ẩn → lưu luật")
visibility.set_rule(G, "MT", IG, "Hàng Tết", 1)        # kênh bỏ ẩn nhóm
ok(hidden("KH-MT2") == set() and hidden("KH-MT") == set(), "kênh bỏ ẩn nhóm → mọi khách thấy lại")

t = visibility.targets()
ok([(x["party_type"], x["party"]) for x in t][0] == (G, "MT") and all({"hidden", "shown", "party_name"} <= set(x) for x in t),
   "targets: kênh trước, có số ẩn / mở")
visibility.set_rule(C, "KH-MT", IT, "LX", 0)
d = visibility.clear_rules(C, "KH-MT")
ok(d["deleted"] == 2 and hidden("KH-MT") == set(), "clear_rules: xoá hết luật riêng của khách")
ok(all(r["party"] != "KH-MT" for r in s.docs[DT].values()) and n_rules() >= 1, "clear_rules không đụng luật của đối tượng khác")

# site chưa migrate (chưa có bảng) → không nổ
saved = s.docs.pop(DT)
ok(hidden("KH-MT") == set() and visibility.targets() == [], "chưa migrate: coi như không có luật")
ok(raises(frappe.ValidationError, visibility.set_rule, G, "MT", IT, "LX", 0), "chưa migrate: set_rule báo chạy migrate")
s.docs[DT] = saved

print(f"\n{fails} FAIL" if fails else "\nALL PASS")
sys.exit(1 if fails else 0)
