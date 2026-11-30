#!/bin/sh
# サーバーと Vite をまとめて起動する。Ctrl+C で両方止まる。
set -e
cd "$(dirname "$0")/.."
bun install --cwd editor/web --silent
uv run editor/server.py &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT INT TERM
cd editor/web
bun run dev
