#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$project_dir/web"

if [[ ! -d node_modules ]]; then
  npm install --no-audit --no-fund
fi

if [[ "${1:-}" == "--mock" ]]; then
  export ALPHA_MOCK_API=1
fi

npm run build
echo "Starting Alpha Income Management Web on http://${HOST:-127.0.0.1}:${PORT:-3000}"
exec node server/index.mjs
