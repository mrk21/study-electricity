// ボックスの中の接続方法（施工条件）。
// 「すべてリングスリーブ」のほか、同じボックスの中で分ける条件がある（R8 上期の公表問題）。
//  - No.5・8：4 本の接続箇所は差込形コネクタ、その他はリングスリーブ
//  - No.10：3 本の接続箇所は差込形コネクタ、その他はリングスリーブ
//  - No.11：電源側電線（電源からの電線）との接続箇所はリングスリーブ、その他は差込形コネクタ
// Box.method は「その他の接続箇所」の方法で、Box.mixed に当たる接続箇所はもう一方の方法にする。

import type { Box, Doc, Endpoint, JoinMethod, MixedRule, Wire } from './types.ts';
import { isJointEp } from './types.ts';

export const METHOD_NAME: Record<JoinMethod, string> = { sleeve: 'リングスリーブ', connector: '差込形コネクタ' };
const SHORT: Record<JoinMethod, string> = { sleeve: 'スリーブ', connector: 'コネクタ' };

export const otherMethod = (m: JoinMethod): JoinMethod => (m === 'sleeve' ? 'connector' : 'sleeve');

type RuleBox = Pick<Box, 'method' | 'mixed'>;

/** 施工条件の文（プロパティとチェックの指摘に使う） */
export function ruleText(box: RuleBox): string {
  const m = METHOD_NAME[box.method];
  const o = METHOD_NAME[otherMethod(box.method)];
  switch (box.mixed?.by) {
    case 'count':
      return `${box.mixed.count} 本の接続箇所は${o}、その他は${m}`;
    case 'source':
      return `電源からの電線との接続箇所は${o}、その他は${m}`;
    case 'free':
      return '接続点ごとに選ぶ';
    default:
      return `すべて${m}`;
  }
}

/** キャンバスでボックスの横に書く短い文 */
export function ruleShort(box: RuleBox): string {
  const m = SHORT[box.method];
  const o = SHORT[otherMethod(box.method)];
  switch (box.mixed?.by) {
    case 'count':
      return `${box.mixed.count}本:${o} 他:${m}`;
    case 'source':
      return `電源:${o} 他:${m}`;
    case 'free':
      return 'スリーブ・コネクタ';
    default:
      return m;
  }
}

/** 電源からの電線の端か（電源の端子、遮断器の負荷側、端子台で代用した遮断器の端子） */
export function isSourceEnd(doc: Pick<Doc, 'devices'>, ep: Endpoint): boolean {
  if (isJointEp(ep)) return false;
  const d = doc.devices.find((x) => x.id === ep.device);
  if (!d) return false;
  if (d.kind === 'source100' || d.kind === 'source200' || d.kind === 'source3p' || d.kind === 'source1p3w') return true;
  if (d.kind === 'breaker' || d.kind === 'elcb') return !!d.substitute || ep.terminal.endsWith('_out');
  if (d.kind === 'meter') return ep.terminal.endsWith('_out');
  return false;
}

const wiresAt = (doc: Pick<Doc, 'wires'>, jointId: string): Wire[] =>
  doc.wires.filter((w) => [w.a, w.b].some((e) => isJointEp(e) && e.joint === jointId));

/** この接続点に、電源からの電線がつながっているか */
export function touchesSource(doc: Pick<Doc, 'devices' | 'wires'>, jointId: string): boolean {
  return wiresAt(doc, jointId).some((w) => isSourceEnd(doc, isJointEp(w.a) && w.a.joint === jointId ? w.b : w.a));
}

/**
 * ボックスの施工条件から決まる、この接続点の接続方法。
 * 決まらないとき（接続点ごとに選ぶ、分ける条件があって電線が 2 本未満）は undefined。
 */
export function expectedMethod(doc: Pick<Doc, 'devices' | 'wires'>, box: RuleBox, jointId: string): JoinMethod | undefined {
  const mixed = box.mixed;
  if (!mixed) return box.method;
  if (mixed.by === 'free') return undefined;
  const n = wiresAt(doc, jointId).length;
  if (n < 2) return undefined;
  const hit = mixed.by === 'count' ? n === mixed.count : touchesSource(doc, jointId);
  return hit ? otherMethod(box.method) : box.method;
}

/** 読み込んだ JSON の mixed を確かめる。おかしければ undefined */
export function normalizeMixed(raw: unknown): MixedRule | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { by?: unknown; count?: unknown };
  if (r.by === 'source' || r.by === 'free') return { by: r.by };
  if (r.by === 'count' && typeof r.count === 'number' && Number.isInteger(r.count) && r.count >= 2 && r.count <= 8) return { by: 'count', count: r.count };
  return undefined;
}

/** ボックスの中の接続点を、施工条件のとおりの接続方法にする（決まらない接続点はそのまま） */
export function applyBoxRule(doc: Doc, boxId: string): Doc {
  const box = doc.boxes.find((b) => b.id === boxId);
  if (!box) return doc;
  return {
    ...doc,
    joints: doc.joints.map((j) => {
      if (j.box !== boxId) return j;
      const want = expectedMethod(doc, box, j.id);
      return want && want !== j.method ? { ...j, method: want } : j;
    }),
  };
}
