# PocoPota Sans 仕様書

## 1. 概要

PocoPota Sans（ぽこぽたさんず）は、「PocoPotaさん」の複数形をネタにした、文字からプリンへ変化するカラー・バリアブルフォントです。文字はスライダーでとろけたりプリンになったりし、異体字で味違いのPocoPotaさんたちになります。

現在の開発用 `sources/` は英字29文字・基本記号6文字とスペースを収録しています。欧文アルファベット・数字・基本記号への拡張を進め、追加字形はレビュー後に `sources/` へ反映します。公開済みv1.1.1の収録範囲とは区別します。

### 1.1 成果物

| 成果物 | 中身 | 公開 |
| --- | --- | --- |
| 公開版フォント | TTF / woff2 | する |
| デモページ | スライダーと味の切り替えで遊べるページ。公開版フォントで動かす | する |

### 1.2 主な仕様値

| 項目 | 値 |
| --- | --- |
| 収録文字 | ABCDEFGILOPQRTV / abcdhilnopqrtv / ! , - . : ;、スペース（35文字＋スペース） |
| 味 | ノーマル、抹茶、ミルク、チョコの4種 |
| カラーグリフ | 35文字×4味＝140グリフ |
| 軸 | `MELT`（とろけ）、`PDNG`（プリン）。どちらも0〜100、既定値0 |
| マスター | 4つ：通常（0,0）、とろけ（100,0）、プリン（0,100）、とろけプリン（100,100） |
| カラー形式 | COLRv0＋CPAL、パレット1つ |
| 味の切り替え | スタイルセット `ss01`〜`ss03`、`salt` |

## 2. ユーザー向け機能

### 2.1 機能一覧

使う人ができることは「とろけさせる」「プリンにする」「味を変える」の3つです。どの機能も、アプリのOpenType機能とバリアブル軸の設定（WebならCSS）で指定します。中身のテキストは普通の「PocoPota」のままなので、コピーや検索も壊れません。

| 機能 | できること | 使い方 |
| --- | --- | --- |
| 収録文字 | 上記の英字29文字・基本記号6文字とスペース。それ以外の文字は別のフォントで表示される | 普通に打つ |
| とろける | 文字がだんだん溶けて垂れる | バリアブル軸 `MELT` 0〜100 |
| プリンになる | 文字がプリンの形に変わり、カラメルが垂れてくる | バリアブル軸 `PDNG` 0〜100 |
| 味を変える | 同じ形のまま、色違いの味の異体字になる（ノーマル＋3味） | スタイルセット `ss01`〜`ss03`、または字形パネルで個別に選ぶ |
| 味を混ぜる | 1文字ずつ別の味にする | 字形パネルで文字ごとに異体字を選ぶ |

### 2.2 使い方の例

```css
/* Webで使う場合の例 */
h1 {
  font-family: "PocoPota Sans";
  font-feature-settings: "ss01";              /* 抹茶味 */
  font-variation-settings: "MELT" 0, "PDNG" 0;
  transition: font-variation-settings .6s;
}
h1:hover { font-variation-settings: "MELT" 100, "PDNG" 0; }  /* ホバーで溶ける */
```

### 2.3 非対応環境での表示

| 環境 | 表示 |
| --- | --- |
| カラーフォントに非対応 | 単色（CSSの `color`）で表示される |
| バリアブルフォントに非対応 | 通常の形（MELT 0、PDNG 0）で表示される |

## 3. フォントの構成

TrueTypeアウトライン（`glyf`）のバリアブルフォントに、COLRv0＋CPALで色を付けます。味の違いは、アウトラインを共有して色だけが違う異体字で表し、スタイルセットで切り替えます。

### 3.1 テーブル構成

| 区分 | テーブル | 役割 |
| --- | --- | --- |
| 必須 | `head` `hhea` `maxp` `OS/2` `name` `post` `hmtx` `cmap` | メタ情報・字幅・文字の対応表 |
| 形 | `glyf` `loca` | アウトライン |
| 可変 | `fvar` `gvar` `avar` `STAT` | 軸・マスター間の差分・軸の進み方・軸の名前 |
| カラー | `COLR`（v0） `CPAL` | レイヤー構成・パレット |
| レイアウト | `GSUB` `GDEF` | 味の異体字（`ss01`〜`ss03`、`salt`） |

### 3.2 グリフ構成

| 種類 | 中身 | 例 |
| --- | --- | --- |
| cmap に載せる文字 | 1.2の収録文字。必須の `.notdef` も含める | `P` `space` |
| レイヤーグリフ（形） | 1文字につき、色ごとの部品。味がいくつあってもこの1セットだけ | `P.body` `P.caramel` |
| カラーグリフ（味） | 同じレイヤーグリフを指し、色番号だけが違うグリフ | `P`（ノーマル） `P.matcha` `P.milk` `P.choco` |

- 各カラーグリフ自身のアウトラインは、カラー非対応環境で表示する単色版にする
- レイヤーグリフも普通のグリフなので、`gvar` の差分がそのまま効く。カラメルが垂れる動きも、`P.caramel` のアウトラインが軸の値に応じて伸びることで表現する。形を共有しているので、すべての味に同じ動きが付く

### 3.3 軸とマスター

| タグ | 名前 | 範囲 | 既定値 | 動き |
| --- | --- | --- | --- | --- |
| `MELT` | とろけ | 0〜100 | 0 | 文字が溶けて垂れる |
| `PDNG` | プリン | 0〜100 | 0 | 文字がプリンの形になり、カラメルが垂れる |

- 独自軸なので、タグは大文字4文字にする。`STAT` で軸と値に名前を付ける
- マスターは1.2の4つとする。とろけプリンのマスターで、両軸を100にしたときの形を決める
- すべてのマスターでアウトラインの互換性を保つ。点の数と順番、輪郭の数と向き、始点を揃える。作業量と難しさの大半はここにある
- 名前付きインスタンス（Regular、Melting、Purin、MeltingPurin）を `fvar` に入れる
- どの味も同じアウトラインを使うので、溶け方はすべての味で共通になる

### 3.4 カラー（COLRv0＋CPAL）

- COLRv0を選んだのは、対応環境が最も広いため。グラデーションが必要になったらCOLRv1を検討する
- COLRには、カラーグリフ（`P`、`P.matcha` …）ごとに、どのレイヤーグリフを何番の色で塗るかを持たせる
- CPALのパレットは1つで、すべての味の色をそこに並べる（例：0・1＝ノーマルの本体とカラメル、2・3＝抹茶…）
- 味はグリフに固定されているので、パレットを切り替えても味は変わらない

### 3.5 GSUB

```fea
feature ss01 { featureNames { name "Matcha"; }; sub @base by @matcha; } ss01;
feature ss02 { featureNames { name "Milk"; };  sub @base by @milk;  } ss02;
feature ss03 { featureNames { name "Choco"; }; sub @base by @choco; } ss03;
feature salt {  # 字形パネル用の候補
  sub P from [P.matcha P.milk P.choco];
  sub O from [O.matcha O.milk O.choco];
  sub C from [C.matcha C.milk C.choco];
  sub T from [T.matcha T.milk T.choco];
  sub A from [A.matcha A.milk A.choco];
  sub p from [p.matcha p.milk p.choco];
  sub o from [o.matcha o.milk o.choco];
  sub c from [c.matcha c.milk c.choco];
  sub t from [t.matcha t.milk t.choco];
  sub a from [a.matcha a.milk a.choco];
} salt;
```

`salt` の置換（GSUBの1対多の選択）は左辺に1グリフしか取れないため、文字ごとに1行ずつ書く。

## 4. 制作と検証

### 4.1 ツールチェーン

| 工程 | ツール |
| --- | --- |
| デザイン | PocoPota エディタ（`editor/`。仕様は `docs/editor-spec.md`） |
| ソース | UFO（ufoLib2）＋ `features.fea` ＋ designspace |
| ビルド | fontmake（可変TTF。COLR/CPAL は UFO の lib のキーから作る）→ woff2 |
| 検証 | hb-shape / hb-view、ttx、FontGoggles、Wakamai Fondue、fontbakery |

### 4.2 検証

| 確かめること | 方法 |
| --- | --- |
| 字形の置換が変わっていないか | hb-shapeの出力をスナップショットとして比較し、CIで回す |
| マスターの互換性が崩れていないか（補間の破綻） | 軸の値ごとに描画した画像を比べる |
| 「COLRv0×バリアブル」がブラウザで動くか | Chrome・Safari・Firefoxの実機で確認する |
| 「COLRv0×バリアブル」がアプリで表示されるか | Illustratorで確認する |

## 5. 公開とライセンス

公開版フォントはGitHubで公開し、ライセンスはSIL Open Font License（OFL）とします。予約フォント名は付けません。

## 6. 次のステップ

最初に、P 1文字で「マスター4つ＋味の異体字4種」を試作し、ブラウザで動くか確かめます。

1. Pのアウトライン4つ（通常・とろけ・プリン・とろけプリン）を、点の数を揃えて描く
2. UFO＋designspace＋ビルドスクリプトの雛形を作る
3. COLRv0で味の異体字4種とss01〜ss03を付け、Illustratorとブラウザで表示を確認する
4. 残りの文字（O C T A、小文字）を作る
5. デモページを作る
