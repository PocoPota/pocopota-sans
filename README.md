# PocoPota Sans

![PocoPota Sans](docs/images/hero.png)

とろけて、プリンになるカラー・バリアブルフォントです。現在のバージョンは **v1.1.0** です。

**デモ：https://pocopota.github.io/pocopota-sans/**

## ダウンロード

[Releases の最新版](https://github.com/PocoPota/pocopota-sans/releases/latest) から、zip をダウンロードしてください。中身は次のとおりです。

| ファイル | 用途 |
| --- | --- |
| `PocoPotaSans-VF.ttf` | アプリにインストールして使う |
| `PocoPotaSans-VF.woff2` | Web で使う |
| `OFL.txt` | ライセンス |

収録文字は P O C T A p o c t a とスペースです。それ以外の文字は、ほかのフォントで表示されます。

## とろける

![とろけ軸の変化](docs/images/melt.png)

とろけ軸（`MELT`、0〜100）を上げると、文字がだんだん溶けて垂れていきます。

## プリンになる

![プリン軸の変化](docs/images/pudding.png)

プリン軸（`PDNG`、0〜100）を上げると、文字がプリンの形に変わり、上からカラメルが垂れてきます。

## プリンも、とろける

![プリンになった文字がとろける様子](docs/images/melt-pudding.png)

プリン軸を100にして、とろけ軸を上げると、カラメルが丸く垂れ、本体が裾へぼってりと広がります。

## 4つの味

![4つの味](docs/images/flavors.png)

形はそのままで、色だけが違う異体字です。スタイルセットで味をまとめて切り替えるか、アプリの字形パネルで1文字ずつ選べます。

| 味 | スタイルセット | 色 |
| --- | --- | --- |
| ノーマル | なし | 卵黄の濃いプリンに、カラメル |
| 抹茶 | `ss01` | 濃い抹茶に、抹茶ソース |
| ミルク | `ss02` | ミルクプリンに、カラメル |
| チョコ | `ss03` | ミルクチョコに、チョコソース |

## 使い方

Web では、CSS で軸と味を指定します。中身のテキストは普通の「PocoPota」のままなので、コピーや検索もそのまま使えます。

```css
@font-face {
  font-family: "PocoPota Sans";
  src: url("PocoPotaSans-VF.woff2") format("woff2");
}

h1 {
  font-family: "PocoPota Sans";
  font-feature-settings: "ss01";                  /* 抹茶味 */
  font-variation-settings: "MELT" 0, "PDNG" 0;
  transition: font-variation-settings .6s;
}
h1:hover {
  font-variation-settings: "MELT" 100, "PDNG" 0;  /* ホバーで溶ける */
}
```

Illustrator などのアプリでは、可変フォントの軸のスライダーで形を、OpenType パネルのスタイルセットか字形パネルで味を選びます。

| 対応していない環境 | 表示 |
| --- | --- |
| カラーフォントに非対応 | 文字色の1色で表示される |
| 可変フォントに非対応 | 通常の形（MELT 0、PDNG 0）で表示される |

## ビルド

フォントのファイルは、`sources/` のソース（UFO と designspace）から作ります。自分でビルドするときは、次のコマンドを使います。[uv](https://docs.astral.sh/uv/) が必要です。

```
./build.sh
```

`build/` に可変 TTF（`PocoPotaSans-VF.ttf`）と woff2（`PocoPotaSans-VF.woff2`）ができます。形式は TrueType の可変フォントで、カラーは COLRv0 と CPAL です。

## リポジトリの構成

| 場所 | 中身 |
| --- | --- |
| `sources/` | フォントのソース。4つのマスター（通常・とろけ・プリン・とろけプリン）の UFO と designspace |
| `editor/` | グリフを描くための、ブラウザで動くエディタ（[editor/README.md](editor/README.md)） |
| `demo/` | デモページ。`main` へのプッシュで GitHub Pages に公開される |
| `test/` | ビルドしたフォントをブラウザで確かめるページ |
| `scripts/` | グリフの形を検査するシートを作るスクリプト |
| `docs/` | 仕様書と制作の資料 |

## ライセンス

PocoPota Sans は [SIL Open Font License, Version 1.1](OFL.txt) で公開しています。
