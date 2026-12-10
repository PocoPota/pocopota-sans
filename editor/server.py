"""PocoPota エディタのサーバー。UFO と designspace の読み書きを受け持つ。"""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import ufoLib2
from fontTools.designspaceLib import (
    AxisDescriptor,
    DesignSpaceDocument,
    InstanceDescriptor,
    SourceDescriptor,
)
from ufoLib2.objects import Component, Contour, Point

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / "sources"
PORT = 8765

FAMILY = "PocoPota Sans"
COPYRIGHT = "Copyright 2026 PocoPota (https://github.com/PocoPota/pocopota-sans)"
LICENSE = ("This Font Software is licensed under the SIL Open Font License, Version 1.1. "
           "This license is available with a FAQ at: https://openfontlicense.org")
LICENSE_URL = "https://openfontlicense.org"
VERSION = (1, 101)   # フォントのバージョン（1.101）。Release のタグ v1.1.1 と合わせる
UNITS_PER_EM = 1000
METRICS = {"ascender": 800, "descender": -200, "capHeight": 700, "xHeight": 500}
DEFAULT_ADVANCE = 600
SPACE_ADVANCE = 250

GLYPHS = [("P", 0x50), ("O", 0x4F), ("C", 0x43), ("T", 0x54), ("A", 0x41),
          ("p", 0x70), ("o", 0x6F), ("c", 0x63), ("t", 0x74), ("a", 0x61)]
# 承認済みの欧文拡張。読み込み・再保存で追加文字を落とさない。
GLYPHS += [('E', 69), ('F', 70), ('I', 73), ('L', 76), ('h', 104), ('l', 108), ('n', 110),
 ('r', 114), ('i', 105), ('period', 46), ('comma', 44), ('colon', 58),
 ('semicolon', 59), ('hyphen', 45), ('exclam', 33), ('B', 66), ('D', 68), ('R', 82),
 ('b', 98), ('q', 113), ('d', 100), ('V', 86), ('v', 118), ('G', 71), ('Q', 81)]
PARTS = ["body", "caramel"]
FLAVORS = ["normal", "matcha", "milk", "choco"]  # normal は接尾辞なし
FEATURE_NAMES = {"matcha": "Matcha", "milk": "Milk", "choco": "Choco"}

# マスター: (ID, styleName, MELT, PDNG)
MASTERS = [("regular", "Regular", 0, 0), ("melting", "Melting", 100, 0), ("purin", "Purin", 0, 100),
           ("meltpurin", "MeltingPurin", 100, 100)]
AXES = [("MELT", "Melt", "とろけ"), ("PDNG", "Pudding", "プリン")]

# 色の初期値（仮）
DEFAULT_PALETTE = {
    "normal": {"body": "#f6d98aff", "caramel": "#8a4b1cff"},
    "matcha": {"body": "#9cc46aff", "caramel": "#4f6b2aff"},
    "milk": {"body": "#fbf3e4ff", "caramel": "#c9925aff"},
    "choco": {"body": "#7a4a2eff", "caramel": "#3b2114ff"},
}

COLOR_PALETTES_KEY = "com.github.googlei18n.ufo2ft.colorPalettes"
COLOR_LAYERS_KEY = "com.github.googlei18n.ufo2ft.colorLayers"


def ufo_path(style: str) -> Path:
    return SOURCES / f"PocoPotaSans-{style}.ufo"


def flavor_glyph_name(base: str, flavor: str) -> str:
    return base if flavor == "normal" else f"{base}.{flavor}"


def palette_index(flavor: str, part: str) -> int:
    return FLAVORS.index(flavor) * len(PARTS) + PARTS.index(part)


def hex_to_rgba(value: str) -> list[float]:
    value = value.lstrip("#")
    if len(value) == 6:
        value += "ff"
    return [round(int(value[i:i + 2], 16) / 255, 4) for i in range(0, 8, 2)]


def rgba_to_hex(rgba: list[float]) -> str:
    return "#" + "".join(f"{round(c * 255):02x}" for c in rgba)


# ---- 読み込み ----

def empty_project() -> dict:
    return {
        "glyphs": [
            {"name": name, "unicode": code,
             "advance": {m[0]: DEFAULT_ADVANCE for m in MASTERS}, "parts": {}}
            for name, code in GLYPHS
        ],
        "palette": json.loads(json.dumps(DEFAULT_PALETTE)),
    }


def read_contours(glyphs_by_master: dict, glyph_name: str) -> list:
    """すべてのマスターの同じグリフを点の番号で対応させ、マスター共有の輪郭にまとめる。"""
    # 【読む 7】UFO の読み込みと、マスター間の互換性
    # 可変フォントの gvar は「既定のマスターの i 番目の点が、ほかのマスターでどれだけずれるか」を
    # 点の番号 i で持つ。そのため、輪郭の数・点の数・点の種類（曲線上の点か制御点か）が
    # 全マスターで揃っていないと補間できない。ここでは regular を基準に、ほかのマスターの
    # 同じ番号の点を集め、揃っていなければエラーにする。
    regular = glyphs_by_master["regular"]
    contours = []
    for ci, contour in enumerate(regular.contours):
        points = []
        for pi, point in enumerate(contour.points):
            pos = {}
            for master_id, glyph in glyphs_by_master.items():
                if ci >= len(glyph.contours) or len(glyph.contours[ci].points) != len(contour.points):
                    raise ValueError(f"{glyph_name}: マスター {master_id} の輪郭や点の数が揃っていません")
                other = glyph.contours[ci].points[pi]
                if (other.type is None) != (point.type is None):
                    raise ValueError(f"{glyph_name}: マスター {master_id} の点の種類が揃っていません")
                pos[master_id] = [other.x, other.y]
            points.append({
                "type": point.type if point.type in ("line", "curve") else "offcurve",
                "smooth": bool(point.smooth),
                "pos": pos,
            })
        contours.append({"points": points})
    for master_id, glyph in glyphs_by_master.items():
        if len(glyph.contours) != len(regular.contours):
            raise ValueError(f"{glyph_name}: マスター {master_id} の輪郭の数が揃っていません")
    return contours


def load_project() -> dict:
    if not ufo_path("Regular").exists():
        return empty_project()
    fonts = {m[0]: ufoLib2.Font.open(ufo_path(m[1])) for m in MASTERS}
    regular = fonts["regular"]
    project = empty_project()
    for glyph in project["glyphs"]:
        name = glyph["name"]
        if name in regular:
            glyph["advance"] = {mid: fonts[mid][name].width for mid in fonts}
        for part in PARTS:
            layer_name = f"{name}.{part}"
            if layer_name in regular:
                glyph["parts"][part] = read_contours({mid: fonts[mid][layer_name] for mid in fonts}, layer_name)
    palettes = regular.lib.get(COLOR_PALETTES_KEY)
    if palettes:
        for flavor in FLAVORS:
            for part in PARTS:
                index = palette_index(flavor, part)
                if index < len(palettes[0]):
                    project["palette"][flavor][part] = rgba_to_hex(palettes[0][index])
    return project


# ---- 書き出し ----

def to_ufo_contour(contour: dict, master_id: str) -> Contour:
    # 【読む 3】エディタの点を GLIF（UFO のグリフ形式）の点に直す
    # GLIF の点は、曲線上の点が type="line"（直前から直線）か type="curve"（直前の制御点2つを
    # 使う3次ベジェの終点）を持ち、制御点は type を持たない（None）。
    # 輪郭は閉じていて、最後の点から最初の点へ戻る線分も、同じ規則で最初の点の type が決める。
    # smooth は曲線上の点にだけ意味がある（前後の制御点が一直線に並ぶ印）。
    points = []
    for p in contour["points"]:
        x, y = p["pos"][master_id]
        point_type = None if p["type"] == "offcurve" else p["type"]
        points.append(Point(round(x), round(y), type=point_type, smooth=p["smooth"] and point_type is not None))
    return Contour(points=points)


def notdef_contours() -> list[Contour]:
    # 塗りは nonzero 規則なので、内側の輪郭を外側と逆向きにすると、そこが抜けて枠だけが残る
    outer = [(50, 0), (450, 0), (450, 700), (50, 700)]  # 反時計回り
    inner = [(100, 50), (100, 650), (400, 650), (400, 50)]  # 時計回り
    return [Contour(points=[Point(x, y, type="line") for x, y in pts]) for pts in (outer, inner)]


def build_features(names: list[str]) -> str:
    # 【読む 5】GSUB（字形の置き換え）の元になる features.fea を作る
    # ss01〜ss03：スタイルセット。@base の n 番目のグリフを @matcha の n 番目に置き換える
    #   （クラス同士の 1対1 置換）ので、各クラスのグリフは同じ順に並べる。
    # salt：字形パネルに出す候補。1対多の置換（sub X from [...]）は左辺に1グリフしか
    #   取れないため、文字ごとに1行書く。
    lines = ["languagesystem DFLT dflt;", ""]
    lines.append(f"@base = [{' '.join(names)}];")
    for flavor in FLAVORS[1:]:
        lines.append(f"@{flavor} = [{' '.join(f'{n}.{flavor}' for n in names)}];")
    lines.append("")
    for i, flavor in enumerate(FLAVORS[1:], start=1):
        tag = f"ss{i:02d}"
        lines.append(f'feature {tag} {{ featureNames {{ name "{FEATURE_NAMES[flavor]}"; }}; '
                     f"sub @base by @{flavor}; }} {tag};")
    lines.append("")
    lines.append("feature salt {")
    for n in names:
        lines.append(f"  sub {n} from [{' '.join(f'{n}.{f}' for f in FLAVORS[1:])}];")
    lines.append("} salt;")
    return "\n".join(lines) + "\n"


def build_color_lib(project: dict) -> tuple[list, dict]:
    # 【読む 4】COLR（v0）と CPAL の元データを作る
    # palette（→ CPAL）：色の一覧。色番号 = 味の番号 × 部品の数 + 部品の番号。
    # layers（→ COLR）：カラーグリフごとに「どのレイヤーグリフを、何番の色で、下から順に重ねるか」。
    #   P と P.matcha は同じレイヤーグリフ（P.body、P.caramel）を指し、色番号だけが違う。
    #   形を共有しているので、軸で変形しても4つの味は同じ形になる。
    palette = [None] * (len(FLAVORS) * len(PARTS))
    for flavor in FLAVORS:
        for part in PARTS:
            palette[palette_index(flavor, part)] = hex_to_rgba(project["palette"][flavor][part])
    layers = {}
    for glyph in project["glyphs"]:
        used = [part for part in PARTS if part in glyph["parts"]]
        if not used:
            continue
        for flavor in FLAVORS:
            layers[flavor_glyph_name(glyph["name"], flavor)] = [
                [f"{glyph['name']}.{part}", palette_index(flavor, part)] for part in used
            ]
    return [palette], layers


def build_font(project: dict, master_id: str, style: str, features: str) -> ufoLib2.Font:
    # 【読む 2】1つのマスターの UFO を組み立てる（書き出しの入口）
    # 1つのマスターにつき1つの UFO を作り、その中に次のグリフを入れる。
    #   .notdef / space          ：フォントに必須のグリフと空白
    #   P.body、P.caramel など    ：部品ごとの輪郭（レイヤーグリフ）。cmap には載せない
    #   P                         ：文字コードを持つグリフ。輪郭は部品を並べた単色版
    #   P.matcha など             ：味の異体字。P を参照するコンポーネントだけを持つ
    font = ufoLib2.Font()
    font.info.familyName = FAMILY
    font.info.styleName = style
    font.info.unitsPerEm = UNITS_PER_EM
    font.info.copyright = COPYRIGHT
    font.info.versionMajor, font.info.versionMinor = VERSION
    font.info.openTypeNameLicense = LICENSE
    font.info.openTypeNameLicenseURL = LICENSE_URL
    for key, value in METRICS.items():
        setattr(font.info, key, value)

    order = [".notdef", "space"]
    notdef = font.newGlyph(".notdef")
    notdef.width = 500
    notdef.contours.extend(notdef_contours())
    space = font.newGlyph("space")
    space.width = SPACE_ADVANCE
    space.unicodes = [0x20]

    for glyph in project["glyphs"]:
        name = glyph["name"]
        width = glyph["advance"][master_id]
        base = font.newGlyph(name)
        base.width = width
        base.unicodes = [glyph["unicode"]]
        order.append(name)
        for part in PARTS:
            if part not in glyph["parts"]:
                continue
            contours = [to_ufo_contour(c, master_id) for c in glyph["parts"][part]]
            layer = font.newGlyph(f"{name}.{part}")
            layer.width = width
            layer.contours.extend(contours)
            order.append(layer.name)
            # 文字のグリフの単色版は、部品の輪郭を部品の順に並べたもの。カラーに対応していない
            # 環境では COLR が無視され、この輪郭が文字色で塗られる。部品の輪郭をそのまま
            # 使うので、マスター間の互換性も部品と同じく揃う
            base.contours.extend(to_ufo_contour(c, master_id) for c in glyph["parts"][part])
        for flavor in FLAVORS[1:]:
            flavored = font.newGlyph(f"{name}.{flavor}")
            flavored.width = width
            # コンポーネントは「別のグリフを参照して置く」指定。輪郭を持たないので、
            # マスターごとに描く必要がなく、互換性は参照先の P に従う
            flavored.components.append(Component(baseGlyph=name))
            order.append(flavored.name)

    font.lib["public.glyphOrder"] = order
    font.features.text = features
    # fontmake は可変フォントの COLR と CPAL を、既定のマスター（regular）の lib から作る
    if master_id == "regular":
        palettes, layers = build_color_lib(project)
        font.lib[COLOR_PALETTES_KEY] = palettes
        font.lib[COLOR_LAYERS_KEY] = layers
    return font


def build_designspace() -> DesignSpaceDocument:
    # 【読む 6】designspace：軸、マスターの UFO と軸上の位置、名前付きインスタンスを書く
    # fontmake はこれを読み、axes → fvar、マスター間の差分 → gvar、instances → fvar の
    # 名前付きインスタンスを作る。default=0 なので、regular の形が glyf に入り、
    # ほかの3つのマスターは差分として gvar に入る。
    doc = DesignSpaceDocument()
    for tag, name, ja in AXES:
        doc.addAxis(AxisDescriptor(tag=tag, name=name, minimum=0, default=0, maximum=100,
                                   labelNames={"en": name, "ja": ja}))
    for master_id, style, melt, pdng in MASTERS:
        location = {"Melt": melt, "Pudding": pdng}
        doc.addSource(SourceDescriptor(filename=ufo_path(style).name, name=master_id,
                                       familyName=FAMILY, styleName=style, location=location))
        doc.addInstance(InstanceDescriptor(familyName=FAMILY, styleName=style, location=location))
    return doc


def save_project(project: dict) -> None:
    SOURCES.mkdir(exist_ok=True)
    features = build_features([g["name"] for g in project["glyphs"]])
    for master_id, style, _, _ in MASTERS:
        build_font(project, master_id, style, features).save(ufo_path(style), overwrite=True)
    build_designspace().write(SOURCES / "PocoPotaSans.designspace")


# ---- HTTP ----

class Handler(BaseHTTPRequestHandler):
    def send_json(self, status: int, body: dict) -> None:
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path != "/api/project":
            self.send_json(404, {"error": "not found"})
            return
        try:
            self.send_json(200, load_project())
        except ValueError as e:
            self.send_json(400, {"error": str(e)})

    def do_PUT(self) -> None:
        if self.path != "/api/project":
            self.send_json(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length", 0))
        save_project(json.loads(self.rfile.read(length)))
        self.send_json(200, {"ok": True})


if __name__ == "__main__":
    print(f"PocoPota editor server: http://localhost:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
