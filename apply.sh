#!/usr/bin/env bash
# Apply herdr-config into ~/.config/herdr-app (default), or pull UI edits back.
# Idempotent: safe to re-run after every edit.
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
  mkdir -p "$HERDR_DIR/layouts" "$HERDR_DIR/mods" "$HERDR_DIR/naming"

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

  if [ -d "$REPO_DIR/naming" ]; then
    rsync -a --delete \
      --exclude='.DS_Store' \
      --exclude='last-error.log' \
      "$REPO_DIR/naming/" "$HERDR_DIR/naming/"
    chmod +x "$HERDR_DIR/naming/name-slug.sh" "$HERDR_DIR/naming/name-slug.py" 2>/dev/null || true
  fi

  for file in keys.json settings.json programs.json agents.json AGENTS.local.md; do
    if [ -f "$REPO_DIR/$file" ]; then
      cp "$REPO_DIR/$file" "$HERDR_DIR/$file"
    fi
  done

  echo "Applied repo -> $HERDR_DIR"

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

  if [ -d "$HERDR_DIR/naming" ]; then
    mkdir -p "$REPO_DIR/naming"
    rsync -a --delete \
      --exclude='.DS_Store' \
      --exclude='last-error.log' \
      "$HERDR_DIR/naming/" "$REPO_DIR/naming/"
  fi

  for file in keys.json settings.json programs.json agents.json AGENTS.local.md; do
    if [ -f "$HERDR_DIR/$file" ]; then
      cp "$HERDR_DIR/$file" "$REPO_DIR/$file"
    fi
  done

  echo "Pulled $HERDR_DIR -> repo"
}

case "$MODE" in
  push|apply|"")
    push_config
    ;;
  pull)
    pull_config
    ;;
  *)
    echo "Usage: $0 [apply|push|pull]" >&2
    echo "  apply|push  copy this repo into $HERDR_DIR (default)" >&2
    echo "  pull        copy Herdr UI edits back into this repo" >&2
    exit 1
    ;;
esac
