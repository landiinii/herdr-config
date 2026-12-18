#!/usr/bin/env bash
set -uo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HERDR_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
FAILS=0

pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
expect() {
  local desc="$1"
  shift
  if "$@" >/dev/null 2>&1; then pass "$desc"; else fail "$desc"; fi
}
section() { printf '\n== %s\n' "$1"; }

if command -v herdr-app >/dev/null 2>&1; then
  HERDR_BIN="$(command -v herdr-app)"
elif [ -x "$HOME/.local/bin/herdr-app" ]; then
  HERDR_BIN="$HOME/.local/bin/herdr-app"
else
  echo "herdr-app not found" >&2
  exit 1
fi

COMMANDS="$("$HERDR_BIN" commands | jq -r '.[].name')"
has_command() { printf '%s\n' "$COMMANDS" | grep -qxF "$1"; }
mod_exists() { [ -d "$HERDR_DIR/mods/$1" ]; }
LAYOUT="$REPO_DIR/layouts/repo-grouped.json"

section "1. Applied and mods load"
for dir in "$REPO_DIR"/mods/*/; do
  name="$(basename "$dir")"
  expect "applied: mods/$name" diff -rq \
    --exclude='gpui-kit.d.ts' --exclude='jsconfig.json' --exclude='.DS_Store' \
    "$REPO_DIR/mods/$name" "$HERDR_DIR/mods/$name"
done
for file in layouts/repo-grouped.json keys.json settings.json programs.json agents.json; do
  expect "applied: $file" cmp -s "$REPO_DIR/$file" "$HERDR_DIR/$file"
done
for dir in "$REPO_DIR"/mods/*/; do
  name="$(basename "$dir")"
  expect "herdr-app check: $name" "$HERDR_BIN" check "$HERDR_DIR/mods/$name"
done

section "2. Wiring"
for mod in $(jq -r '[.. | objects | .mod? // empty] + (.link_handlers // []) | unique | .[]' "$LAYOUT"); do
  expect "layout mod exists: $mod" mod_exists "$mod"
done
for mod in $(cat "$REPO_DIR"/mods/*/*.js | grep -oE 'openOverlay\(\{ ?mod: ?"[^"]+"' | sed -E 's/.*"([^"]+)"/\1/' | sort -u); do
  expect "overlay mod exists: $mod" mod_exists "$mod"
done
key_action_valid() {
  local action="$1" name value
  case "$action" in
    terminal | send:*) return 0 ;;
  esac
  name="${action%%:*}"
  value="${action#*:}"
  if has_command "$name"; then
    [ "$name" = "mod.open" ] && [ "$value" != "$action" ] && { mod_exists "$value"; return; }
    return 0
  fi
  mod_exists "${name%%.*}"
}
while IFS= read -r action; do
  expect "keys.json action: $action" key_action_valid "$action"
done < <(jq -r '.[] | .[] | if type == "string" then . else .command end' "$REPO_DIR/keys.json" | sort -u)

section "3. Customizations"
expect "programs.json: antigravity full access" jq -e '.programs.antigravity.run == ["agy","--dangerously-skip-permissions"]' "$REPO_DIR/programs.json"
expect "programs.json: cursor full access" jq -e '.programs.cursor.run == ["cursor-agent","--always-approve"]' "$REPO_DIR/programs.json"
expect "programs.json: codex full access" jq -e '.programs.codex.run == ["codex","--dangerously-bypass-approvals-and-sandbox","--dangerously-bypass-hook-trust"]' "$REPO_DIR/programs.json"
expect "programs.json: opencode full access" jq -e '.programs.opencode.run == ["opencode","--auto"]' "$REPO_DIR/programs.json"
expect "programs.json: gemini full access" jq -e '.programs.gemini.run == ["gemini","--approval-mode","yolo"]' "$REPO_DIR/programs.json"
expect "programs.json: no grok entry" jq -e '.programs | has("grok") | not' "$REPO_DIR/programs.json"
expect "agents.json: preference order" jq -e '.preferenceOrder == ["antigravity","cursor","codex","opencode","gemini"]' "$REPO_DIR/agents.json"
expect "agents.json: antigravity prompt flag" jq -e '.promptFlags.antigravity == ["-i"]' "$REPO_DIR/agents.json"
expect "settings.json: worktrees directory" jq -e '.worktrees.directory == "~/repos/.worktrees"' "$REPO_DIR/settings.json"
for mod in sheet-side-repos sheet-tabs-repos changes-repos remote-status; do
  expect "layout uses $mod" jq -e --arg m "$mod" '[.. | objects | .mod? // empty] | index($m) != null' "$LAYOUT"
done
expect "layout link handler: term-links" jq -e '.link_handlers | index("term-links") != null' "$LAYOUT"
expect "term-links: declares link rules" jq -e '.link_handlers | length > 0' "$REPO_DIR/mods/term-links/mod.json"
expect "term-links: exports handleLink" grep -qE 'export (async )?function handleLink' "$REPO_DIR/mods/term-links/link.js"
expect "tab bar: Remote button" grep -qF 'panelButton("remote-status", "Remote"' "$REPO_DIR/mods/sheet-tabs-repos/main.js"
expect "changes: Local toggle" grep -qF '"changes-mode-local", "Local"' "$REPO_DIR/mods/changes-repos/main.js"
expect "changes: Upstream toggle" grep -qF '"changes-mode-upstream", "Upstream"' "$REPO_DIR/mods/changes-repos/main.js"
expect "sidebar: repo picker wired" grep -qF 'options?.menu === "repo-picker"' "$REPO_DIR/mods/sheet-side-repos/main.js"
expect "sidebar: worktree picker wired" grep -qF 'options?.menu === "worktree-picker"' "$REPO_DIR/mods/sheet-side-repos/main.js"
expect "sidebar: close-worktree dialog wired" grep -qF 'options?.menu === "close-worktree"' "$REPO_DIR/mods/sheet-side-repos/main.js"
expect "spaces: worktree row opens close dialog" grep -qF 'menu: "close-worktree"' "$REPO_DIR/mods/sheet-side-repos/spaces.js"

section "4. Naming"
NAMING_TMP="$(mktemp -d)"
trap 'rm -rf "$NAMING_TMP"' EXIT
cp "$REPO_DIR"/naming/config.json "$REPO_DIR"/naming/name-slug.py "$REPO_DIR"/naming/name-slug.sh "$NAMING_TMP/"
slug_is() { [ "$(bash "$NAMING_TMP/name-slug.sh" "$1")" = "$2" ]; }
expect "slug: payment webhook retry" slug_is "Add retry logic to the payment webhook handler" "retry-logic"
expect "slug: login redirect" slug_is "fix the login redirect bug on mobile Safari" "login-redirect"
expect "slug: readme install" slug_is "please update the README with install steps for linux" "readme-install"
expect "slug: empty prompt" slug_is "" "work"
expect "slug: fallback hash" slug_is "!!!" "branch-2d53a722"
LONG_SLUG="$(bash "$NAMING_TMP/name-slug.sh" "supercalifragilisticexpialidocious antidisestablishmentarianism pneumonoultramicroscopicsilicovolcanoconiosis")"
MAX_LEN="$(jq -r '.maxLen' "$REPO_DIR/naming/config.json")"
expect "slug: respects maxLen ($MAX_LEN)" [ "${#LONG_SLUG}" -le "$MAX_LEN" ]

section "5. Version stamp"
HERDR_VERSION="$("$HERDR_BIN" --version | awk '{print $2}')"
for file in "$REPO_DIR"/mods/*/mod.json "$REPO_DIR"/layouts/*.json; do
  stamp="$(jq -r '.cloned_from.version // empty' "$file")"
  [ -n "$stamp" ] || continue
  expect "cloned_from $stamp == herdr $HERDR_VERSION: ${file#"$REPO_DIR"/}" [ "$stamp" = "$HERDR_VERSION" ]
done

section "6. API drift"
HERDR_TYPES="$HERDR_DIR/herdr.d.ts"
for name in $(cat "$REPO_DIR"/mods/*/*.js | tr '\n' ' ' | grep -oE 'import \{[^}]*\} from "herdr"' \
  | sed -E 's/import \{([^}]*)\} from "herdr"/\1/' | tr ',' '\n' | awk '{print $1}' | grep -v '^$' | sort -u); do
  expect "herdr export: $name" grep -qE "export (declare )?(function|const|let|class) $name\b" "$HERDR_TYPES"
done
for cmd in $(cat "$REPO_DIR"/mods/*/*.js | grep -oE '(^|[^A-Za-z_])run\("[a-z_.]+"' | sed -E 's/.*"([^"]+)"/\1/' | sort -u); do
  expect "app command: $cmd" has_command "$cmd"
done

printf '\n'
if [ "$FAILS" -eq 0 ]; then
  echo "All checks passed."
else
  echo "$FAILS check(s) failed."
  exit 1
fi
