#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  printf 'Usage: OPERATOR_TOKEN=... apps/sync/scripts/disable-share.sh <share id or link>\n' >&2
  exit 2
fi
: "${OPERATOR_TOKEN:?Set OPERATOR_TOKEN to the Worker secret of the same name.}"

share_id="${1%/}"
share_id="${share_id##*/}"
base_url="${SKRIUW_CLOUD_URL:-https://skriuw-v2-cloud.remcostoeten.workers.dev}"

printf 'header = "Authorization: Bearer %s"\n' "$OPERATOR_TOKEN" |
  curl --fail-with-body --silent --show-error --config - --request DELETE \
    "$base_url/v1/operator/shares/$share_id"
printf '\n'
