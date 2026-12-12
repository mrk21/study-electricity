// リングスリーブと刻印の選び方。
// 出典：../電気回路.md の「リングスリーブの使い方」（Panasonic 用語集 圧着マーク、japan-ems の足し算の方法）。
// 足し算の方法（1.6 mm＝2、2.0 mm＝3.5、2.6 mm＝5.5。8 以下は小、14 以下は中、それより上は大。
// 1.6 mm × 7 本だけは 14 でも大）は、ノートの表の組み合わせをすべて再現する。
// 2.6 mm × 2 本が中になる点だけは、ノートでもメーカーの資料で確認できていない。
// 図に書く 1.6 mm 換算（count16）は、ノートの「小か中かの数え方」（2.0 mm を 1.6 mm の 2 本分と数える）。

import type { SleeveMark, SleeveSize, WireSize } from './types.ts';

const WEIGHT: Record<WireSize, number> = { '1.6': 2, '2.0': 3.5, '2.6': 5.5 };

export interface SleeveChoice {
  sleeve: SleeveSize;
  mark: SleeveMark;
}

export function recommendSleeve(sizes: WireSize[]): SleeveChoice | null {
  if (sizes.length < 2) return null;
  const n16 = sizes.filter((s) => s === '1.6').length;
  if (n16 === 2 && sizes.length === 2) return { sleeve: '小', mark: '○' };
  if (n16 === 7 && sizes.length === 7) return { sleeve: '大', mark: '大' };
  const sum = sizes.reduce((acc, s) => acc + WEIGHT[s], 0);
  const sleeve: SleeveSize = sum <= 8 ? '小' : sum <= 14 ? '中' : '大';
  return { sleeve, mark: sleeve };
}

/**
 * 1.6 mm に換算した本数：1.6 mm を 1 本、2.0 mm を 2 本分と数える（../電気回路.md の「小か中かの数え方」）。
 * 4 本分以下は小、5〜6 本分は中。7 本分以上は、この数え方では中か大かが決まらない（2.0 mm × 4 本は中、
 * 2.0 mm × 1 本 + 1.6 mm × 6 本は大で、どちらも 8 本分）。覚えるための数え方で、出典は確認していない。
 * 2.6 mm はこの数え方に入れていないので、2.6 mm があれば undefined
 */
export function count16(sizes: WireSize[]): number | undefined {
  if (sizes.includes('2.6')) return undefined;
  return sizes.reduce((n, s) => n + (s === '2.0' ? 2 : 1), 0);
}

/**
 * リングスリーブの接続点の横に書く文字：「電線の本数(1.6 mm 換算の本数): 刻印」。例：「3(4): 小」は、電線 3 本、
 * 1.6 mm の 4 本分、刻印 小。刻印を選んでいなければ「3(4)」。2.6 mm が混ざるときは換算を書かない（「2: 小」）
 */
export function sleeveNote(sizes: WireSize[], mark?: SleeveMark): string {
  if (sizes.length === 0) return mark ?? '';
  const n16 = count16(sizes);
  const count = n16 === undefined ? String(sizes.length) : `${sizes.length}(${n16})`;
  return mark ? `${count}: ${mark}` : count;
}

export function describeSizes(sizes: WireSize[]): string {
  const counts = new Map<WireSize, number>();
  for (const s of sizes) counts.set(s, (counts.get(s) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([s, n]) => `${s}mm×${n}`)
    .join(' + ');
}
