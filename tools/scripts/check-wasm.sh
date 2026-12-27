#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_dir"

cargo build \
  -p skriuw-domain \
  -p skriuw-storage \
  -p skriuw-sqlite-wasm \
  --target wasm32-unknown-unknown \
  --locked

node tools/scripts/check-recurrence-parity.mjs
./tools/scripts/build-browser-wasm.sh
bun --cwd=apps/workspace run e2e:browser-storage
bun --cwd=apps/workspace run e2e:browser-reset
bun --cwd=apps/workspace run e2e:browser-account-switch
bun --cwd=apps/workspace run e2e
node apps/workspace/performance/run.mjs --context wide-1000/50,wide-1000/150 --gate deterministic --output .build/perf/wide-1000.json
bun --cwd=apps/workspace run build:frontend
node tools/scripts/check-startup-size.mjs
bun --cwd=apps/workspace run e2e:browser-screens
