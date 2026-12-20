#!/usr/bin/env python3
"""Thử API THẬT của cusnext / npp qua HTTP trên bench (Frappe + ERPNext v16 + MariaDB thật).
    python3 real_check.py [http://127.0.0.1:8000]
In từng bước; lỗi server in kèm thông điệp + traceback rút gọn."""
import json
import sys

import requests

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
fails = 0
CODES = ["BXSD", "BXRM", "LX", "H15", "KNPQ", "TVV"]


def ok(cond, msg):
    global fails
    print(("PASS " if cond else "FAIL ") + msg)
    fails += 0 if cond else 1


class Client:
    def __init__(self, name):
        self.s = requests.Session()
        self.s.trust_env = False          # không đi qua proxy cho 127.0.0.1
        self.name = name

    def login(self, usr, pwd):
        r = self.s.post(BASE + "/api/method/login", data={"usr": usr, "pwd": pwd})
        assert r.status_code == 200, (r.status_code, r.text[:300])
        return self

    def call(self, method, _http="POST", **args):
        """→ (status, message | lỗi). Gửi như frappe.call của website (form-encoded, giá trị chuỗi)."""
        data = {k: (v if isinstance(v, str) else json.dumps(v)) for k, v in args.items() if v is not None}
        headers = {"Accept": "application/json"}
        csrf = getattr(self, "csrf", None)
        if csrf:
            headers["X-Frappe-CSRF-Token"] = csrf
        if _http == "GET":
            r = self.s.get(f"{BASE}/api/method/{method}", params=data, headers=headers)
        else:
            r = self.s.post(f"{BASE}/api/method/{method}", data=data, headers=headers)
        try:
            j = r.json()
        except Exception:
            return r.status_code, r.text[:400]
        if r.status_code == 200:
            return 200, j.get("message")
        msg = ""
        try:
            msg = "; ".join(json.loads(m).get("message", "") for m in json.loads(j.get("_server_messages", "[]")))
        except Exception:
            pass
        exc = j.get("exception") or ""
        tb = ""
        if j.get("exc"):
            try:
                tb = json.loads(j["exc"])[0][-900:]
            except Exception:
                tb = str(j["exc"])[-900:]
        return r.status_code, {"msg": msg, "exception": exc, "tb": tb}

    def must(self, method, **args):
        st, m = self.call(method, **args)
        if st != 200:
            print(f"   ✗ {self.name} {method} → {st}: {m.get('msg') or m.get('exception') if isinstance(m, dict) else m}")
            if isinstance(m, dict) and m.get("tb"):
                print("     " + m["tb"].replace("\n", "\n     "))
        return st, m


def main():
    admin = Client("ql").login("ql@example.com", "Ql@123456xyz")
    A = "cusnext.api."

    print("── quản trị: đọc ──")
    st, channels = admin.must(A + "accounts.channels", _http="GET")
    ok(st == 200 and {"MT", "NPP"} <= {c["name"] for c in (channels or [])}, f"channels: {channels if st == 200 else st}")
    st, found = admin.must(A + "accounts.search_customers", q="Siêu thị")
    ok(st == 200 and len(found or []) == 2, f"search_customers: {[c['customer_name'] for c in found] if st == 200 else st}")
    cust = {c["customer_name"]: c["customer"] for c in (found or [])}
    st, npps = admin.must(A + "accounts.search_customers", q="NPP")
    cust.update({c["customer_name"]: c["customer"] for c in (npps or [])})
    KA, KB, KN = cust.get("Siêu thị A"), cust.get("Siêu thị B"), cust.get("NPP Hải Dương")
    for m, kw in (("manager.overview", {"months": 3}), ("manager.overview", {"months": 3, "channel": "MT"}),
                  ("manager.customers", {"months": 3}), ("manager.customers", {"channel": "MT", "q": "Siêu", "sort": "debt"}),
                  ("manager.customer_info", {"customer": KA}), ("manager.pending_orders", {}),
                  ("accounts.list_accounts", {}), ("accounts.list_accounts", {"q": "x", "channel": "MT"}),
                  ("accounts.territories", {})):
        st, r = admin.must(A + m, **kw)
        ok(st == 200, f"{m} {kw or ''}")

    print("── quản trị: tài khoản + đăng nhập link ──")
    st, acc = admin.must(A + "accounts.create_account", customer=KA, full_name="Chị Lan", phone="0912 345 678")
    ok(st == 200 and "#k=" in (acc or {}).get("login_url", ""), f"create_account: {acc if st == 200 else st}")
    kh = Client("khách A")
    key = acc["login_url"].split("#k=")[1] if st == 200 else ""
    st, info = kh.must(A + "auth.session_info", _http="GET")
    ok(st == 200 and info["user"] == "Guest", "session_info (Guest)")
    st, r = kh.must(A + "auth.login_with_key", key=key)
    ok(st == 200 and r["user"] == acc["user"], f"login_with_key: {r}")
    st, info = kh.must(A + "auth.session_info", _http="GET")
    ok(st == 200 and info["user"] == acc["user"] and info["csrf_token"], "sau đăng nhập: phiên là tài khoản khách + có CSRF token")
    kh.csrf = info["csrf_token"] if st == 200 else None
    page = kh.s.get(BASE + "/cus")
    ok(page.status_code == 200 and "CUS_CONTEXT" in page.text and "shell.js" in page.text, f"/cus render cho khách: {page.status_code}")
    g = Client("guest").s.get(BASE + "/cus", allow_redirects=False)
    ok(g.status_code in (301, 302) and g.headers.get("Location", "").endswith("/cus-login"), f"/cus Guest → {g.status_code} {g.headers.get('Location')}")
    lp = Client("guest").s.get(BASE + "/cus-login")
    ok(lp.status_code == 200 and "cus_login_key" in lp.text and "<nav" not in lp.text, f"/cus-login là trang đứng riêng: {lp.status_code}")

    print("── khách: danh mục + đặt hàng ──")
    st, cat = kh.must(A + "catalog.items", codes=CODES)
    ok(st == 200 and [i["item_code"] for i in cat["items"]] and cat["price_list"] == "MT", f"catalog.items: {cat if st != 200 else [(i['item_code'], i['order_uom'], i['per_case'], i['case_rate'], i['case_volume']) for i in cat['items']]}")
    if st == 200:
        by = {i["item_code"]: i for i in cat["items"]}
        ok(set(by) == {"BXSD", "LX", "H15", "KNPQ", "TVV"}, "đủ 5 mã, bỏ mã không tồn tại")
        ok(by["BXSD"]["order_uom"] == "Thùng" and by["BXSD"]["per_case"] == 24 and by["BXSD"]["case_rate"] == 24 * 12000, f"BXSD: thùng 24 hộp × 12.000 (bảng giá MT) = {by['BXSD']['case_rate']}")
        ok(by["H15"]["order_uom"] == "Hộp" and by["H15"]["per_case"] == 1, "H15 không khai Thùng → đặt theo Hộp")
    st, o = kh.must(A + "orders.create_order", items=[{"item_code": "BXSD", "qty": 2, "uom": "Thùng"}, {"item_code": "TVV", "qty": 1, "uom": "Thùng"}], note="Giao sớm")
    ok(st == 200 and o.get("name"), f"create_order: {o}")
    order = o["name"] if st == 200 else None
    if order:
        st, d = kh.must(A + "orders.get_order", name=order)
        ok(st == 200 and d["docstatus"] == 0 and len(d["items"]) == 2 and d["note"] == "Giao sớm", f"get_order: tổng {d.get('grand_total') if st == 200 else st}")
        if st == 200:
            ok(d["grand_total"] == 2 * 24 * 12000 + 12 * 132000, f"giá ERPNext áp = giá niêm yết form: {d['grand_total']}")
        st, lst = kh.must(A + "orders.list_orders")
        ok(st == 200 and [r["name"] for r in lst["rows"]] == [order], "list_orders")
        st, lst = kh.must(A + "orders.list_orders", status="Draft", from_date="2020-01-01", to_date="2030-01-01")
        ok(st == 200 and len(lst["rows"]) == 1, "list_orders có lọc")
        st, u = kh.must(A + "orders.update_order", invoice=order, items=[{"item_code": "LX", "qty": 3, "uom": "Thùng"}], note="")
        ok(st == 200, "update_order")
    for m, kw in (("dashboard.summary", {}), ("outstanding.summary", {}), ("outstanding.ledger", {}), ("analytics.summary", {"months": 12})):
        st, r = kh.must(A + m, **kw)
        ok(st == 200, m)
    st, r = kh.call(A + "manager.overview")
    ok(st == 403, f"khách gọi manager.overview → {st}")
    st, r = kh.call(A + "dashboard.summary", customer=KN)
    ok(st == 200, "khách truyền customer khác → vẫn chạy (bị bỏ qua)")

    print("── ẨN / HIỆN ──")
    V = A + "visibility."
    st, t = admin.must(V + "targets", _http="GET")
    ok(st == 200 and t == [], f"targets ban đầu: {t}")
    st, s0 = admin.must(V + "get_settings", party_type="Customer Group", party="MT", codes=CODES)
    ok(st == 200 and all(i["visible"] for i in s0["items"]) and len(s0["items"]) == 5, f"get_settings kênh MT: {len(s0['items']) if st == 200 else st} mã, hiện hết")
    st, r = admin.must(V + "set_rule", party_type="Customer Group", party="MT", scope_type="Item Group", scope="Hàng Tết", visible=0)
    ok(st == 200 and r == {"visible": False, "stored": True}, f"set_rule ẩn nhóm Hàng Tết ở kênh MT: {r}")
    st, s1 = admin.must(V + "get_settings", party_type="Customer Group", party="MT", codes=CODES)
    if st == 200:
        by = {i["item_code"]: i for i in s1["items"]}
        ok(not by["KNPQ"]["visible"] and not by["TVV"]["visible"] and by["LX"]["visible"], "sau khi ẩn nhóm: KNPQ, TVV ẩn; LX hiện")
        ok(by["KNPQ"]["source"] == "group" and s1["own_rules"] == 1, f"nguồn = theo nhóm sản phẩm; own_rules = {s1['own_rules']}")
    st, cat = kh.must(A + "catalog.items", codes=CODES)
    ok(st == 200 and {i["item_code"] for i in cat["items"]} == {"BXSD", "LX", "H15"}, f"form của khách kênh MT sau khi ẩn nhóm Tết: {[i['item_code'] for i in cat['items']] if st == 200 else st}")
    st, r = kh.call(A + "orders.create_order", items=[{"item_code": "TVV", "qty": 1, "uom": "Thùng"}])
    ok(st != 200 and "không áp dụng" in (r.get("msg") or ""), f"khách đặt mã bị ẩn qua API → {st} {r.get('msg') if isinstance(r, dict) else r}")
    st, r = admin.must(V + "set_rule", party_type="Customer Group", party="MT", scope_type="Item", scope="TVV", visible=1)
    st, cat = kh.must(A + "catalog.items", codes=CODES)
    ok(st == 200 and {i["item_code"] for i in cat["items"]} == {"BXSD", "LX", "H15", "TVV"}, "kênh mở riêng TVV → khách thấy TVV")
    st, r = admin.must(V + "set_rule", party_type="Customer", party=KA, scope_type="Item", scope="LX", visible=0)
    st, r = admin.must(V + "set_rule", party_type="Customer", party=KA, scope_type="Item", scope="KNPQ", visible=1)
    st, cat = kh.must(A + "catalog.items", codes=CODES)
    ok(st == 200 and {i["item_code"] for i in cat["items"]} == {"BXSD", "H15", "TVV", "KNPQ"}, f"cài riêng cho khách A (ẩn LX, mở KNPQ): {[i['item_code'] for i in cat['items']] if st == 200 else st}")
    st, sA = admin.must(V + "get_settings", party_type="Customer", party=KA, codes=CODES)
    if st == 200:
        by = {i["item_code"]: i for i in sA["items"]}
        ok((by["LX"]["source"], by["KNPQ"]["source"], by["TVV"]["source"]) == ("own", "own", "channel") and sA["channel"] == "MT" and sA["party_name"] == "Siêu thị A", f"nguồn ở cấp khách: {[(c, by[c]['visible'], by[c]['source']) for c in by]}")
    st, catB = admin.must(A + "catalog.items", codes=CODES, customer=KB)
    ok(st == 200 and {i["item_code"] for i in catB["items"]} == {"BXSD", "LX", "H15", "TVV"}, "khách B cùng kênh: theo kênh, không dính cài riêng của A")
    st, catN = admin.must(A + "catalog.items", codes=CODES, customer=KN)
    ok(st == 200 and len(catN["items"]) == 5 and catN["price_list"] == "TỈNH", "khách kênh NPP: thấy đủ, bảng giá TỈNH")
    st, t = admin.must(V + "targets", _http="GET")
    ok(st == 200 and [(x["party_type"], x["party"]) for x in t] == [("Customer Group", "MT"), ("Customer", KA)], f"targets: {t}")
    st, r = admin.must(V + "set_rule", party_type="Customer", party=KA, scope_type="Item", scope="LX", visible=1)
    ok(st == 200 and r == {"visible": True, "stored": False}, f"bật lại LX = thừa hưởng → xoá luật riêng: {r}")
    st, r = admin.must(V + "clear_rules", party_type="Customer", party=KA)
    ok(st == 200 and r == {"deleted": 1}, f"clear_rules khách A: {r}")
    st, r = admin.must(V + "clear_rules", party_type="Customer Group", party="MT")
    ok(st == 200 and r == {"deleted": 2}, f"clear_rules kênh MT: {r}")
    st, cat = kh.must(A + "catalog.items", codes=CODES)
    ok(st == 200 and len(cat["items"]) == 5, "xoá hết luật → khách thấy đủ 5 mã")
    st, r = kh.call(V + "set_rule", party_type="Customer Group", party="MT", scope_type="Item", scope="LX", visible=0)
    ok(st == 403, f"khách gọi set_rule → {st}")

    print("── quản trị LÀM ĐƠN, gán cho khách bất kỳ (không đơn giá) ──")
    O = A + "orders."
    money = ("rate", "case_rate", "amount", "grand_total", "price_list_rate", "net_total", "price_list")

    def no_money(obj) -> bool:
        return not any(k in json.dumps(obj) for k in (f'"{m}"' for m in money))

    st, cat0 = admin.must(A + "catalog.staff_items", codes=CODES)
    ok(st == 200 and {i["item_code"] for i in cat0["items"]} == {"BXSD", "LX", "H15", "KNPQ", "TVV"} and no_money(cat0),
       "staff_items chưa chọn khách: đủ 5 mã, KHÔNG có trường giá")
    ok(st == 200 and {i["item_code"]: (i["order_uom"], i["per_case"]) for i in cat0["items"]}["BXSD"] == ("Thùng", 24),
       "staff_items: có ĐVT đặt + quy cách")
    stock = {i["item_code"]: i["stock_cases"] for i in cat0["items"]} if st == 200 else {}
    ok(stock == {"BXSD": 7.0, "LX": 2.0, "H15": 0.0, "KNPQ": 0.5, "TVV": 20.0}
       and cat0.get("stock_warehouses") == ["Thành phẩm - HGC"] and cat0.get("stock_missing") == [],
       f"staff_items: tồn quy ra thùng, CHỈ cộng kho Thành phẩm - HGC (kho khác có hàng không tính): {stock}")
    for m, kw in (("catalog.staff_items", {"codes": CODES}), ("orders.staff_get_order", {"name": order or "x"}),
                  ("orders.staff_save_order", {"customer": KB, "items": [{"item_code": "LX", "qty": 1, "uom": "Thùng"}]}),
                  ("orders.staff_delete_order", {"invoice": order or "x"})):
        st, r = kh.call(A + m, **kw)
        ok(st == 403, f"khách gọi {m} → {st}")
    st, r = admin.must(V + "set_rule", party_type="Customer", party=KB, scope_type="Item", scope="TVV", visible=0)
    st, catB = admin.must(A + "catalog.staff_items", codes=CODES, customer=KB)
    ok(st == 200 and "TVV" not in {i["item_code"] for i in catB["items"]} and len(catB["items"]) == 4,
       "staff_items đã chọn khách B: bỏ mã đang ẩn với B")
    st, r = admin.call(O + "staff_save_order", customer=KB, items=[{"item_code": "TVV", "qty": 1, "uom": "Thùng"}])
    ok(st != 200 and "không áp dụng" in (r.get("msg") or ""), f"gán đơn có mã bị ẩn cho B → {st} {r.get('msg') if isinstance(r, dict) else r}")
    st, r = admin.call(O + "staff_save_order", customer="KHONG-CO", items=[{"item_code": "LX", "qty": 1, "uom": "Thùng"}])
    ok(st != 200 and "không hợp lệ" in (r.get("msg") or ""), f"gán cho khách không tồn tại → {st}")
    st, r = admin.call(O + "staff_save_order", customer=KB, items=[])
    ok(st != 200, f"đơn trống → {st}")
    st, sv = admin.must(O + "staff_save_order", customer=KB, items=[{"item_code": "BXSD", "qty": 2, "uom": "Thùng"}], note="khách gọi điện")
    ok(st == 200 and sv["customer"] == KB and sv["customer_name"] == "Siêu thị B" and sv["replaced"] is None and no_money(sv),
       f"làm đơn gán cho B: {sv}")
    ok(st == 200 and sv["short"] == [], "đặt 2 thùng BXSD (tồn 7) → không báo thiếu")
    st, sh = admin.must(O + "staff_save_order", customer=KB, note="vượt tồn",
                        items=[{"item_code": "BXSD", "qty": 8, "uom": "Thùng"}, {"item_code": "LX", "qty": 2, "uom": "Thùng"},
                               {"item_code": "KNPQ", "qty": 1, "uom": "Thùng"}, {"item_code": "H15", "qty": 3, "uom": "Hộp"}])
    short = {r["item_code"]: (r["qty"], r["stock"], r["short"], r["uom"]) for r in sh["short"]} if st == 200 else None
    ok(short == {"BXSD": (8.0, 7, 1.0, "Thùng"), "KNPQ": (1.0, 0, 1.0, "Thùng"), "H15": (3.0, 0, 3.0, "Hộp")},
       f"đặt vượt tồn VẪN lưu được, server báo đúng mã thiếu (LX đủ 2/2 không báo): {short}")
    if st == 200:
        st, r = admin.must(O + "staff_delete_order", invoice=sh["name"])
    made = sv["name"] if st == 200 else None
    if made:
        st, d = admin.must(O + "get_order", name=made, customer=KB)
        ok(st == 200 and d["grand_total"] == 2 * 24 * 12000 and d["note"] == "khách gọi điện" and d["docstatus"] == 0,
           f"đơn nháp của B: ERPNext áp giá bảng MT = {d.get('grand_total') if st == 200 else st}")
        st, g = admin.must(O + "staff_get_order", name=made, _http="GET")
        ok(st == 200 and g["customer"] == KB and g["items"] == [{"item_code": "BXSD", "item_name": g["items"][0]["item_name"], "qty": 2.0, "uom": "Thùng"}] and no_money(g),
           "staff_get_order: khách + dòng hàng, KHÔNG có giá")
        st, sv2 = admin.must(O + "staff_save_order", customer=KB, invoice=made, items=[{"item_code": "LX", "qty": 3, "uom": "Thùng"}], note="sửa")
        ok(st == 200 and sv2["name"] == made and sv2["replaced"] is None, "sửa đơn, giữ khách → cùng số đơn")
        st, sv3 = admin.must(O + "staff_save_order", customer=KN, invoice=made, items=[{"item_code": "LX", "qty": 3, "uom": "Thùng"}], note="chuyển khách")
        ok(st == 200 and sv3["name"] != made and sv3["replaced"] == made and sv3["customer"] == KN, f"sửa đơn, ĐỔI khách → đơn mới thay đơn cũ: {sv3}")
        st, r = admin.call(O + "staff_get_order", name=made, _http="GET")
        ok(st != 200, f"đơn cũ đã bị xoá → {st}")
        if st != 200 and sv3.get("name"):
            st, d = admin.must(O + "get_order", name=sv3["name"], customer=KN)
            ok(st == 200 and d["grand_total"] == 3 * 30 * 9000, f"đơn mới theo bảng giá của khách mới (TỈNH): {d.get('grand_total') if st == 200 else st}")
            st, lst = admin.must(O + "list_orders", customer=KB)
            ok(st == 200 and lst["rows"] == [], "khách cũ không còn đơn nào")
            st, r = admin.must(O + "staff_delete_order", invoice=sv3["name"])
            ok(st == 200, "staff_delete_order")
    st, r = admin.must(V + "clear_rules", party_type="Customer", party=KB)

    print("── dọn + thu hồi ──")
    if order:
        st, r = kh.must(A + "orders.delete_order", invoice=order)
        ok(st == 200, "delete_order")
    st, r = admin.must(A + "accounts.login_link", user=acc["user"], _http="GET")
    ok(st == 200 and r["login_url"] == acc["login_url"], "login_link trả đúng link cũ")
    st, r2 = admin.must(A + "accounts.reset_login_link", user=acc["user"])
    ok(st == 200 and r2["login_url"] != acc["login_url"], "reset_login_link")
    st, r = kh.call(A + "dashboard.summary")
    ok(st in (401, 403), f"sau reset: phiên cũ của khách bị đăng xuất → {st}")
    st, r = Client("g").call(A + "auth.login_with_key", key=key)
    ok(st == 401, f"khoá cũ → {st}")
    st, r = admin.must(A + "accounts.set_active", user=acc["user"], active=0)
    st, r = Client("g").call(A + "auth.login_with_key", key=r2["login_url"].split("#k=")[1])
    ok(st == 401, f"tài khoản khoá → {st}")
    st, r = admin.must(A + "accounts.create_customer", customer_name="Đại lý Mới", customer_group="MT", phone="0977000111", tax_id="0109", address="Số 1 Hàng Bài", with_account=1)
    ok(st == 200 and r.get("account"), f"create_customer: {r}")

    print(f"\n{fails} FAIL" if fails else "\nALL PASS")
    sys.exit(1 if fails else 0)


main()
