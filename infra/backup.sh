#!/usr/bin/env bash
# Baza va yuklangan hujjatlar nusxasi. 14 kundan eskisi o'chiriladi.
set -euo pipefail

backup() {
  local stamp
  stamp=$(date -u +%Y%m%d-%H%M%S)
  pg_dump -Fc -f "/backups/db-$stamp.dump.part"
  # Nusxa o'qilishini tekshirmasdan tayyor deb belgilamaymiz.
  pg_restore --list "/backups/db-$stamp.dump.part" > /dev/null
  mv "/backups/db-$stamp.dump.part" "/backups/db-$stamp.dump"
  tar -czf "/backups/uploads-$stamp.tar.gz" -C /uploads .
  find /backups -maxdepth 1 -type f \( -name 'db-*' -o -name 'uploads-*' \) -mtime +14 -delete
  echo "Zaxira nusxa tayyor: $stamp"
}

if [ "${1:-}" = loop ]; then
  while true; do
    backup || echo "Zaxira nusxa olinmadi" >&2
    sleep 86400
  done
fi
backup
