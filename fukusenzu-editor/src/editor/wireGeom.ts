// 電線の線の形（直線・直角・曲線）を計算する。描く線、＋の位置、ダブルクリックで折れ点を足す場所に使う。
//
// 折れ点（Wire.points）は、どの形でも必ず通る点。
// - 直線：端子・折れ点・端子をそのまま直線で結ぶ。
// - 直角：縦と横の線だけで結ぶ。端子から出る向き（横に出る端子は横、下に出る端子は下）を守り、
//   向きがそろわなければ L 字、同じ向き同士なら真ん中で折る Z 字にする。折れ点では必ず曲がる。
//   つなぐ先が端子の裏側にあるときは、端子から少し外へ出してから曲がる。
// - 曲線：直角と同じ道筋を作り、その角を引き寄せる点にしたなめらかな曲線（draw.io の曲線と同じ作り）。
//   線は角の近くを通るが、角（折れ点）そのものは通らない。

import type { Doc, Endpoint, Point, Wire, WireStyle } from '../model/types.ts';
import { isJointEp } from '../model/types.ts';
import { terminalPos } from '../model/devices.ts';
import { epPos } from './docOps.ts';

type Axis = 'h' | 'v';

/** 端子から外へ出す長さ（つなぐ先が端子の裏側にあるとき） */
const STUB = 10;
/** 角を丸くするときの半径 */
const ROUND = 8;
const EPS = 0.5;

const flip = (a: Axis): Axis => (a === 'h' ? 'v' : 'h');
const axisOf = (d: Point): Axis => (d.x !== 0 ? 'h' : 'v');
const add = (p: Point, q: Point): Point => ({ x: p.x + q.x, y: p.y + q.y });
const sub = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y });
const mul = (p: Point, k: number): Point => ({ x: p.x * k, y: p.y * k });
const dot = (p: Point, q: Point): number => p.x * q.x + p.y * q.y;
const dist = (p: Point, q: Point): number => Math.hypot(p.x - q.x, p.y - q.y);
const same = (p: Point, q: Point): boolean => dist(p, q) < EPS;
const half = (a: number, b: number): number => Math.round((a + b) / 2 / 5) * 5;
const fmt = (v: number): string => String(Math.round(v * 100) / 100);

/** 端子が器具から出ている向き（単位ベクトル）。接続点や、向きが決まらない端子は undefined */
export function outDir(doc: Doc, ep: Endpoint): Point | undefined {
  if (isJointEp(ep)) return undefined;
  const d = doc.devices.find((x) => x.id === ep.device);
  const p = d && terminalPos(d, ep.terminal);
  if (!d || !p) return undefined;
  const dx = p.x - d.x;
  const dy = p.y - d.y;
  if (Math.abs(dx) > Math.abs(dy) + EPS) return { x: Math.sign(dx), y: 0 };
  if (Math.abs(dy) > Math.abs(dx) + EPS) return { x: 0, y: Math.sign(dy) };
  return undefined;
}

/** 続く点の重なりと、まっすぐ並んだ途中の点を取り除く（最初と最後の点は残す） */
function clean(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  if (out.length === 1 && pts.length > 1) out.push(pts[pts.length - 1]);
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < EPS) out.splice(i, 1);
  }
  return out;
}

/** p から q へ縦横の線で結ぶときの、途中の角。s：p を出る向き、e：q に入る向き */
function elbow(p: Point, q: Point, s?: Axis, e?: Axis): Point[] {
  if (Math.abs(p.x - q.x) < EPS || Math.abs(p.y - q.y) < EPS) return [];
  const first: Axis = s ?? (e ? flip(e) : Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? 'h' : 'v');
  if (e === first) {
    // Z 字：真ん中で折り返す
    if (first === 'h') {
      const mx = half(p.x, q.x);
      return [{ x: mx, y: p.y }, { x: mx, y: q.y }];
    }
    const my = half(p.y, q.y);
    return [{ x: p.x, y: my }, { x: q.x, y: my }];
  }
  return [first === 'h' ? { x: q.x, y: p.y } : { x: p.x, y: q.y }];
}

interface End {
  axis: Axis;
  /** 端子のとき、外へ出る向き */
  out?: Point;
}

function orthoLeg(p: Point, q: Point, s?: End, e?: End): Point[] {
  const head = [p];
  let from = p;
  let sa = s?.axis;
  if (s?.out && dot(sub(q, p), s.out) < -EPS) {
    from = add(p, mul(s.out, STUB));
    head.push(from);
    sa = flip(s.axis);
  }
  const tail = [q];
  let to = q;
  let ea = e?.axis;
  if (e?.out && dot(sub(from, q), e.out) < -EPS) {
    to = add(q, mul(e.out, STUB));
    tail.unshift(to);
    ea = flip(e.axis);
  }
  return clean([...head, ...elbow(from, to, sa, ea), ...tail]);
}

/** 区間の最後の線の向き */
function lastAxis(leg: Point[]): Axis | undefined {
  if (leg.length < 2) return undefined;
  const a = leg[leg.length - 2];
  const b = leg[leg.length - 1];
  if (same(a, b)) return undefined;
  return Math.abs(a.y - b.y) < EPS ? 'h' : 'v';
}

function orthoLegs(anchors: Point[], startOut?: Point, endOut?: Point): Point[][] {
  const legs: Point[][] = [];
  let s: End | undefined = startOut && { axis: axisOf(startOut), out: startOut };
  for (let i = 0; i < anchors.length - 1; i++) {
    const e: End | undefined = i === anchors.length - 2 && endOut ? { axis: axisOf(endOut), out: endOut } : undefined;
    const leg = orthoLeg(anchors[i], anchors[i + 1], s, e);
    legs.push(leg);
    // 折れ点では曲がる
    const la = lastAxis(leg);
    s = la ? { axis: flip(la) } : undefined;
  }
  return legs;
}

type Quad = [Point, Point, Point];

/** 角を引き寄せる点にした 2 次ベジェの列。線分の真ん中を通り、両端は端子・接続点 */
function curveQuads(pts: Point[]): Quad[] {
  const quads: Quad[] = [];
  let from = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const to = i === pts.length - 2 ? pts[i + 1] : mul(add(pts[i], pts[i + 1]), 0.5);
    quads.push([from, pts[i], to]);
    from = to;
  }
  return quads;
}

function quadAt([p0, p1, p2]: Quad, t: number): Point {
  const u = 1 - t;
  return { x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y };
}

function polyPath(pts: Point[], rounded: boolean): string {
  let d = `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1];
    const c = pts[i];
    const n = pts[i + 1];
    const l1 = dist(p, c);
    const l2 = dist(c, n);
    const cross = (c.x - p.x) * (n.y - c.y) - (c.y - p.y) * (n.x - c.x);
    if (!rounded || l1 < EPS || l2 < EPS || Math.abs(cross) < EPS) {
      d += ` L ${fmt(c.x)} ${fmt(c.y)}`;
      continue;
    }
    const r = Math.min(ROUND, l1 / 2, l2 / 2);
    const a = add(c, mul(sub(p, c), r / l1));
    const b = add(c, mul(sub(n, c), r / l2));
    d += ` L ${fmt(a.x)} ${fmt(a.y)} Q ${fmt(c.x)} ${fmt(c.y)} ${fmt(b.x)} ${fmt(b.y)}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${fmt(last.x)} ${fmt(last.y)}`;
}

export interface WireShape {
  /** 端子・折れ点の間ごとの道筋（直角・曲線は角を含む）。折れ点を足す区間を決めるのに使う */
  legs: Point[][];
  /** 描いた線を細かく区切った点（＋ や色の文字を線の上に置くのに使う） */
  line: Point[];
  /** SVG の path */
  d: string;
}

/**
 * anchors：始めの端、折れ点、終わりの端。startOut・endOut：端子から外へ出る向き
 */
export function shapeOf(anchors: Point[], style: WireStyle = 'straight', rounded = false, startOut?: Point, endOut?: Point): WireShape {
  if (anchors.length < 2) return { legs: [], line: [], d: '' };
  if (style === 'orthogonal' || style === 'curved') {
    const legs = orthoLegs(anchors, startOut, endOut);
    const all = joinLegs(legs);
    if (style === 'orthogonal' || all.length < 3) return { legs, line: all, d: polyPath(all, rounded) };
    const quads = curveQuads(all);
    const line = [all[0], ...quads.flatMap((q) => Array.from({ length: 8 }, (_, k) => quadAt(q, (k + 1) / 8)))];
    const d = `M ${fmt(all[0].x)} ${fmt(all[0].y)}` + quads.map(([, c, q]) => ` Q ${fmt(c.x)} ${fmt(c.y)} ${fmt(q.x)} ${fmt(q.y)}`).join('');
    return { legs, line, d };
  }
  const legs = anchors.slice(0, -1).map((p, i) => [p, anchors[i + 1]]);
  return { legs, line: anchors, d: polyPath(anchors, rounded) };
}

/** 電線の形。端がない（器具や接続点が消えた）ときは undefined */
export function wireShape(doc: Doc, w: Wire): WireShape | undefined {
  const a = epPos(doc, w.a);
  const b = epPos(doc, w.b);
  if (!a || !b) return undefined;
  return shapeOf([a, ...w.points, b], w.style, w.rounded, outDir(doc, w.a), outDir(doc, w.b));
}

/** 直角・曲線の道筋を、角だけ残して端から端まで並べたもの。続く 2 点は必ず縦か横にそろう */
export function routeOf(shape: WireShape): Point[] {
  return clean(joinLegs(shape.legs));
}

/** 線分 k（route[k]〜route[k+1]）が横か */
export const isHorizontal = (route: Point[], k: number): boolean => Math.abs(route[k].y - route[k + 1].y) < EPS;

/**
 * 直角の道筋の線分 k を、縦横に平行移動したときの新しい折れ点（draw.io で線分をドラッグするのと同じ）。
 * to：横の線分なら新しい y、縦の線分なら新しい x。
 * 道筋の角をすべて折れ点にして、動かす線分の両端をずらす。前後の線分は動かす向きと同じ向きなので、そろったまま伸び縮みする。
 * 端子・接続点につながる線分は端を動かせないので、端の手前に小さな段（STUB まで）を作る
 */
export function moveSegment(route: Point[], k: number, to: number): Point[] {
  const n = route.length;
  const a = route[k];
  const b = route[k + 1];
  const set = (p: Point): Point => (isHorizontal(route, k) ? { x: p.x, y: to } : { x: to, y: p.y });
  const len = dist(a, b);
  const u = len > 0 ? mul(sub(b, a), 1 / len) : { x: 0, y: 0 };
  const jog = Math.min(STUB, len / 3);
  const startFixed = k === 0;
  const endFixed = k + 1 === n - 1;
  const head = startFixed ? [a, add(a, mul(u, jog))] : route.slice(0, k + 1);
  const tail = endFixed ? [sub(b, mul(u, jog)), b] : route.slice(k + 1);
  const moved = [
    ...(startFixed ? head : head.slice(0, -1)),
    set(head[head.length - 1]),
    set(tail[0]),
    ...(endFixed ? tail : tail.slice(1)),
  ];
  return clean(moved).slice(1, -1);
}

/** 線の長さ */
export function polyLength(pts: Point[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

/** 線に沿って半分の長さのところ */
export function alongMid(pts: Point[]): Point {
  return alongAt(pts, 0.5);
}

/** 線に沿って、全体の長さの t 倍（0〜1）のところ */
export function alongAt(pts: Point[], t: number): Point {
  let rest = polyLength(pts) * t;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    if (l >= rest && l > 0) return add(pts[i - 1], mul(sub(pts[i], pts[i - 1]), rest / l));
    rest -= l;
  }
  return pts[0];
}

/** 全体の線（区間をつなげたもの） */
export function joinLegs(legs: Point[][]): Point[] {
  return legs.flatMap((leg, i) => (i === 0 ? leg : leg.slice(1)));
}

function distToSeg(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 線の上で p にいちばん近い点 */
export function nearestOn(line: Point[], p: Point): Point {
  let best = line[0];
  let bestD = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = dist(p, q);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** p にいちばん近い区間の番号 */
export function nearestLeg(legs: Point[][], p: Point): number {
  let best = 0;
  let bestD = Infinity;
  legs.forEach((leg, i) => {
    for (let k = 0; k < leg.length - 1; k++) {
      const d = distToSeg(p, leg[k], leg[k + 1]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  });
  return best;
}
