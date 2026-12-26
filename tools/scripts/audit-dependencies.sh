#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_dir"
failures=0

# better-auth 1.6: the flaws need the magic link, OAuth proxy, device or phone
# plugin, and none is enabled. Upgrading to 1.7 may need a D1 migration.
ignored=(GHSA-r4xp-prcw-77qf GHSA-965c-763c-88jm GHSA-q84f-53jg-9ppm GHSA-q747-mqgr-4gh7)
# Pinned deep inside mermaid, excalidraw and expo; the inputs that trigger them
# are not reachable from note content.
ignored+=(GHSA-42h4-gpjh-8xhf GHSA-67qx-9g9r-35qr GHSA-r5fr-rjxr-66jc)
ignored+=(GHSA-28wg-ghj8-5hjv GHSA-2v37-7h3g-55p8 GHSA-xwg4-73v4-xw9w)
# zod 3 inside the Expo command line.
ignored+=(GHSA-mrhx-c7xc-m3w5)

arguments=(--production --audit-level=high)
for advisory in "${ignored[@]}"; do
  arguments+=(--ignore="$advisory")
done

for directory in . apps/sync; do
  printf 'bun audit in %s\n' "$directory"
  (cd "$directory" && bun audit "${arguments[@]}") || failures=1
done

for manifest in Cargo.toml apps/workspace/src-tauri/Cargo.toml; do
  printf 'cargo deny for %s\n' "$manifest"
  cargo deny --manifest-path "$manifest" check advisories licenses || failures=1
done

exit "$failures"
