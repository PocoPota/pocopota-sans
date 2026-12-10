# PocoPota エディタ

PocoPota Sans のグリフを描くための、ブラウザで動くフォント制作ツールです。4つのマスター（通常・とろけ・プリン・とろけプリン）の輪郭をベジェ曲線で描き、軸のスライダーで補間した形と味の色を確かめ、fontmake でビルドできる UFO と designspace を `sources/` に書き出します。

マスターは、軸の端の値で描いた元の形です。可変フォントは、軸の値に応じてマスターの間の形を計算（補間）して表示します。PocoPota Sans の軸は `MELT`（とろける）と `PDNG`（プリンになる）の2つで、どちらも 0〜100 です。4つのマスターは、2つの軸がそれぞれ 0 か 100 の4つの組み合わせにあたります。

この README は全体像とデータ形式の説明です。決めた値や操作の一覧などの仕様は `docs/editor-spec.md` にあります。

## 1. 起動

uv（Python の環境）と bun（フロントエンドのパッケージ管理）が入っている必要があります。リポジトリの直下で次のコマンドを実行し、http://localhost:5173/ をブラウザで開きます。Ctrl+C で止まります。

```
./editor/dev.sh
```

`dev.sh` は、フロントエンドの依存関係を入れ（`bun install`）、サーバー（`server.py`、ポート 8765）と Vite の開発サーバー（ポート 5173）をまとめて起動します。

書き出したソースから可変フォントを作るときは、リポジトリの直下で次のコマンドを使います。`build/` に、可変 TTF（`PocoPotaSans-VF.ttf`）と、Web 用に圧縮した woff2（`PocoPotaSans-VF.woff2`）ができます。`build/` はビルドのたびに作り直します。

```
./build.sh
```

## 2. 全体像

### 2.1 データの流れ

![エディタのデータの流れ](overview.svg)

| 部分 | ファイル | 役割 |
| --- | --- | --- |
| ブラウザ | `web/src/main.ts`、`web/src/model.ts` | プロジェクトの JSON をメモリに持ち、編集と表示をすべて受け持つ |
| サーバー | `server.py` | 保存（Cmd+S）と起動時の読み込みのときだけ働く。JSON と UFO を相互に変換し、描かなくてよいグリフや設定を自動で作る |
| fontmake | エディタの外 | `sources/` を読んで可変 TTF を作る |

### 2.2 部品のグリフが重なる所

![部品のグリフが、どこで重なるか](glyph-flow.svg)

部品のグリフ（`P.body`、`P.caramel`）は、UFO の中でも TTF の中でも、最後まで別々のグリフです。部品が重なるのは、次の2か所だけです。

| | いつ | 何をするか | 使う場面 |
| --- | --- | --- | --- |
| A | 保存のとき（サーバー） | 部品の輪郭を `P` に並べて入れ、単色版を作る（4.2） | カラーに対応していない環境 |
| B | 表示のとき（ブラウザやアプリ） | COLR に書かれた重ね方に従って、部品のグリフを CPAL の色で下から順に塗り重ねる | カラーに対応している環境 |

B の手順は、次のとおりです。

1. 文字「P」を、cmap でグリフ `P` に対応させる。
2. スタイルセット `ss01` がオンなら、GSUB で `P` を `P.matcha` に置き換える。
3. COLR で、`P.matcha` の重ね方（`P.body` に色2、`P.caramel` に色3）を引く。
4. gvar で、各部品のグリフを軸の値（MELT、PDNG）の形に変形する。
5. CPAL で、色番号を実際の色に直す。
6. 部品を下から順に塗り重ねる。

カラーに対応していない環境では、3〜6 の代わりに、`P.matcha` が参照する `P` の単色版（A）を、軸の値の形に変形して文字色で塗ります。エディタのプレビューも、B と同じく部品を下から順に色を付けて重ねて描きます（`main.ts` の `glyphSvg`）。

## 3. データ形式

### 3.1 エディタの中の JSON

ブラウザとサーバーは、次の形の JSON をやり取りします。例は、P の本体の輪郭に、直線の点から曲線で次の点へ進む1本の線分がある場合です（短くするため、座標は通常ととろけのマスターだけ、パレットはノーマル味だけを示しています）。

```json
{
  "glyphs": [
    {
      "name": "P", "unicode": 80,
      "advance": { "regular": 600, "melting": 600, "purin": 640, "meltpurin": 640 },
      "parts": {
        "body": [
          { "points": [
              { "type": "line",     "smooth": false, "pos": { "regular": [100, 0],   "melting": [100, -120] } },
              { "type": "offcurve", "smooth": false, "pos": { "regular": [200, 0],   "melting": [200, -120] } },
              { "type": "offcurve", "smooth": false, "pos": { "regular": [300, 40],  "melting": [300, -60] } },
              { "type": "curve",    "smooth": true,  "pos": { "regular": [300, 100], "melting": [300, 0] } }
          ] }
        ],
        "caramel": []
      }
    }
  ],
  "palette": { "normal": { "body": "#f6d98aff", "caramel": "#8a4b1cff" } }
}
```

各項目の中身は次のとおりです。

| 項目 | 中身 |
| --- | --- |
| `glyphs` | 収録文字の10グリフを、P O C T A p o c t a の順に並べた配列 |
| `glyphs[].name` | グリフ名。UFO のグリフ名と同じで、部品のレイヤーグリフは `P.body` のように、この名前に部品名を付けて作る |
| `glyphs[].unicode` | 文字コード（10進数）。80 は U+0050（P） |
| `glyphs[].advance` | 字幅（フォント単位）。マスターごとに持つ |
| `glyphs[].parts` | 部品（`body`、`caramel`）ごとの輪郭の配列。まだ輪郭を描いたことのない部品は、キーを持たない |
| `parts.<部品>[].points` | 輪郭1つの点の並び。最初の点が始点で、最後の点から最初の点へ戻って閉じる |
| `points[].type` | 点の種類（下の表） |
| `points[].smooth` | 曲線上の点で、前後の制御点が点をはさんで一直線に並ぶ（曲線が折れない）印 |
| `points[].pos` | マスターごとの座標 `[x, y]`（フォント単位。1 em = 1000、y は上向き、ベースラインが 0） |
| `palette` | 味（`normal`、`matcha`、`milk`、`choco`）ごと・部品ごとの色。`#rrggbbaa` の16進数で、末尾の2桁は不透明度 |

点の並びと種類は全マスターで1つだけ持ち、座標（`pos`）だけをマスターごとに持ちます。可変フォントは、全マスターで点の数・順番・種類が揃っていないと補間できません。この形なら、どう編集しても揃った状態が崩れません。

点の種類は、UFO の GLIF と同じ意味です。

| `type` | 意味 |
| --- | --- |
| `line` | 直前の曲線上の点から、直線で来る点 |
| `curve` | 3次ベジェで来る点。直前に制御点が必ず2つ並び、その前の曲線上の点から、2つの制御点に引き寄せられた曲線で来る |
| `offcurve` | 制御点。曲線が引き寄せられる方向を決める点で、曲線そのものはこの点を通らない |

上の例では、1つ目の点（`line`）が線分の始点、2つ目と3つ目（`offcurve`）が制御点、4つ目（`curve`）が終点です。輪郭は閉じているので、最後の点から最初の点へ戻る線分もあり、その種類は最初の点の `type` が決めます。

### 3.2 UFO

UFO は、1つのマスターのフォントを1つのフォルダに収める形式です。フォントの情報は plist（Apple の、キーと値を書く XML の形式）で、グリフは1つずつ `.glif`（GLIF という XML の形式）のファイルで持ちます。保存すると、サーバーが `sources/` にマスターごとの UFO を書きます。保存のたびにすべてのファイルを書き直すので、UFO を手で直しても次の保存で消えます。

```
sources/
├ PocoPotaSans-Regular.ufo/        通常。カラーの設定もここに書く
│  ├ metainfo.plist                 UFO のバージョン
│  ├ fontinfo.plist                 フォント名、unitsPerEm 1000、ascender 800 など
│  ├ lib.plist                      グリフの並び順、カラーの設定（3.3）
│  ├ layercontents.plist            UFO の中のレイヤーの一覧（このエディタでは1つだけ）
│  ├ features.fea                   味の切り替え（3.4）
│  └ glyphs/                        グリフごとの .glif ファイル
├ PocoPotaSans-Melting.ufo/        とろけ（中身の構成は Regular と同じ）
├ PocoPotaSans-Purin.ufo/          プリン
├ PocoPotaSans-MeltingPurin.ufo/   とろけプリン
└ PocoPotaSans.designspace         4つの UFO をまとめる設計図（3.5）
```

`.glif` のファイル名は、グリフ名の大文字のあとに `_` を付けたものです。小文字には何も付けません。

| グリフ名 | ファイル名 |
| --- | --- |
| `P` | `P_.glif` |
| `p` | `p.glif` |
| `P.body` | `P_.body.glif` |
| `p.body` | `p.body.glif` |

これは、大文字と小文字だけが違うグリフのファイルを、別のファイルにするための UFO の決まりです。macOS や Windows の標準のファイルシステムは、ファイル名の大文字と小文字を区別しません。`_` を付けずに `P.glif` と `p.glif` を作ると、この2つは同じファイルとして扱われ、後から書いたほうが先のほうを上書きしてしまいます。大文字のほうに `_` を付けて `P_.glif` にすれば、`p.glif` と名前が違うので、両方を残せます。

1つの UFO には、次のグリフが入ります。

| グリフ | 中身 | 作り方 |
| --- | --- | --- |
| `P.body`、`P.caramel` | 部品ごとの輪郭（レイヤーグリフ） | JSON の部品の点を書き出す（4.3） |
| `P` | 文字コード U+0050 を持つ。輪郭は部品を並べた単色版で、カラーに対応していない環境で表示される | サーバーが自動で作る（4.2） |
| `P.matcha`、`P.milk`、`P.choco` | `P` を参照するコンポーネント（ほかのグリフの形をそのまま置く指定）だけを持つ | サーバーが自動で作る（4.2） |
| `.notdef` | フォントにない文字の代わりに表示する四角。どのフォントにも必須 | サーバーが自動で作る（4.2） |
| `space` | 空白（U+0020）。輪郭はなく、字幅だけを持つ | サーバーが自動で作る（4.2） |

`.glif` ファイルには、JSON の点を1つのマスターの座標で書きます。次の例は、3.1 の JSON の4つの点を、通常のマスターの座標で書いたものです（輪郭の一部だけを示しています）。

```xml
<glyph name="P.body" format="2">
  <advance width="600"/>
  <outline>
    <contour>
      <point x="100" y="0" type="line"/>
      <point x="200" y="0"/>
      <point x="300" y="40"/>
      <point x="300" y="100" type="curve" smooth="yes"/>
    </contour>
  </outline>
</glyph>
```

| 要素 | 意味 |
| --- | --- |
| `<advance width>` | 字幅 |
| `<contour>` | 輪郭1つ。中の `<point>` を順につなぎ、最後の点から最初の点へ戻って閉じる |
| `<point type="line">`、`type="curve"` | 曲線上の点。種類の意味は 3.1 の `type` と同じ |
| `<point>`（`type` なし） | 制御点 |
| `smooth="yes"` | 3.1 の `smooth` と同じ |

味のグリフは輪郭を持たず、`P` を参照するコンポーネントだけを書きます。

```xml
<glyph name="P.matcha" format="2">
  <advance width="600"/>
  <outline>
    <component base="P"/>
  </outline>
</glyph>
```

### 3.3 カラーの設定

カラーフォントの色は、TTF の2つのテーブルで表します。

- COLR：グリフごとに、どのグリフ（部品）を、何番の色で、下から順に重ねるかの表。
- CPAL：色番号ごとの実際の色の表（パレット）。

エディタは、ufo2ft（fontmake の内部）がこの2つを作るためのキーを、通常のマスターの `lib.plist` に書きます。値は、エディタのパレットとグリフの部品から、保存のたびに作り直します（4.4）。

| キー | 中身 | 値の例 |
| --- | --- | --- |
| `com.github.googlei18n.ufo2ft.colorPalettes` | パレットの配列（→ CPAL）。パレットは1つで、色番号の順に RGBA（各 0〜1 の小数）を並べる。色番号 = 味の番号 × 2 + 部品の番号（味はノーマル・抹茶・ミルク・チョコの順、部品は本体・カラメルの順に 0 から数える） | `[[[0.9647, 0.851, 0.5412, 1.0], [0.5412, 0.2941, 0.1098, 1.0], …]]` |
| `com.github.googlei18n.ufo2ft.colorLayers` | グリフ名ごとに、重ねるレイヤーグリフと色番号の組を、下から順に並べたもの（→ COLR） | `{"P": [["P.body", 0], ["P.caramel", 1]], "P.matcha": [["P.body", 2], ["P.caramel", 3]], …}` |

`P` と `P.matcha` は同じレイヤーグリフを指し、色番号だけが違います。形を共有しているので、軸で変形しても4つの味は同じ形になります。

### 3.4 `features.fea`

`features.fea` は、OpenType の機能（文字を打ったときに、どのグリフを表示するかの置き換えの規則）を書くための専用の言語のファイルです。fontmake はこれを読み、TTF の GSUB テーブル（グリフを置き換える規則の表）を作ります。PocoPota Sans では、味の切り替えだけをここに書きます。

サーバーは保存のたびに、次の内容のファイルを作り直します（4.5）。手で直しても次の保存で消えるので、変えるときは `server.py` の `build_features` を直します。

```fea
languagesystem DFLT dflt;

@base = [P O C T A p o c t a];
@matcha = [P.matcha O.matcha C.matcha T.matcha A.matcha p.matcha o.matcha c.matcha t.matcha a.matcha];
@milk = [P.milk O.milk C.milk T.milk A.milk p.milk o.milk c.milk t.milk a.milk];
@choco = [P.choco O.choco C.choco T.choco A.choco p.choco o.choco c.choco t.choco a.choco];

feature ss01 { featureNames { name "Matcha"; }; sub @base by @matcha; } ss01;
feature ss02 { featureNames { name "Milk"; }; sub @base by @milk; } ss02;
feature ss03 { featureNames { name "Choco"; }; sub @base by @choco; } ss03;

feature salt {
  sub P from [P.matcha P.milk P.choco];
  sub O from [O.matcha O.milk O.choco];
  （C T A p o c t a も同じ形で1行ずつ）
} salt;
```

書き方の意味は次のとおりです。

| 書き方 | 意味 |
| --- | --- |
| `languagesystem DFLT dflt;` | 置き換えの規則を、すべての文字体系・言語に当てる |
| `@base = [ … ];` | グリフの一覧（クラス）に名前を付ける。`@base` は打った文字そのもの、`@matcha` などは味の異体字 |
| `feature ss01 { … } ss01;` | 機能 `ss01` の中身を書く。`ss01`〜`ss20` はスタイルセット（まとめて切り替える異体字の組）のための決まった名前 |
| `featureNames { name "Matcha"; };` | スタイルセットに付ける表示名。対応するアプリでは、メニューに「Matcha」と出る |
| `sub @base by @matcha;` | `@base` の n 番目のグリフを、`@matcha` の n 番目のグリフに置き換える。位置で対応させるので、各クラスは同じ文字の順に並べる |
| `feature salt { … } salt;` | 機能 `salt`（Stylistic Alternates）。字形パネルで、1文字ずつ異体字を選ぶときの候補になる |
| `sub P from [P.matcha P.milk P.choco];` | P の候補として、3つの異体字を並べる。この「1つを複数の候補から選ぶ」置き換えは左辺に1グリフしか書けないので、文字ごとに1行ずつ書く |

使う側は、次の方法で味を選びます。

- Web：CSS で `font-feature-settings: "ss01";`（抹茶）のように指定する。`ss02` はミルク、`ss03` はチョコ。
- Illustrator などのアプリ：OpenType パネルでスタイルセットを選ぶか、字形パネルで1文字ずつ異体字を選ぶ（`salt` の候補）。

### 3.5 designspace

designspace は、可変フォントの軸と、各マスターの UFO が軸のどの位置にあるかを書いた XML ファイルです。fontmake はこれを読んで、4つの UFO から1つの可変 TTF を作ります。保存のたびに作り直します。

| 軸のタグ | 軸の名前 | 範囲 | 既定値 |
| --- | --- | --- | --- |
| `MELT` | Melt（日本語名 とろけ） | 0〜100 | 0 |
| `PDNG` | Pudding（日本語名 プリン） | 0〜100 | 0 |

| UFO | MELT | PDNG | 名前付きインスタンス |
| --- | --- | --- | --- |
| `PocoPotaSans-Regular.ufo` | 0 | 0 | Regular |
| `PocoPotaSans-Melting.ufo` | 100 | 0 | Melting |
| `PocoPotaSans-Purin.ufo` | 0 | 100 | Purin |
| `PocoPotaSans-MeltingPurin.ufo` | 100 | 100 | MeltingPurin |

名前付きインスタンスは、アプリのスタイルのメニューに出る、軸の値に付けた名前です。

### 3.6 TTF のテーブルとの対応

TTF は、役割ごとのテーブル（4文字の名前の付いたデータの塊）の集まりです。エディタのデータは、ビルドすると次のテーブルに入ります。

| エディタのデータ | テーブル | テーブルの役割 |
| --- | --- | --- |
| 通常のマスターの輪郭 | `glyf` | グリフの輪郭。3次ベジェは2次ベジェに変換される |
| ほかの3マスターの座標 | `gvar` | 軸の値に応じて、`glyf` の各点をどれだけ動かすか |
| 字幅 | `hmtx`、`HVAR` | 字幅（`hmtx`）と、軸の値に応じた字幅の変化（`HVAR`） |
| 軸と名前付きインスタンス | `fvar`、`STAT` | 軸の範囲と名前付きインスタンス（`fvar`）、アプリに見せる軸と値の名前（`STAT`） |
| `colorLayers` | `COLR` | 部品の重ね方と色番号 |
| `colorPalettes` | `CPAL` | 色番号ごとの色 |
| `features.fea` | `GSUB` | グリフの置き換えの規則（味の切り替え） |
| 文字コード | `cmap` | 文字コードから、表示するグリフへの対応 |

## 4. サーバーの処理

サーバー（`server.py`）は、ブラウザから保存（`PUT /api/project`）と読み込み（`GET /api/project`）の要求を受けたときだけ動きます。保存では、3.1 の JSON から 3.2〜3.5 のファイルを作ります。読み込みでは、その逆に UFO から JSON を組み立てます。

### 4.1 保存の流れ

`save_project` が、次の順に処理します。

1. グリフ名の一覧から、`features.fea` の中身を作る（4.5）。4つの UFO で同じ中身を使う。
2. マスターごとに、UFO を組み立てる（4.2）。
3. 組み立てた UFO を、`sources/` にフォルダごと上書きで保存する。前の保存で書いたファイルは残らない。
4. designspace を書く（4.6）。

```python
def save_project(project):
    features = build_features([g["name"] for g in project["glyphs"]])
    for master_id, style, _, _ in MASTERS:              # regular, melting, purin, meltpurin
        build_font(project, master_id, style, features).save(ufo_path(style), overwrite=True)
    build_designspace().write(SOURCES / "PocoPotaSans.designspace")
```

### 4.2 1つのマスターの UFO を組み立てる

`build_font` は、JSON のうち、指定されたマスターの座標と字幅だけを使って、1つの UFO を組み立てます。グリフは次の順に作ります。

| 順 | グリフ | 処理 |
| --- | --- | --- |
| 1 | `.notdef` | 字幅 500 の四角を作る。外側の輪郭を反時計回り、内側を時計回りに描くので、内側が抜けて枠だけになる |
| 2 | `space` | 字幅 250 と文字コード U+0020 だけを持つグリフを作る |
| 3 | 文字のグリフ（`P` など） | 字幅と文字コードを持つグリフを作る |
| 4 | レイヤーグリフ（`P.body` など） | JSON の部品ごとに、その部品の輪郭を書き出したグリフを作る（4.3）。字幅は文字のグリフと同じ |
| 5 | 文字のグリフの単色版 | 4で書き出した部品の輪郭を、部品の順（本体、カラメル）に、文字のグリフにも入れる |
| 6 | 味のグリフ（`P.matcha` など） | `P` を参照するコンポーネント1つだけのグリフを作る。字幅は `P` と同じ |

3〜6 は、収録文字の10グリフのそれぞれについて行います。最後に、フォント情報（フォント名、`unitsPerEm` など）、グリフの並び順、`features.fea` を入れます。通常のマスターの UFO にだけ、カラーの設定（4.4）を入れます。

単色版（5）とコンポーネント（6）は、どちらもマスター間の互換性を自動で保つための作り方です。単色版は部品と同じ輪郭を並べただけなので、点の数と並びが部品と同じく揃います。コンポーネントは輪郭を持たないので、揃える点がありません。

```python
for part in PARTS:                                       # body, caramel
    if part not in glyph["parts"]:
        continue
    layer = font.newGlyph(f"{name}.{part}")              # 4. レイヤーグリフ
    layer.contours.extend(to_ufo_contour(c, master_id) for c in glyph["parts"][part])
    base.contours.extend(to_ufo_contour(c, master_id) for c in glyph["parts"][part])   # 5. 単色版
for flavor in FLAVORS[1:]:                               # matcha, milk, choco
    flavored = font.newGlyph(f"{name}.{flavor}")         # 6. 味のグリフ
    flavored.components.append(Component(baseGlyph=name))
```

### 4.3 点を書き出す

`to_ufo_contour` は、JSON の輪郭1つを、指定されたマスターの座標で GLIF の輪郭に直します。

- 座標は四捨五入して整数にする。エディタの中では、点を分けたときなどに小数になることがある。
- `offcurve` の点は、`type` を付けずに書く（GLIF の制御点）。`line` と `curve` はそのまま `type` に書く。
- `smooth` は、曲線上の点にだけ付ける。

```python
point_type = None if p["type"] == "offcurve" else p["type"]
Point(round(x), round(y), type=point_type, smooth=p["smooth"] and point_type is not None)
```

### 4.4 カラーの設定を作る

`build_color_lib` は、3.3 の2つのキーの値を作ります。

1. パレット：4味×2部品の8色を、色番号の順に並べる。色番号は 味の番号 × 2 + 部品の番号。色は `#rrggbbaa` から、RGBA の 0〜1 の小数に直す。
2. レイヤー：部品を1つ以上持つ文字について、文字のグリフと3つの味のグリフのそれぞれに、持っている部品のレイヤーグリフを部品の順に並べ、その味の色番号を付ける。部品を持つかどうかは、JSON の `parts` にその部品のキーがあるかで決める。一度輪郭を描いてから全部消した部品も、キーが残るので含まれる。部品を1つも持たない文字は入れない（カラーにならず、輪郭のない文字になる）。

```python
for flavor in FLAVORS:                                   # normal, matcha, milk, choco
    layers[flavor_glyph_name(glyph["name"], flavor)] = [
        [f"{glyph['name']}.{part}", palette_index(flavor, part)] for part in used
    ]
# 例：layers["P.matcha"] = [["P.body", 2], ["P.caramel", 3]]
```

### 4.5 `features.fea` を作る

`build_features` は、収録文字のグリフ名の一覧から、3.4 の全文を組み立てます。`@base` には文字のグリフ名を、`@matcha` などには同じ順に味の接尾辞を付けたグリフ名を並べます。`salt` は、文字ごとに1行ずつ書きます。

### 4.6 designspace を書く

`build_designspace` は、3.5 の2つの軸を書き、4つのマスターのそれぞれについて、UFO のファイル名と軸上の位置（ソース）、同じ位置の名前付きインスタンスを書きます。

### 4.7 読み込み

`load_project` が、次の順に JSON を組み立てます。

1. 通常のマスターの UFO（`PocoPotaSans-Regular.ufo`）がなければ、収録文字だけを持つ空のプロジェクトを返す。
2. 4つの UFO を開く。
3. 収録文字ごとに、各マスターの文字のグリフから字幅を読む。
4. 収録文字ごとに、通常のマスターに `P.body` などのレイヤーグリフがあれば、その部品の輪郭を読む（`read_contours`）。4つのマスターの同じレイヤーグリフを、輪郭の番号と点の番号で対応させ、座標を `pos` にまとめる。
5. 通常のマスターのカラーの設定から、パレットの色を読む。

4では、マスター間で輪郭の数・点の数・点の種類（制御点かどうか）が揃っているかを確かめ、揃っていなければ、グリフ名を示してエラーを返します。エディタで描いた UFO は揃っていますが、UFO を手で直した場合などに、補間できない状態のまま読み込むのを防ぐためです。単色版、味のグリフ、`features.fea` は読まずに、次の保存で作り直します。

## 5. ブラウザの処理

### 5.1 点の並びを曲線として描く

`model.ts` の `contourPath` は、点の並びを SVG のパスの命令に直して、画面に描きます。点を順に見て制御点をためておき、次の曲線上の点が来たら線分を1本確定します。輪郭は閉じているので、最後に始めの点まで1周します。次のコードは、要点だけを残して簡略化したものです。

```ts
if (p.type === "offcurve") { buf.push(at(p)); continue; }  // 制御点はためる
if (buf.length === 2) d += `C${c1} ${c2} ${p}`;            // 制御点2つ → 3次ベジェ
else                  d += `L${p}`;                         // 0個 → 直線
```

`C` と `L` は SVG のパスの命令で、`C 制御点1 制御点2 終点` は3次ベジェ、`L 終点` は直線を、いまの位置から引きます。

### 5.2 点を足す

点を足す操作は、全マスターに同時に入れます。`model.ts` の `splitSegment` は、各マスターの線分を同じ比率 t で分けます（de Casteljau 法）。t は線分上の位置の割合で、始点が 0、終点が 1 です。分けた2本は元の曲線と同じ形なので、どのマスターでも見た目を変えずに点だけが増えます。

```
始点 p0、制御点 c1・c2、終点 p3 の線分を t で分ける
  a = p0〜c1 の t の点、b = c1〜c2 の t の点、c = c2〜p3 の t の点
  d = a〜b の t の点、e = b〜c の t の点、mid = d〜e の t の点
→ 前半 p0, a, d, mid ／ 後半 mid, e, c, p3
```

### 5.3 線分を曲げる

3次ベジェで2つの制御点を同じだけ（Δ）動かすと、比率 t の位置の点は 3t(1−t)Δ 動きます。`main.ts` の `bendSegment` は、掴んだ点がマウスの動きどおりに動くように、制御点をその逆数の倍率で動かします。

```ts
const k = 1 / (3 * t * (1 - t));   // t = 0.5 なら 1.33 倍
```

### 5.4 補間

`model.ts` の `lerp4` は、プレビューの形を可変フォントと同じ式で計算します。m = MELT / 100、p = PDNG / 100 で、r・me・pu・mp は、それぞれ通常・とろけ・プリン・とろけプリンのマスターでの、同じ点の座標です。

```ts
r + m*(me - r) + p*(pu - r) + m*p*(mp - me - pu + r)
//  とろけの差   プリンの差    両方を足しても届かない残り（とろけプリンのマスターの分）
```

## 6. コードの読み方

フォントとベジェ曲線に関わる所には、読む順番の番号を付けたコメント（`【読む 番号】`）を入れてあります。番号で検索すると、その箇所に移れます。

| 番号 | ファイル | 関数・箇所 | 分かること |
| --- | --- | --- | --- |
| 1 | `web/src/model.ts` | `Point` の型 | 輪郭の構造を全マスターで1つだけ持つ理由 |
| 2 | `server.py` | `build_font` | 1つのマスターの UFO に入るグリフ |
| 3 | `server.py` | `to_ufo_contour` | GLIF の点の書き方 |
| 4 | `server.py` | `build_color_lib` | COLR と CPAL の中身、色番号の決め方 |
| 5 | `server.py` | `build_features` | GSUB の置換の書き方と制約 |
| 6 | `server.py` | `build_designspace` | designspace から fvar・gvar ができる流れ |
| 7 | `server.py` | `read_contours` | 読み込み時の互換性の検査 |
| 8 | `web/src/model.ts` | `contourPath` | 点の並びを曲線として描く手順 |
| 9 | `web/src/model.ts` | `Segment`、`segments` | 線分の切り出し方 |
| 10 | `web/src/model.ts` | `bezierAt`、`splitSegment` | de Casteljau 法 |
| 11 | `web/src/model.ts` | `normalize` | 点の種類を並びから決め直す規則 |
| 12 | `web/src/model.ts` | `lerp4` | 補間の式 |
| 13 | `web/src/model.ts` | `reverseContour` | 輪郭の向きと、穴が抜ける理由 |
| 14 | `web/src/main.ts` | `bendSegment` | 線分を曲げるときの倍率 |
| 15 | `web/src/main.ts` | `penDrag` | ペンのドラッグで smooth な点ができる仕組み |
| 16 | `web/src/main.ts` | `moveSelectionIn` | smooth な点の制御点を一直線に保つ方法 |
| 17 | `web/src/main.ts` | `movedMasters` | 全マスターで同じ量だけ動かす理由 |
| 18 | `web/src/main.ts` | `renderCanvas` の下敷き | Outfit の下敷きの em をそろえる方法 |

全部を読む時間がないときは、1 → 2 → 4 → 8 → 10 → 12 の順に読むと、データの持ち方、UFO と COLR の組み立て、ベジェ曲線、補間の要点をつかめます。

## マスターへのレビューコメント

輪郭編集とは別に、各文字の4マスターを並べてコメントできる単体HTMLを生成できます。

```sh
.venv/bin/python scripts/glyph_review.py --sources sources --label '正式sources'
```

試作を確認する場合は、`--sources` に対象の `sources-candidate` ディレクトリを指定します。生成先は `reports/glyph-review-日時.html` です。ブラウザで直接開けます。画像・字形データはHTML内に含まれ、サーバー接続は不要です。

- 文字を選び、各マスターを「未確認」「OK」「要修正」で分類し、コメントを入力します。
- 本体／カラメルの表示切り替え、拡大、文字共通・全体共通のコメントも利用できます。
- 入力内容は対象データのハッシュごとにブラウザ内へ保存します。保存できない環境では画面に通知します。
- 「レビューJSONを書き出す」でバックアップし、修正を依頼するチャットに添付してください。「コメントをコピー」からテキストでも渡せます。
- 「JSONから再開」は同じ字形データのレビューのみを受け付けます。入力済みの場合は置き換えの確認が表示されます。

JSONには `snapshotId`、対象ソース、文字とUnicode、マスターの軸値、全体・文字共通のコメント、および `entries["グリフ名/マスターID"]` ごとの状態とコメントが含まれます。レビューUIはフォントソースを変更しません。
