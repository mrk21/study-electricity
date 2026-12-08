// 複線図のケーブルの楕円の形。1 本のケーブルの電線（並んで走る所）を、横切るように囲む。
// 手書きの複線図で「ケーブル単位で電線を囲む」書き方（電気工事士受験対策ネット、watt-mag など）に合わせた。
// 管は、同じ楕円を電線に沿って伸ばした円柱で描く（公式解答の複線図、ほーざん・shikakuya の解説の描き方）。

import type { Point } from '../model/types.ts';
import { alongAt, nearestOn } from './wireGeom.ts';

/** 楕円の短い方の半径 */
export const OVAL_RY = 6;
/** 端の電線から楕円の端までの余白 */
const OVAL_PAD = 7;
/** 自動で置くときに試す所（電線に沿った位置） */
const SPOTS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82];

export interface Oval {
  /** 中心 */
  c: Point;
  /** 長い方の軸の向き（長さ 1） */
  u: Point;
  rx: number;
  ry: number;
  /** 長い方の軸の両端 */
  ends: [Point, Point];
  /** 電線を横切る点（電線ごと） */
  cut: Point[];
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Point) => Math.hypot(a.x, a.y);

/** p にいちばん近い区間の向き（長さ 1） */
function dirNear(line: Point[], p: Point): Point {
  let best = { x: 1, y: 0 };
  let bestD = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const d = sub(line[i + 1], a);
    const l = len(d);
    if (l === 0) continue;
    const q = nearestOn([a, line[i + 1]], p);
    const dd = len(sub(p, q));
    if (dd < bestD) {
      bestD = dd;
      best = { x: d.x / l, y: d.y / l };
    }
  }
  return best;
}

/** 楕円：p のいちばん近くで、電線（lines：電線ごとの折れ線）を横切る */
export function ovalAt(lines: Point[][], p: Point): Oval {
  const cut = lines.map((l) => nearestOn(l, p));
  let a = cut[0];
  let b = cut[0];
  let span = 0;
  for (let i = 0; i < cut.length; i++)
    for (let j = i + 1; j < cut.length; j++) {
      const d = len(sub(cut[i], cut[j]));
      if (d > span) {
        span = d;
        a = cut[i];
        b = cut[j];
      }
    }
  let u: Point;
  let c: Point;
  if (span > 1) {
    u = { x: (b.x - a.x) / span, y: (b.y - a.y) / span };
    c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  } else {
    // 1 本だけか、1 点に集まる：その所の電線の向きに直角
    const d = dirNear(lines[0], cut[0]);
    u = { x: -d.y, y: d.x };
    c = cut[0];
  }
  // 向きをそろえる（右向きか下向き）。文字を置く端を決めやすくするため
  if (u.x < -1e-9 || (Math.abs(u.x) < 1e-9 && u.y < 0)) u = { x: -u.x, y: -u.y };
  const rx = span / 2 + OVAL_PAD;
  return { c, u, rx, ry: OVAL_RY, ends: [{ x: c.x - u.x * rx, y: c.y - u.y * rx }, { x: c.x + u.x * rx, y: c.y + u.y * rx }], cut };
}

/** 線分 p1-p2 と q1-q2 が交わるか（端で触れるだけのものは数えない） */
function crosses(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(q1, q2, p1);
  const d2 = d(q1, q2, p2);
  const d3 = d(p1, p2, q1);
  const d4 = d(p1, p2, q2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

export interface AutoOvalOptions {
  /** ほかのケーブル・電線（楕円が横切らないほうがよい線） */
  others: Point[][];
  /** 楕円の中心を置きたくない所（ボックスの中など） */
  blocked(p: Point): boolean;
  /** もう置いた楕円（重ならないように） */
  placed: Oval[];
  /** 管の円柱のときの、電線に沿った半分の長さ（両端も電線が並んで走る所に来るようにする） */
  extent?: number;
}

/**
 * 楕円を自動で置く。電線に沿った所をいくつか試し、短く（電線が並んで走る所）、ほかの電線を横切らず、
 * ボックスの外で、ほかの楕円と重ならない所を選ぶ
 */
export function autoOval(lines: Point[][], opts: AutoOvalOptions): Oval {
  let best: Oval | undefined;
  let bestScore = Infinity;
  for (const line of lines) {
    for (const t of SPOTS) {
      const o = ovalAt(lines, alongAt(line, t));
      const span = o.rx - OVAL_PAD;
      // 横切る点が長い軸から外れる（電線が斜めに寄ってくる所）と、楕円で囲めない
      const off = Math.max(0, ...o.cut.map((q) => Math.abs((q.x - o.c.x) * o.u.y - (q.y - o.c.y) * o.u.x)));
      const [e1, e2] = o.ends;
      let hit = 0;
      for (const l of opts.others) for (let i = 0; i < l.length - 1; i++) if (crosses(e1, e2, l[i], l[i + 1])) hit++;
      const ext = opts.extent ?? 0;
      const near = opts.placed.some((q) => len(sub(q.c, o.c)) < Math.max(q.rx, o.rx) + OVAL_RY + ext);
      // 円柱の両端：電線が離れていく（幅が広がる）所や、ボックスの中に掛からないように
      let ends = 0;
      if (ext > 0) {
        const v = alongDir(o);
        for (const k of [-1, 1]) {
          const p = { x: o.c.x + v.x * ext * k, y: o.c.y + v.y * ext * k };
          const e = ovalAt(lines, p);
          ends += Math.abs(e.rx - o.rx) * 4 + (opts.blocked(p) ? 60 : 0);
        }
      }
      // 楕円は電線を直角に横切る。電線の向きと長い軸がそろう所（曲がり角、電線どうしが離れていく所）は避ける
      const along = Math.max(...o.cut.map((q, i) => {
        const d = dirNear(lines[i], q);
        return Math.abs(d.x * o.u.x + d.y * o.u.y);
      }));
      const score =
        span * 2 +
        Math.max(0, off - 2) * 20 +
        hit * 80 +
        (opts.blocked(o.c) ? 60 : 0) +
        (near ? 40 : 0) +
        Math.max(0, along - 0.2) * 300 +
        Math.abs(t - 0.5) * 20 +
        ends;
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
  }
  return best ?? ovalAt(lines, lines[0][0]);
}

/**
 * 楕円の横に書く文字の位置（p は 1 行目のベースライン）。長い軸が横向きなら右の端の右に、行のまとまりの真ん中を端にそろえる。
 * 縦向きなら上の端の上に、最後の行がくるようにする。offset で動かせる。lines：行数、lineHeight：行の間隔
 */
export function ovalLabel(o: Oval, offset?: Point, lines = 1, lineHeight = 0): { end: Point; p: Point; anchor: 'start' | 'middle' } {
  const horiz = Math.abs(o.u.x) >= Math.abs(o.u.y);
  // u は右向きか下向きにそろえてあるので、右の端は ends[1]、上の端は ends[0]
  const end = horiz ? o.ends[1] : o.ends[0];
  const extra = Math.max(0, lines - 1) * lineHeight;
  const base = horiz ? { x: end.x + 5, y: end.y + 4 - extra / 2 } : { x: end.x, y: end.y - 5 - extra };
  const p = offset ? { x: base.x + offset.x, y: base.y + offset.y } : base;
  return { end, p, anchor: horiz ? 'start' : 'middle' };
}

/**
 * 線（電線 1 本）の横に書く文字の位置（p は 1 行目のベースライン）。線の真ん中（end）から、線に直角に少し離す。
 * 横向きの線は下に、縦向きの線は左に書く（色の文字は線の真ん中の右上なので、重ならない側）。offset で動かせる。
 * lines：行数、lineHeight：行の間隔。avoid：近づけたくない所（楕円・円柱。中心と半径）。真ん中が近ければ、線に沿ってずらす
 */
export function lineLabel(
  line: Point[],
  lines = 1,
  lineHeight = 0,
  offset?: Point,
  avoid: { c: Point; r: number }[] = [],
): { end: Point; p: Point; anchor: 'middle' | 'end' } {
  const free = (q: Point) => avoid.every((a) => len(sub(q, a.c)) > a.r);
  const t = [0.5, 0.3, 0.7, 0.2, 0.8].find((k) => free(alongAt(line, k))) ?? 0.5;
  const end = alongAt(line, t);
  const d = dirNear(line, end);
  const horiz = Math.abs(d.x) >= Math.abs(d.y);
  const extra = Math.max(0, lines - 1) * lineHeight;
  const base = horiz ? { x: end.x, y: end.y + 15 } : { x: end.x - 7, y: end.y + 4 - extra / 2 };
  const p = offset ? { x: base.x + offset.x, y: base.y + offset.y } : base;
  return { end, p, anchor: horiz ? 'middle' : 'end' };
}

/** 楕円の回転（度） */
export const ovalAngle = (o: Oval): number => (Math.atan2(o.u.y, o.u.x) * 180) / Math.PI;

/** 管の円柱の、電線に沿った半分の長さ */
export const PIPE_HALF = 16;

/** 電線に沿った向き（楕円の長い軸に直角）。下向きか右向きにそろえる（円柱の上か左の端を、丸ごとの楕円にするため） */
export function alongDir(o: Oval): Point {
  // || 0：-0 を 0 にそろえる
  const v = { x: -o.u.y || 0, y: o.u.x || 0 };
  return v.y < -1e-9 || (Math.abs(v.y) < 1e-9 && v.x < 0) ? { x: -v.x || 0, y: -v.y || 0 } : v;
}

export interface Pipe {
  /** 上か左の端の楕円（丸ごと描く）の中心 */
  top: Point;
  /** 下か右の端の楕円（手前の半分だけ描く）の中心 */
  bottom: Point;
  /** 円柱の外形と下の端の半分の楕円（SVG の path） */
  d: string;
}

/**
 * 管の円柱。楕円 o を、電線に沿って ±h ずらした 2 つの楕円にして、両端を線で結ぶ。
 * 上か左の端の楕円は丸ごと（ellipse で描く）、下か右の端は手前の半分だけ（公式解答の複線図と同じ形）
 */
export function pipeOf(o: Oval, h = PIPE_HALF): Pipe {
  const v = alongDir(o);
  const top = { x: o.c.x - v.x * h, y: o.c.y - v.y * h };
  const bottom = { x: o.c.x + v.x * h, y: o.c.y + v.y * h };
  const side = (c: Point, k: number) => ({ x: c.x + o.u.x * o.rx * k, y: c.y + o.u.y * o.rx * k });
  const [t1, t2, b1, b2] = [side(top, -1), side(top, 1), side(bottom, -1), side(bottom, 1)];
  // 下の端の半分：-u から +u へ、外側（+v）にふくらむ向き。v が u を 90° 回した向きなら sweep 0
  const rot = { x: -o.u.y, y: o.u.x };
  const sweep = rot.x * v.x + rot.y * v.y > 0 ? 0 : 1;
  const f = (p: Point) => `${round(p.x)} ${round(p.y)}`;
  const d = `M ${f(t1)} L ${f(b1)} A ${round(o.rx)} ${round(o.ry)} ${round(ovalAngle(o))} 0 ${sweep} ${f(b2)} L ${f(t2)}`;
  return { top, bottom, d };
}

const round = (x: number) => Math.round(x * 100) / 100;

/** 2 本の電線が、どれだけ離れて走っているか（互いの線に沿った点から、もう一方の線までの距離の平均） */
export function wireGap(a: Point[], b: Point[]): number {
  const one = (p: Point[], q: Point[]) => {
    let total = 0;
    const ts = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
    for (const t of ts) {
      const x = alongAt(p, t);
      total += len(sub(x, nearestOn(q, x)));
    }
    return total / ts.length;
  };
  return (one(a, b) + one(b, a)) / 2;
}

/** 線分 a-b が折れ線 line と交わる点（いくつかあれば a にいちばん近いもの）。交わらなければ undefined */
export function segmentCrossing(a: Point, b: Point, line: Point[]): Point | undefined {
  let best: Point | undefined;
  let bestT = Infinity;
  const r = sub(b, a);
  for (let i = 0; i < line.length - 1; i++) {
    const q = line[i];
    const s = sub(line[i + 1], q);
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-9) continue; // 平行
    const qa = sub(q, a);
    const t = (qa.x * s.y - qa.y * s.x) / den;
    const u = (qa.x * r.y - qa.y * r.x) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    if (t < bestT) {
      bestT = t;
      best = { x: a.x + r.x * t, y: a.y + r.y * t };
    }
  }
  return best;
}
