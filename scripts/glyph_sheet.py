"""全グリフを軸の値の格子で並べ、形の問題に印を付けた検査シート（HTML）を作る。

使い方（リポジトリの直下で）:
  uv run scripts/glyph_sheet.py                  いまの sources/ のシートを作る
  uv run scripts/glyph_sheet.py --compare REF    git の REF の sources/ と切り替えて比べる
出力は reports/glyph-sheet-YYYYMMDD-HHMM.html（作った日時の分まで）。--out で名前を指定できる。
"""

import argparse
import datetime
import html
import math
import subprocess
import sys
import tarfile
import tempfile
from io import BytesIO
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "editor"))
import server  # noqa: E402

GRID = [0, 25, 50, 75, 100]
SAMPLES = 8          # 検査で曲線1本を何点の折れ線にするか
TOLERANCE = 2        # これより小さいはみ出しは、折れ線の誤差として数えない（フォント単位）


# ---- 補間と曲線 ----

def lerp4(v, m, p):
    # エディタのプレビュー・varLib と同じ式（editor/README.md 5.4）
    r, me, pu, mp = v["regular"], v["melting"], v["purin"], v["meltpurin"]
    return tuple(r[i] + m * (me[i] - r[i]) + p * (pu[i] - r[i]) + m * p * (mp[i] - me[i] - pu[i] + r[i])
                 for i in range(2))


def segments(points, m, p):
    """輪郭を (始点, [制御点…], 終点) の線分に分ける。最初の曲線上の点から始める。"""
    pts = [(q["type"], lerp4(q["pos"], m, p)) for q in points]
    start = next(i for i, (t, _) in enumerate(pts) if t != "offcurve")
    pts = pts[start:] + pts[:start]
    segs, buf, prev = [], [], pts[0][1]
    for t, v in pts[1:] + pts[:1]:
        if t == "offcurve":
            buf.append(v)
            continue
        segs.append((prev, buf, v))
        prev, buf = v, []
    return segs


def svg_path(points, m, p):
    segs = segments(points, m, p)
    f = lambda v: f"{v[0]:.1f} {-v[1]:.1f}"
    d = f"M{f(segs[0][0])}"
    for _, offs, end in segs:
        d += f"C{f(offs[0])} {f(offs[1])} {f(end)}" if len(offs) == 2 else f"L{f(end)}"
    return d + "Z"


def polyline(points, m, p):
    out = []
    for p0, offs, p3 in segments(points, m, p):
        if len(offs) != 2:
            out.append(p0)
            continue
        c1, c2 = offs
        for s in range(SAMPLES):
            t = s / SAMPLES
            u = 1 - t
            out.append(tuple(u ** 3 * p0[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t ** 3 * p3[i]
                             for i in range(2)))
    return out


# ---- 検査 ----

def winding(pt, poly):
    x, y = pt
    w = 0
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % len(poly)]
        cross = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1)
        if y1 <= y < y2 and cross > 0:
            w += 1
        elif y2 <= y < y1 and cross < 0:
            w -= 1
    return w


def distance(pt, polys):
    best = math.inf
    for poly in polys:
        for i in range(len(poly)):
            (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % len(poly)]
            dx, dy = x2 - x1, y2 - y1
            length = dx * dx + dy * dy
            t = 0 if length == 0 else max(0, min(1, ((pt[0] - x1) * dx + (pt[1] - y1) * dy) / length))
            best = min(best, math.hypot(pt[0] - x1 - t * dx, pt[1] - y1 - t * dy))
    return best


def area(poly):
    return sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
               for i in range(len(poly))) / 2


def self_intersects(poly):
    def orient(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    n = len(poly)
    # 長さがほぼ 0 の線分（口や穴が1点に集まった所）は、計算の誤差で交差と判定されるので外す
    segs = [(poly[i], poly[(i + 1) % n]) for i in range(n)
            if math.dist(poly[i], poly[(i + 1) % n]) > 1e-3]
    n = len(segs)
    eps = 1e-6
    for i in range(n):
        a, b = segs[i]
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            c, d = segs[j]
            if max(a[0], b[0]) < min(c[0], d[0]) or max(c[0], d[0]) < min(a[0], b[0]):
                continue
            if orient(a, b, c) * orient(a, b, d) < -eps and orient(c, d, a) * orient(c, d, b) < -eps:
                return True
    return False


def inspect(glyph, m, p):
    """1つの軸の値での問題を返す。カラメルの各点の問題の種類、はみ出しと穴への重なりの最大の深さ、自己交差の有無。"""
    body = [polyline(c["points"], m, p) for c in glyph["parts"].get("body", [])]
    caramels = [polyline(c["points"], m, p) for c in glyph["parts"].get("caramel", [])]
    # flags：カラメルの輪郭ごとに、折れ線の各点が "out"（本体の外）、"hole"（穴の中）、None（問題なし）のどれか
    result = {"flags": [], "outside_max": 0, "in_hole_max": 0, "selfx": False}
    if not body:
        return result
    outer, holes = body[0], body[1:]
    for poly in caramels:
        flags = []
        for q in poly:
            flag = None
            if winding(q, outer) == 0:
                d = distance(q, body)
                if d > TOLERANCE:
                    flag = "out"
                    result["outside_max"] = max(result["outside_max"], d)
            elif any(winding(q, h) != 0 for h in holes):
                d = distance(q, holes)
                if d > TOLERANCE:
                    flag = "hole"
                    result["in_hole_max"] = max(result["in_hole_max"], d)
            flags.append(flag)
        result["flags"].append((poly, flags))
    # 面積が 0 の輪郭（PDNG 100 で穴がつぶれる形）は、交差の判定から外す
    result["selfx"] = any(abs(area(poly)) > 200 and self_intersects(poly) for poly in body + caramels)
    return result


# ---- 描画 ----

def problem_lines(flags_by_contour):
    """カラメルの輪郭のうち、問題のある区間を線でなぞる。塗りつぶさないので、下の形が見える。"""
    out = ""
    for poly, flags in flags_by_contour:
        n = len(poly)
        for kind in ("out", "hole"):
            run = []
            # 輪郭は閉じているので、最後の区間と最初の区間がつながるように、問題のない点から始める
            start = next((i for i in range(n) if flags[i] != kind), None)
            if start is None:
                runs = [list(range(n)) + [0]]
            else:
                runs = []
                for k in range(1, n + 1):
                    i = (start + k) % n
                    if flags[i] == kind:
                        run.append(i)
                    elif run:
                        runs.append(run)
                        run = []
                if run:
                    runs.append(run)
            for r in runs:
                # 区間の前後の点まで含めて、短い区間でも線として見えるようにする
                idx = [(r[0] - 1) % n] + r + [(r[-1] + 1) % n]
                pts = " ".join(f"{poly[i][0]:.0f},{-poly[i][1]:.0f}" for i in idx)
                out += f'<polyline points="{pts}" class="mark {kind}"/>'
    return out


def cell_svg(glyph, palette, m, p, box):
    issue = inspect(glyph, m, p)
    paths = ""
    for part in server.PARTS:
        contours = glyph["parts"].get(part, [])
        if contours:
            d = "".join(svg_path(c["points"], m, p) for c in contours)
            paths += f'<path d="{d}" fill="{palette[part][:7]}"/>'
    outline = "".join(svg_path(c["points"], m, p) for c in glyph["parts"].get("body", []))
    caramel_outline = "".join(svg_path(c["points"], m, p) for c in glyph["parts"].get("caramel", []))
    marks = problem_lines(issue["flags"])
    notes = []
    if issue["outside_max"]:
        notes.append(f"はみ出し {issue['outside_max']:.0f}")
    if issue["in_hole_max"]:
        notes.append(f"穴 {issue['in_hole_max']:.0f}")
    if issue["selfx"]:
        notes.append("自己交差")
    bad = bool(notes)
    x0, y0, x1, y1 = box
    svg = (f'<svg viewBox="{x0:.0f} {-y1:.0f} {x1 - x0:.0f} {y1 - y0:.0f}">'
           f'<line x1="{x0:.0f}" x2="{x1:.0f}" y1="0" y2="0" class="base"/>'
           f'{paths}<path d="{outline}" class="outline"/><path d="{caramel_outline}" class="caramel-outline"/>'
           f'{marks}</svg>')
    note = " ・ ".join(notes) if notes else "問題なし"
    attrs = f'data-glyph="{html.escape(glyph["name"])}" data-melt="{round(m * 100)}" data-pdng="{round(p * 100)}"'
    return f'<figure class="cell{" warn" if bad else ""}" {attrs}>{svg}<figcaption>{note}</figcaption></figure>', bad


def glyph_box(glyph, margin=40):
    """格子のすべての状態の形が収まる枠。同じ文字のセルは同じ枠で描き、状態の間で大きさを比べられるようにする。"""
    xs, ys = [], [0]
    for melt in GRID:
        for pdng in GRID:
            for contours in glyph["parts"].values():
                for c in contours:
                    for x, y in polyline(c["points"], melt / 100, pdng / 100):
                        xs.append(x)
                        ys.append(y)
    return min(xs) - margin, min(ys) - margin, max(xs) + margin, max(ys) + margin


def sheet(project):
    """文字ごとの section と、文字ごとの問題のあるセルの数を返す。"""
    sections, counts = [], {}
    for glyph in project["glyphs"]:
        box = glyph_box(glyph)
        cells, count = "", 0
        cells += '<div class="corner">PDNG ↓ ／ MELT →</div>' + "".join(f'<div class="colhead">{v}</div>' for v in GRID)
        for pdng in GRID:
            cells += f'<div class="rowhead">{pdng}</div>'
            for melt in GRID:
                cell, bad = cell_svg(glyph, project["palette"]["normal"], melt / 100, pdng / 100, box)
                cells += cell
                count += bad
        counts[glyph["name"]] = count
        sections.append(f'<section data-glyph="{html.escape(glyph["name"])}"><h2>{html.escape(glyph["name"])}'
                        f'<small>問題のあるセル {count} / {len(GRID) ** 2}</small></h2>'
                        f'<div class="grid">{cells}</div></section>')
    return "".join(sections), counts


def load_sources(path):
    server.SOURCES = Path(path)
    return server.load_project()


def export_sources(ref, into):
    data = subprocess.run(["git", "archive", ref, "sources"], cwd=ROOT, capture_output=True, check=True).stdout
    tarfile.open(fileobj=BytesIO(data)).extractall(into, filter="data")
    return Path(into) / "sources"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--compare", metavar="REF", help="比べる git のコミットやブランチ")
    # build/ は build.sh がビルドのたびに消すので、シートは reports/ に、日時付きの名前で残す
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M")
    parser.add_argument("--out", default=str(ROOT / "reports" / f"glyph-sheet-{stamp}.html"))
    args = parser.parse_args()

    views = [("いま", load_sources(ROOT / "sources"))]
    if args.compare:
        with tempfile.TemporaryDirectory() as tmp:
            views.insert(0, (args.compare, load_sources(export_sources(args.compare, tmp))))

    view_buttons, bodies, glyph_counts = "", "", {}
    current = len(views) - 1
    for i, (label, project) in enumerate(views):
        content, counts = sheet(project)
        total = sum(counts.values())
        glyph_counts[i] = counts
        view_buttons += (f'<button data-view="{i}" class="{"on" if i == current else ""}">'
                         f'{html.escape(label)}<em>{total}</em></button>')
        bodies += f'<div class="view" data-view="{i}"{"" if i == current else " hidden"}>{content}</div>'
        print(f"{label}: 問題のあるセル {total} / {len(project['glyphs']) * len(GRID) ** 2}")

    names = [g["name"] for g in views[current][1]["glyphs"]]
    glyph_buttons = '<button data-glyph="" class="on">すべて</button>' + "".join(
        f'<button data-glyph="{html.escape(n)}">{html.escape(n)}<em>{glyph_counts[current][n]}</em></button>' for n in names)
    toggle = (f'<div class="group"><span class="label">ソース（Space で切り替え）</span><div class="seg" id="views">{view_buttons}</div></div>'
              if len(views) > 1 else "")

    out = Path(args.out)
    out.parent.mkdir(exist_ok=True)
    page = (PAGE.replace("{{TOGGLE}}", toggle).replace("{{GLYPHS}}", glyph_buttons)
            .replace("{{BODIES}}", bodies).replace("{{CELLS}}", str(len(GRID))))
    out.write_text(page)
    print(f"書き出し: {out}")


PAGE = """<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>PocoPota 検査シート</title>
<style>
  :root { color-scheme: light; --bg: #ffffff; --panel: rgba(255, 255, 255, .92); --cell: #ebe9e4; --line: rgba(0,0,0,.08);
          --text: #2b2620; --muted: #6b645a; --bad: #c4282f; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 -apple-system, "Hiragino Sans", sans-serif; background: var(--bg); color: var(--text); }
  header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-end;
           padding: 12px 24px; background: var(--panel); backdrop-filter: blur(16px); border-bottom: 1px solid var(--line); }
  .group { display: flex; flex-direction: column; gap: 4px; }
  .label { font-size: 11px; color: var(--muted); }
  .seg { display: flex; gap: 2px; flex-wrap: wrap; }
  button { font: inherit; color: var(--text); background: transparent; border: 0; border-radius: 6px; padding: 5px 11px; cursor: pointer; }
  button:hover { background: rgba(0,0,0,.05); }
  button.on { background: rgba(0,0,0,.09); }
  button em { font-style: normal; font-size: 11px; color: var(--bad); margin-left: 6px; }
  .legend { margin-left: auto; font-size: 12px; color: var(--muted); max-width: 520px; }
  .legend b { color: var(--bad); font-weight: 600; }
  main { padding: 20px 24px 60px; }
  .view { display: grid; grid-template-columns: repeat(auto-fill, minmax(760px, 1fr)); gap: 48px 56px; }
  .view.single { grid-template-columns: 1fr; }
  .view[hidden], section[hidden] { display: none; }
  h2 { margin: 0 0 10px; font-size: 22px; display: flex; align-items: baseline; gap: 14px; }
  h2 small { font-size: 12px; font-weight: normal; color: var(--muted); }
  .grid { display: grid; grid-template-columns: 56px repeat({{CELLS}}, minmax(0, 1fr)); gap: 6px; align-items: start; }
  .corner { font-size: 10px; color: var(--muted); align-self: end; padding-bottom: 4px; }
  .colhead { text-align: center; font-size: 12px; color: var(--muted); }
  .rowhead { font-size: 12px; color: var(--muted); text-align: right; padding-right: 8px; align-self: center; }
  figure { margin: 0; background: var(--cell); border-radius: 6px; border: 1px solid transparent; overflow: hidden; }
  figure.warn { border-color: var(--bad); }
  figure svg { display: block; width: 100%; }
  figcaption { font-size: 12px; padding: 2px 8px 5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  figure.warn figcaption { color: var(--bad); }
  .outline { fill: none; stroke: #2b2620; stroke-width: 3; }
  .base { stroke: rgba(0,0,0,.15); stroke-width: 3; }
  .caramel-outline { fill: none; stroke: #2b2620; stroke-width: 2; stroke-dasharray: 10 8; opacity: .7; }
  .mark { fill: none; stroke: var(--bad); stroke-width: 7; stroke-linecap: round; stroke-linejoin: round; }
  .mark.hole { stroke-dasharray: 14 10; }
  figure { cursor: zoom-in; }
  figure:hover { outline: 2px solid rgba(0,0,0,.25); outline-offset: 1px; }
  #zoom { position: fixed; inset: 0; z-index: 2; background: rgba(255,255,255,.97); display: flex; flex-direction: column; padding: 16px 24px; cursor: zoom-out; }
  #zoom[hidden] { display: none; }
  .zoom-head { display: flex; gap: 16px; align-items: baseline; flex-wrap: wrap; }
  .zoom-head b { font-size: 20px; }
  #zoom-note { color: var(--bad); }
  #zoom-note.ok { color: var(--muted); }
  .zoom-keys { margin-left: auto; font-size: 12px; color: var(--muted); }
  #zoom-body { flex: 1; min-height: 0; display: flex; justify-content: center; align-items: center; }
  #zoom-body svg { max-width: 100%; max-height: 100%; width: auto; height: 100%; background: var(--cell); border-radius: 8px; }
</style></head><body>
<header>
  {{TOGGLE}}
  <div class="group"><span class="label">文字（数字は問題のあるセルの数）</span><div class="seg" id="glyphs">{{GLYPHS}}</div></div>
  <div class="legend">横は MELT、縦は PDNG の値。黒の実線は本体の輪郭、黒の点線はカラメルの輪郭。
    <b>赤い実線</b>はカラメルが本体の外に出た区間、<b>赤い破線</b>は本体の穴に入った区間で、赤い枠のセルに問題がある。
    数値は最も深い所の深さ（フォント単位）。自己交差＝輪郭が自分と交わる。セルをクリックすると拡大する。</div>
</header>
<main>{{BODIES}}</main>
<div id="zoom" hidden>
  <div class="zoom-head"><b id="zoom-title"></b><span id="zoom-note"></span>
    <span class="zoom-keys">←→ MELT ／ ↑↓ PDNG ／ Space ソースの切り替え ／ Esc 閉じる</span></div>
  <div id="zoom-body"></div>
</div>
<script>
  let glyph = "";
  const views = [...document.querySelectorAll(".view")];
  const apply = () => views.forEach((v) => {
    v.classList.toggle("single", glyph !== "");
    v.querySelectorAll("section").forEach((s) => s.hidden = glyph !== "" && s.dataset.glyph !== glyph);
  });
  const showView = (i) => {
    views.forEach((v) => v.hidden = v.dataset.view !== String(i));
    document.querySelectorAll("#views button").forEach((b) => b.classList.toggle("on", b.dataset.view === String(i)));
  };
  document.querySelectorAll("#views button").forEach((b) => b.onclick = () => showView(b.dataset.view));
  document.querySelectorAll("#glyphs button").forEach((b) => b.onclick = () => {
    glyph = b.dataset.glyph;
    document.querySelectorAll("#glyphs button").forEach((x) => x.classList.toggle("on", x === b));
    apply();
  });
  // 拡大表示：いま表示しているソースの、同じ文字・同じ状態のセルを大きく描く
  const zoom = document.getElementById("zoom");
  const GRID = [0, 25, 50, 75, 100];
  let at = null;
  const render = () => {
    const view = views.find((v) => !v.hidden);
    const fig = view.querySelector(`figure[data-glyph="${CSS.escape(at.glyph)}"][data-melt="${at.melt}"][data-pdng="${at.pdng}"]`);
    document.getElementById("zoom-body").innerHTML = fig.querySelector("svg").outerHTML;
    const label = views.length > 1 ? `（${document.querySelector("#views button.on").firstChild.textContent}）` : "";
    document.getElementById("zoom-title").textContent = `${at.glyph}　MELT ${at.melt} ／ PDNG ${at.pdng} ${label}`;
    const note = document.getElementById("zoom-note");
    note.textContent = fig.querySelector("figcaption").textContent;
    note.classList.toggle("ok", !fig.classList.contains("warn"));
  };
  document.querySelectorAll("figure").forEach((f) => f.onclick = () => {
    at = { glyph: f.dataset.glyph, melt: +f.dataset.melt, pdng: +f.dataset.pdng };
    zoom.hidden = false;
    render();
  });
  zoom.onclick = () => { zoom.hidden = true; };
  const step = (key, d) => {
    const i = GRID.indexOf(at[key]) + d;
    if (i >= 0 && i < GRID.length) { at[key] = GRID[i]; render(); }
  };
  addEventListener("keydown", (e) => {
    const zoomed = !zoom.hidden;
    if (e.key === "Escape" && zoomed) { zoom.hidden = true; return; }
    if (zoomed && e.key === "ArrowLeft") { e.preventDefault(); step("melt", -1); return; }
    if (zoomed && e.key === "ArrowRight") { e.preventDefault(); step("melt", 1); return; }
    if (zoomed && e.key === "ArrowUp") { e.preventDefault(); step("pdng", -1); return; }
    if (zoomed && e.key === "ArrowDown") { e.preventDefault(); step("pdng", 1); return; }
    if (e.key !== " " || views.length < 2) return;
    e.preventDefault();
    const now = views.findIndex((v) => !v.hidden);
    showView((now + 1) % views.length);
    if (zoomed) render();
  });
</script>
</body></html>
"""

if __name__ == "__main__":
    main()
