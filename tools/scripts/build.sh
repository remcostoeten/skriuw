#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
app_dir="$repo_dir/apps/workspace"
cloud_dir="$repo_dir/apps/sync"
mode="${1:-workspace}"

if [[ $# -gt 0 ]]; then
  shift
fi

case "$mode" in
  check|ci|desktop|browser|workspace|ci:rust|ci:desktop|ci:renderer|ci:release) ;;
  -h|--help|help)
    cat <<'EOF'
Usage: ./tools/scripts/build.sh [check|browser|desktop|workspace|ci]

  check      Run the desktop gate, including site and WASM build prerequisites
  browser    Verify everything and build the renderer bundle
  desktop    Verify everything and build the Tauri desktop application
  workspace  Verify everything and build the Rust workspace
  ci         Verify everything and build release CLI and desktop artifacts

  CI shards run one slice of the gate so jobs can run in parallel:
  ci:rust      Generated contracts, Rust formatting, lint and backend tests
  ci:desktop   Desktop bridge test suite
  ci:renderer  Entrypoints, browser WASM, TypeScript formatting, lint, tests and types
  ci:release   Browser WASM plus release CLI and desktop artifacts, without the gate

Environment:
  NO_COLOR=1       Disable ANSI color and terminal hyperlinks
  FORCE_COLOR=1    Enable ANSI color when output is not a terminal
EOF
    exit 0
    ;;
  *)
    printf 'Unknown build mode: %s\n' "$mode" >&2
    printf 'Run ./tools/scripts/build.sh --help for usage.\n' >&2
    exit 2
    ;;
esac

cd "$repo_dir"

color_enabled=false
if [[ -z "${NO_COLOR:-}" ]] && { [[ -t 1 ]] || [[ -n "${FORCE_COLOR:-}" ]] || [[ "${CI:-}" == "true" ]]; }; then
  color_enabled=true
fi

if $color_enabled; then
  reset=$'\033[0m'
  muted=$'\033[2m'
  bold=$'\033[1m'
  red=$'\033[31m'
  green=$'\033[32m'
  yellow=$'\033[33m'
  blue=$'\033[34m'
  cyan=$'\033[36m'
else
  reset=""
  muted=""
  bold=""
  red=""
  green=""
  yellow=""
  blue=""
  cyan=""
fi

started_at="$(date +%s)"
build_id="$(date -u +%Y%m%dT%H%M%SZ)-$$"
log_dir="$repo_dir/.build/logs/$build_id"
mkdir -p "$log_dir"

case "$mode" in
  ci:*) gate="${mode#ci:}" ;;
  *) gate=all ;;
esac

case "$mode" in
  check) total_steps=22 ;;
  ci) total_steps=24 ;;
  ci:rust) total_steps=4 ;;
  ci:desktop) total_steps=2 ;;
  ci:renderer) total_steps=16 ;;
  ci:release) total_steps=3 ;;
  *) total_steps=20 ;;
esac
if [[ "$gate" == all || "$gate" == rust ]] && cargo nextest --version >/dev/null 2>&1; then
  total_steps=$((total_steps + 1))
fi

step_index=0
last_log=""
last_duration=0
live_progress_enabled=false
if [[ -t 1 ]] && [[ "${TERM:-}" != "dumb" ]]; then
  live_progress_enabled=true
fi

duration_text() {
  local seconds="$1"
  if (( seconds < 60 )); then
    printf '%ss' "$seconds"
  else
    printf '%dm %02ds' "$((seconds / 60))" "$((seconds % 60))"
  fi
}

truncate_text() {
  local value="$1"
  local limit="$2"
  if (( ${#value} > limit )); then
    printf '%s…' "${value:0:limit-1}"
  else
    printf '%s' "$value"
  fi
}

print_live_step_status() {
  local label="$1"
  local log="$2"
  local step_started="$3"
  local elapsed now activity_age activity="Running"
  local passed_tests last_test spinner
  local -a frames=("⠋" "⠙" "⠹" "⠸" "⠼" "⠴" "⠦" "⠧" "⠇" "⠏")

  now="$(date +%s)"
  elapsed=$((now - step_started))
  spinner="${frames[elapsed % ${#frames[@]}]}"

  if [[ -s "$log" ]]; then
    activity_age=$((now - $(stat -c %Y "$log")))
    if (( activity_age > 5 )); then
      activity="No output for $(duration_text "$activity_age")"
    else
      activity="Output $(duration_text "$activity_age") ago"
    fi
  fi

  passed_tests="$(LC_ALL=C grep -ac '^[✔✓]' "$log" 2>/dev/null || true)"
  if (( passed_tests > 0 )); then
    last_test="$(LC_ALL=C grep -aE '^[✔✓]' "$log" | tail -n 1 | sed -E 's/^[✔✓][[:space:]]*//; s/[[:space:]]*\([0-9.]+ms\)$//' | sed $'s/\033\\[[0-9;]*[[:alpha:]]//g')"
    if grep -aq 'start of coverage report' "$log"; then
      activity="Writing coverage report · ${activity}"
    else
      activity="${passed_tests} tests completed · ${activity}"
    fi
    activity="${activity} · $(truncate_text "$last_test" 72)"
  fi

  printf '\r\033[2K%s%s%s [%02d/%02d] %s · %s · %s' \
    "$cyan" "$spinner" "$reset" "$step_index" "$total_steps" "$label" "$activity" "$(duration_text "$elapsed")"
}

clear_live_step_status() {
  if $live_progress_enabled; then
    printf '\r\033[2K'
  fi
}

step_process_running() {
  local pid="$1"
  local state
  kill -0 "$pid" 2>/dev/null || return 1
  state="$(ps -o stat= -p "$pid" 2>/dev/null | tr -d '[:space:]')"
  [[ "$state" != Z* ]]
}

absolute_path() {
  local path="$1"
  local directory
  directory="$(cd "$(dirname "$path")" && pwd)"
  printf '%s/%s' "$directory" "$(basename "$path")"
}

path_link() {
  local label="$1"
  local path="$2"
  local absolute
  absolute="$(absolute_path "$path")"
  if $color_enabled && [[ -t 1 ]] && [[ "${TERM:-}" != "dumb" ]]; then
    printf '\033]8;;file://%s\033\\%s\033]8;;\033\\' "$absolute" "$label"
  else
    printf '%s' "$absolute"
  fi
}

fail() {
  printf '\n%s%sBUILD FAILED%s  %s\n' "$bold" "$red" "$reset" "$1" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Missing required command: $1"
}

print_header() {
  local branch commit
  branch="$(git branch --show-current 2>/dev/null || printf 'detached')"
  commit="$(git rev-parse --short HEAD 2>/dev/null || printf 'unknown')"
  printf '\n%s%sSKRIUW BUILD%s\n' "$bold" "$cyan" "$reset"
  printf '%sMode%s      %s\n' "$muted" "$reset" "$mode"
  printf '%sRevision%s  %s @ %s\n' "$muted" "$reset" "$branch" "$commit"
  printf '%sToolchain%s  Rust %s · Node %s · bun %s\n\n' "$muted" "$reset" "$(rustc --version | awk '{print $2}')" "$(node --version)" "$(bun --version)"
}

print_failure_log() {
  local log="$1"
  printf '\n%s%sError output%s\n' "$bold" "$red" "$reset" >&2
  printf '%s\n' '------------------------------------------------------------------------------' >&2
  if grep -q '^✖ failing tests:' "$log"; then
    sed -n '/^✖ failing tests:/,$p' "$log" | tail -n 200 >&2
  else
    tail -n 240 "$log" >&2
  fi
  printf '%s\n' '------------------------------------------------------------------------------' >&2
  printf '%sFull log:%s ' "$muted" "$reset" >&2
  path_link "$(basename "$log")" "$log" >&2
  printf '\n' >&2
}

run_step() {
  local stream=false
  if [[ "$1" == "--stream" ]]; then
    stream=true
    shift
  fi
  local label="$1"
  local log_name="$2"
  shift 2
  step_index=$((step_index + 1))
  last_log="$log_dir/$log_name.log"
  local step_started status
  step_started="$(date +%s)"
  printf '%s[%02d/%02d]%s %s%s%s\n' "$blue" "$step_index" "$total_steps" "$reset" "$bold" "$label" "$reset"
  printf '         %s$' "$muted"
  printf ' %q' "$@"
  printf '%s\n' "$reset"
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    printf '::group::%s\n' "$label"
  fi
  set +e
  if $stream; then
    "$@" 2>&1 | tee "$last_log"
    status=${PIPESTATUS[0]}
  elif $live_progress_enabled; then
    "$@" >"$last_log" 2>&1 &
    local child_pid=$!
    while step_process_running "$child_pid"; do
      print_live_step_status "$label" "$last_log" "$step_started"
      sleep 1
    done
    wait "$child_pid"
    status=$?
    clear_live_step_status
  else
    "$@" >"$last_log" 2>&1
    status=$?
  fi
  set -e
  last_duration=$(( $(date +%s) - step_started ))
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    printf '::endgroup::\n'
  fi
  if (( status != 0 )); then
    printf '         %s%s✗ failed%s in %s\n' "$bold" "$red" "$reset" "$(duration_text "$last_duration")" >&2
    if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
      printf '::error title=%s failed::See the build log for complete output.\n' "$label"
    fi
    print_failure_log "$last_log"
    fail "$label"
  fi
  printf '         %s%s✓ passed%s in %s\n\n' "$bold" "$green" "$reset" "$(duration_text "$last_duration")"
}

rust_test_summary() {
  local log="$1"
  awk '
    /test result:/ {
      for (field = 1; field <= NF; field += 1) {
        if ($field == "passed;") passed += $(field - 1)
        if ($field == "ignored;") ignored += $(field - 1)
      }
    }
    END { printf "%d passed · %d ignored", passed, ignored }
  ' "$log"
}

nextest_summary() {
  local log="$1"
  # matches "Summary [ 12.3s] 905 tests run: 905 passed, 18 skipped"
  sed -n 's/.*tests run: \([0-9]*\) passed.*, \([0-9]*\) skipped.*/\1 passed · \2 ignored/p; s/.*tests run: \([0-9]*\) passed[^,]*$/\1 passed · 0 ignored/p' "$log" | tail -n 1
}

renderer_summary() {
  local log="$1"
  local tests coverage
  tests="$(sed -n 's/^ *Tests  *//p' "$log" | tail -n 1)"
  coverage="$(awk -F '|' '/^All files/ {
    for (field = 2; field <= 5; field += 1) gsub(/[[:space:]]/, "", $field)
    result = $5 "% lines · " $3 "% branches · " $4 "% functions"
  } END { print result }' "$log")"
  printf '%s · source coverage: %s' "${tests:-0 tests}" "${coverage:-coverage unavailable}"
}

vitest_summary() {
  local log="$1"
  local tests
  tests="$(sed -n 's/^ *Tests  *//p' "$log" | tail -n 1)"
  printf '%s' "${tests:-0 passed}"
}

print_metric() {
  printf '         %s%s%s\n\n' "$yellow" "$1" "$reset"
}

human_size() {
  du -h "$1" | awk '{print $1}'
}

print_artifact() {
  local label="$1"
  local path="$2"
  [[ -e "$path" ]] || return 0
  printf '  %s◆%s %-20s ' "$cyan" "$reset" "$label"
  path_link "$path" "$path"
  if [[ -f "$path" ]]; then
    printf ' %s(%s)%s' "$muted" "$(human_size "$path")" "$reset"
  fi
  printf '\n'
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf -- '- `%s` — `%s`\n' "$label" "$path" >> "$GITHUB_STEP_SUMMARY"
  fi
}

print_cli_artifact() {
  local profile="$1"
  if [[ -f "$repo_dir/target/$profile/skriuw-cli" ]]; then
    print_artifact "Skriuw CLI" "$repo_dir/target/$profile/skriuw-cli"
  elif [[ -f "$repo_dir/target/$profile/skriuw-cli.exe" ]]; then
    print_artifact "Skriuw CLI" "$repo_dir/target/$profile/skriuw-cli.exe"
  fi
}

print_desktop_artifacts() {
  local binary_dir="$app_dir/src-tauri/target/release"
  local artifact
  if [[ -f "$binary_dir/skriuw-app" ]]; then
    print_artifact "Desktop binary" "$binary_dir/skriuw-app"
  elif [[ -f "$binary_dir/skriuw-app.exe" ]]; then
    print_artifact "Desktop binary" "$binary_dir/skriuw-app.exe"
  fi
  if [[ -d "$binary_dir/bundle" ]]; then
    while IFS= read -r artifact; do
      print_artifact "Desktop package" "$artifact"
    done < <(find "$binary_dir/bundle" -type f \( -name '*.AppImage' -o -name '*.deb' -o -name '*.dmg' -o -name '*.msi' -o -name '*.nsis.zip' -o -name '*.rpm' \) | sort)
  fi
}

gate_includes() {
  [[ "$gate" == all || "$gate" == "$1" ]]
}

require_command bash
require_command bun
require_command cargo
require_command git
require_command node
require_command rustc
[[ -x "$repo_dir/node_modules/.bin/oxlint" ]] || fail "Workspace dependencies are missing. Run ./bin/setup."
if gate_includes renderer; then [[ -d "$app_dir/node_modules" ]] || fail "Frontend dependencies are missing. Run ./bin/setup."; fi
if gate_includes renderer; then [[ -d "$cloud_dir/node_modules" ]] || fail "Cloud dependencies are missing. Run ./bin/setup."; fi
if gate_includes renderer; then [[ -d "$repo_dir/apps/workspace/harnesses/ui-architecture/node_modules" ]] || fail "UI architecture dependencies are missing. Run ./bin/setup."; fi
if gate_includes renderer; then [[ -d "$repo_dir/apps/workspace/harnesses/renderer-store/node_modules" ]] || fail "Renderer-store dependencies are missing. Run ./bin/setup."; fi

print_header

if gate_includes rust; then
  run_step "Generated contracts, theme tokens and icon data" "generated-contracts" "$repo_dir/bin/generate" --check
fi
if gate_includes renderer; then
  run_step "Build entrypoint contract" "build-entrypoints" "$repo_dir/tools/scripts/test-build.sh"
fi
if gate_includes renderer || gate_includes release; then
  run_step "Browser SQLite WASM module" "browser-wasm" "$repo_dir/tools/scripts/build-browser-wasm.sh"
fi
if gate_includes rust; then
  run_step "Rust formatting" "rust-format" cargo fmt --all --check
  run_step "Rust lint" "rust-clippy" cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
fi
if gate_includes renderer; then
  run_step "TypeScript formatting" "ts-format" bun --cwd="$repo_dir" run format:check
  run_step "TypeScript lint" "ts-lint" bun --cwd="$repo_dir" run lint
fi
if gate_includes rust; then
  if cargo nextest --version >/dev/null 2>&1; then
    run_step "Backend test suite" "backend-tests" cargo nextest run --workspace --locked --no-fail-fast
    print_metric "$(nextest_summary "$last_log")"
    run_step "Backend doctests" "backend-doctests" cargo test --workspace --locked --doc --no-fail-fast
  else
    run_step "Backend test suite" "backend-tests" cargo test --workspace --locked --no-fail-fast
    print_metric "$(rust_test_summary "$last_log")"
  fi
fi
if gate_includes desktop; then
  run_step "Desktop bridge lint" "desktop-clippy" cargo clippy --manifest-path apps/workspace/src-tauri/Cargo.toml --all-targets --all-features --locked -- -D warnings
  run_step "Desktop bridge test suite" "desktop-tests" cargo test --manifest-path apps/workspace/src-tauri/Cargo.toml --locked --no-fail-fast
  print_metric "$(rust_test_summary "$last_log")"
fi
if gate_includes renderer; then
  run_step "Test layout" "test-layout" "$repo_dir/tools/scripts/check-test-layout.sh"
  run_step "Decision record index" "adr-index" "$repo_dir/tools/scripts/check-adr-index.sh"
  run_step "Sync guarantee tests" "sync-guarantees" "$repo_dir/tools/scripts/check-sync-guarantees.sh"
  run_step "UI architecture regression suite" "ui-architecture-tests" bun --cwd="$repo_dir/apps/workspace/harnesses/ui-architecture" run test
  print_metric "$(vitest_summary "$last_log")"
  run_step "Renderer-store regression suite" "renderer-store-tests" bun --cwd="$repo_dir/apps/workspace/harnesses/renderer-store" run test
  print_metric "$(vitest_summary "$last_log")"
  run_step "Shared icon geometry and motion suite" "icon-tests" bun --cwd="$repo_dir/packages/icons" run verify
  print_metric "$(vitest_summary "$last_log")"
  run_step "Shared theme token suite" "theme-tests" bun --cwd="$repo_dir/packages/theme" run test
  print_metric "$(vitest_summary "$last_log")"
  run_step "Storybook shell types and suite" "storybook-shell-tests" bun --cwd="$repo_dir/packages/storybook-shell" run verify
  print_metric "$(vitest_summary "$last_log")"
  run_step "Storybook production bundle" "storybook-build" bun --cwd="$repo_dir/apps/storybook" run build
  run_step "Renderer test suite and coverage" "renderer-tests" bun --cwd="$app_dir" run test
  print_metric "$(renderer_summary "$last_log")"
  run_step "Renderer type safety" "renderer-typecheck" bun --cwd="$app_dir" run typecheck
  run_step "Cloud sync contract and runtime suite" "cloud-sync-tests" bun --cwd="$cloud_dir" run check
fi

case "$mode" in
  check|ci:rust|ci:desktop|ci:renderer) ;;
  browser)
    run_step --stream "Renderer production bundle" "renderer-build" bun --cwd="$app_dir" run build:frontend
    ;;
  desktop)
    desktop_config="$(bun "$app_dir/scripts/desktop-build-config.ts")"
    run_step --stream "Tauri desktop application" "desktop-build" bun --cwd="$app_dir" run tauri:build:raw --config "$desktop_config" "$@"
    ;;
  workspace)
    run_step --stream "Rust workspace binaries" "workspace-build" cargo build --workspace --locked
    ;;
  ci|ci:release)
    run_step --stream "Rust release binaries" "workspace-build" cargo build --workspace --release --locked
    run_step --stream "Tauri release application" "desktop-build" bun --cwd="$app_dir" run tauri:build:raw "$@"
    ;;
esac

elapsed=$(( $(date +%s) - started_at ))
printf '%s\n' '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'
printf '%s%sBUILD SUCCEEDED%s  %s mode completed in %s\n' "$bold" "$green" "$reset" "$mode" "$(duration_text "$elapsed")"

if [[ "$mode" != check && "$mode" != ci:rust && "$mode" != ci:desktop && "$mode" != ci:renderer ]]; then
  printf '\n%sArtifacts%s\n' "$bold" "$reset"
  case "$mode" in
    browser)
      print_artifact "Renderer bundle" "$app_dir/dist"
      ;;
    desktop)
      print_desktop_artifacts
      print_artifact "Renderer bundle" "$app_dir/dist"
      ;;
    workspace)
      print_cli_artifact "debug"
      ;;
    ci|ci:release)
      print_cli_artifact "release"
      print_desktop_artifacts
      print_artifact "Renderer bundle" "$app_dir/dist"
      ;;
  esac
fi

printf '\n%sLogs%s       ' "$muted" "$reset"
path_link "$log_dir" "$log_dir"
printf '\n\n'
