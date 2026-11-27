#!/usr/bin/env bash
# Regtest harness: Bitcoin Core in Docker + a funded wallet loop.
# Usage:
#   bash scripts/regtest.sh up     # start bitcoind (regtest)
#   bash scripts/regtest.sh mine   # mine 101 blocks to a fresh bech32 address
#   bash scripts/regtest.sh down   # stop and remove the container
set -euo pipefail

CONTAINER=bitcoinwallet-regtest
RPC_PORT=18443
DATADIR="${HOME}/.bitcoinwallet-regtest"
IMAGE=bitcoin/bitcoin:28.0

cmd_up() {
  mkdir -p "$DATADIR"
  docker run -d --name "$CONTAINER" \
    -p 127.0.0.1:$RPC_PORT:18443 \
    -v "$DATADIR:/data" \
    "$IMAGE" \
    -regtest -printtoconsole -fallbackfee=0.0002 \
    -rpcbind=0.0.0.0 -rpcallowip=127.0.0.1 >/dev/null
  # bitcoind writes ~/.bitcoin/regtest/.cookie inside the container == $DATADIR/regtest/.cookie
  # In own-node mode the wallet reads that file as `auth` (user:pass).
  echo "container '$CONTAINER' up; cookie at $DATADIR/regtest/.cookie"
}

cmd_mine() {
  local addr
  addr=$(docker exec "$CONTAINER" bitcoin-cli -regtest getnewaddress "" bech32)
  docker exec "$CONTAINER" bitcoin-cli -regtest generatetoaddress 101 "$addr" >/dev/null
  echo "mined 101 blocks to $addr (coinbase maturity reached)"
}

cmd_down() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  echo "container removed; chain data kept in $DATADIR"
}

case "${1:-}" in
  up) cmd_up ;;
  mine) cmd_mine ;;
  down) cmd_down ;;
  *) echo "usage: $0 {up|mine|down}" >&2; exit 2 ;;
esac
