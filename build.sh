#!/bin/sh
# sources/ から可変 TTF と woff2 を build/ に作る。
set -e
cd "$(dirname "$0")"
rm -rf build
uv run fontmake -m sources/PocoPotaSans.designspace -o variable --output-dir build --verbose WARNING
uv run fonttools ttLib.woff2 compress build/PocoPotaSans-VF.ttf
ls -l build
