#!/usr/bin/env bash
# Ishlatish: bash infra/restore.sh 20261217-030000
# Joriy baza va hujjatlar tanlangan nusxadagi holatga qaytadi.
set -euo pipefail
cd "$(dirname "$0")/.."
stamp=${1:?Nusxa sanasini yozing, masalan 20261217-030000}
test -f "backups/db-$stamp.dump" && test -f "backups/uploads-$stamp.tar.gz"
read -r -p "Joriy ma'lumotlar $stamp dagi nusxa bilan almashadi. Davom etish uchun HA deb yozing: " answer
[ "$answer" = HA ]

docker compose exec backup bash /backup.sh
docker compose stop api worker
docker compose exec -T db dropdb -U kitobbor --force kitobbor
docker compose exec -T db createdb -U kitobbor kitobbor
docker compose exec -T db pg_restore -U kitobbor -d kitobbor --exit-on-error < "backups/db-$stamp.dump"
docker compose run --rm --no-deps -T --user root api sh -c 'find /data/uploads -mindepth 1 -delete && tar -xzf - -C /data/uploads && chown -R node:node /data/uploads' < "backups/uploads-$stamp.tar.gz"
docker compose up -d
