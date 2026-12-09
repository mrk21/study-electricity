// 端子台で代用した器具を並べて作った 1 つの端子台（docOps.ts の stackSnap で、区画どうしをすき間なく並べたもの）。
// ケーブルや管の区間を数えるときは、並べた区画をまとめて 1 つの場所「tb:一番上の器具の id」にする。
// 例：No.5 の 200V コンセントへのケーブル（L1・L2・E の 3 心）は、BE の区画と ET の区画から出る電線を 1 本で通す。
// 並べたかどうかは置いた位置だけで決める（向きが同じで、端子の並ぶ向きに区画の端どうしが接している）。

import type { Device, Doc } from './types.ts';
import { deviceSize } from './devices.ts';
import { isSubstitute, substituteTitle } from './substitute.ts';

/** 端子台の区画として描く器具か。回路チェックで展開した doc（substitute.ts の expandSubstitutes）では、host が自分の id */
const isPart = (d: Device) => isSubstitute(d) || d.host === d.id;

/** 区画の大きさ（回転前）。展開した doc でも、代用の形の大きさを使う */
const partSize = (d: Device) => deviceSize({ ...d, substitute: true });

/** 2 つの区画が接しているか：0°・180° なら縦に、90°・270° なら横に、区画の端どうしが接している */
function touching(a: Device, b: Device): boolean {
  if (a.rotation !== b.rotation) return false;
  const vertical = a.rotation % 180 === 0;
  const across = vertical ? a.x - b.x : a.y - b.y;
  const along = vertical ? a.y - b.y : a.x - b.x;
  return Math.abs(across) <= 1 && Math.abs(Math.abs(along) - (partSize(a).h + partSize(b).h) / 2) <= 1;
}

const cache = new WeakMap<Device[], Map<string, string>>();

/** 器具の id → その器具の区画がある端子台の場所の名前。2 つ以上の区画を並べた端子台の器具だけ入る */
export function terminalBlocks(devices: Device[]): Map<string, string> {
  const hit = cache.get(devices);
  if (hit) return hit;
  const parts = devices.filter(isPart);
  const parent = new Map(parts.map((d) => [d.id, d.id]));
  const find = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    return r;
  };
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (touching(parts[i], parts[j])) parent.set(find(parts[i].id), find(parts[j].id));
    }
  }
  const members = new Map<string, Device[]>();
  for (const d of parts) {
    const r = find(d.id);
    members.set(r, [...(members.get(r) ?? []), d]);
  }
  const out = new Map<string, string>();
  for (const ds of members.values()) {
    if (ds.length < 2) continue;
    const top = [...ds].sort((a, b) => a.y - b.y || a.x - b.x)[0];
    for (const d of ds) out.set(d.id, `tb:${top.id}`);
  }
  cache.set(devices, out);
  return out;
}

/** 端子台の区画（上から、横に並べたものは左から） */
export function terminalBlockParts(doc: Doc, key: string): Device[] {
  const map = terminalBlocks(doc.devices);
  return doc.devices.filter((d) => map.get(d.id) === key).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** 「端子台（B・BE・ET）」のような名前。遮断器は線式を省く */
export function terminalBlockName(doc: Doc, key: string): string {
  const titles = terminalBlockParts(doc, key).map((d) => (d.kind === 'breaker' ? 'B' : d.kind === 'elcb' ? 'BE' : substituteTitle(d)));
  return `端子台（${titles.join('・')}）`;
}
