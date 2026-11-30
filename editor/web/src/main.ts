import "@fontsource-variable/outfit";
import {
  type Contour, type Flavor, type Glyph, type MasterId, type Part, type Point, type Project, type Segment, type Vec,
  FLAVORS, FLAVOR_LABEL, MASTERS, MASTER_LABEL, METRICS, PARTS, PART_LABEL,
  bezierAt, contourPath, deletePoints, lerpAdvance, lerpMasters, lineToCurve, newPoint, normalize, reverseContour,
  segments, setStart, splitSegment,
} from "./model";

type Mode = "structure" | "shape";
type Tool = "select" | "pen";
type PreviewFlavor = Flavor | "mono";

const $ = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const canvas = $<SVGSVGElement>("#canvas");

const state = {
  project: null as Project | null,
  glyphIndex: 0,
  master: "regular" as MasterId,
  mode: "structure" as Mode,
  tool: "pen" as Tool,
  part: "body" as Part,
  selection: [] as Point[],
  melt: 0,
  pdng: 0,
  flavor: "normal" as PreviewFlavor,
  view: { scale: 0.5, tx: 150, ty: 520 },
  dirty: false,
  message: "",
};

const pen = { contour: null as Contour | null, lastOut: null as Vec | null };
const undoStack: string[] = [];
const redoStack: string[] = [];

const project = () => state.project!;
const glyph = (): Glyph => project().glyphs[state.glyphIndex];
const contours = (): Contour[] => glyph().parts[state.part] ?? [];
const at = (p: Point): Vec => p.pos[state.master];

// ---- 取り消し ----

function commit(): void {
  undoStack.push(JSON.stringify(project()));
  redoStack.length = 0;
  state.dirty = true;
}

function restore(from: string[], to: string[]): void {
  const snapshot = from.pop();
  if (!snapshot) return;
  to.push(JSON.stringify(project()));
  state.project = JSON.parse(snapshot);
  state.selection = [];
  pen.contour = null;
  pen.lastOut = null;
  state.dirty = true;
  renderAll();
}

// ---- 座標 ----

function toFont(e: MouseEvent): Vec {
  const r = canvas.getBoundingClientRect();
  const { scale, tx, ty } = state.view;
  return [(e.clientX - r.left - tx) / scale, -(e.clientY - r.top - ty) / scale];
}

function screenOf(v: Vec): Vec {
  const { scale, tx, ty } = state.view;
  return [v[0] * scale + tx, -v[1] * scale + ty];
}

/** グリフの em の枠（ascender〜descender と字幅）を、編集領域の中央に収める。 */
function fitView(): void {
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height || !state.project) return;
  // パネルは編集領域の上に重なっているので、隠れない範囲の中央に置く
  const left = $("#glyph-list").getBoundingClientRect().right - r.left;
  const right = r.right - $("#side").getBoundingClientRect().left;
  const top = $("#toolbar").getBoundingClientRect().bottom - r.top;
  const bottom = r.bottom - $("#status").getBoundingClientRect().top;
  const w = r.width - left - right, h = r.height - top - bottom;
  const adv = Math.max(glyph().advance[state.master], 1);
  const em = METRICS.ascender - METRICS.descender;
  const scale = Math.min((h * 0.78) / em, (w * 0.7) / adv);
  state.view.scale = scale;
  state.view.tx = left + w / 2 - (adv / 2) * scale;
  state.view.ty = top + h / 2 + ((METRICS.ascender + METRICS.descender) / 2) * scale;
}

const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const setAll = (p: Point, v: Vec) => { for (const m of MASTERS) p.pos[m] = [v[0], v[1]]; };

// ---- 編集領域の描画 ----

function renderCanvas(): void {
  const { scale: s, tx, ty } = state.view;
  const g = glyph();
  const adv = g.advance[state.master];
  const px = (n: number) => n / s;
  // 【読む 18】大きさを比べるための下敷き。Outfit の 1 em を、このフォントの 1 em（1000 単位）にそろえて原点とベースラインに置く
  // CSS の font-size は 1 em の大きさなので、「1000 単位が画面で何 px か」（1000 × 拡大率）を
  // font-size にすれば、どのフォントでも em が揃う。SVG の text の y はベースラインの位置。
  const [ox, oy] = screenOf([0, 0]);
  let h = `<text class="ref-glyph" x="${ox}" y="${oy}" font-size="${1000 * s}">${String.fromCodePoint(g.unicode)}</text>`;
  h += `<g transform="translate(${tx},${ty}) scale(${s},${-s})">`;

  const lines: [number, string][] = [
    [0, "baseline"], [METRICS.xHeight, "x-height"], [METRICS.capHeight, "cap-height"],
    [METRICS.ascender, "ascender"], [METRICS.descender, "descender"],
  ];
  for (const [y] of lines) h += `<line class="metric${y === 0 ? " base" : ""}" x1="-100000" x2="100000" y1="${y}" y2="${y}"/>`;
  h += `<line class="metric" x1="0" x2="0" y1="${METRICS.descender}" y2="${METRICS.ascender}"/>`;
  h += `<line class="metric adv" x1="${adv}" x2="${adv}" y1="${METRICS.descender}" y2="${METRICS.ascender}"/>`;

  for (const part of PARTS) {
    if (part === state.part) continue;
    const d = (g.parts[part] ?? []).map((c) => contourPath(c.points, at)).join("");
    if (d) h += `<path class="other-part" d="${d}"/>`;
  }
  const d = contours().map((c) => contourPath(c.points, at)).join("");
  if (d) h += `<path class="current-part" d="${d}"/>`;

  contours().forEach((c, ci) => {
    const pts = c.points;
    for (const seg of segments(pts)) {
      if (seg.offs.length !== 2) continue;
      const [a, b] = [at(pts[seg.start]), at(pts[seg.offs[0]])];
      const [e, f] = [at(pts[seg.offs[1]]), at(pts[seg.end])];
      h += `<line class="handle" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>`;
      h += `<line class="handle" x1="${e[0]}" y1="${e[1]}" x2="${f[0]}" y2="${f[1]}"/>`;
    }
    if (pts.length >= 2) {
      // 始点から次の点への向きを矢印で示す
      const p0 = at(pts[0]), p1 = at(pts[1]);
      const len = dist(p0, p1) || 1;
      const ux = (p1[0] - p0[0]) / len, uy = (p1[1] - p0[1]) / len;
      const tip: Vec = [p0[0] + ux * px(22), p0[1] + uy * px(22)];
      const l: Vec = [tip[0] - ux * px(8) - uy * px(5), tip[1] - uy * px(8) + ux * px(5)];
      const r: Vec = [tip[0] - ux * px(8) + uy * px(5), tip[1] - uy * px(8) - ux * px(5)];
      h += `<path class="arrow" d="M${tip.join(" ")}L${l.join(" ")}L${r.join(" ")}Z"/>`;
    }
    pts.forEach((p, pi) => {
      const [x, y] = at(p);
      const sel = state.selection.includes(p) ? " selected" : "";
      const attrs = `data-ci="${ci}" data-pi="${pi}"`;
      if (pi === 0) h += `<circle class="start" cx="${x}" cy="${y}" r="${px(8)}"/>`;
      if (p.type === "offcurve") {
        h += `<circle class="pt off${sel}" ${attrs} cx="${x}" cy="${y}" r="${px(4)}"/>`;
      } else if (p.smooth) {
        h += `<circle class="pt on${sel}" ${attrs} cx="${x}" cy="${y}" r="${px(5)}"/>`;
      } else {
        h += `<rect class="pt on${sel}" ${attrs} x="${x - px(5)}" y="${y - px(5)}" width="${px(10)}" height="${px(10)}"/>`;
      }
    });
  });
  if (pen.contour && pen.lastOut && pen.contour.points.length) {
    const last = at(pen.contour.points[pen.contour.points.length - 1]);
    h += `<line class="handle" x1="${last[0]}" y1="${last[1]}" x2="${pen.lastOut[0]}" y2="${pen.lastOut[1]}"/>`;
    h += `<circle class="pt off" cx="${pen.lastOut[0]}" cy="${pen.lastOut[1]}" r="${px(4)}"/>`;
  }
  h += "</g>";
  const x0 = screenOf([0, 0])[0];
  for (const [y, label] of lines) {
    h += `<text class="metric-label" x="${x0 - 10}" y="${screenOf([0, y])[1] + 4}">${label} ${y}</text>`;
  }
  const [ax, ay] = screenOf([adv, METRICS.ascender]);
  h += `<text class="metric-label adv" x="${ax}" y="${ay - 8}">字幅 ${adv}</text>`;
  if (drag?.kind === "marquee") {
    const [x0, y0] = drag.from, [x1, y1] = drag.to;
    h += `<rect class="marquee" x="${Math.min(x0, x1)}" y="${Math.min(y0, y1)}" width="${Math.abs(x1 - x0)}" height="${Math.abs(y1 - y0)}"/>`;
  }
  canvas.innerHTML = h;
}

// ---- プレビュー ----

function glyphSvg(g: Glyph, flavor: PreviewFlavor, x: number): string {
  let h = `<g transform="translate(${x},0)">`;
  for (const part of PARTS) {
    const cs = g.parts[part];
    if (!cs) continue;
    const d = cs.map((c) => contourPath(c.points, (p) => lerpMasters(p.pos, state.melt, state.pdng))).join("");
    const fill = flavor === "mono" ? "#000" : project().palette[flavor][part];
    if (d) h += `<path d="${d}" fill="${fill}"/>`;
  }
  return h + "</g>";
}

function renderPreview(): void {
  const g = glyph();
  const adv = lerpAdvance(g.advance, state.melt, state.pdng);
  const top = METRICS.ascender, bottom = METRICS.descender;
  const single = `<svg viewBox="-50 ${-top} ${adv + 100} ${top - bottom}">` +
    `<g transform="scale(1,-1)">${glyphSvg(g, state.flavor, 0)}</g></svg>`;
  let x = 0, row = "";
  for (const each of project().glyphs) {
    row += glyphSvg(each, state.flavor, x);
    x += lerpAdvance(each.advance, state.melt, state.pdng);
  }
  const all = `<svg viewBox="0 ${-top} ${Math.max(x, 1)} ${top - bottom}">` +
    `<g transform="scale(1,-1)">${row}</g></svg>`;
  const empty = PARTS.every((p) => !(g.parts[p] ?? []).length);
  $("#preview-view").innerHTML = `<div class="single">${empty ? `<p class="placeholder">${g.name} の輪郭はまだありません</p>` : single}</div>` +
    `<div class="row">${all}</div>`;
}

// ---- 画面のほかの部分 ----

function seg(group: string, items: [string, string, boolean, string?, string?][]): string {
  return `<div class="seg">${items.map(([v, label, on, title, extra]) =>
    `<button data-${group}="${v}" class="${on ? "on" : ""} ${extra ?? ""}" title="${title ?? ""}">${label}</button>`).join("")}</div>`;
}

function tbGroup(label: string, body: string): string {
  return `<div class="tb-group"><span class="tb-label">${label}</span>${body}</div>`;
}

function renderToolbar(): void {
  const shape = state.mode === "shape";
  document.body.classList.toggle("mode-shape", shape);
  document.body.classList.toggle("mode-structure", !shape);
  $("#toolbar").innerHTML = `
    ${tbGroup("マスター", seg("master", MASTERS.map((m) => {
      const hit = !shape || state.master === m;  // 編集が効くマスター
      return [m, MASTER_LABEL[m], state.master === m, hit ? "編集が効く" : "編集は効かない", hit ? "hit" : ""];
    })))}
    ${tbGroup("編集する範囲", seg("mode", [
      ["structure", "全マスター", !shape, "すべてのマスターに同じ操作が入る。点の追加・削除はここでだけできる"],
      ["shape", "個別マスター", shape, "表示しているマスターの点だけを動かす"],
    ]))}
    ${tbGroup("ツール", seg("tool", [["select", "選択 <kbd>V</kbd>", state.tool === "select"], ["pen", "ペン <kbd>P</kbd>", state.tool === "pen"]]))}
    ${tbGroup("部品", seg("part", PARTS.map((p) => [p, PART_LABEL[p], state.part === p, p])))}
    ${tbGroup("輪郭", `<div class="seg">
      <button data-action="start" ${shape ? "disabled" : ""}>始点にする</button>
      <button data-action="reverse" ${shape ? "disabled" : ""}>向きを反転</button></div>`)}
    ${tbGroup("表示", `<div class="seg"><button data-action="fit" title="F">全体表示 <kbd>F</kbd></button></div>`)}
    <div class="spacer"></div>
    ${tbGroup(`字幅（${MASTER_LABEL[state.master]}）`, `<input id="advance" type="number" value="${glyph().advance[state.master]}" ${shape ? "" : "disabled title=\"「個別マスター」で変更できます\""}>`)}
    <button class="primary" data-action="save">保存 <kbd>⌘S</kbd></button>`;
}

function hasOutline(g: Glyph): boolean {
  return PARTS.some((p) => (g.parts[p] ?? []).length > 0);
}

function thumbSvg(g: Glyph): string {
  const d = PARTS.flatMap((p) => g.parts[p] ?? []).map((c) => contourPath(c.points, (pt) => pt.pos.regular)).join("");
  if (!d) return `<span class="empty">${g.name}</span>`;
  const adv = g.advance.regular;
  return `<svg viewBox="${-20} ${-METRICS.ascender} ${adv + 40} ${METRICS.ascender - METRICS.descender}">` +
    `<path transform="scale(1,-1)" d="${d}"/></svg>`;
}

function renderGlyphList(): void {
  $("#glyph-list").innerHTML = project().glyphs.map((g, i) =>
    `<button data-glyph="${i}" class="glyph-item ${i === state.glyphIndex ? "on" : ""}">` +
    `<div class="thumb">${thumbSvg(g)}</div>${hasOutline(g) ? `<span class="name">${g.name}</span>` : ""}</button>`).join("");
}

function renderPaletteAndPreviewControls(): void {
  const pal = project().palette;
  const flavorBtn = (v: PreviewFlavor, label: string) => {
    const swatch = v === "mono" ? "#222" : pal[v].body;
    return `<button data-preview="${v}" class="flavor ${state.flavor === v ? "on" : ""}">` +
      `<i style="background:${swatch}"></i>${label}</button>`;
  };
  const slider = (id: "melt" | "pdng", tag: string) =>
    `<label class="slider"><span class="axis">${tag}</span>` +
    `<input id="${id}" type="range" min="0" max="100" value="${state[id]}"><output id="${id}-v">${state[id]}</output></label>`;
  $("#preview").innerHTML = `
    <h2>プレビュー</h2>
    ${slider("melt", "MELT")}
    ${slider("pdng", "PDNG")}
    <div class="flavors">${FLAVORS.map((f) => flavorBtn(f, FLAVOR_LABEL[f])).join("")}${flavorBtn("mono", "単色")}</div>
    <div id="preview-view"></div>`;
  $("#palette").innerHTML = `<h2>パレット</h2><div class="pal-grid">
    <span></span>${PARTS.map((p) => `<span class="pal-head">${PART_LABEL[p]}</span>`).join("")}
    ${FLAVORS.map((f) => `<span class="pal-row">${FLAVOR_LABEL[f]}</span>${PARTS.map((p) =>
      `<input type="color" data-flavor="${f}" data-part="${p}" value="${pal[f][p].slice(0, 7)}" title="${FLAVOR_LABEL[f]} / ${PART_LABEL[p]}">`).join("")}`).join("")}
  </div>`;
}

function renderStatus(): void {
  const hint = state.mode === "structure"
    ? "ペンで点を足す（ドラッグで曲線・線上クリックで分割・始点クリックで閉じる）　点・制御点・線分をドラッグ（線分は曲がる）　Delete で削除　Space＋ドラッグで移動　F で全体表示"
    : "点・制御点・線分をドラッグ　矢印キーで移動（Shift で10）　Space＋ドラッグで移動　F で全体表示";
  $("#status").innerHTML = `<span class="save-state ${state.dirty ? "dirty" : ""}">${state.dirty ? "未保存" : "保存済み"}</span>` +
    `<span>${state.message || hint}</span>`;
}

function render(): void {
  renderCanvas();
  if (!drag) renderGlyphList();
  renderPreview();
  renderStatus();
}

function renderAll(): void {
  renderToolbar();
  renderGlyphList();
  renderPaletteAndPreviewControls();
  render();
}

// ---- 当たり判定 ----

function hitPoint(e: MouseEvent): { contour: Contour; point: Point } | null {
  const el = (e.target as Element).closest("[data-ci]");
  if (!el) return null;
  const contour = contours()[Number(el.getAttribute("data-ci"))];
  return { contour, point: contour.points[Number(el.getAttribute("data-pi"))] };
}

function hitSegment(f: Vec): { contour: Contour; seg: Segment; t: number } | null {
  let best: { contour: Contour; seg: Segment; t: number } | null = null;
  let bestD = 6 / state.view.scale;
  for (const contour of contours()) {
    for (const seg of segments(contour.points)) {
      const ctrl = [seg.start, ...seg.offs, seg.end].map((i) => at(contour.points[i]));
      for (let k = 1; k < 60; k++) {
        const t = k / 60;
        const d = dist(bezierAt(ctrl, t), f);
        if (d < bestD) { bestD = d; best = { contour, seg, t }; }
      }
    }
  }
  return best;
}

// ---- 操作 ----

type Drag =
  | { kind: "move"; last: Vec; committed: boolean }
  | { kind: "pen"; contour: Contour; point: Point; committed: boolean }
  | { kind: "segment"; contour: Contour; end: Point; t: number; last: Vec; moved: boolean }
  | { kind: "marquee"; from: Vec; to: Vec; add: boolean }
  | { kind: "pan"; last: Vec };
let drag: Drag | null = null;
let spaceDown = false;

function partContours(): Contour[] {
  return (glyph().parts[state.part] ??= []);
}

/** 「全マスター」ではすべてのマスターに同じ量だけ、「個別マスター」では表示しているマスターだけを動かす。 */
// 【読む 17】点を動かすのは座標（pos）だけを変える操作なので、どちらのモードでも互換性は崩れない。
// 「全マスター」で同じ値を書き込まずに同じ量だけ動かすのは、マスターごとに付けた形の差を残すため。
function movedMasters(): MasterId[] {
  return state.mode === "structure" ? MASTERS : [state.master];
}

function moveSelection(dx: number, dy: number): void {
  for (const m of movedMasters()) moveSelectionIn(m, dx, dy);
}

function moveSelectionIn(m: MasterId, dx: number, dy: number): void {
  const moved = new Set(state.selection);
  for (const c of contours()) {
    const pts = c.points, n = pts.length;
    pts.forEach((p, i) => {
      if (!state.selection.includes(p) || p.type === "offcurve") return;
      for (const j of [(i - 1 + n) % n, (i + 1) % n]) if (pts[j].type === "offcurve") moved.add(pts[j]);
    });
  }
  for (const p of moved) p.pos[m] = [p.pos[m][0] + dx, p.pos[m][1] + dy];

  // 【読む 16】smooth な点の制御点を1つだけ動かしたときは、反対側の制御点を一直線上に保つ
  // smooth な点は、前後の制御点が点をはさんで一直線に並んでいる（曲線が折れない）。
  // 動かした制御点 h から点 q への向きに、反対側の制御点 o を、元の長さ |o − q| のまま置き直す。
  if (state.selection.length === 1 && state.selection[0].type === "offcurve") {
    const h = state.selection[0];
    for (const c of contours()) {
      const pts = c.points, n = pts.length, i = pts.indexOf(h);
      if (i < 0) continue;
      for (const [qi, oi] of [[(i + 1) % n, (i + 2) % n], [(i - 1 + n) % n, (i - 2 + n) % n]]) {
        const q = pts[qi], o = pts[oi];
        if (q.type === "offcurve" || !q.smooth || o.type !== "offcurve") continue;
        const len = dist(o.pos[m], q.pos[m]);
        const dir: Vec = [q.pos[m][0] - h.pos[m][0], q.pos[m][1] - h.pos[m][1]];
        const dl = Math.hypot(...dir) || 1;
        o.pos[m] = [q.pos[m][0] + (dir[0] / dl) * len, q.pos[m][1] + (dir[1] / dl) * len];
      }
    }
  }
}

function endPen(): void {
  pen.contour = null;
  pen.lastOut = null;
}

/** 点を選び、そのままドラッグで動かせるようにする。 */
function grab(e: MouseEvent, point: Point, f: Vec): void {
  if (e.shiftKey) {
    state.selection = state.selection.includes(point)
      ? state.selection.filter((p) => p !== point) : [...state.selection, point];
    return;
  }
  if (!state.selection.includes(point)) state.selection = [point];
  drag = { kind: "move", last: f, committed: false };
}

/** 線分を掴む。ドラッグすると曲げる（bendSegment）。 */
function grabSegment(f: Vec): boolean {
  const hit = hitSegment(f);
  if (!hit) return false;
  drag = { kind: "segment", contour: hit.contour, end: hit.contour.points[hit.seg.end], t: hit.t, last: f, moved: false };
  return true;
}

/** 掴んだ位置がマウスについてくるように、線分の2つの制御点を動かす。直線は先に曲線にする。 */
function bendSegment(d: Extract<Drag, { kind: "segment" }>, f: Vec): void {
  const find = () => segments(d.contour.points).find((sg) => d.contour.points[sg.end] === d.end);
  if (!d.moved) {
    commit();
    d.moved = true;
    const seg = find();
    if (seg && seg.offs.length === 0) lineToCurve(d.contour, seg);
  }
  const seg = find();
  if (!seg || seg.offs.length !== 2) return;
  // 【読む 14】線分を曲げる：マウスの動きから制御点の動きを逆算する
  // 3次ベジェの比率 t の点は B(t) = (1−t)³p0 + 3t(1−t)²c1 + 3t²(1−t)c2 + t³p3。
  // 両方の制御点 c1、c2 を同じ Δ だけ動かすと、B(t) は (3t(1−t)² + 3t²(1−t))Δ = 3t(1−t)Δ 動く。
  // 掴んだ点をマウスの移動量だけ動かしたいので、制御点は 1/(3t(1−t)) 倍だけ動かす。
  // t が 0 や 1 に近いと倍率が大きくなりすぎるので、0.1〜0.9 に抑える。
  const t = Math.min(0.9, Math.max(0.1, d.t));
  const k = 1 / (3 * t * (1 - t));
  const dx = (f[0] - d.last[0]) * k, dy = (f[1] - d.last[1]) * k;
  for (const i of seg.offs) {
    const p = d.contour.points[i];
    for (const m of movedMasters()) p.pos[m] = [p.pos[m][0] + dx, p.pos[m][1] + dy];
  }
  d.last = f;
}

function penDown(e: MouseEvent, f: Vec): void {
  const hit = hitPoint(e);
  if (hit && pen.contour && hit.contour === pen.contour && hit.point === pen.contour.points[0] && pen.contour.points.length >= 3) {
    commit();
    if (pen.lastOut) pen.contour.points.push(newPoint("offcurve", pen.lastOut), newPoint("offcurve", at(hit.point)));
    normalize(pen.contour);
    endPen();
    render();
    return;
  }
  if (hit) { grab(e, hit.point, f); render(); return; }
  if (!pen.contour) {
    if (grabSegment(f)) return;
  }
  commit();
  const point = newPoint("line", f);
  if (!pen.contour) {
    pen.contour = { points: [point] };
    partContours().push(pen.contour);
  } else {
    if (pen.lastOut) {
      pen.contour.points.push(newPoint("offcurve", pen.lastOut), newPoint("offcurve", f));
      point.type = "curve";
    }
    pen.contour.points.push(point);
  }
  pen.lastOut = null;
  state.selection = [point];
  drag = { kind: "pen", contour: pen.contour, point, committed: true };
  render();
}

// 【読む 15】ペンでドラッグして曲線の点を置く
// マウスの位置を「この点から出ていく制御点」、点をはさんだ反対側（2p − マウス）を
// 「この点に入ってくる制御点」にする。2つの制御点が点をはさんで一直線に並ぶので、
// この点は smooth（曲線が折れずにつながる点）になる。出ていく制御点は pen.lastOut に覚えておき、
// 次の点を置いたときに、その線分の1つ目の制御点として使う。
function penDrag(d: Extract<Drag, { kind: "pen" }>, f: Vec): void {
  const p = d.point, pts = d.contour.points;
  const pv = at(p);
  if (dist(pv, f) < 3 / state.view.scale) return;
  const mirror: Vec = [2 * pv[0] - f[0], 2 * pv[1] - f[1]];
  const i = pts.indexOf(p);
  if (i > 0) {
    if (pts[i - 1].type !== "offcurve") {
      const prev = at(pts[i - 1]);
      pts.splice(i, 0,
        newPoint("offcurve", [prev[0] + (pv[0] - prev[0]) / 3, prev[1] + (pv[1] - prev[1]) / 3]),
        newPoint("offcurve", mirror));
      p.type = "curve";
    } else {
      setAll(pts[i - 1], mirror);
    }
  }
  p.smooth = true;
  pen.lastOut = f;
}

canvas.addEventListener("mousedown", (e) => {
  if (!state.project) return;
  const f = toFont(e);
  state.message = "";
  if (spaceDown || e.button === 1) { drag = { kind: "pan", last: [e.clientX, e.clientY] }; return; }
  const hit = hitPoint(e);
  if (e.altKey && !hit && state.mode === "structure") {
    const seg = hitSegment(f);
    if (seg && seg.seg.offs.length === 0) {
      commit();
      lineToCurve(seg.contour, seg.seg);
      state.selection = [];
      render();
      return;
    }
  }
  if (state.tool === "pen" && state.mode === "structure") { penDown(e, f); return; }
  if (hit) {
    grab(e, hit.point, f);
  } else if (grabSegment(f)) {
    return;
  } else {
    const r = canvas.getBoundingClientRect();
    const sp: Vec = [e.clientX - r.left, e.clientY - r.top];
    if (!e.shiftKey) state.selection = [];
    drag = { kind: "marquee", from: sp, to: sp, add: e.shiftKey };
  }
  render();
});

window.addEventListener("mousemove", (e) => {
  if (!drag) return;
  if (drag.kind === "pan") {
    state.view.tx += e.clientX - drag.last[0];
    state.view.ty += e.clientY - drag.last[1];
    drag.last = [e.clientX, e.clientY];
  } else if (drag.kind === "move") {
    const f = toFont(e);
    if (!drag.committed) { commit(); drag.committed = true; }
    moveSelection(f[0] - drag.last[0], f[1] - drag.last[1]);
    drag.last = f;
  } else if (drag.kind === "pen") {
    penDrag(drag, toFont(e));
  } else if (drag.kind === "segment") {
    bendSegment(drag, toFont(e));
  } else {
    const r = canvas.getBoundingClientRect();
    drag.to = [e.clientX - r.left, e.clientY - r.top];
  }
  render();
});

window.addEventListener("mouseup", () => {
  if (!drag) return;
  if (drag?.kind === "segment" && !drag.moved && state.tool === "pen" && state.mode === "structure") {
    const d = drag;
    const seg = segments(d.contour.points).find((sg) => d.contour.points[sg.end] === d.end);
    if (seg) { commit(); splitSegment(d.contour, seg, d.t); state.selection = []; }
  }
  if (drag?.kind === "segment" && drag.moved) {
    for (const c of contours()) for (const p of c.points) for (const m of movedMasters()) {
      p.pos[m] = [Math.round(p.pos[m][0]), Math.round(p.pos[m][1])];
    }
  }
  if (drag?.kind === "marquee") {
    const [x0, x1] = [drag.from[0], drag.to[0]].sort((a, b) => a - b);
    const [y0, y1] = [drag.from[1], drag.to[1]].sort((a, b) => a - b);
    const inside = contours().flatMap((c) => c.points).filter((p) => {
      const [x, y] = screenOf(at(p));
      return x >= x0 && x <= x1 && y >= y0 && y <= y1;
    });
    state.selection = [...new Set([...state.selection, ...inside])];
  }
  if (drag?.kind === "move" && drag.committed) {
    for (const c of contours()) for (const p of c.points) for (const m of movedMasters()) {
      p.pos[m] = [Math.round(p.pos[m][0]), Math.round(p.pos[m][1])];
    }
  }
  drag = null;
  render();
});

canvas.addEventListener("dblclick", (e) => {
  const hit = hitPoint(e);
  if (!hit || state.mode !== "structure" || hit.point.type === "offcurve") return;
  commit();
  hit.point.smooth = !hit.point.smooth;
  render();
});

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const sx = e.clientX - r.left, sy = e.clientY - r.top;
  const v = state.view;
  if (!e.ctrlKey) {
    // 普通のスクロールは表示の移動。Shift を押すと横に動く（ブラウザの慣例）
    v.tx -= e.deltaX;
    v.ty -= e.deltaY;
    renderCanvas();
    return;
  }
  // Ctrl＋ホイール（トラックパッドのピンチを含む）は、マウスの位置を中心に拡大縮小する
  const next = Math.min(8, Math.max(0.05, v.scale * Math.exp(-e.deltaY * 0.01)));
  v.tx = sx - (sx - v.tx) * (next / v.scale);
  v.ty = sy - (sy - v.ty) * (next / v.scale);
  v.scale = next;
  renderCanvas();
}, { passive: false });

function deleteSelection(): void {
  if (!state.selection.length) return;
  commit();
  const list = partContours();
  for (const c of list) deletePoints(c, state.selection.filter((p) => c.points.includes(p)));
  glyph().parts[state.part] = list.filter((c) => c.points.length > 0);
  if (pen.contour && !pen.contour.points.length) endPen();
  state.selection = [];
  render();
}

function selectedContour(): Contour | undefined {
  return contours().find((c) => state.selection.some((p) => c.points.includes(p)));
}

async function save(): Promise<void> {
  const res = await fetch("/api/project", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(project()),
  });
  state.dirty = !res.ok;
  state.message = res.ok ? "保存しました（sources/）" : `保存に失敗しました: ${res.status}`;
  renderStatus();
}

window.addEventListener("keydown", (e) => {
  if (!state.project || (e.target as Element).tagName === "INPUT") return;
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === " ") { spaceDown = true; e.preventDefault(); return; }
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) restore(redoStack, undoStack); else restore(undoStack, redoStack);
    return;
  }
  if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); return; }
  if (mod) return;
  if (e.key === "v") { state.tool = "select"; endPen(); renderAll(); return; }
  if (e.key === "p") { state.tool = "pen"; state.mode = "structure"; renderAll(); return; }
  if (e.key === "f") { fitView(); renderCanvas(); return; }
  if (e.key === "Escape") { endPen(); state.selection = []; render(); return; }
  if ((e.key === "Delete" || e.key === "Backspace") && state.mode === "structure") { deleteSelection(); return; }
  const arrows: Record<string, Vec> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  if (arrows[e.key] && state.selection.length) {
    e.preventDefault();
    const k = e.shiftKey ? 10 : 1;
    commit();
    moveSelection(arrows[e.key][0] * k, arrows[e.key][1] * k);
    render();
  }
});
window.addEventListener("keyup", (e) => { if (e.key === " ") spaceDown = false; });

document.addEventListener("click", (e) => {
  const el = (e.target as Element).closest("button");
  if (!el || !state.project) return;
  const d = el.dataset;
  if (d.master) state.master = d.master as MasterId;
  if (d.mode) { state.mode = d.mode as Mode; if (state.mode === "shape" && state.tool === "pen") state.tool = "select"; endPen(); }
  if (d.tool) { state.tool = d.tool as Tool; if (state.tool === "pen") state.mode = "structure"; endPen(); }
  if (d.part) { state.part = d.part as Part; state.selection = []; endPen(); }
  if (d.glyph) { state.glyphIndex = Number(d.glyph); state.selection = []; endPen(); fitView(); }
  if (d.preview) state.flavor = d.preview as PreviewFlavor;
  if (d.action === "fit") fitView();
  if (d.action === "save") void save();
  const target = state.selection.find((p) => p.type !== "offcurve");
  const c = selectedContour();
  if (d.action === "start" && c && target) { commit(); setStart(c, target); }
  if (d.action === "reverse" && c) { commit(); reverseContour(c); }
  renderAll();
});

document.addEventListener("input", (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === "melt" || el.id === "pdng") {
    state[el.id as "melt" | "pdng"] = Number(el.value);
    $(`#${el.id}-v`).textContent = el.value;
    renderPreview();
  }
});

document.addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === "flavor") { state.flavor = el.value as PreviewFlavor; renderPreview(); }
  if (el.id === "advance") { commit(); glyph().advance[state.master] = Number(el.value); render(); }
  if (el.dataset.flavor && el.dataset.part) {
    commit();
    project().palette[el.dataset.flavor as Flavor][el.dataset.part as Part] = `${el.value}ff`;
    render();
  }
});

window.addEventListener("beforeunload", (e) => { if (state.dirty) e.preventDefault(); });

async function load(): Promise<void> {
  const res = await fetch("/api/project");
  const body = await res.json();
  if (!res.ok) { $("#status").textContent = `読み込みに失敗しました: ${body.error}`; return; }
  state.project = body;
  renderAll();
  fitView();
  renderCanvas();
}

window.addEventListener("resize", () => { fitView(); renderCanvas(); });

void load();
