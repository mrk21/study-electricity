// 接続点の横に書く文字（差込形コネクタは本数、リングスリーブは刻印・本数・1.6 mm 換算）の置き場所。
// ふつうはリングスリーブの刻印と同じ右上。ほかの接続点の文字や接続点、電線と重なるときは、
// 右下・左上・左下のうち、重なりの少ない所へ動かす（同じくらいなら右上を先に選ぶ）。

import type { Point } from '../model/types.ts';
import { textWidth } from './docOps.ts';

export const NOTE_SIZE = 9;

export interface JointNote {
  id: string;
  x: number;
  y: number;
  text: string;
}

export interface PlacedNote {
  /** 文字の基準点（anchor が start なら左端、end なら右端のベースライン） */
  x: number;
  y: number;
  anchor: 'start' | 'end';
}

/** 候補：右上（刻印と同じ）、右下、左上、左下 */
const SPOTS: { dx: number; dy: number; anchor: 'start' | 'end' }[] = [
  { dx: 6, dy: -7, anchor: 'start' },
  { dx: 6, dy: 14, anchor: 'start' },
  { dx: -6, dy: -7, anchor: 'end' },
  { dx: -6, dy: 14, anchor: 'end' },
];

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function rectOf(n: JointNote, s: (typeof SPOTS)[number]): Rect {
  const w = textWidth(n.text, NOTE_SIZE);
  const x = n.x + s.dx;
  const y = n.y + s.dy;
  const x0 = s.anchor === 'start' ? x : x - w;
  return { x0, y0: y - NOTE_SIZE * 0.8, x1: x0 + w, y1: y + NOTE_SIZE * 0.25 };
}

const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (p: Point, r: Rect) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;

function cross(p: Point, q: Point, a: Point, b: Point): boolean {
  const d = (u: Point, v: Point, w: Point) => (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x);
  const d1 = d(p, q, a);
  const d2 = d(p, q, b);
  const d3 = d(a, b, p);
  const d4 = d(a, b, q);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** 折れ線が四角の中を通るか */
function lineHits(line: Point[], r: Rect): boolean {
  const corners = [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
  ];
  for (let i = 0; i < line.length - 1; i++) {
    const p = line[i];
    const q = line[i + 1];
    if (inside(p, r) || inside(q, r)) return true;
    for (let k = 0; k < 4; k++) if (cross(p, q, corners[k], corners[(k + 1) % 4])) return true;
  }
  return false;
}

/**
 * 文字の置き場所を決める。lines は電線の形（折れ線）、dots は接続点の位置（文字をかぶせない）。
 * 上の接続点から順に置き、先に置いた文字とは重ならないようにする
 */
export function placeJointNotes(notes: JointNote[], lines: Point[][], dots: Point[]): Map<string, PlacedNote> {
  const out = new Map<string, PlacedNote>();
  const placed: Rect[] = [];
  const order = [...notes].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const n of order) {
    let best = 0;
    let bestScore = Infinity;
    SPOTS.forEach((s, i) => {
      const r = rectOf(n, s);
      const pad = { x0: r.x0 - 4, y0: r.y0 - 4, x1: r.x1 + 4, y1: r.y1 + 4 };
      const score =
        placed.filter((p) => overlap(p, r)).length * 100 +
        dots.filter((d) => inside(d, pad)).length * 50 +
        lines.filter((l) => lineHits(l, r)).length;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    });
    const s = SPOTS[best];
    placed.push(rectOf(n, s));
    out.set(n.id, { x: n.x + s.dx, y: n.y + s.dy, anchor: s.anchor });
  }
  return out;
}
