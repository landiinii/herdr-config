#!/usr/bin/env bash
# Back-compat wrapper — prefer ./apply.sh
set -euo pipefail
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/apply.sh" "$@"
