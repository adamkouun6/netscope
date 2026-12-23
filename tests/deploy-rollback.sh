#!/usr/bin/env bash
# Runs the real deploy scripts against a fake Docker: deploys, broken releases, rollbacks.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/home" "$T/tags" "$T/run" "$T/opt" "$T/volumes"
export T NETSCOPE_APP=$T/opt/netscope NETSCOPE_LOCK=$T/lock NETSCOPE_LOG=$T/log NETSCOPE_HOME=$T/home NETSCOPE_TRIES=1 NETSCOPE_PAUSE=0
fake(){ printf '#!/usr/bin/env bash\n%s\n' "$2" > "$T/bin/$1"; chmod +x "$T/bin/$1"; }
for c in ufw dpkg free flock apt-get; do fake "$c" 'exit 0'; done
# Windows cannot set the mode while creating a directory.
[ -z "${MSYSTEM:-}" ] || fake mkdir '[ "$1" != -m ] || shift 2; exec /usr/bin/mkdir "$@"'
fake id 'echo 0'; fake swapon 'echo /swapfile'; fake setsid 'exec "$@"'
fake curl 'v=$(cat "$T/run/web"); case "$v" in badhealth*) exit 22;; esac'
cat > "$T/bin/docker" <<'D'
#!/usr/bin/env bash
set -eu
SERVICES="gateway web cache responses probe intel-sync analytics"
image(){ case $1 in web) echo netscope:3.2;; probe) echo netscope-probe:1.0;; intel-sync) echo netscope-intel:1.0;; analytics) echo netscope-analytics;; *) echo redis:7;; esac; }
file(){ local n=$1; case $n in *:*) ;; *) n=$n:latest;; esac; echo "$T/tags/${n//:/@}"; }
if [ "$1" = compose ]; then
  shift; while [ $# -gt 0 ]; do case $1 in -p|--parallel) shift 2;; *) break;; esac; done
  cmd=$1; shift
  case $cmd in
    config) case ${1:-} in --images) for s in $SERVICES; do image $s; done;; --services) printf '%s\n' $SERVICES;; esac;;
    build) v=$(cat VERSION); echo "$v" > "$(file netscope:3.2)"
      case $v in badbuild*) exit 1;; esac
      for s in "$@"; do echo "$v" > "$(file "$(image $s)")"; done;;
    up) force=""; keep=""; list=""
      for a in "$@"; do case $a in --force-recreate) force=1;; --no-recreate) keep=1;; -*) ;; *) list="$list $a";; esac; done
      for s in $list; do
        if [ -n "$keep" ] && [ -f "$T/run/$s" ]; then continue; fi
        v=$(cat "$(file "$(image $s)")" 2>/dev/null || echo base)
        if [ -n "$force" ] || [ ! -f "$T/run/$s" ]; then echo "$s" >> "$T/recreated"; fi
        echo "$v" > "$T/run/$s"
        [ "$s" != cache ] || echo netscope_state-data > "$T/mount"
        case "$s:$v" in web:badstart*) exit 1;; esac
      done;;
  esac; exit 0
fi
case "$1 ${2:-}" in
  "image inspect") [ -f "$(file "$3")" ];;
  "image ls") for f in "$T"/tags/*; do f=${f##*/}; echo "${f/@/:}"; done;;
  "image rm") rm "$(file "$3")";;
  "tag "*) cp "$(file "$2")" "$(file "$3")";;
  "ps "*) [ ! -f "$T/run/cache" ] || echo box;;
  "inspect "*) cat "$T/mount";;
  "exec box") [ ! -f "$T/nosave" ] && echo OK || echo ERR;;
  "cp "*) echo "$2" > "$3";;
  "volume create") echo created >> "$T/volumes/log";;
esac
D
chmod +x "$T/bin/docker"
export PATH="$T/bin:$PATH"
printf 'ID=debian\nPRETTY_NAME=test\nVERSION_CODENAME=test\n' > "$T/os"
sed "s#/etc/os-release#$T/os#" "$ROOT/deploy/netcup/netcup-bootstrap.sh" | tr -d '\r' > "$T/boot.sh"

deploy(){ # version [caddyfile text]
  rm -rf "$T/src"; mkdir -p "$T/src/infra" "$T/src/deploy/netcup"
  echo "$1" > "$T/src/VERSION"; echo "${2:-same}" > "$T/src/infra/Caddyfile"; echo x > "$T/src/compose.yaml"
  printf 'PROBE_SERVICE_TOKEN=\nSPEED_SECRET=\nHTTP_PORT=1\nHTTPS_PORT=1\n' > "$T/src/.env.example"
  cp "$ROOT/deploy/netcup/netcup-release.sh" "$T/src/deploy/netcup/"
  tar -czf "$T/web.tar.gz" -C "$T/src" .
  : > "$T/recreated"; sleep 1.1  # release ids have one-second precision
  code=0; bash "$T/boot.sh" "$T/web.tar.gz" > "$T/out" 2>&1 || code=$?
}
fail(){ echo "FAILED: $*"; tail -30 "$T/out"; exit 1; }
live(){ [ "$(cat "$T/run/web")" = "$1" ] && [ "$(cat "$NETSCOPE_APP/VERSION")" = "$1" ] && [ "$(cat "$T/tags/netscope@3.2")" = "$1" ] || fail "$2: expected $1 live"; }
said(){ grep -q "$1" "$T/out" || fail "no message: $1"; }
ok(){ echo "ok - $1"; }

deploy v1; [ $code = 0 ] || fail "first install"; live v1 install; ok "first install"
# Turn it into the server's current layout: no release id, Redis without a volume.
rm "$NETSCOPE_APP/.release" "$NETSCOPE_APP.caddyfile"; echo anonymous > "$T/mount"; rm -f "$T/volumes/log"
SECRET=$(grep PROBE_SERVICE_TOKEN "$NETSCOPE_APP/.env")
touch "$T/nosave"; deploy v2; [ $code != 0 ] || fail "unsaved Redis must stop the deploy"; live v1 nosave; rm "$T/nosave"
[ ! -s "$T/recreated" ] || fail "containers were touched"; ok "Redis that cannot be saved stops the deploy before the switch"
deploy badhealth0; [ $code != 0 ] || fail "bad first update"; live v1 legacy; ok "a broken first update returns to the old layout"
echo anonymous > "$T/mount"; rm -f "$T/volumes/log"
deploy v2; [ $code = 0 ] || fail "update"; live v2 update; [ -f "$T/volumes/log" ] || fail "no migration"; ok "update copies Redis data"
[ "$(grep PROBE_SERVICE_TOKEN "$NETSCOPE_APP/.env")" = "$SECRET" ] || fail "secrets changed"
rm "$T/volumes/log"; deploy v3; live v3 update; [ ! -f "$T/volumes/log" ] || fail "migrated twice"
! grep -qE 'cache|gateway' "$T/recreated" || fail "cache or gateway restarted"; ok "cache and gateway stay up on a normal update"
deploy v4 new-caddyfile; live v4 update; grep -q gateway "$T/recreated" || fail "gateway kept the old Caddyfile"; ok "a new Caddyfile restarts the gateway"
for bad in badbuild badstart badhealth badhealth2; do
  deploy $bad; [ $code != 0 ] || fail "$bad reported success"; live v4 $bad; said "DEPLOY FAILED"
  ! grep -q '^cache' "$T/recreated" || fail "$bad restarted cache"; ok "$bad returns to v4"
done
deploy v5; deploy v6; deploy v7; live v7 update
[ "$(ls "$NETSCOPE_APP-releases" | wc -l)" = 3 ] || fail "should keep 3 releases"
[ "$(ls "$T/tags" | grep -c '^netscope@rel-')" = 3 ] || fail "should keep 3 image sets"; ok "keeps three releases"
echo NEW_KEY=1 >> "$NETSCOPE_APP/.env"
bash "$NETSCOPE_HOME/netscope-rollback.sh" > "$T/out" 2>&1 || fail "manual rollback"; live v6 manual
grep -q NEW_KEY "$NETSCOPE_APP/.env" || fail "rollback lost a new setting"; ok "manual rollback"
bash "$NETSCOPE_HOME/netscope-rollback.sh" missing > "$T/out" 2>&1 && fail "unknown id accepted"; live v6 unknown; ok "unknown release changes nothing"
echo "Deploy scenarios passed"
