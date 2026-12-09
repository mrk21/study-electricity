// 電気回路図（circuit.ts）の置き場所を決めて、線・点・記号・文字の並びにする。描くのは CircuitView.tsx。
// 形は、筆記試験の計算問題の図や、配電方式（単相 2 線式・単相 3 線式・三相 3 線式）の解説の図と同じにした：
// 電源は左の端子（○）で、左に「1φ2W 100V」「電源」と書き、そこから線（L・N、L1・N・L2、R・S・T）を右へ横に引く。
// 単相の負荷は、線と線の間に縦につなぐ（非接地側の線から、スイッチ、負荷の順に、接地側の線へ）。
// 単相 3 線は 1 つの図にまとめる：L1–N の負荷は L1 から下へ、L2–N の負荷は L2 から上へ、
// L1–L2（200V）の負荷は N の線が終わった右で、L1 から L2 へつなぐ（N と交わらないように）。
// 三相は、R・S・T の線の下に負荷を置き、負荷の端子から線へ縦に結ぶ。

import type { BreakerInfo, CNode, Circuit, Contact, Load, LoadKind, Section, SourceInfo, ThreePhase, Via } from './circuit.ts';

export type SymKind = 'contact' | 'spdt' | 'four' | 'lamp' | 'pilot' | 'outlet' | 'box' | 'motor' | 'terminal' | 'ground';

export type Prim =
  | { p: 'line'; x1: number; y1: number; x2: number; y2: number; dash?: boolean }
  | { p: 'dot'; x: number; y: number }
  | { p: 'text'; x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end'; small?: boolean; device?: string }
  /**
   * 記号。形は横向き（電流が左から右）で決めてある。contact：端子が x±12 の接点。spdt：共通の端子が (x, y)、ほかの 2 つが
   * (x + dir*36, y) と (x + dir*36, y + dy)。four：左の端子が x-18、右が x+18 で、どちらも y と y + dy。
   * lamp・pilot・outlet・motor：中心が (x, y) の丸。box：中心が (x, y) の四角。terminal：電源の端子（○）。ground：接地（(x, y) から下へ）。
   * orient：縦の線に入れるとき、横向きの形を回す（1：電流が上から下、-1：下から上）。横向きの dy は右へずれる
   */
  | { p: 'sym'; kind: SymKind; x: number; y: number; dir?: 1 | -1; dy?: number; orient?: 1 | -1; device?: string };

export interface CircuitLayout {
  prims: Prim[];
  width: number;
  height: number;
}

const MIN_COL = 70; // 縦につなぐ列の間隔の最小（列ごとに、右に書く名前の長さで広げる）
const COL_3P = 110; // 三相の負荷の間隔の最小
const CONTACT_L = 80; // 接点 1 つ分の長さ（縦）
const LEAD = 12;
const S3 = 36; // 3 路スイッチの共通の端子から、ほかの端子まで
const GAP = 30; // 渡り線の長さ
const FOUR = 36;
const LOAD_R = 10;
const TO_LOAD = 50; // いちばん深いスイッチの先から負荷の中心まで
const TO_RET = 50; // 負荷の中心から接地側の線まで
const MIN_BAND = 100; // 単相 2 線の線の間（何もつながっていなくても）
const MIN_GAP = 60; // 単相 3 線で、つながっていない組の線の間
const XT = 110; // 電源の端子の x（左に電源の名前を書く）
const TOP = 40; // 図の上端から 1 本目の線まで（遮断器の名前の分）
const GAP_FIGURES = 40;
const LINE_GAP_3P = 24; // 三相の線の間

/** 文字の幅の目安（全角は文字の大きさ、半角はその 6 割） */
export function textWidth(text: string, size = 11): number {
  return [...text].reduce((w, ch) => w + (ch.charCodeAt(0) < 0x2000 ? 0.6 : 1) * size, 0);
}

export function viaLength(via: Via): number {
  return via.t === 'contact' ? CONTACT_L : 2 * LEAD + 2 * S3 + GAP + via.mids.length * (FOUR + GAP);
}

export function layoutCircuit(c: Circuit): CircuitLayout {
  const prims: Prim[] = [];
  let y = 0;
  let width = 0;
  // 同じ電源の組（単相 3 線の L1–N、L2–N、L1–L2）は 1 つの図
  const groups = new Map<string, Section[]>();
  for (const s of c.sections) groups.set(s.source.device, [...(groups.get(s.source.device) ?? []), s]);
  for (const secs of groups.values()) {
    const r = layoutSinglePhase(secs, y, prims);
    y += r.h + GAP_FIGURES;
    width = Math.max(width, r.w);
  }
  for (const tp of c.threePhase) {
    const r = layoutThreePhase(tp, y, prims);
    y += r.h + GAP_FIGURES;
    width = Math.max(width, r.w);
  }
  return { prims, width: Math.max(width, 200), height: Math.max(y - GAP_FIGURES, 100) };
}

// ---------------------------------------------------------------- 単相の 1 組の並べ方
// u：非接地側の線からの深さ（縦）、col：列（横）。図の座標にするのは drawBand

type Op =
  | { k: 'via'; via: Via; u0: number; u1: number; col: number; deadEnd: boolean }
  | { k: 'par'; part: Load | Contact; u0: number; u1: number; col: number }
  | { k: 'load'; part: Load | Contact; u: number; col: number };

/** スイッチとスイッチの間の点（横線）。cols：列 → その列で横線につながる縦線の数 */
interface Bar {
  u: number;
  cols: Map<number, number>;
}

interface Plan {
  sec: Section;
  ops: Op[];
  bars: Map<CNode, Bar>;
  /** 非接地側の線から下りる列、接地側の線へつながる列 */
  hotCols: number[];
  retCols: number[];
  cols: number;
  /** 列の x（col 0 からの距離）。長さは cols + 1 で、最後が全体の幅 */
  xs: number[];
  /** 線の間に要る長さ */
  need: number;
}

function planSection(sec: Section): Plan {
  const bars = new Map<CNode, Bar>();
  const ops: Op[] = [];
  const hotCols: number[] = [];
  const touch = (node: CNode, u: number, col: number) => {
    if (node === sec.root) {
      hotCols.push(col);
      return;
    }
    const bar = bars.get(node) ?? { u, cols: new Map<number, number>() };
    bar.cols.set(col, (bar.cols.get(col) ?? 0) + 1);
    bars.set(node, bar);
  };
  // 列の幅：その列の右に書く名前が、次の列にかからないだけ
  const widths: number[] = [];
  const want = (col: number, w: number) => {
    widths[col] = Math.max(widths[col] ?? MIN_COL, Math.ceil(w) + 16);
  };
  const wantPart = (col: number, part: Load | Contact) => want(col, (part.t === 'contact' ? 18 : halfOf(part) + 6) + textWidth(part.name));

  const place = (node: CNode, u: number, col: number): number => {
    let used = 0;
    for (const b of node.branches) {
      const c = col + used;
      const cu = u + viaLength(b.via);
      const viaCols = b.via.t === 'threeway' ? 2 : 1;
      const child = b.child;
      const deadEnd = child.branches.length === 0 && child.loads.length === 0 && b.parallel.length === 0;
      ops.push({ k: 'via', via: b.via, u0: u, u1: cu, col: c, deadEnd });
      if (b.via.t === 'contact') wantPart(c, b.via);
      else {
        want(c, 18 + Math.max(textWidth(b.via.first.name), textWidth(b.via.last.name)));
        for (const m of b.via.mids) want(c + 1, 8 + textWidth(m.name));
      }
      if (deadEnd) want(c, 6 + textWidth('（先がつながっていない）', 9));
      touch(node, u, c);
      touch(child, cu, c);
      const childCols = place(child, cu, c);
      b.parallel.forEach((part, i) => {
        const cc = c + viaCols + i;
        ops.push({ k: 'par', part, u0: u, u1: cu, col: cc });
        wantPart(cc, part);
        touch(node, u, cc);
        touch(child, cu, cc);
      });
      used += Math.max(viaCols + b.parallel.length, childCols, 1);
    }
    for (const part of node.loads) {
      const c = col + used;
      ops.push({ k: 'load', part, u, col: c });
      wantPart(c, part);
      touch(node, u, c);
      used += 1;
    }
    return Math.max(used, 1);
  };

  const cols = sec.root.branches.length + sec.root.loads.length > 0 ? place(sec.root, 0, 0) : 0;
  let maxU = 0;
  for (const b of bars.values()) maxU = Math.max(maxU, b.u);
  const retCols = ops.flatMap((op) => (op.k === 'load' ? [op.col] : []));
  const need = cols === 0 ? MIN_BAND : Math.max(MIN_BAND, maxU + TO_LOAD + TO_RET);
  const xs = [0];
  for (let c = 0; c < cols; c++) xs.push(xs[c] + (widths[c] ?? MIN_COL));
  return { sec, ops, bars, hotCols, retCols, cols, xs, need };
}

/** 1 組を図に置く場所：col 0 の x、非接地側の線の y、深さの向き（1：下へ、-1：上へ）、線の間 */
interface Place {
  x0: number;
  yHot: number;
  dir: 1 | -1;
  uRet: number;
}

interface Pen {
  X: (col: number) => number;
  Y: (u: number) => number;
  dir: 1 | -1;
}

/** 縦の線（深さ u0 から u1 へ）。長さがなければ描かない */
function vseg(prims: Prim[], pen: Pen, col: number, u0: number, u1: number) {
  if (u1 > u0) prims.push({ p: 'line', x1: pen.X(col), y1: pen.Y(u0), x2: pen.X(col), y2: pen.Y(u1) });
}

function drawBand(plan: Plan, at: Place, prims: Prim[]) {
  const pen: Pen = { X: (col) => at.x0 + plan.xs[col], Y: (u) => at.yHot + at.dir * u, dir: at.dir };
  const uLoad = at.uRet - TO_RET;

  // スイッチとスイッチの間の点（横線）と、枝分かれの点
  for (const bar of plan.bars.values()) {
    const cs = [...bar.cols.keys()];
    const c0 = Math.min(...cs);
    const c1 = Math.max(...cs);
    const y = pen.Y(bar.u);
    if (c1 > c0) prims.push({ p: 'line', x1: pen.X(c0), y1: y, x2: pen.X(c1), y2: y });
    for (const [c, n] of bar.cols) if (n + (c > c0 ? 1 : 0) + (c < c1 ? 1 : 0) >= 3) prims.push({ p: 'dot', x: pen.X(c), y });
  }

  for (const op of plan.ops) {
    if (op.k === 'via') {
      drawVia(prims, pen, op.via, op.u0, op.u1, op.col);
      if (op.deadEnd) prims.push({ p: 'text', x: pen.X(op.col) + 6, y: pen.Y(op.u1 + 14) + 3, text: '（先がつながっていない）', small: true });
    } else if (op.k === 'par') {
      drawPart(prims, pen, op.part, (op.u0 + op.u1) / 2, op.col, op.u0, op.u1);
    } else {
      drawPart(prims, pen, op.part, uLoad, op.col, op.u, at.uRet);
    }
  }
}

const symOf = (k: LoadKind): SymKind => (k === 'indicator' ? 'pilot' : k === 'internal' ? 'box' : k);

const halfOf = (part: Load | Contact) =>
  part.t === 'contact' ? 12 : part.kind === 'internal' || part.kind === 'motor' ? 14 : part.kind === 'pilot' || part.kind === 'indicator' ? 7 : LOAD_R;

/** 負荷か接点を深さ uc に描いて、上下を u0・u1 まで線でつなぐ。名前は右に書く */
function drawPart(prims: Prim[], pen: Pen, part: Load | Contact, uc: number, col: number, u0: number, u1: number) {
  const half = halfOf(part);
  vseg(prims, pen, col, u0, uc - half);
  vseg(prims, pen, col, uc + half, u1);
  const x = pen.X(col);
  const y = pen.Y(uc);
  if (part.t === 'contact') {
    prims.push({ p: 'sym', kind: 'contact', x, y, orient: pen.dir, device: part.device });
    // a・b 以外の端子名（確認表示灯内蔵の 0・1、自動点滅器の 1・3 など）を端子の右に書く
    if (part.terms[0] !== 'a' && part.terms[0] !== 'b') {
      prims.push({ p: 'text', x: x + 5, y: pen.Y(uc - 12) + 3, text: part.terms[0], small: true });
      prims.push({ p: 'text', x: x + 5, y: pen.Y(uc + 12) + 3, text: part.terms[1], small: true });
    }
  } else {
    prims.push({ p: 'sym', kind: symOf(part.kind), x, y, orient: pen.dir, device: part.device });
  }
  prims.push({ p: 'text', x: x + (part.t === 'contact' ? 18 : half + 6), y: y + 4, text: part.name, device: part.device });
}

/** 3 路スイッチの組：共通の端子は col の列、渡り線の 2 本目は col + 1 の列を通る */
function drawVia(prims: Prim[], pen: Pen, via: Via, u0: number, u1: number, col: number) {
  if (via.t === 'contact') {
    drawPart(prims, pen, via, (u0 + u1) / 2, col, u0, u1);
    return;
  }
  const x = pen.X(col);
  const x2 = pen.X(col + 1);
  const small = (tx: number, u: number, text: string, anchor: 'start' | 'end' = 'end') => prims.push({ p: 'text', x: tx, y: pen.Y(u) + 3, text, anchor, small: true });
  // 電源側の 3 路：共通 0 から、1・3 の 2 本へ
  const a = u0 + LEAD;
  vseg(prims, pen, col, u0, a);
  prims.push({ p: 'sym', kind: 'spdt', x, y: pen.Y(a), dir: 1, dy: x2 - x, orient: pen.dir, device: via.first.device });
  prims.push({ p: 'text', x: x + 18, y: pen.Y(a + S3 / 2) + 4, text: via.first.name, device: via.first.device });
  small(x + 5, a, '0', 'start');
  small(x - 4, a + S3 + 10, via.first.rows[0]);
  small(x2 - 4, a + S3 + 10, via.first.rows[1]);
  let u = a + S3;
  for (const m of via.mids) {
    const mu = u + GAP + FOUR / 2;
    vseg(prims, pen, col, u, mu - FOUR / 2);
    vseg(prims, pen, col + 1, u, mu - FOUR / 2);
    prims.push({ p: 'sym', kind: 'four', x, y: pen.Y(mu), dy: x2 - x, orient: pen.dir, device: m.device });
    prims.push({ p: 'text', x: x2 + 8, y: pen.Y(mu) + 4, text: m.name, device: m.device });
    small(x - 4, mu - FOUR / 2 - 4, m.left[0]);
    small(x2 - 4, mu - FOUR / 2 - 4, m.left[1]);
    small(x - 4, mu + FOUR / 2 + 6, m.right[0]);
    small(x2 - 4, mu + FOUR / 2 + 6, m.right[1]);
    u = mu + FOUR / 2;
  }
  // 負荷側の 3 路：1・3 の 2 本から、共通 0 へ
  const b = u1 - LEAD;
  vseg(prims, pen, col, u, b - S3);
  vseg(prims, pen, col + 1, u, b - S3);
  prims.push({ p: 'sym', kind: 'spdt', x, y: pen.Y(b), dir: -1, dy: x2 - x, orient: pen.dir, device: via.last.device });
  prims.push({ p: 'text', x: x + 18, y: pen.Y(b - S3 / 2) + 4, text: via.last.name, device: via.last.device });
  small(x + 5, b, '0', 'start');
  small(x - 4, b - S3 - 10, via.last.rows[0]);
  small(x2 - 4, b - S3 - 10, via.last.rows[1]);
  vseg(prims, pen, col, b, u1);
}

// ---------------------------------------------------------------- 電源（左の端子と名前、遮断器）と線

interface Rails {
  /** 線ごとの y（source.lines の順） */
  ys: number[];
  /** 線ごとの右の端 */
  ends: number[];
  /** 線ごとの、縦の線がつながる x */
  joins: number[][];
  /** 右の端のつながりにも点を打つ（線が先へ延びているとき） */
  dotAtEnd: boolean;
}

/** 遮断器の接点の x と、そのあと最初の列までの間 */
const breakerX = XT + 56;
const firstCol = (breakers: BreakerInfo[]) => XT + (breakers.length > 0 ? 130 : 70);

function drawSource(prims: Prim[], src: SourceInfo, breakers: BreakerInfo[], rails: Rails) {
  const { ys } = rails;
  const yMid = (ys[0] + ys[ys.length - 1]) / 2;
  // 左に「1φ2W 100V」「電源」（筆記試験の図と同じ書き方）
  src.title.forEach((t, i) => {
    prims.push({ p: 'text', x: XT - 12, y: yMid + 4 + (i - (src.title.length - 1) / 2) * 15, text: t, anchor: 'end', device: src.device });
  });
  const cut = new Set(breakers.flatMap((b) => b.lines));
  src.lines.forEach((name, i) => {
    const y = ys[i];
    prims.push({ p: 'sym', kind: 'terminal', x: XT, y, device: src.device });
    prims.push({ p: 'text', x: XT + 8, y: y - 6, text: name, small: true });
    // 中性線（接地側）は接地の記号（配電方式の解説の図と同じ）
    if (name === 'N') prims.push({ p: 'sym', kind: 'ground', x: XT, y: y + 3, device: src.device });
    const end = rails.ends[i];
    if (cut.has(name)) {
      prims.push({ p: 'line', x1: XT + 3, y1: y, x2: breakerX - 12, y2: y });
      prims.push({ p: 'sym', kind: 'contact', x: breakerX, y, device: breakers[0].device });
      if (end > breakerX + 12) prims.push({ p: 'line', x1: breakerX + 12, y1: y, x2: end, y2: y });
    } else if (end > XT + 3) {
      prims.push({ p: 'line', x1: XT + 3, y1: y, x2: end, y2: y });
    }
    for (const x of new Set(rails.joins[i])) if (x < end || rails.dotAtEnd) prims.push({ p: 'dot', x, y });
  });
  if (breakers.length > 0) {
    // 遮断器の接点はいっしょに動く（機械的なつながりを点線で）
    const cy = src.lines.flatMap((name, i) => (cut.has(name) ? [ys[i]] : []));
    const y0 = Math.min(...cy);
    const y1 = Math.max(...cy);
    if (y1 > y0) prims.push({ p: 'line', x1: breakerX, y1: y0 - 6, x2: breakerX, y2: y1 - 4, dash: true });
    prims.push({ p: 'text', x: breakerX, y: y0 - 16, text: breakers.map((b) => b.name).join('・'), anchor: 'middle', device: breakers[0].device });
  }
}

/** 単相（2 線、3 線）の 1 つの電源の図 */
function layoutSinglePhase(secs: Section[], y0: number, prims: Prim[]): { w: number; h: number } {
  const src = secs[0].source;
  const breakers = secs[0].breakers;
  const lines = src.lines;
  const idx = (name: string) => lines.indexOf(name);
  // 隣どうしの線の組を先に、間に線をはさむ組（単相 3 線の L1–L2）をあとに並べる（右へ）
  const plans = secs
    .map(planSection)
    .sort((p, q) => Math.abs(idx(p.sec.source.hot) - idx(p.sec.source.ret)) - Math.abs(idx(q.sec.source.hot) - idx(q.sec.source.ret)));

  // 線の間の長さ
  const gaps: number[] = lines.slice(1).map(() => (lines.length > 2 ? MIN_GAP : MIN_BAND));
  for (const p of plans) {
    const [i, j] = [idx(p.sec.source.hot), idx(p.sec.source.ret)].sort((a, b) => a - b);
    if (i < 0 || j < 0) continue;
    const have = gaps.slice(i, j).reduce((s, g) => s + g, 0);
    if (j - i === 1) gaps[i] = Math.max(gaps[i], p.need);
    else if (have < p.need) gaps[i] += p.need - have;
  }
  const ys = [y0 + TOP];
  for (const g of gaps) ys.push(ys[ys.length - 1] + g);

  // 列を左から順に
  const x0 = firstCol(breakers);
  let x = x0;
  let lastCol = x0;
  const ends = lines.map(() => x0 - 20);
  const joins: number[][] = lines.map(() => []);
  for (const p of plans) {
    const hi = idx(p.sec.source.hot);
    const ri = idx(p.sec.source.ret);
    if (hi < 0 || ri < 0) continue;
    const at: Place = { x0: x, yHot: ys[hi], dir: ys[ri] > ys[hi] ? 1 : -1, uRet: Math.abs(ys[ri] - ys[hi]) };
    drawBand(p, at, prims);
    for (const c of p.hotCols) joins[hi].push(x + p.xs[c]);
    for (const c of p.retCols) joins[ri].push(x + p.xs[c]);
    if (p.cols > 0) lastCol = x + p.xs[p.cols];
    x += p.xs[p.cols];
  }
  lines.forEach((_, i) => {
    ends[i] = Math.max(ends[i], ...joins[i]);
  });
  drawSource(prims, src, breakers, { ys, ends, joins, dotAtEnd: false });
  return { w: Math.max(...ends, lastCol) + 20, h: ys[ys.length - 1] - y0 + 30 };
}

/** 三相：R・S・T の線の下に負荷を置き、端子から線へ縦に結ぶ */
function layoutThreePhase(tp: ThreePhase, y0: number, prims: Prim[]): { w: number; h: number } {
  const ys = tp.source.lines.map((_, i) => y0 + TOP + i * LINE_GAP_3P);
  const yb = ys[ys.length - 1];
  // 負荷の x：名前（下に中央ぞろえ）が重ならない間隔
  const lx0: number[] = [];
  tp.loads.forEach((l, i) => {
    const prev = tp.loads[i - 1];
    lx0.push(i === 0 ? firstCol(tp.breakers) : lx0[i - 1] + Math.max(COL_3P, (textWidth(prev.name) + textWidth(l.name)) / 2 + 24));
  });
  const x0 = firstCol(tp.breakers);
  const last = lx0.length > 0 ? lx0[lx0.length - 1] : x0;
  const end = Math.max(x0 + 40, last + 40);
  const joins: number[][] = ys.map(() => []);
  const yl = yb + 70;
  tp.loads.forEach((l, i) => {
    const x = lx0[i];
    const n = l.rails.length;
    prims.push({ p: 'sym', kind: symOf(l.kind), x, y: yl, device: l.device });
    prims.push({ p: 'text', x, y: yl + 30, text: l.name, anchor: 'middle', device: l.device });
    l.rails.forEach((ri, j) => {
      const lx = x + (j - (n - 1) / 2) * 12;
      const top = ri >= 0 ? ys[ri] : yl - 40;
      // 記号の縁まで（丸は、端子の位置で縁の高さが変わる）
      const r = l.kind === 'internal' ? 6 : l.kind === 'motor' ? 14 : l.kind === 'pilot' || l.kind === 'indicator' ? 7 : LOAD_R;
      const edge = l.kind === 'internal' ? r : Math.sqrt(Math.max(r * r - (lx - x) ** 2, 0));
      prims.push({ p: 'line', x1: lx, y1: yl - edge, x2: lx, y2: top });
      if (ri >= 0) joins[ri].push(lx);
      if (l.terms[j]) prims.push({ p: 'text', x: lx + 2, y: yl - 18, text: l.terms[j], small: true });
    });
  });
  drawSource(prims, tp.source, tp.breakers, { ys, ends: ys.map(() => end), joins, dotAtEnd: true });
  const lastName = tp.loads.length > 0 ? textWidth(tp.loads[tp.loads.length - 1].name) / 2 : 0;
  return { w: Math.max(end + 20, last + lastName + 20), h: yl + 40 - y0 };
}
