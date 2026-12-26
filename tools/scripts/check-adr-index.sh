#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
failures=0
expected=1

for file in "$repo_dir"/docs/adr/[0-9][0-9][0-9][0-9]-*.md; do
  name="$(basename "$file")"
  number=$((10#${name:0:4}))
  if ((number < expected)); then
    printf 'docs/adr/%s: number %s is already taken.\n' "$name" "${name:0:4}" >&2
    failures=1
  elif ((number > expected)); then
    printf 'docs/adr: no record numbered %04d.\n' "$expected" >&2
    failures=1
  fi
  expected=$((number + 1))
  if ! grep -qF "(adr/$name)" "$repo_dir/docs/ARCHITECTURE.md"; then
    printf 'docs/ARCHITECTURE.md: the decision index is missing %s.\n' "$name" >&2
    failures=1
  fi
done

exit "$failures"
