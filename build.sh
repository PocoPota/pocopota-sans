#!/bin/sh
# sources/ から可変 TTF と woff2 を build/ に作り、woff2 を demo/fonts/ にも写す。
set -e
cd "$(dirname "$0")"
rm -rf build
# 穴が消える補間状態で丸め誤差による微小な輪郭交差を避ける。
uv run fontmake -m sources/PocoPotaSans.designspace -o variable --no-optimize-gvar --output-dir build --verbose WARNING
uv run fonttools ttLib.woff2 compress build/PocoPotaSans-VF.ttf
# デモページ（demo/）が単独で公開できるよう、woff2 を demo/fonts/ にも写す
mkdir -p demo/fonts
cp build/PocoPotaSans-VF.woff2 demo/fonts/
ls -l build
