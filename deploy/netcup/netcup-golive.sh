#!/usr/bin/env bash
# Switch NetScope on netcup to direct public HTTPS. Run as root on the server.
set -euo pipefail
D=${1:-netscope.org.uk}; IP=${2:-152.53.114.235}
APP=/opt/netscope; SERVICES="gateway web cache responses probe intel-sync analytics"
die(){ printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }
step(){ printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
cd "$APP"
a4(){ getent ahostsv4 "$1" 2>/dev/null | awk 'NR==1{print $1}'; }

step "DNS check"
apex=$(a4 "$D"); www=$(a4 "www.$D")
echo "$D -> ${apex:-none};  www.$D -> ${www:-none}"
[ "$apex" = "$IP" ] || die "$D does not resolve to $IP yet (DNS-only / grey cloud A record needed). Nothing changed."
SITE="$D"; [ "$www" = "$IP" ] && SITE="$D, www.$D"

step "Update .env (backup: .env.pre-golive)"
cp -p .env .env.pre-golive
setkv(){ if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
setkv SITE_ADDRESS "\"$SITE\""
setkv PUBLIC_ORIGIN "https://$D"
setkv HTTP_PORT 80
setkv HTTPS_PORT 443
grep -E '^(SITE_ADDRESS|PUBLIC_ORIGIN|HTTP_PORT|HTTPS_PORT|OPERATOR_EMAIL)=' .env
docker compose -p netscope config --quiet

step "Firewall: open 80/443"
ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw status | grep -E '^(22|80|443)'

step "Restart gateway + web"
docker compose -p netscope up -d --wait $SERVICES
docker compose -p netscope ps gateway web

step "Waiting for Let's Encrypt certificate (up to 120 s)"
ok=0
for _ in $(seq 1 24); do
  if curl -fsS --max-time 5 --resolve "$D:443:127.0.0.1" "https://$D/readyz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 5
done
if [ $ok = 1 ]; then
  curl -sS --resolve "$D:443:127.0.0.1" "https://$D/readyz"; echo
  curl -sS -o /dev/null -w "http -> %{http_code} %{redirect_url}\n" --resolve "$D:80:127.0.0.1" "http://$D/"
  printf '\n\033[1;32mLIVE: https://%s\033[0m\n' "$D"
else
  docker compose -p netscope logs --tail=40 gateway
  die "certificate not obtained yet. Rollback: cd $APP && cp .env.pre-golive .env && docker compose -p netscope up -d --wait $SERVICES"
fi
