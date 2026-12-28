#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
port=${DECORATORS_TEST_API_PORT:-5010}
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
node -e 'require("mongodb-memory-server-core").MongoBinary.getPath()' || exit 1

hash=() upgrade=() others=()
while IFS= read -r file; do
  case "$file" in
    */hash.test.js) hash+=(-f "$file") ;;
    */hash_upgrade.test.js | */hash_null.test.js) upgrade+=(-f "$file") ;;
    *) others+=(-f "$file") ;;
  esac
done < <(find dist/tests -name '*.test.js' | sort)

run() {
  local name=$1 offset=$2
  shift 2
  DECORATORS_TEST_API_PORT=$((port + offset)) ajs module test . --timeout 30000 "$@" >"$logs/$name" 2>&1
}
run others 0 "${others[@]}" &
others_pid=$!
run hash 1 "${hash[@]}" &
hash_pid=$!
run upgrade 2 "${upgrade[@]}" &
upgrade_pid=$!

status=0
wait "$others_pid" || status=1
cat "$logs/others"
wait "$upgrade_pid" || status=1
cat "$logs/upgrade"
wait "$hash_pid" || status=1
cat "$logs/hash"
exit "$status"
