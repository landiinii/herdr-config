#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
MODE="${1:-push}"

find_herdr_app() {
  if command -v herdr-app >/dev/null 2>&1; then
    command -v herdr-app
  elif [ -x "$HOME/.local/bin/herdr-app" ]; then
    printf '%s\n' "$HOME/.local/bin/herdr-app"
  fi
}

push_config() {
  mkdir -p "$HERDR_DIR/layouts" "$HERDR_DIR/mods"

  for f in "$REPO_DIR"/layouts/*.json; do
    [ -e "$f" ] || continue
    cp "$f" "$HERDR_DIR/layouts/$(basename "$f")"
  done

  for dir in "$REPO_DIR"/mods/*/; do
    [ -d "$dir" ] || continue
    name="$(basename "$dir")"
    mkdir -p "$HERDR_DIR/mods/$name"
    rsync -a --delete \
      --exclude='gpui-kit.d.ts' \
      --exclude='jsconfig.json' \
      --exclude='.DS_Store' \
      "$dir" "$HERDR_DIR/mods/$name/"
  done

  for file in keys.json settings.json AGENTS.local.md; do
    if [ -f "$REPO_DIR/$file" ]; then
      cp "$REPO_DIR/$file" "$HERDR_DIR/$file"
    fi
  done

  echo "Synced repo -> $HERDR_DIR"

  HERDR_BIN="$(find_herdr_app || true)"
  if [ -n "$HERDR_BIN" ]; then
    for dir in "$REPO_DIR"/mods/*/; do
      [ -d "$dir" ] || continue
      name="$(basename "$dir")"
      "$HERDR_BIN" check "$HERDR_DIR/mods/$name"
    done
  fi
}

pull_config() {
  for f in "$REPO_DIR"/layouts/*.json; do
    [ -e "$f" ] || continue
    name="$(basename "$f")"
    if [ -f "$HERDR_DIR/layouts/$name" ]; then
      cp "$HERDR_DIR/layouts/$name" "$f"
    fi
  done

  for dir in "$REPO_DIR"/mods/*/; do
    [ -d "$dir" ] || continue
    name="$(basename "$dir")"
    if [ -d "$HERDR_DIR/mods/$name" ]; then
      rsync -a --delete \
        --exclude='gpui-kit.d.ts' \
        --exclude='jsconfig.json' \
        --exclude='.DS_Store' \
        "$HERDR_DIR/mods/$name/" "$dir"
    fi
  done

  for file in keys.json settings.json AGENTS.local.md; do
    if [ -f "$HERDR_DIR/$file" ]; then
      cp "$HERDR_DIR/$file" "$REPO_DIR/$file"
    fi
  done

  echo "Pulled $HERDR_DIR -> repo"
}

case "$MODE" in
  push) push_config ;;
  pull) pull_config ;;
  *)
    echo "Usage: $0 [push|pull]" >&2
    exit 1
    ;;
esac
