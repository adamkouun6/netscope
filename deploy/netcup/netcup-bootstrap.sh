#!/usr/bin/env bash
# NetScope web -> netcup VPS. Runs on the server as root. Idempotent: first install and updates.
# Usage: bash netcup-bootstrap.sh /root/netscope-web.tar.gz
set -euo pipefail
ARCHIVE=${1:-/root/netscope-web.tar.gz}
APP=/opt/netscope
SERVICES="gateway web cache responses probe intel-sync analytics"
step(){ printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die(){ printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run as root"
[ -f "$ARCHIVE" ] || die "archive not found: $ARCHIVE"
. /etc/os-release
case "$ID" in debian|ubuntu) ;; *) die "unsupported OS: $ID (need Debian/Ubuntu)";; esac
export DEBIAN_FRONTEND=noninteractive
echo "OS: $PRETTY_NAME, RAM: $(free -m | awk '/Mem:/{print $2}') MiB"

step "System packages"
apt-get update -q
apt-get install -yq ca-certificates curl openssl ufw unattended-upgrades
apt-get upgrade -yq

step "Swap (helps next build on 4 GB)"
if [ -z "$(swapon --show --noheadings)" ] && [ ! -e /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "2G swap created"
else echo "swap already present"; fi

step "Docker Engine + Compose"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/docker.sources <<SRC
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $VERSION_CODENAME
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
SRC
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi
docker compose version

step "Firewall (SSH only for now; 80/443 opened at go-live)"
ufw allow 22/tcp >/dev/null
ufw --force enable >/dev/null
ufw status | head -5

step "SSH hardening (key-only)"
if [ -s /root/.ssh/authorized_keys ]; then
  printf '%s\n' 'PermitRootLogin prohibit-password' 'PasswordAuthentication no' 'KbdInteractiveAuthentication no' \
    > /etc/ssh/sshd_config.d/00-netscope.conf
  /usr/sbin/sshd -t && { systemctl reload ssh 2>/dev/null || systemctl reload sshd; }
  echo "password login disabled"
else echo "SKIP: /root/.ssh/authorized_keys is empty, password login left on"; fi

step "Unpack code (web only)"
rm -rf "$APP.new"; mkdir -m 700 "$APP.new"
tar -xzf "$ARCHIVE" -C "$APP.new"
[ ! -e "$APP.new/android" ] || die "android/ found in archive - aborting"
if [ -d "$APP" ]; then
  [ -f "$APP/.env" ] && cp -p "$APP/.env" "$APP.new/.env"
  [ -d "$APP/data" ] && cp -a "$APP/data" "$APP.new/"
fi
mkdir -p "$APP.new/data"; chmod 644 "$APP.new"/data/*.mmdb 2>/dev/null || true
cd "$APP.new"
if [ ! -f .env ]; then
  ( umask 077
    sed -e "s/^PROBE_SERVICE_TOKEN=.*/PROBE_SERVICE_TOKEN=$(openssl rand -hex 32)/" \
        -e "s/^SPEED_SECRET=.*/SPEED_SECRET=$(openssl rand -hex 32)/" \
        -e 's/^HTTP_PORT=.*/HTTP_PORT=127.0.0.1:8080/' \
        -e 's/^HTTPS_PORT=.*/HTTPS_PORT=127.0.0.1:8443/' .env.example > .env )
  echo ".env generated with fresh secrets (ports bound to 127.0.0.1)"
else echo ".env kept from previous deploy"; fi
docker compose -p netscope config --quiet
# Validate the new Caddyfile with the same Caddy image before anything is replaced.
SITE_ENV=$(grep '^SITE_ADDRESS=' .env | cut -d= -f2- | tr -d '"' || true)
docker run --rm -e "SITE_ADDRESS=${SITE_ENV:-:80}" -v "$APP.new/infra/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.10-alpine \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null || die "Caddyfile is invalid - nothing changed"
echo "Caddyfile valid"

step "Keep current images for rollback"
IMAGES=$(docker compose -p netscope config --images | grep '^netscope' | sort -u | tr '\n' ' ')
for img in $IMAGES; do
  if docker image inspect "$img" >/dev/null 2>&1; then docker tag "$img" "${img%%:*}:prev"; echo "$img -> ${img%%:*}:prev"; fi
done

step "Build images (sequential, can take 5-10 min)"
docker compose -p netscope --parallel 1 build web probe intel-sync analytics

step "Switch release"
if [ -d "$APP" ]; then
  rm -rf "$APP.prev"; mv "$APP" "$APP.prev"
fi
mv "$APP.new" "$APP"; cd "$APP"
docker compose -p netscope up -d --force-recreate --wait $SERVICES
docker compose -p netscope ps

step "Health checks"
SITE=$(grep '^SITE_ADDRESS=' .env | cut -d= -f2- | tr -d '"' | cut -d, -f1 | xargs || true)
HP=$(grep '^HTTP_PORT=' .env | cut -d= -f2- | tr -d '"' || true); HP=${HP##*:}
case "$SITE" in
  ""|:*) BASE="http://127.0.0.1:${HP:-8080}"; CURL=(curl -fsS --max-time 8) ;;
  *)     BASE="https://$SITE";                CURL=(curl -fsS --max-time 8 --resolve "$SITE:443:127.0.0.1") ;;
esac
echo "checking $BASE"
for _ in $(seq 1 12); do "${CURL[@]}" "$BASE/readyz" >/dev/null 2>&1 && break; sleep 5; done
"${CURL[@]}" "$BASE/readyz"; echo
"${CURL[@]}" "$BASE/api/features"; echo
"${CURL[@]}" -o /dev/null -w 'analytics/status.json: %{http_code}\n' "$BASE/analytics/status.json" || true
"${CURL[@]}" -o /dev/null -w 'blocklists page: %{http_code}\n' "$BASE/blocklists" || true
"${CURL[@]}" -o /dev/null -w 'blocklists manifest: %{http_code} (404 until blocklist-keygen has run)\n' "$BASE/blocklists/v1/manifest.bundle.json" || true
step "Intel datasets (first sync can take a few minutes)"
for _ in $(seq 1 24); do
  docker compose -p netscope exec -T intel-sync test -f /intel/status.json 2>/dev/null && break; sleep 10
done
docker compose -p netscope exec -T intel-sync cat /intel/status.json 2>/dev/null || echo "intel data still downloading (normal on first install; check later: docker compose -p netscope exec intel-sync cat /intel/status.json)"
echo
docker image prune -f >/dev/null

cat > /root/netscope-rollback.sh <<ROLLBACK
#!/usr/bin/env bash
# Restore the previous release: its code, .env, Caddyfile and images (tagged :prev before the last build).
set -euo pipefail
cd /opt
[ -f netscope.prev/compose.yaml ] || { echo "no previous release in /opt/netscope.prev"; exit 1; }
for img in $IMAGES; do docker image inspect "\${img%%:*}:prev" >/dev/null && docker tag "\${img%%:*}:prev" "\$img"; done
docker compose -p netscope -f netscope/compose.yaml down
mv netscope "netscope.bad.\$(date +%Y%m%d-%H%M%S)"
mv netscope.prev netscope
cd netscope
# Start only the services that exist in the restored release (an older compose.yaml may lack newer ones such as intel-sync).
AVAILABLE=" \$(docker compose -p netscope config --services | tr '\n' ' ')"
START=""; for s in $SERVICES; do case "\$AVAILABLE " in *" \$s "*) START="\$START \$s";; esac; done
docker compose -p netscope up -d --force-recreate --wait \$START
docker compose -p netscope ps
ROLLBACK
chmod 700 /root/netscope-rollback.sh
printf '\n\033[1;32mDONE.\033[0m %s\n' "$BASE"
echo "Rollback to the previous release:  bash /root/netscope-rollback.sh"
