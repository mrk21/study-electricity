// 端子台で代用する器具（R8 上期 No.3・4・5・8・13）。
// 器具ごとに substitute を付けると、端子台の 1 区画として描き、試験の図 2 の端子だけを持つ。
// 縦に並べて置くと 1 つの端子台になる（No.4 は配線用遮断器と漏電遮断器、No.5 はそれに接地端子、No.8 はリモコンリレー 3 つ）。
// 回路チェックでは、代用している器具として調べる（expandSubstitutes）。
//  - 遮断器（B・BE）：試験では電源側が施工省略なので、「電源 → 遮断器の電源側」を足し、端子台の端子（極の名前）を遮断器の負荷側にする
//  - 接地極（接地端子 ET）、タイムスイッチ、自動点滅器、リモコンリレー（主回路側）、電動機：同じ端子の器具

import type { BreakerPoles, Device, DeviceKind, Doc, Endpoint, Wire, WireColor } from './types.ts';
import { isJointEp } from './types.ts';

/** 端子台で代用できる器具 */
export const SUBSTITUTABLE: DeviceKind[] = ['breaker', 'elcb', 'ground', 'timeSwitch', 'autoBlink', 'remoteRelay', 'motor'];

export const isSubstitute = (d: Pick<Device, 'kind' | 'substitute'>) => !!d.substitute && SUBSTITUTABLE.includes(d.kind);

export interface SubTerminal {
  /** 代用の端子台での端子 id */
  id: string;
  /** 端子台に書く記号（空なら書かない） */
  text: string;
  /** 代用している器具の端子 */
  real: string;
  pol?: 'W' | 'E';
}

export const POLE_ORDER: Record<BreakerPoles, string[]> = {
  '2P1E': ['N', 'L'],
  '2P2E': ['L1', 'L2'],
  // 単相 3 線（試験の図には出ていない。上から L1、N、L2 にした）
  '3P2E': ['L1', 'N', 'L2'],
  // No.4 の図 2 と公式解答：上から T、S、R
  '3P3E': ['T', 'S', 'R'],
};

const defaultPoles = (d: Pick<Device, 'kind' | 'poles'>): BreakerPoles => d.poles ?? (d.kind === 'elcb' ? '2P2E' : '2P1E');

/** 代用の端子台の左に書く名前 */
export function substituteTitle(d: Pick<Device, 'kind' | 'poles' | 'label'>): string {
  const volt = (p: BreakerPoles) => (p === '3P3E' ? '3φ200V' : p === '3P2E' ? '100/200V' : p === '2P2E' ? '200V' : '100V');
  const withLabel = (s: string) => (d.label ? `${s} ${d.label}` : s);
  switch (d.kind) {
    case 'breaker':
      return `B ${volt(defaultPoles(d))}`;
    case 'elcb':
      return `BE ${volt(defaultPoles(d))}`;
    case 'ground':
      return 'ET';
    case 'timeSwitch':
      return withLabel('TS');
    case 'autoBlink':
      return withLabel('A');
    case 'remoteRelay':
      return withLabel('RY');
    case 'motor':
      return 'M';
    default:
      return d.kind;
  }
}

/**
 * 代用の端子台の端子（上から）。real は代用している器具の端子。
 * realTerminals には、代用しない器具の端子の一覧を渡す（devices.ts との循環 import を避けるため）。
 */
export function substituteTerminals(d: Pick<Device, 'kind' | 'poles'>, realTerminals: { id: string; pol?: 'W' | 'E'; optional?: boolean }[]): SubTerminal[] {
  if (d.kind === 'breaker' || d.kind === 'elcb') {
    const poles = defaultPoles(d);
    // 200V の 2 極 2 素子は、試験の図では端子に記号がない（No.5）
    return POLE_ORDER[poles].map((p) => ({ id: p, text: poles === '2P2E' ? '' : p, real: `${p}_out`, ...(p === 'N' ? { pol: 'W' as const } : {}) }));
  }
  return realTerminals
    .filter((t) => !t.optional)
    .map((t) => ({ id: t.id, text: d.kind === 'remoteRelay' || d.kind === 'ground' ? '' : t.id, real: t.id, ...(t.pol ? { pol: t.pol } : {}) }));
}

/**
 * 代用の器具を、代用している器具に展開した doc を返す。
 * 代用の器具は同じ id のまま実物の端子を持つ器具にし（host に自分の id）、遮断器には施工省略の電源と電線を足す。
 * extraOf は足した電源・電線の id → 元の器具の id。substituteIds は代用の器具の id。
 */
export function expandSubstitutes(
  doc: Doc,
  realTerminals: (d: Device) => { id: string; pol?: 'W' | 'E'; optional?: boolean }[],
): { doc: Doc; extraOf: Map<string, string>; substituteIds: Set<string> } {
  const subs = doc.devices.filter(isSubstitute);
  if (subs.length === 0) return { doc, extraOf: new Map(), substituteIds: new Set() };
  const extraOf = new Map<string, string>();
  const substituteIds = new Set(subs.map((d) => d.id));
  const devices: Device[] = [];
  const extraWires: Wire[] = [];
  const termMap = new Map<string, Endpoint>();
  for (const d of doc.devices) {
    if (!isSubstitute(d)) {
      devices.push(d);
      continue;
    }
    const real: Device = { ...d, substitute: false, host: d.id };
    devices.push(real);
    for (const t of substituteTerminals(d, realTerminals(real))) termMap.set(`${d.id}|${t.id}`, { device: d.id, terminal: t.real });
    if (d.kind === 'breaker' || d.kind === 'elcb') {
      const poles = defaultPoles(d);
      const srcKind: DeviceKind = poles === '2P1E' ? 'source100' : poles === '2P2E' ? 'source200' : poles === '3P2E' ? 'source1p3w' : 'source3p';
      const sid = `${d.id}#src`;
      extraOf.set(sid, d.id);
      devices.push({ id: sid, kind: srcKind, label: '', x: d.x, y: d.y, rotation: d.rotation, host: d.id, ...(d.group ? { group: d.group } : {}) });
      // 施工省略の電源側：接地側は白、100V の L は黒、ほかは色を問わない
      for (const p of POLE_ORDER[poles]) {
        const color: WireColor = p === 'N' || p === 'S' ? 'white' : p === 'L' ? 'black' : 'any';
        const wid = `${d.id}#w${p}`;
        extraOf.set(wid, d.id);
        extraWires.push({ id: wid, a: { device: sid, terminal: p }, b: { device: d.id, terminal: `${p}_in` }, color, size: '2.0', points: [] });
      }
    }
  }
  const fix = (ep: Endpoint): Endpoint => (isJointEp(ep) ? ep : (termMap.get(`${ep.device}|${ep.terminal}`) ?? ep));
  const wires = doc.wires.map((w) => {
    const a = fix(w.a);
    const b = fix(w.b);
    return a === w.a && b === w.b ? w : { ...w, a, b };
  });
  return { doc: { ...doc, devices, wires: [...wires, ...extraWires] }, extraOf, substituteIds };
}

/** 一時的にあった「端子台（代用）」（1 つの部品に区画を並べる形）を、区画ごとの代用の器具に分けて縦に並べる */
export function migrateSubBlocks(devices: Device[], wires: Wire[]): { devices: Device[]; wires: Wire[] } {
  type OldSection = { id: string; kind: string; label?: string; poles?: BreakerPoles };
  const KIND: Record<string, DeviceKind> = { breaker: 'breaker', elcb: 'elcb', earth: 'ground', timeSwitch: 'timeSwitch', autoBlink: 'autoBlink', remoteRelay: 'remoteRelay' };
  const ROWS: Record<string, (s: OldSection) => number> = {
    breaker: (s) => POLE_ORDER[s.poles ?? '2P1E'].length,
    elcb: (s) => POLE_ORDER[s.poles ?? '2P2E'].length,
    earth: () => 1,
    timeSwitch: () => 3,
    autoBlink: () => 3,
    remoteRelay: () => 2,
  };
  if (!devices.some((d) => (d.kind as string) === 'subBlock')) return { devices, wires };
  const out: Device[] = [];
  const map = new Map<string, Endpoint>();
  for (const d of devices) {
    if ((d.kind as string) !== 'subBlock') {
      out.push(d);
      continue;
    }
    const secs = ((d as unknown as { sections?: OldSection[] }).sections ?? []).filter((s) => s && KIND[s.kind]);
    const heights = secs.map((s) => ROWS[s.kind](s) * 20);
    let y = d.y - heights.reduce((a, b) => a + b, 0) / 2;
    secs.forEach((s, i) => {
      const id = `${d.id}_${s.id}`;
      out.push({
        id,
        kind: KIND[s.kind],
        label: s.label ?? '',
        x: d.x,
        y: Math.round((y + heights[i] / 2) / 10) * 10,
        rotation: d.rotation,
        substitute: true,
        ...(s.poles ? { poles: s.poles } : {}),
        ...(d.group ? { group: d.group } : {}),
      });
      y += heights[i];
      for (const local of ['N', 'L', 'L1', 'L2', 'T', 'S', 'R', 'E', 'S1', 'S2', 'L1', '1', '2', '3', 'a', 'b']) map.set(`${d.id}|${s.id}:${local}`, { device: id, terminal: local });
    });
  }
  const fix = (ep: Endpoint): Endpoint => (isJointEp(ep) ? ep : (map.get(`${ep.device}|${ep.terminal}`) ?? ep));
  return { devices: out, wires: wires.map((w) => ({ ...w, a: fix(w.a), b: fix(w.b) })) };
}
