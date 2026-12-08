// 複線図データを変える操作（すべて新しい Doc を返す）。

import type { Box, BreakerPoles, Device, Doc, Endpoint, Joint, Memo, Point, Rotation, Wire, WireColor, WireSize, WireStyle } from '../model/types.ts';
import { POLE_ORDER, isSubstitute } from '../model/substitute.ts';
import { MEMO_SIZE, isJointEp, lookPatch, newId } from '../model/types.ts';
import { BLOCK_LEFT_SUFFIX, blockLeftId, blockTerminalNames, deviceSize, terminalDefs, terminalPos } from '../model/devices.ts';
import { recommendSleeve } from '../model/sleeve.ts';
import { ungroupBundle } from '../model/bundle.ts';
import { ungroupConduit } from '../model/conduit.ts';
import type { Selection } from './editorTypes.ts';

export const GRID = 10;
export const snap = (v: number, g = GRID): number => Math.round(v / g) * g;
export const snapP = (p: Point, g = GRID): Point => ({ x: snap(p.x, g), y: snap(p.y, g) });

export function epPos(doc: Doc, ep: Endpoint): Point | undefined {
  if (isJointEp(ep)) {
    const j = doc.joints.find((x) => x.id === ep.joint);
    return j ? { x: j.x, y: j.y } : undefined;
  }
  const d = doc.devices.find((x) => x.id === ep.device);
  return d ? terminalPos(d, ep.terminal) : undefined;
}

export function insideBox(box: Box, p: Point): boolean {
  const dx = p.x - box.x;
  const dy = p.y - box.y;
  if (box.kind === 'joint') return dx * dx + dy * dy <= box.size * box.size;
  return Math.abs(dx) <= box.size && Math.abs(dy) <= box.size;
}

export function boxAt(doc: Doc, p: Point): Box | undefined {
  // 後ろに描いたもの（上にあるもの）を優先
  return [...doc.boxes].reverse().find((b) => insideBox(b, p));
}

const touches = (w: Wire, pred: (ep: Endpoint) => boolean) => pred(w.a) || pred(w.b);

// ---------------------------------------------------------------- 汎用の端子台の端子
// 電線は端子を名前で指すので、名前を変えたら電線の端も付け替える。

/** 汎用の端子台の 1 つの端子（右の「名前」と左の「名前（左）」の両方） */
const isTerm = (deviceId: string, name: string) => (ep: Endpoint) =>
  !isJointEp(ep) && ep.device === deviceId && (ep.terminal === name || ep.terminal === blockLeftId(name));

function blockNames(doc: Doc, deviceId: string): string[] | undefined {
  const d = doc.devices.find((x) => x.id === deviceId);
  return d && d.kind === 'block' ? blockTerminalNames(d) : undefined;
}

/** 端子名として使えないとき、その理由を返す。使えるなら undefined */
export function terminalNameError(name: string, others: string[]): string | undefined {
  const n = name.trim();
  if (!n) return '名前を入れてください';
  if (n.includes('.')) return '「.」は使えません';
  if (n.endsWith(BLOCK_LEFT_SUFFIX)) return `「${BLOCK_LEFT_SUFFIX}」で終わる名前は使えません（左の端子の名前に使う）`;
  if (others.includes(n)) return '同じ名前の端子があります';
  return undefined;
}

export function renameTerminal(doc: Doc, deviceId: string, index: number, name: string): Doc {
  const names = blockNames(doc, deviceId);
  const n = name.trim();
  if (!names || index >= names.length || names[index] === n) return doc;
  if (terminalNameError(n, names.filter((_, i) => i !== index))) return doc;
  const old = names[index];
  const match = isTerm(deviceId, old);
  const fix = (ep: Endpoint): Endpoint =>
    match(ep) && !isJointEp(ep) ? { device: deviceId, terminal: ep.terminal === old ? n : blockLeftId(n) } : ep;
  return {
    ...doc,
    devices: doc.devices.map((d) => (d.id === deviceId ? { ...d, terminals: names.map((x, i) => (i === index ? n : x)) } : d)),
    wires: doc.wires.map((w) => (touches(w, match) ? { ...w, a: fix(w.a), b: fix(w.b) } : w)),
  };
}

/** 端子を末尾に足す。名前は、まだ使っていない一番小さい番号 */
export function addTerminal(doc: Doc, deviceId: string): Doc {
  const names = blockNames(doc, deviceId);
  if (!names) return doc;
  let k = 1;
  while (names.includes(String(k))) k++;
  return { ...doc, devices: doc.devices.map((d) => (d.id === deviceId ? { ...d, terminals: [...names, String(k)] } : d)) };
}

/** 端子を外す。つながっている電線も消す。最後の 1 つは外さない */
export function removeTerminal(doc: Doc, deviceId: string, index: number): Doc {
  const names = blockNames(doc, deviceId);
  if (!names || names.length <= 1 || index >= names.length) return doc;
  const match = isTerm(deviceId, names[index]);
  return {
    ...doc,
    devices: doc.devices.map((d) => (d.id === deviceId ? { ...d, terminals: names.filter((_, i) => i !== index) } : d)),
    wires: doc.wires.filter((w) => !touches(w, match)),
  };
}

/** 埋込コンセントの定格・接地・口数を変える。125V と 250V を切り替えたら、同じ位置の端子（W↔X、L↔Y）へ電線を付け替える */
export function setOutletProps(doc: Doc, deviceId: string, patch: Pick<Device, 'rating' | 'earth' | 'ports'>): Doc {
  const d = doc.devices.find((x) => x.id === deviceId);
  if (!d) return doc;
  const next = { ...d, ...patch };
  const rename: Record<string, string> = { W: 'X', L: 'Y', X: 'W', Y: 'L' };
  const keep = new Set(terminalDefs(next).map((t) => t.id));
  const fix = (ep: Endpoint): Endpoint => {
    if (isJointEp(ep) || ep.device !== deviceId || keep.has(ep.terminal)) return ep;
    const to = rename[ep.terminal];
    return to && keep.has(to) ? { device: deviceId, terminal: to } : ep;
  };
  const gone = (ep: Endpoint) => !isJointEp(ep) && ep.device === deviceId && !keep.has(ep.terminal);
  return {
    ...doc,
    devices: doc.devices.map((x) => (x.id === deviceId ? next : x)),
    wires: doc.wires.map((w) => ({ ...w, a: fix(w.a), b: fix(w.b) })).filter((w) => !touches(w, gone)),
  };
}

/** 端子台で代用するかを切り替える。遮断器は端子の名前が変わる（代用：N、実物：N_out）ので電線を付け替え、なくなる端子の電線は消す */
export function setSubstitute(doc: Doc, deviceId: string, on: boolean): Doc {
  const d = doc.devices.find((x) => x.id === deviceId);
  if (!d) return doc;
  const next: Device = { ...d, substitute: on || undefined };
  const rename = new Map<string, string>();
  if (d.kind === 'breaker' || d.kind === 'elcb') {
    for (const p of POLE_ORDER[d.poles ?? (d.kind === 'elcb' ? '2P2E' : '2P1E')]) {
      if (on) rename.set(`${p}_out`, p);
      else rename.set(p, `${p}_out`);
    }
  }
  const keep = new Set(terminalDefs(next).map((t) => t.id));
  const fix = (ep: Endpoint): Endpoint => (isJointEp(ep) || ep.device !== deviceId || !rename.has(ep.terminal) ? ep : { device: deviceId, terminal: rename.get(ep.terminal) as string });
  const gone = (ep: Endpoint) => !isJointEp(ep) && ep.device === deviceId && !keep.has(ep.terminal);
  return {
    ...doc,
    devices: doc.devices.map((x) => (x.id === deviceId ? next : x)),
    wires: doc.wires.map((w) => ({ ...w, a: fix(w.a), b: fix(w.b) })).filter((w) => !touches(w, gone)),
  };
}

/** 端子台で代用した器具を、上か下の代用の器具のすぐ隣に寄せる（縦に並べて 1 つの端子台にするため） */
export function stackSnap(doc: Doc, d: Device, x: number, y: number): Point {
  if (!isSubstitute(d)) return { x, y };
  const h = deviceSize(d).h;
  for (const o of doc.devices) {
    if (o.id === d.id || !isSubstitute(o) || o.rotation !== 0 || d.rotation !== 0) continue;
    if (Math.abs(o.x - x) > 24) continue;
    const oh = deviceSize(o).h;
    const below = o.y + oh / 2 + h / 2;
    const above = o.y - oh / 2 - h / 2;
    if (Math.abs(y - below) <= 14) return { x: o.x, y: below };
    if (Math.abs(y - above) <= 14) return { x: o.x, y: above };
  }
  return { x, y };
}

/** 遮断器の極を変える。なくなる端子（2P1E の N など）につながっていた電線は消す */
export function setBreakerPoles(doc: Doc, deviceId: string, poles: BreakerPoles): Doc {
  const d = doc.devices.find((x) => x.id === deviceId);
  if (!d) return doc;
  const next = { ...d, poles };
  const keep = new Set(terminalDefs(next).map((t) => t.id));
  const gone = (ep: Endpoint) => !isJointEp(ep) && ep.device === deviceId && !keep.has(ep.terminal);
  return {
    ...doc,
    devices: doc.devices.map((x) => (x.id === deviceId ? next : x)),
    wires: doc.wires.filter((w) => !touches(w, gone)),
  };
}

export function wiresAtTerminal(doc: Doc, deviceId: string, name: string): number {
  const match = isTerm(deviceId, name);
  return doc.wires.filter((w) => touches(w, match)).length;
}

export function deleteSelection(doc: Doc, sel: Selection): Doc {
  if (!sel) return doc;
  switch (sel.type) {
    case 'device':
      return {
        ...doc,
        devices: doc.devices.filter((d) => d.id !== sel.id),
        wires: doc.wires.filter((w) => !touches(w, (ep) => !isJointEp(ep) && ep.device === sel.id)),
        cables: doc.cables.filter((c) => c.a !== sel.id && c.b !== sel.id),
      };
    case 'box': {
      const jointIds = new Set(doc.joints.filter((j) => j.box === sel.id).map((j) => j.id));
      return {
        ...doc,
        boxes: doc.boxes.filter((b) => b.id !== sel.id),
        joints: doc.joints.filter((j) => !jointIds.has(j.id)),
        wires: doc.wires.filter((w) => !touches(w, (ep) => isJointEp(ep) && jointIds.has(ep.joint))),
        cables: doc.cables.filter((c) => c.a !== sel.id && c.b !== sel.id),
      };
    }
    case 'joint':
      return {
        ...doc,
        joints: doc.joints.filter((j) => j.id !== sel.id),
        wires: doc.wires.filter((w) => !touches(w, (ep) => isJointEp(ep) && ep.joint === sel.id)),
      };
    case 'wire':
      return { ...doc, wires: doc.wires.filter((w) => w.id !== sel.id) };
    case 'region':
      return { ...doc, regions: doc.regions.filter((r) => r.id !== sel.id) };
    case 'memo':
      return { ...doc, memos: doc.memos.filter((m) => m.id !== sel.id) };
    case 'bundle':
      // ケーブルの楕円を消す＝ケーブル分けを解く（電線は残す）
      return ungroupBundle(doc, sel.id);
    case 'conduit':
      // 管の円柱を消す＝管をなくす（電線は残す）
      return ungroupConduit(doc, sel.id);
  }
}

export function rotateDevice(doc: Doc, id: string): Doc {
  return {
    ...doc,
    devices: doc.devices.map((d) => (d.id === id ? { ...d, rotation: (((d.rotation + 90) % 360) as Rotation) } : d)),
  };
}

export function addWire(
  doc: Doc,
  a: Endpoint,
  b: Endpoint,
  color: WireColor,
  size: WireSize,
  points: Point[],
  look?: { style: WireStyle; rounded: boolean },
): { doc: Doc; id: string } {
  const id = newId('w');
  const wire: Wire = { id, a, b, color, size, points, ...lookPatch(look) };
  return { doc: { ...doc, wires: [...doc.wires, wire] }, id };
}


export function addJoint(doc: Doc, p: Point, box: Box | undefined): { doc: Doc; joint: Joint } {
  const joint: Joint = { id: newId('j'), x: p.x, y: p.y, method: box?.method ?? 'sleeve' };
  if (box) joint.box = box.id;
  return { doc: { ...doc, joints: [...doc.joints, joint] }, joint };
}

export function updateItem<K extends 'devices' | 'boxes' | 'joints' | 'wires' | 'regions' | 'cables' | 'memos'>(
  doc: Doc,
  key: K,
  id: string,
  patch: Partial<Doc[K][number]>,
): Doc {
  const list = doc[key] as { id: string }[];
  return { ...doc, [key]: list.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
}

export function wiresAtJoint(doc: Doc, jointId: string): Wire[] {
  return doc.wires.filter((w) => touches(w, (ep) => isJointEp(ep) && ep.joint === jointId));
}

export function recommendFor(doc: Doc, jointId: string) {
  return recommendSleeve(wiresAtJoint(doc, jointId).map((w) => w.size));
}

/** 電線を L 字に整える（横→縦、もう一度押すと縦→横） */
export function orthogonalize(doc: Doc, wireId: string): Doc {
  const w = doc.wires.find((x) => x.id === wireId);
  if (!w) return doc;
  const a = epPos(doc, w.a);
  const b = epPos(doc, w.b);
  if (!a || !b) return doc;
  const hv = { x: b.x, y: a.y };
  const vh = { x: a.x, y: b.y };
  const cur = w.points.length === 1 ? w.points[0] : undefined;
  const next = cur && cur.x === hv.x && cur.y === hv.y ? vh : hv;
  return updateItem(doc, 'wires', wireId, { points: a.x === b.x || a.y === b.y ? [] : [next] });
}

/** 内容が入る範囲 */
export function contentBounds(doc: Doc): { x: number; y: number; w: number; h: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  const addP = (x: number, y: number, r = 0) => {
    xs.push(x - r, x + r);
    ys.push(y - r, y + r);
  };
  for (const d of doc.devices) addP(d.x, d.y, 50);
  for (const b of doc.boxes) addP(b.x, b.y, b.size + 20);
  for (const r of doc.regions) {
    addP(r.x, r.y);
    addP(r.x + r.w, r.y + r.h);
  }
  for (const w of doc.wires) for (const p of w.points) addP(p.x, p.y, 10);
  // 動かした楕円・円柱と、離して書いた文字（だいたいの範囲）
  for (const n of [...doc.bundles, ...doc.conduits]) {
    if (!n.at) continue;
    addP(n.at.x, n.at.y, 40);
    if (n.label) addP(n.at.x + n.label.x, n.at.y + n.label.y, 80);
  }
  for (const m of doc.memos) {
    const b = memoBounds(m);
    addP(b.x, b.y, 4);
    addP(b.x + b.w, b.y + b.h, 4);
  }
  if (xs.length === 0) return { x: 0, y: 0, w: 1000, h: 700 };
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ---------------------------------------------------------------- メモ

/** メモの行の高さ（文字の大きさの何倍か） */
export const MEMO_LINE = 1.3;
/** 文字が空のメモに、編集画面だけで出す文字（書き出しには入れない） */
export const MEMO_EMPTY = '（空のメモ）';

export const memoSize = (m: Pick<Memo, 'size'>): number => m.size ?? MEMO_SIZE;

/** i 行目（0 から）の文字の下のそろえ線（ベースライン）の y */
export const memoBaseline = (m: Pick<Memo, 'y' | 'size'>, i: number): number => m.y + memoSize(m) * (1 + MEMO_LINE * i);

/** 文字の幅の見積もり。全角は 1 文字ぶん、半角は 0.6 文字ぶん（DOM なしで測るため。選ぶ枠と書き出しの範囲に使うだけ） */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    const half = c < 0x1100 || (c >= 0xff61 && c <= 0xff9f);
    w += half ? size * 0.6 : size;
  }
  return w;
}

/** メモの文字が入る範囲。空のメモは MEMO_EMPTY の大きさにする（つかめるように） */
export function memoBounds(m: Memo): { x: number; y: number; w: number; h: number } {
  const size = memoSize(m);
  const lines = (m.text.trim() ? m.text : MEMO_EMPTY).split('\n');
  const w = Math.max(...lines.map((l) => textWidth(l, size)));
  return { x: m.x, y: m.y, w, h: size * (MEMO_LINE * (lines.length - 1) + 1.25) };
}
