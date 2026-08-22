#!/usr/bin/env bash
# Launch the built app with a clean Electron environment.
#
# VS Code's integrated terminal exports ELECTRON_RUN_AS_NODE=1, which makes the
# electron binary start as plain Node — `require('electron')` then resolves to
# the npm shim and `app` is undefined. Strip those vars before launching.
set -euo pipefail

cd "$(dirname "$0")/.."

exec env -u ELECTRON_RUN_AS_NODE \
  -u ELECTRON_NO_ATTACH_CONSOLE \
  -u VSCODE_ESM_ENTRYPOINT \
  -u VSCODE_CODE_CACHE_PATH \
  ./node_modules/.bin/electron "$@" .
