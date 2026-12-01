#!/bin/bash
# Đưa site THỬ về trạng thái sạch giữa các lượt (giữ công ty, sản phẩm, 3 khách mẫu, user quản lý).
#   tests/bench/reset.sh <db_name> [db_root_password]
set -e
DB="${1:?cần db_name của site thử (sites/<site>/site_config.json)}"
PW="${2:-root}"
mariadb -uroot -p"$PW" "$DB" -e "
  delete from tabUser where name like '%@kh.local' or name like '%@npp.local';
  delete from \`__Auth\` where fieldname='portal_login_key';
  delete from tabCustomer where name not in ('Siêu thị A','Siêu thị B','NPP Hải Dương');
  delete from \`tabDynamic Link\` where link_doctype='Customer' and link_name not in ('Siêu thị A','Siêu thị B','NPP Hải Dương');
  delete from \`tabCus Product Visibility\`;
  delete from \`tabSales Invoice\`; delete from \`tabSales Invoice Item\`;
  delete from tabSessions where user!='Administrator';"
redis-cli -p "${REDIS_CACHE_PORT:-13000}" flushall >/dev/null
