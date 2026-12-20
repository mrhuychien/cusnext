#!/usr/bin/env python3
"""Kho dùng để tính tồn ở màn Làm đơn — thử từng cách cấu hình trên server THẬT (cả cusnext lẫn npp).

    <bench>/env/bin/python <cusnext>/tests/bench/stock_config_check.py <bench> <site> [http://127.0.0.1:8000]
Mỗi ca ghi site_config rồi khởi động lại server (<bench>/start.sh); cuối cùng TRẢ LẠI site_config như cũ.
Dữ liệu: seed.py (kho "Thành phẩm - HGC" + hàng ở Finished Goods / Stores làm nhiễu).
"""
import json
import os
import subprocess
import sys

import requests

BENCH, SITE = sys.argv[1], sys.argv[2]
BASE = sys.argv[3] if len(sys.argv) > 3 else "http://127.0.0.1:8000"
CFG = os.path.join(BENCH, "sites", SITE, "site_config.json")
CODES = ["BXSD", "LX", "TVV"]
APPS = (("cusnext_stock_warehouses", "cusnext.api.catalog.staff_items", "cusnext.api.orders.staff_save_order",
         lambda c: {"customer": "Siêu thị A", "items": json.dumps([{"item_code": c, "qty": 8, "uom": "Thùng"}])},
         "cusnext.api.orders.staff_delete_order"),
        ("npp_stock_warehouses", "npp.api.orders.staff_items", "npp.api.orders.staff_save_order",
         lambda c: {"customer": "NPP Hải Dương", "items": json.dumps([{"item_code": c, "cases": 8}])},
         "npp.api.orders.staff_delete_order"))
fails = 0


def ok(cond, msg):
    global fails
    print(("PASS " if cond else "FAIL ") + msg)
    fails += 0 if cond else 1


def session():
    s = requests.Session()
    s.trust_env = False
    assert s.post(BASE + "/api/method/login", data={"usr": "ql@example.com", "pwd": "Ql@123456xyz"}).status_code == 200
    return s


def catalog(s, method):
    r = s.post(f"{BASE}/api/method/{method}", data={"codes": json.dumps(CODES)})
    assert r.status_code == 200, r.text[:300]
    m = r.json()["message"]
    return {i["item_code"]: i["stock_cases"] for i in m["items"]}, m["stock_warehouses"], m["stock_missing"]


def short_on_save(s, save, args, delete):
    r = s.post(f"{BASE}/api/method/{save}", data=args("BXSD"))
    assert r.status_code == 200, r.text[:300]
    m = r.json()["message"]
    s.post(f"{BASE}/api/method/{delete}", data={"invoice": m["name"]})
    return m["short"]


orig = open(CFG).read()
base = json.loads(orig)
CASES = [
    ("mặc định (không khai)", None,
     {"BXSD": 7.0, "LX": 2.0, "TVV": 20.0}, ["Thành phẩm - HGC"], []),
    ('khai "thành phẩm _ hgc" (gõ thường, không dấu chuẩn, gạch dưới)', "thành phẩm _ hgc",
     {"BXSD": 7.0, "LX": 2.0, "TVV": 20.0}, ["Thành phẩm - HGC"], []),
    ("khai sai tên kho", ["Kho Không Có - HGC"],
     {"BXSD": None, "LX": None, "TVV": None}, [], ["Kho Không Có - HGC"]),
    ('khai "*" (mọi kho của công ty)', "*",
     {"BXSD": 342 / 24, "LX": 4.0, "TVV": 40.0}, None, []),
    ("khai kho NHÓM All Warehouses - HG (cộng các kho con)", ["All Warehouses - HG"],
     {"BXSD": 342 / 24, "LX": 4.0, "TVV": 40.0}, None, []),
    ("khai 1 kho đúng + 1 kho sai", ["Thành phẩm - HGC", "Kho Lạ"],
     {"BXSD": 7.0, "LX": 2.0, "TVV": 20.0}, ["Thành phẩm - HGC"], ["Kho Lạ"]),
]
try:
    for label, value, stock, whs, missing in CASES:
        cfg = dict(base)
        for key, *_ in APPS:
            cfg.pop(key, None)
            if value is not None:
                cfg[key] = value
        json.dump(cfg, open(CFG, "w"), ensure_ascii=False, indent=1)
        subprocess.run([os.path.join(BENCH, "start.sh")], check=True, capture_output=True)
        s = session()
        for key, items, save, args, delete in APPS:
            got, got_whs, got_missing = catalog(s, items)
            app = key.split("_")[0]
            ok(got == stock and (whs is None or got_whs == whs) and got_missing == missing,
               f"{app} · {label}: tồn {got} · kho {got_whs if len(got_whs) <= 2 else str(len(got_whs)) + ' kho'} · không tìm thấy {got_missing}")
            short = short_on_save(s, save, args, delete)
            want_short = [] if stock["BXSD"] is None or stock["BXSD"] >= 8 else [8 - int(stock["BXSD"])]
            ok([r["short"] for r in short] == want_short,
               f"{app} · {label}: lưu đơn 8 thùng BXSD → báo thiếu {[r['short'] for r in short]} (kỳ vọng {want_short})")
finally:
    open(CFG, "w").write(orig)
    subprocess.run([os.path.join(BENCH, "start.sh")], check=True, capture_output=True)
print(f"\n{fails} FAIL" if fails else "\nALL PASS")
sys.exit(1 if fails else 0)
