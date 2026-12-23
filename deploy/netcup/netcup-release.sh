#!/usr/bin/env bash
# Starts, checks, keeps and restores NetScope releases on the server. Used by netcup-bootstrap.sh.
#   bash /root/netscope-rollback.sh            restore the newest kept release
#   bash /root/netscope-rollback.sh <id>       restore a chosen release
#   bash /root/netscope-release.sh list        show kept releases
# Layout: /opt/netscope is live, /opt/netscope-releases/<id> are the kept ones. Every kept release
# also has its images, tagged <name>:rel-<id>. Redis and named volumes are never rolled back.
set -euo pipefail
APP=${NETSCOPE_APP:-/opt/netscope}
RELEASES=$APP-releases
LOCK=${NETSCOPE_LOCK:-/run/netscope-deploy.lock}
KEEP=3
STATE_VOLUME=netscope_state-data
SERVICES="gateway web cache responses probe intel-sync analytics"
DC=(docker compose -p netscope)
step(){ printf '\n==> %s\n' "$*"; }
die(){ printf 'ERROR: %s\n' "$*" >&2; exit 1; }
release_id(){ cat "$1/.release" 2>/dev/null || echo legacy; }
newest(){ ls -1t "$RELEASES" 2>/dev/null | head -1; }
images(){ "${DC[@]}" config --images | grep '^netscope' | sort -u; }
setting(){ grep "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"'\r" || true; }

# Remember the images of the live release before a build replaces their names.
keep_images(){
  cd "$APP"; local id img; id=$(release_id "$APP")
  for img in $(images); do
    if docker image inspect "$img" >/dev/null 2>&1; then
      docker tag "$img" "${img%%:*}:rel-$id"; echo "$img -> ${img%%:*}:rel-$id"
    fi
  done
}

# Point the names used by compose.yaml back to the images of a kept release.
restore_images(){
  local dir=$1 id img; id=$(release_id "$dir"); cd "$dir"
  for img in $(images); do
    docker image inspect "${img%%:*}:rel-$id" >/dev/null 2>&1 || die "image ${img%%:*}:rel-$id is missing"
  done
  for img in $(images); do docker tag "${img%%:*}:rel-$id" "$img"; done
}

# The first persistent release: copy Redis memory into the new volume, or it would start empty.
migrate_state(){
  local box mounted tmp
  box=$(docker ps -q --filter label=com.docker.compose.project=netscope --filter label=com.docker.compose.service=cache)
  [ -n "$box" ] || { echo "no running cache, nothing to copy"; return; }
  mounted=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$box")
  [ "$mounted" != "$STATE_VOLUME" ] || { echo "state is already on disk"; return; }
  tmp=$(mktemp -d)
  [ "$(docker exec "$box" redis-cli SAVE)" = OK ] || die "Redis could not save its data"
  docker cp "$box:/data/dump.rdb" "$tmp/dump.rdb"
  docker volume create --label com.docker.compose.project=netscope --label com.docker.compose.volume=state-data "$STATE_VOLUME" >/dev/null
  docker run --rm -v "$STATE_VOLUME:/data" -v "$tmp:/seed:ro" --entrypoint sh redis:7.4-alpine \
    -c 'cp /seed/dump.rdb /data/dump.rdb && chown redis:redis /data /data/dump.rdb'
  rm -rf "$tmp"; echo "Redis data copied to $STATE_VOLUME"
}

# Start $APP. Redis is recreated only when its settings change; on rollback it is left alone.
start(){
  cd "$APP"; local s available run="" gateway=() state=()
  available=" $("${DC[@]}" config --services | tr '\n' ' ') "
  [ "${1:-}" != rollback ] || state=(--no-recreate)
  "${DC[@]}" up -d --wait "${state[@]}" cache responses
  # These mount files from the release directory, so they must follow it.
  for s in $SERVICES; do
    case "$s" in gateway|cache|responses) continue;; esac
    case "$available" in *" $s "*) run="$run $s";; esac
  done
  # shellcheck disable=SC2086
  "${DC[@]}" up -d --force-recreate --no-deps --wait $run
  # Recreating the gateway drops connections: do it only for a new Caddyfile.
  cmp -s infra/Caddyfile "$APP.caddyfile" || gateway=(--force-recreate)
  "${DC[@]}" up -d --no-deps --wait "${gateway[@]}" gateway
  cp infra/Caddyfile "$APP.caddyfile"
}

health(){
  cd "$APP"; local site port base path; local curl=(curl -fsS --max-time 8)
  site=$(setting SITE_ADDRESS); site=${site%%,*}; site=${site// /}
  port=$(setting HTTP_PORT); port=${port##*:}
  case "$site" in
    ""|:*) base="http://127.0.0.1:${port:-8080}";;
    *) base="https://$site"; curl+=(--resolve "$site:443:127.0.0.1");;
  esac
  echo "checking $base"
  for _ in $(seq 1 "${NETSCOPE_TRIES:-12}"); do "${curl[@]}" "$base/readyz" >/dev/null 2>&1 && break; sleep "${NETSCOPE_PAUSE:-5}"; done
  for path in /readyz /api/features / /en /speed /analytics/status.json /blocklists; do
    "${curl[@]}" -o /dev/null -w "$path %{http_code}\n" "$base$path" || die "$path does not work"
  done
}

restore(){
  local id=${1:-$(newest)}
  [ -n "$id" ] && [ -f "$RELEASES/$id/compose.yaml" ] || die "no kept release '${id:-}' in $RELEASES"
  step "Restore release $id"
  restore_images "$RELEASES/$id"
  cd /
  # One failed release is kept for investigation.
  rm -rf "$APP.bad"
  [ ! -d "$APP" ] || mv "$APP" "$APP.bad"
  mv "$RELEASES/$id" "$APP"
  # Settings and keys may have changed since that release was live.
  [ ! -f "$APP.bad/.env" ] || cp -p "$APP.bad/.env" "$APP/.env"
  start rollback
  health
  echo "Release $id is live again. The replaced one is in $APP.bad"
}

prune(){
  local id img
  for id in $(ls -1t "$RELEASES" 2>/dev/null | tail -n +$((KEEP+1))); do
    [ -n "$id" ] || continue
    for img in $(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep "^netscope.*:rel-$id\$" || true); do docker image rm "$img" >/dev/null || true; done
    rm -rf "${RELEASES:?}/$id"; echo "removed old release $id"
  done
}

case "${1:-}" in
  keep-images) keep_images;;
  restore-images) restore_images "$APP";;
  migrate) migrate_state;;
  start) start;;
  health) health;;
  prune) prune;;
  list) echo "live: $(release_id "$APP")"; ls -1t "$RELEASES" 2>/dev/null || true;;
  restore) restore "${2:-}";;
  rollback)
    exec 9>"$LOCK"; flock -n 9 || die "a deploy is running"
    restore "${2:-}";;
  *) die "usage: $0 list | rollback [id]";;
esac
