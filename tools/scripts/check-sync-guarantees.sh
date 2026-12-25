#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
failures=0

# The last cell of a table row is a backticked test name.
while IFS= read -r name; do
  if ! grep -rqE "fn ${name}\(" "$repo_dir/crates" --include='*.rs'; then
    printf 'docs/specs/sync-guarantees.md: no test is named %s.\n' "$name" >&2
    failures=1
  fi
done < <(sed -nE 's/^\|.*\| `([a-z0-9_]+)` \|$/\1/p' "$repo_dir/docs/specs/sync-guarantees.md")

exit "$failures"
