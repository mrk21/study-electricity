// 重なったものの選び方。クリックした所にあるもの（手前から順）を数えて、同じ所をもう一度クリックしたら 1 つ後ろを選ぶ。
// 電線は後から引いたものほど手前に描くので、先に引いた電線が後の電線に隠れて、クリックで選べなくなる。そのための仕組み。

import type { Selection } from './editorTypes.ts';

/** クリックで選べて、ほかのものと重なることがあるもの。ボックスと施工省略の枠は、空いた所をクリックすれば選べるので数えない */
export type Hit = { type: 'wire' | 'device' | 'joint' | 'memo' | 'bundle' | 'conduit'; id: string };

/** SVG の要素に付ける印（data-hit）の値 */
export const hitAttr = (h: { type: string; id: string }) => `${h.type}:${h.id}`;

const TYPES = new Set<string>(['wire', 'device', 'joint', 'memo', 'bundle', 'conduit']);

/** 要素の最小限の形（テストでは DOM なしで渡せるように） */
interface ElementLike {
  closest(selector: string): { getAttribute(name: string): string | null } | null;
}

/**
 * ポインタの下にある要素（document.elementsFromPoint の結果：手前から順）を、選べるものの並びにする。
 * いちばん手前の要素が選べるものでない（折れ点のつまみ、文字、背景など）ときは、空にする。
 * そのときは、その要素の操作を優先して、重なりの切り替えはしない。
 */
export function hitsFromElements(elements: ElementLike[]): Hit[] {
  const out: Hit[] = [];
  const seen = new Set<string>();
  for (const [i, el] of elements.entries()) {
    const v = el.closest('[data-hit]')?.getAttribute('data-hit');
    const h = v ? parseHit(v) : undefined;
    if (!h) {
      if (i === 0) return [];
      continue;
    }
    if (seen.has(v!)) continue;
    seen.add(v!);
    out.push(h);
  }
  return out;
}

function parseHit(v: string): Hit | undefined {
  const k = v.indexOf(':');
  if (k < 0) return undefined;
  const type = v.slice(0, k);
  const id = v.slice(k + 1);
  return TYPES.has(type) && id ? { type: type as Hit['type'], id } : undefined;
}

export const sameHit = (h: Hit, sel: Selection) => !!sel && sel.type === h.type && sel.id === h.id;

/**
 * 同じ所をもう一度クリックしたときに選ぶもの。
 * 今選んでいるものが重なりの中にあれば、その 1 つ後ろ（いちばん後ろの次は、いちばん手前に戻る）。
 * 重なっていないか、今選んでいるものがそこにないときは undefined（いちばん手前を選んだまま）。
 */
export function nextHit(hits: Hit[], current: Selection): Hit | undefined {
  if (hits.length < 2) return undefined;
  const i = hits.findIndex((h) => sameHit(h, current));
  return i < 0 ? undefined : hits[(i + 1) % hits.length];
}
