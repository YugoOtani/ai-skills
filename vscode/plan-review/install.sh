#!/usr/bin/env bash
# 拡張をビルドして、VS Codeに入れる。拡張を変えたときだけ実行する
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
npm ci
npm run package
code --install-extension plan-review.vsix --force
