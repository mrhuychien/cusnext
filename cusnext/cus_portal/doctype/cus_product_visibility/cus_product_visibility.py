# -*- coding: utf-8 -*-
"""Cus Product Visibility — 1 luật ẩn/hiện sản phẩm (hoặc nhóm sản phẩm) trên trang đặt hàng
/cus cho 1 nhóm khách hàng (kênh) hoặc 1 khách hàng.

Không có luật = HIỆN. Thứ tự ưu tiên khi nhiều luật cùng khớp: xem cusnext/api/_visibility_core.py.
Thường được ghi từ portal (#/ql-sp → cusnext.api.visibility); sửa trên Desk cũng được.
"""

import frappe
from frappe import _
from frappe.model.document import Document


class CusProductVisibility(Document):
    def validate(self):
        # Mỗi (đối tượng, phạm vi) chỉ 1 luật — 2 luật trái nhau thì không biết theo cái nào.
        dup = frappe.db.exists("Cus Product Visibility", {
            "party_type": self.party_type, "party": self.party,
            "scope_type": self.scope_type, "scope": self.scope,
            "name": ["!=", self.name or ""],
        })
        if dup:
            frappe.throw(_("Đã có luật cho {0} — {1}. Hãy sửa luật đó.").format(self.party, self.scope))
