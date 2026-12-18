#!/bin/sh
# Starts a mainnet Lighthouse with default flags and one with --semi-supernode, waits until each
# reports it is synced, and asks each for the blobs of recent blocks. Needs Docker, curl and jq.
set -eu
cd "$(dirname "$0")"
IMAGE=${LIGHTHOUSE_IMAGE:-sigp/lighthouse:v8.3.3}
ID=blobs-proof-$$
JWT=$(mktemp -d)
openssl rand -hex 32 > "$JWT/jwt.hex"
chmod -R a+rX "$JWT"
cleanup() {
  docker rm -fv "$ID-default" "$ID-semi" "$ID-engine" >/dev/null 2>&1 || true
  docker network rm "$ID" >/dev/null 2>&1 || true
  rm -rf "$JWT"
}
trap cleanup EXIT INT TERM

docker network create "$ID" >/dev/null
docker run -d --name "$ID-engine" --network "$ID" -v "$PWD/engine_stub.py:/stub.py:ro" python:3.13-alpine python /stub.py >/dev/null

check() {
  name=$1; shift
  echo "== Lighthouse $name"
  docker run -d --name "$ID-$name" --network "$ID" -p 127.0.0.1::5052 -v "$JWT:/jwt:ro" "$IMAGE" \
    lighthouse bn --network mainnet --datadir /data --execution-endpoint "http://$ID-engine:8551" \
    --execution-jwt /jwt/jwt.hex --checkpoint-sync-url https://mainnet.checkpoint.sigp.io --checkpoint-sync-url-timeout 900 \
    --http --http-address 0.0.0.0 "$@" >/dev/null
  api=http://$(docker port "$ID-$name" 5052/tcp | head -1)/eth/v1
  for _ in $(seq 120); do
    sync=$(curl -s -m 10 "$api/node/syncing" || true)
    [ "$(echo "$sync" | jq -r '.data.is_syncing' 2>/dev/null)" = false ] && break
    sleep 10
  done
  echo "/eth/v1/node/syncing: $sync"
  [ "$(echo "$sync" | jq -r '.data.is_syncing' 2>/dev/null)" = false ] || { docker logs --tail 5 "$ID-$name"; exit 1; }
  sleep 240 # let it follow the head for some slots with all its subnets joined
  head=$(curl -s "$api/beacon/headers/head" | jq -r .data.header.message.slot)
  seen=0
  for slot in $(seq $((head - 2)) -1 $((head - 14))); do
    count=$(curl -s "${api%v1}v2/beacon/blocks/$slot" | jq '.data.message.body.blob_kzg_commitments | length' 2>/dev/null || echo 0)
    [ "${count:-0}" -gt 0 ] || continue
    code=$(curl -s -o "$JWT/out" -w '%{http_code}' "$api/beacon/blobs/$slot")
    if [ "$code" = 200 ]; then detail="$(jq '.data | length' "$JWT/out") blobs returned"; else detail=$(head -c 300 "$JWT/out"); fi
    echo "slot $slot, $count blobs in the block: HTTP $code, $detail"
    seen=$((seen + 1)); [ "$seen" -lt 4 ] || break
  done
  [ "$seen" -gt 0 ] || { echo "no block with blobs among slots $((head - 14)) to $((head - 2)); check the node's peers and run it again"; exit 1; }
  docker rm -fv "$ID-$name" >/dev/null
}

# ./run.sh runs both; ./run.sh default or ./run.sh semi runs one.
case ${1:-both} in default|both) check default ;; esac
case ${1:-both} in semi|both) check semi --semi-supernode ;; esac
