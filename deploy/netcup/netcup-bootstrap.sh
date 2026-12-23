#!/usr/bin/env bash
# NetScope web -> netcup VPS. Runs on the server as root. Idempotent: first install and updates.
# Usage: bash netcup-bootstrap.sh /root/netscope-web.tar.gz
set -euo pipefail
ARCHIVE=${1:-/root/netscope-web.tar.gz}
APP=${NETSCOPE_APP:-/opt/netscope}
LOCK=${NETSCOPE_LOCK:-/run/netscope-deploy.lock}
LOG=${NETSCOPE_LOG:-/var/log/netscope-deploy.log}
ROOT_HOME=${NETSCOPE_HOME:-/root}
step(){ printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die(){ printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

# Run detached: a lost SSH connection must not stop the switch halfway. This process only shows the log.
if [ -z "${NETSCOPE_DETACHED:-}" ]; then
  : > "$LOG"
  NETSCOPE_DETACHED=1 setsid bash "$0" "$@" > "$LOG" 2>&1 < /dev/null &
  child=$!
  tail -n +1 -f --pid="$child" "$LOG" || true
  code=0; wait "$child" || code=$?
  exit "$code"
fi
[ "$(id -u)" = 0 ] || die "run as root"
exec 9>"$LOCK"; flock -n 9 || die "another deploy is running"
[ -f "$ARCHIVE" ] || die "archive not found: $ARCHIVE"
. /etc/os-release
case "$ID" in debian|ubuntu) ;; *) die "unsupported OS: $ID (need Debian/Ubuntu)";; esac
export DEBIAN_FRONTEND=noninteractive
echo "OS: $PRETTY_NAME, RAM: $(free -m | awk '/Mem:/{print $2}') MiB"

step "System packages"
# Updates come from unattended-upgrades: upgrading here could restart Docker in the middle of a deploy.
if ! dpkg -s ca-certificates curl openssl ufw unattended-upgrades >/dev/null 2>&1; then
  apt-get update -q
  apt-get install -yq ca-certificates curl openssl ufw unattended-upgrades
else echo "already installed"; fi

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
if [ -s $ROOT_HOME/.ssh/authorized_keys ]; then
  printf '%s\n' 'PermitRootLogin prohibit-password' 'PasswordAuthentication no' 'KbdInteractiveAuthentication no' \
    > /etc/ssh/sshd_config.d/00-netscope.conf
  /usr/sbin/sshd -t && { systemctl reload ssh 2>/dev/null || systemctl reload sshd; }
  echo "password login disabled"
else echo "SKIP: /root/.ssh/authorized_keys is empty, password login left on"; fi

step "Unpack code (web only)"
rm -rf "$APP.new"; mkdir -m 700 "$APP.new"
tar -xzf "$ARCHIVE" -C "$APP.new"
[ ! -e "$APP.new/android" ] || die "android/ found in archive - aborting"
date +%Y%m%d-%H%M%S > "$APP.new/.release"
TOOL=$ROOT_HOME/netscope-release.sh
tr -d '\r' < "$APP.new/deploy/netcup/netcup-release.sh" > "$TOOL.new"
bash -n "$TOOL.new"; mv "$TOOL.new" "$TOOL"; chmod 700 "$TOOL"
printf '#!/usr/bin/env bash\nexec bash %s rollback "$@"\n' "$TOOL" > "$ROOT_HOME/netscope-rollback.sh"
chmod 700 "$ROOT_HOME/netscope-rollback.sh"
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

# From here a failure restores what was live: image names before the switch, the whole release after it.
PHASE=build
HAD_RELEASE=""; if [ -f "$APP/compose.yaml" ]; then HAD_RELEASE=1; fi
undo(){
  code=$?; trap - EXIT; set +e; cd /
  [ "$code" != 0 ] || exit 0
  if [ -z "$HAD_RELEASE" ]; then echo "First install failed: nothing to restore."; exit "$code"; fi
  if [ "$PHASE" = build ]; then
    bash "$TOOL" restore-images && echo "DEPLOY FAILED before the switch: the site was not changed."
  elif bash "$TOOL" restore; then
    echo "DEPLOY FAILED: the previous release was restored and works."
  else
    echo "DEPLOY FAILED AND THE ROLLBACK FAILED: check the server now."
  fi
  exit "$code"
}

if [ -n "$HAD_RELEASE" ]; then
  step "Keep current images for rollback"
  bash "$TOOL" keep-images
fi
trap undo EXIT

step "Build images (sequential, can take 5-10 min)"
docker compose -p netscope --parallel 1 build web probe intel-sync analytics

step "Copy Redis data to disk (first time only)"
bash "$TOOL" migrate

step "Switch release"
if [ -n "$HAD_RELEASE" ]; then
  mkdir -p "$APP-releases"; chmod 700 "$APP-releases"
  OLD=$(cat "$APP/.release" 2>/dev/null || echo legacy)
  cd /; rm -rf "${APP:?}-releases/$OLD"
  touch "$APP"; mv "$APP" "$APP-releases/$OLD"
  PHASE=switch
fi
mv "$APP.new" "$APP"; cd "$APP"
bash "$TOOL" start
docker compose -p netscope ps

step "Health checks"
bash "$TOOL" health
trap - EXIT
bash "$TOOL" prune || true

step "Intel datasets (first sync can take a few minutes)"
for _ in $(seq 1 24); do
  docker compose -p netscope exec -T intel-sync test -f /intel/status.json 2>/dev/null && break; sleep 10
done
docker compose -p netscope exec -T intel-sync cat /intel/status.json 2>/dev/null || echo "intel data still downloading (normal on first install; check later: docker compose -p netscope exec intel-sync cat /intel/status.json)"
echo
docker image prune -f >/dev/null

rm -rf "$APP.prev"  # layout used before /opt/netscope-releases
printf '\n\033[1;32mDONE.\033[0m release %s\n' "$(cat "$APP/.release")"
echo "Rollback to the previous release:  bash /root/netscope-rollback.sh"
