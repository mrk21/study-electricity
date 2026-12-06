// 電気回路図（circuit.ts）の置き場所を決めて、線・点・記号・文字の並びにする。描くのは CircuitView.tsx。
// 単相：上の横線に電源（と遮断器）、左の縦線が L、右の縦線が N。スイッチは左から右へ、負荷は 1 列にそろえて右の縦線へ。

import type { CNode, Circuit, Contact, Load, LoadKind, Section, ThreePhase, Via } from './circuit.ts';

export type SymKind = 'contact' | 'spdt' | 'four' | 'lamp' | 'pilot' | 'outlet' | 'box' | 'motor' | 'source';

export type Prim =
  | { p: 'line'; x1: number; y1: number; x2: number; y2: number; dash?: boolean }
  | { p: 'dot'; x: number; y: number }
  | { p: 'text'; x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end'; small?: boolean; device?: string }
  /**
   * 記号。contact：端子が x±12 の横向きの接点。spdt：共通の端子が (x, y)、ほかの 2 つが (x + dir*36, y) と (x + dir*36, y + dy)。
   * four：左の端子が x-18、右が x+18 で、どちらも y と y + dy。lamp・pilot・outlet・motor・source：中心が (x, y) の丸。box：中心が (x, y) の四角
   */
  | { p: 'sym'; kind: SymKind; x: number; y: number; dir?: 1 | -1; dy?: number; device?: string };

export interface CircuitLayout {
  prims: Prim[];
  width: number;
  height: number;
}

const ROW = 54;
const HEAD = 100; // 区切りの上端から 1 行目まで（電源の名前、遮断器の名前、上の横線の分）
const X0 = 50;
const LEAD = 12;
const CONTACT_W = 104;
const S3 = 36; // 3 路スイッチの共通の端子から、ほかの端子まで
const GAP = 30; // 渡り線の長さ
const FOUR = 36;
const LOAD_R = 10;
const GAP_SECTIONS = 36;

export function viaWidth(via: Via): number {
  return via.t === 'contact' ? CONTACT_W : 2 * LEAD + 2 * S3 + GAP + via.mids.length * (FOUR + GAP);
}

export function layoutCircuit(c: Circuit): CircuitLayout {
  const prims: Prim[] = [];
  let y = 10;
  let width = 0;
  for (const s of c.sections) {
    const r = layoutSection(s, y, prims);
    y += r.h + GAP_SECTIONS;
    width = Math.max(width, r.w);
  }
  for (const tp of c.threePhase) {
    const r = layoutThreePhase(tp, y, prims);
    y += r.h + GAP_SECTIONS;
    width = Math.max(width, r.w);
  }
  return { prims, width: Math.max(width, 200), height: Math.max(y - GAP_SECTIONS + 10, 100) };
}

type Op =
  | { k: 'via'; via: Via; x0: number; x1: number; row: number; deadEnd: boolean }
  | { k: 'par'; part: Load | Contact; x0: number; x1: number; row: number }
  | { k: 'load'; part: Load | Contact; x: number; row: number };

interface Bar {
  x: number;
  /** 行 → その行で縦線につながる横線の数 */
  rows: Map<number, number>;
}

function layoutSection(sec: Section, y0: number, prims: Prim[]): { w: number; h: number } {
  const Y = (row: number) => y0 + HEAD + row * ROW;
  const bars = new Map<CNode | 'ret', Bar>();
  const ops: Op[] = [];
  const touch = (key: CNode | 'ret', x: number, row: number) => {
    const bar = bars.get(key) ?? { x, rows: new Map<number, number>() };
    bar.rows.set(row, (bar.rows.get(row) ?? 0) + 1);
    bars.set(key, bar);
  };

  const place = (node: CNode, x: number, row: number): number => {
    let used = 0;
    for (const b of node.branches) {
      const r = row + used;
      const cx = x + viaWidth(b.via);
      const viaRows = b.via.t === 'threeway' ? 2 : 1;
      const child = b.child;
      const deadEnd = child.branches.length === 0 && child.loads.length === 0 && b.parallel.length === 0;
      ops.push({ k: 'via', via: b.via, x0: x, x1: cx, row: r, deadEnd });
      touch(node, x, r);
      touch(child, cx, r);
      const childRows = place(child, cx, r);
      b.parallel.forEach((part, i) => {
        const rr = r + viaRows + i;
        ops.push({ k: 'par', part, x0: x, x1: cx, row: rr });
        touch(node, x, rr);
        touch(child, cx, rr);
      });
      used += Math.max(viaRows + b.parallel.length, childRows, 1);
    }
    for (const part of node.loads) {
      const r = row + used;
      ops.push({ k: 'load', part, x, row: r });
      touch(node, x, r);
      used += 1;
    }
    return Math.max(used, 1);
  };

  touch(sec.root, X0, -1); // 上の横線から下りてくる
  const rows = sec.root.branches.length + sec.root.loads.length > 0 ? place(sec.root, X0, 0) : 0;
  let maxX = X0;
  for (const b of bars.values()) maxX = Math.max(maxX, b.x);
  // 上の横線に電源と遮断器が並ぶだけの幅は取る
  const loadX = Math.max(maxX + 70, X0 + (sec.breakers.length > 0 ? 250 : 150));
  const retX = loadX + 80;
  touch('ret', retX, -1);
  for (const op of ops) if (op.k === 'load') touch('ret', retX, op.row);

  // 上の横線：L ─(B)─ 電源 ─(B)─ N
  const yf = Y(-1);
  const xs = (X0 + retX) / 2;
  const SR = 14;
  prims.push({ p: 'sym', kind: 'source', x: xs, y: yf, device: sec.source.device });
  prims.push({ p: 'text', x: xs, y: yf - SR - (sec.breakers.length > 0 ? 24 : 8), text: sec.source.name, anchor: 'middle', device: sec.source.device });
  if (sec.breakers.length > 0) {
    const xl = (X0 + xs - SR) / 2;
    const xr = (xs + SR + retX) / 2;
    hline(prims, X0, xl - 12, yf);
    prims.push({ p: 'sym', kind: 'contact', x: xl, y: yf, device: sec.breakers[0].device });
    hline(prims, xl + 12, xs - SR, yf);
    hline(prims, xs + SR, xr - 12, yf);
    prims.push({ p: 'sym', kind: 'contact', x: xr, y: yf, device: sec.breakers[0].device });
    hline(prims, xr + 12, retX, yf);
    // 2 つの接点はいっしょに動く（機械的なつながりを点線で）
    const yl = yf + 22;
    prims.push({ p: 'line', x1: xl, y1: yf - 4, x2: xl, y2: yl, dash: true });
    prims.push({ p: 'line', x1: xl, y1: yl, x2: xr, y2: yl, dash: true });
    prims.push({ p: 'line', x1: xr, y1: yl, x2: xr, y2: yf - 4, dash: true });
    const name = sec.breakers.map((b) => b.name).join('・');
    prims.push({ p: 'text', x: xl, y: yf - 16, text: name, anchor: 'middle', device: sec.breakers[0].device });
    prims.push({ p: 'text', x: xr, y: yf - 16, text: name, anchor: 'middle', device: sec.breakers[0].device });
  } else {
    hline(prims, X0, xs - SR, yf);
    hline(prims, xs + SR, retX, yf);
  }
  prims.push({ p: 'text', x: X0 - 8, y: yf + 4, text: sec.source.hot, anchor: 'end' });
  prims.push({ p: 'text', x: retX + 8, y: yf + 4, text: sec.source.ret, anchor: 'start' });

  // 縦線と、枝分かれの点
  for (const bar of bars.values()) {
    const rs = [...bar.rows.keys()];
    const r0 = Math.min(...rs);
    const r1 = Math.max(...rs);
    if (r1 > r0) prims.push({ p: 'line', x1: bar.x, y1: Y(r0), x2: bar.x, y2: Y(r1) });
    for (const [r, n] of bar.rows) if (n + (r > r0 ? 1 : 0) + (r < r1 ? 1 : 0) >= 3) prims.push({ p: 'dot', x: bar.x, y: Y(r) });
  }

  for (const op of ops) {
    if (op.k === 'via') {
      drawVia(prims, op.via, op.x0, op.x1, Y(op.row));
      if (op.deadEnd) prims.push({ p: 'text', x: op.x1 + 6, y: Y(op.row) + 4, text: '（先がつながっていない）', small: true });
    } else if (op.k === 'par') {
      drawPart(prims, op.part, (op.x0 + op.x1) / 2, Y(op.row), op.x0, op.x1);
    } else {
      drawPart(prims, op.part, loadX, Y(op.row), op.x, retX);
    }
  }
  return { w: retX + 60, h: Y(Math.max(rows, 1) - 1) + 30 - y0 };
}

const symOf = (k: LoadKind): SymKind => (k === 'indicator' ? 'pilot' : k === 'internal' ? 'box' : k);

function hline(prims: Prim[], x1: number, x2: number, y: number) {
  if (x2 > x1) prims.push({ p: 'line', x1, y1: y, x2, y2: y });
}

/** 負荷か接点を (cx, y) に描いて、左右を x0・x1 まで線でつなぐ */
function drawPart(prims: Prim[], part: Load | Contact, cx: number, y: number, x0: number, x1: number) {
  const half = part.t === 'contact' ? 12 : part.kind === 'internal' || part.kind === 'motor' ? 14 : part.kind === 'pilot' || part.kind === 'indicator' ? 7 : LOAD_R;
  hline(prims, x0, cx - half, y);
  hline(prims, cx + half, x1, y);
  if (part.t === 'contact') {
    prims.push({ p: 'sym', kind: 'contact', x: cx, y, device: part.device });
    termLabels(prims, part.terms, cx, y);
  } else {
    prims.push({ p: 'sym', kind: symOf(part.kind), x: cx, y, device: part.device });
  }
  prims.push({ p: 'text', x: cx, y: y - (part.t === 'contact' ? 14 : half + 6), text: part.name, anchor: 'middle', device: part.device });
}

/** a・b 以外の端子名（確認表示灯内蔵の 0・1、自動点滅器の 1・3 など）を接点の下に書く */
function termLabels(prims: Prim[], terms: [string, string], cx: number, y: number) {
  if (terms[0] === 'a' || terms[0] === 'b') return;
  prims.push({ p: 'text', x: cx - 12, y: y + 13, text: terms[0], anchor: 'middle', small: true });
  prims.push({ p: 'text', x: cx + 12, y: y + 13, text: terms[1], anchor: 'middle', small: true });
}

function drawVia(prims: Prim[], via: Via, x0: number, x1: number, y: number) {
  if (via.t === 'contact') {
    drawPart(prims, via, (x0 + x1) / 2, y, x0, x1);
    return;
  }
  const y2 = y + ROW;
  // 電源側の 3 路：共通 0 が左、1・3 が右の 2 行
  const a = x0 + LEAD;
  hline(prims, x0, a, y);
  prims.push({ p: 'sym', kind: 'spdt', x: a, y, dir: 1, dy: ROW, device: via.first.device });
  prims.push({ p: 'text', x: a + S3 / 2, y: y - 14, text: via.first.name, anchor: 'middle', device: via.first.device });
  prims.push({ p: 'text', x: a, y: y + 13, text: '0', anchor: 'middle', small: true });
  prims.push({ p: 'text', x: a + S3 + 3, y: y - 5, text: via.first.rows[0], anchor: 'start', small: true });
  prims.push({ p: 'text', x: a + S3 + 3, y: y2 - 5, text: via.first.rows[1], anchor: 'start', small: true });
  let x = a + S3;
  for (const m of via.mids) {
    const mx = x + GAP + FOUR / 2;
    hline(prims, x, mx - FOUR / 2, y);
    hline(prims, x, mx - FOUR / 2, y2);
    prims.push({ p: 'sym', kind: 'four', x: mx, y, dy: ROW, device: m.device });
    prims.push({ p: 'text', x: mx, y: y - 14, text: m.name, anchor: 'middle', device: m.device });
    prims.push({ p: 'text', x: mx - FOUR / 2 - 3, y: y - 5, text: m.left[0], anchor: 'end', small: true });
    prims.push({ p: 'text', x: mx - FOUR / 2 - 3, y: y2 - 5, text: m.left[1], anchor: 'end', small: true });
    prims.push({ p: 'text', x: mx + FOUR / 2 + 3, y: y - 5, text: m.right[0], anchor: 'start', small: true });
    prims.push({ p: 'text', x: mx + FOUR / 2 + 3, y: y2 - 5, text: m.right[1], anchor: 'start', small: true });
    x = mx + FOUR / 2;
  }
  // 負荷側の 3 路：1・3 が左の 2 行、共通 0 が右
  const b = x1 - LEAD;
  hline(prims, x, b - S3, y);
  hline(prims, x, b - S3, y2);
  prims.push({ p: 'sym', kind: 'spdt', x: b, y, dir: -1, dy: ROW, device: via.last.device });
  prims.push({ p: 'text', x: b - S3 / 2, y: y - 14, text: via.last.name, anchor: 'middle', device: via.last.device });
  prims.push({ p: 'text', x: b, y: y + 13, text: '0', anchor: 'middle', small: true });
  prims.push({ p: 'text', x: b - S3 - 3, y: y - 5, text: via.last.rows[0], anchor: 'end', small: true });
  prims.push({ p: 'text', x: b - S3 - 3, y: y2 - 5, text: via.last.rows[1], anchor: 'end', small: true });
  hline(prims, b, x1, y);
}

/** 三相：R・S・T の横線を引いて、負荷（電動機）を下に置き、端子から横線へ縦に結ぶ */
function layoutThreePhase(tp: ThreePhase, y0: number, prims: Prim[]): { w: number; h: number } {
  const yb = y0 + 36;
  const gap = 18;
  const xs = 36;
  const xStart = 70;
  const xEnd = Math.max(260, 170 + tp.loads.length * 120);
  prims.push({ p: 'sym', kind: 'source', x: xs, y: yb + gap, device: tp.source.device });
  prims.push({ p: 'text', x: xs - 14, y: y0 + 10, text: tp.source.name, anchor: 'start', device: tp.source.device });
  tp.source.terms.forEach((t, i) => {
    const yy = yb + i * gap;
    prims.push({ p: 'line', x1: xs + 14, y1: yb + gap, x2: xStart, y2: yy });
    hline(prims, xStart, xEnd, yy);
    prims.push({ p: 'text', x: xEnd + 6, y: yy + 4, text: t, anchor: 'start' });
  });
  if (tp.breakers.length > 0) {
    const bx = xStart + 30;
    tp.source.terms.forEach((_, i) => prims.push({ p: 'sym', kind: 'contact', x: bx, y: yb + i * gap, device: tp.breakers[0].device }));
    prims.push({ p: 'line', x1: bx, y1: yb - 4, x2: bx, y2: yb + (tp.source.terms.length - 1) * gap, dash: true });
    prims.push({ p: 'text', x: bx, y: yb - 14, text: tp.breakers.map((b) => b.name).join('・'), anchor: 'middle', device: tp.breakers[0].device });
  }
  const yl = yb + (tp.source.terms.length - 1) * gap + 70;
  tp.loads.forEach((l, i) => {
    const x = 170 + i * 120;
    const n = l.rails.length;
    prims.push({ p: 'sym', kind: symOf(l.kind), x, y: yl, device: l.device });
    prims.push({ p: 'text', x, y: yl + 30, text: l.name, anchor: 'middle', device: l.device });
    l.rails.forEach((ri, j) => {
      const lx = x + (j - (n - 1) / 2) * 12;
      const top = ri >= 0 ? yb + ri * gap : yl - 40;
      prims.push({ p: 'line', x1: lx, y1: yl - 14, x2: lx, y2: top });
      if (ri >= 0) prims.push({ p: 'dot', x: lx, y: top });
      if (l.terms[j]) prims.push({ p: 'text', x: lx + 2, y: yl - 18, text: l.terms[j], anchor: 'start', small: true });
    });
  });
  return { w: xEnd + 40, h: yl + 40 - y0 };
}
