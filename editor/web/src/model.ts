// データモデル（docs/editor-spec.md 4章）と、輪郭の構造を変える操作

export type MasterId = "regular" | "melting" | "purin" | "meltpurin";
export type Flavor = "normal" | "matcha" | "milk" | "choco";
export type Part = "body" | "caramel";
export type PointType = "line" | "curve" | "offcurve";
export type Vec = [number, number];

export const MASTERS: MasterId[] = ["regular", "melting", "purin", "meltpurin"];
export const MASTER_LABEL: Record<MasterId, string> = {
  regular: "通常", melting: "とろけ", purin: "プリン", meltpurin: "とろけプリン",
};
export const FLAVORS: Flavor[] = ["normal", "matcha", "milk", "choco"];
export const FLAVOR_LABEL: Record<Flavor, string> = {
  normal: "ノーマル", matcha: "抹茶", milk: "ミルクプリン", choco: "チョコプリン",
};
export const PARTS: Part[] = ["body", "caramel"]; // 下から重ねる順
export const PART_LABEL: Record<Part, string> = { body: "本体", caramel: "カラメル" };
export const METRICS = { ascender: 800, descender: -200, capHeight: 700, xHeight: 500 };

// 【読む 1】データの形：輪郭の「構造」は全マスターで1つ、「座標」だけをマスターごとに持つ
// 可変フォントでは、全マスターで点の数・順番・種類が揃っていないと補間できない。
// 点の並び（points の配列）と種類（type）を1つだけ持ち、座標（pos）だけをマスター別に持てば、
// どう編集しても揃った状態が崩れない。点の種類は GLIF と同じ規則で、
//   line     ：直前の曲線上の点から直線で来る点
//   curve    ：直前の制御点2つを使う3次ベジェで来る点
//   offcurve ：制御点（GLIF では type なし）
export interface Point {
  type: PointType;
  smooth: boolean;
  pos: Record<MasterId, Vec>;
}
export interface Contour { points: Point[] }
export interface Glyph {
  name: string;
  unicode: number;
  advance: Record<MasterId, number>;
  parts: Partial<Record<Part, Contour[]>>;
}
export interface Project {
  glyphs: Glyph[];
  palette: Record<Flavor, Record<Part, string>>;
}

// ---- 補間（spec 3.5） ----

// 【読む 12】補間：軸の値から点の位置を決める（可変フォントの gvar と同じ計算）
// m = MELT/100、p = PDNG/100 とすると、
//   とろけの差分 (melting − regular) は m の割合で効く
//   プリンの差分 (purin − regular) は p の割合で効く
//   角のマスター（meltpurin）は「両方の差分を足しただけでは届かない残り」を持ち、m×p の割合で効く
// varLib は各マスターに「効く範囲」を割り当て、その範囲での重みを掛けた差分を足し合わせる。
// マスターが4隅にあるとき、その結果はこの双線形補間と一致する。
function lerp4(r: number, me: number, pu: number, mp: number, m: number, p: number): number {
  return r + m * (me - r) + p * (pu - r) + m * p * (mp - me - pu + r);
}

export function lerpMasters(v: Record<MasterId, Vec>, melt: number, pdng: number): Vec {
  const m = melt / 100, p = pdng / 100;
  return [0, 1].map((i) => lerp4(v.regular[i], v.melting[i], v.purin[i], v.meltpurin[i], m, p)) as Vec;
}

export function lerpAdvance(a: Record<MasterId, number>, melt: number, pdng: number): number {
  return lerp4(a.regular, a.melting, a.purin, a.meltpurin, melt / 100, pdng / 100);
}

// ---- SVG のパス ----

// 【読む 8】点の並びをベジェ曲線として描く（GLIF の点の並び → SVG のパス）
// 最初の曲線上の点から始め、制御点（offcurve）をためておき、次の曲線上の点で線分を確定する。
//   ためた制御点が2つ → 3次ベジェ（SVG の C）、0個 → 直線（L）
// 輪郭は閉じているので、最後に始めの点まで1周する（k = n で始めの点に戻る）。
export function contourPath(points: Point[], at: (p: Point) => Vec): string {
  const n = points.length;
  const start = points.findIndex((p) => p.type !== "offcurve");
  if (start < 0) return "";
  const f = (v: Vec) => `${v[0]} ${v[1]}`;
  let d = `M${f(at(points[start]))}`;
  let buf: Vec[] = [];
  for (let k = 1; k <= n; k++) {
    const p = points[(start + k) % n];
    if (p.type === "offcurve") { buf.push(at(p)); continue; }
    const v = at(p);
    if (buf.length === 2) d += `C${f(buf[0])} ${f(buf[1])} ${f(v)}`;
    else if (buf.length === 1) d += `Q${f(buf[0])} ${f(v)}`;
    else d += `L${f(v)}`;
    buf = [];
  }
  return d + "Z";
}

// ---- 線分 ----

// 【読む 9】線分：曲線上の点から次の曲線上の点までの区間。間の制御点の番号を offs に持つ
// 輪郭は閉じているので、最後の曲線上の点から最初の曲線上の点に戻る線分もある（end = 最初の点）。
export interface Segment { start: number; offs: number[]; end: number }

export function segments(points: Point[]): Segment[] {
  const n = points.length;
  const on = points.map((p, i) => (p.type !== "offcurve" ? i : -1)).filter((i) => i >= 0);
  if (on.length < 2) return [];
  return on.map((end, k) => {
    const start = on[(k - 1 + on.length) % on.length];
    const offs: number[] = [];
    for (let i = (start + 1) % n; i !== end; i = (i + 1) % n) offs.push(i);
    return { start, offs, end };
  });
}

function lerp(a: Vec, b: Vec, t: number): Vec {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// 【読む 10】ベジェ曲線上の点を求める（de Casteljau 法）
// 隣り合う制御点を t : (1−t) に分ける点をとる、を点が1つになるまで繰り返す。
// 3次ベジェなら 4点 → 3点 → 2点 → 1点。最後の1点が、比率 t の位置の曲線上の点になる。
export function bezierAt(pts: Vec[], t: number): Vec {
  if (pts.length === 1) return pts[0];
  const next: Vec[] = [];
  for (let i = 0; i < pts.length - 1; i++) next.push(lerp(pts[i], pts[i + 1], t));
  return bezierAt(next, t);
}

/** 線分を比率 t で分ける。すべてのマスターで同じ t を使うので、各マスターの形は変わらない（spec 5.2）。 */
// 【読む 10】の続き：de Casteljau 法の途中で出る点は、そのまま「分けた2本の曲線」の制御点になる。
//   p0, c1, c2, p3 を t で分けると
//   前半の曲線：p0, a, d, mid   後半の曲線：mid, e, c, p3
// 分けた2本は元の曲線と同じ形なので、どのマスターでも見た目が変わらずに点だけが増える。
export function splitSegment(contour: Contour, seg: Segment, t: number): void {
  const pts = contour.points;
  const per = (fn: (m: MasterId) => Vec) =>
    Object.fromEntries(MASTERS.map((m) => [m, fn(m)])) as Record<MasterId, Vec>;
  if (seg.offs.length === 0) {
    const mid: Point = {
      type: "line", smooth: false,
      pos: per((m) => lerp(pts[seg.start].pos[m], pts[seg.end].pos[m], t)),
    };
    if (seg.end === 0) pts.push(mid); else pts.splice(seg.end, 0, mid);
    return;
  }
  const [o1, o2] = seg.offs;
  const q = (m: MasterId) => {
    const p0 = pts[seg.start].pos[m], c1 = pts[o1].pos[m], c2 = pts[o2].pos[m], p3 = pts[seg.end].pos[m];
    const a = lerp(p0, c1, t), b = lerp(c1, c2, t), c = lerp(c2, p3, t);
    const d = lerp(a, b, t), e = lerp(b, c, t), mid = lerp(d, e, t);
    return { a, d, mid, e, c };
  };
  const parts = Object.fromEntries(MASTERS.map((m) => [m, q(m)])) as Record<MasterId, ReturnType<typeof q>>;
  const mk = (type: PointType, key: "a" | "d" | "mid" | "e" | "c", smooth = false): Point =>
    ({ type, smooth, pos: per((m) => parts[m][key]) });
  pts[o1] = mk("offcurve", "a");
  pts[o2] = mk("offcurve", "c");
  pts.splice(o1 + 1, 0, mk("offcurve", "d"), mk("curve", "mid", true), mk("offcurve", "e"));
}

/** 直線の線分を曲線にする。制御点は、各マスターの線分の 1/3 と 2/3 の位置に置く。 */
export function lineToCurve(contour: Contour, seg: Segment): void {
  if (seg.offs.length !== 0) return;
  const pts = contour.points;
  const a = pts[seg.start], b = pts[seg.end];
  const at = (t: number): Point => ({
    type: "offcurve", smooth: false,
    pos: Object.fromEntries(MASTERS.map((m) => [m, lerp(a.pos[m], b.pos[m], t)])) as Record<MasterId, Vec>,
  });
  const handles = [at(1 / 3), at(2 / 3)];
  if (seg.end === 0) pts.push(...handles); else pts.splice(seg.end, 0, ...handles);
  b.type = "curve";
}

/** 点の種類を並びから決め直す。制御点が2つでない並びは取り除く。 */
// 【読む 11】点の種類は「直前が制御点なら curve、そうでなければ line」で決まる（GLIF の規則）。
// 点を消したり向きを反転したりして並びが変わったあと、この規則で種類を付け直す。
// 3次ベジェの制御点は2つずつなので、2つでない制御点の並びは線分として成り立たず、取り除く。
export function normalize(contour: Contour): void {
  let pts = contour.points;
  const n = pts.length;
  const start = pts.findIndex((p) => p.type !== "offcurve");
  if (start < 0) { contour.points = []; return; }
  const rotated = [...pts.slice(start), ...pts.slice(0, start)];
  const out: Point[] = [];
  let run: Point[] = [];
  const flush = () => { if (run.length === 2) out.push(...run); run = []; };
  for (const p of rotated) {
    if (p.type === "offcurve") { run.push(p); continue; }
    flush();
    out.push(p);
  }
  flush();
  // 元の始点が残っていれば、それを先頭に戻す
  const first = pts[0];
  const idx = out.indexOf(first);
  pts = idx > 0 ? [...out.slice(idx), ...out.slice(0, idx)] : out;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.type === "offcurve") continue;
    const prev = pts[(i - 1 + pts.length) % pts.length];
    p.type = prev.type === "offcurve" ? "curve" : "line";
    if (p.type === "line" && pts[(i + 1) % pts.length]?.type !== "offcurve") p.smooth = false;
  }
  contour.points = n === 0 ? [] : pts;
}

/** 選んだ点を消す（spec 5.3）。 */
export function deletePoints(contour: Contour, targets: Point[]): void {
  for (const target of targets) {
    const pts = contour.points;
    const i = pts.indexOf(target);
    if (i < 0) continue;
    const n = pts.length;
    if (target.type === "offcurve") {
      const seg = segments(pts).find((s) => s.offs.includes(i));
      const remove = new Set(seg ? seg.offs.map((k) => pts[k]) : [target]);
      contour.points = pts.filter((p) => !remove.has(p));
    } else {
      const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
      const remove = new Set<Point>([target]);
      if (prev.type === "offcurve" && next.type === "offcurve") { remove.add(prev); remove.add(next); }
      contour.points = pts.filter((p) => !remove.has(p));
    }
    normalize(contour);
  }
}

export function setStart(contour: Contour, point: Point): void {
  const i = contour.points.indexOf(point);
  if (i <= 0 || point.type === "offcurve") return;
  contour.points = [...contour.points.slice(i), ...contour.points.slice(0, i)];
}

// 【読む 13】輪郭の向き：nonzero 規則では、外側と逆向きの輪郭で囲んだ所が抜ける（P の穴）
// 始点はそのままにして、残りの点の並びを逆にする。制御点の並びも逆になるので、
// 点の種類（curve / line）を付け直す。
export function reverseContour(contour: Contour): void {
  const pts = contour.points;
  if (pts.length < 2) return;
  contour.points = [pts[0], ...pts.slice(1).reverse()];
  normalize(contour);
}

/** 輪郭の符号付き面積。正なら反時計回り（y 上向き）。 */
export function signedArea(points: Point[], at: (p: Point) => Vec): number {
  const on = points.filter((p) => p.type !== "offcurve").map(at);
  let s = 0;
  for (let i = 0; i < on.length; i++) {
    const a = on[i], b = on[(i + 1) % on.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function newPoint(type: PointType, v: Vec, smooth = false): Point {
  return { type, smooth, pos: Object.fromEntries(MASTERS.map((m) => [m, [v[0], v[1]]])) as Record<MasterId, Vec> };
}
