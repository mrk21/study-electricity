// 複線図のつながりから、電気回路図の組み立てを求める。複線図は変えない。見るためだけの図。描き方は circuitLayout.ts。
// 単相の電源は、非接地側（100V の L）と接地側（N）の 2 本の線の組（Section）にする。
// 非接地側の線からスイッチの接点をたどって木の形にし、負荷は接地側の線へつなぐ。木の形にならないものは「入れられなかった器具」にする。
// 三相の電源は、R・S・T の線に負荷をつなぐだけ（三相の負荷は電動機くらいなので）。
// 単相 3 線の電源は、L1–N（100V）、L2–N（100V）、L1–L2（200V）の 3 つの組に分ける（何もつながっていない組は入れない）。
// 図では、同じ電源の組を 1 つの図にまとめる（L1・N・L2 の 3 本の線）。

import type { Device, DeviceKind, Doc } from './types.ts';
import { isJointEp } from './types.ts';
import { DEVICE_DEFS, hasTerminal, isBreakerKind, isFan, outletNote, shortName, simSpec, terminalDefs, throughPairs } from './devices.ts';
import { expandSubstitutes } from './substitute.ts';
import { UnionFind, tkey } from './check.ts';
import { epKey } from './types.ts';

export type LoadKind = 'lamp' | 'pilot' | 'outlet' | 'indicator' | 'internal' | 'motor';

/** 負荷（ランプ、コンセント、表示灯、器具の中の回路） */
export interface Load {
  t: 'load';
  kind: LoadKind;
  /** 元の複線図の器具の id（クリックで選ぶ） */
  device: string;
  name: string;
  /** 単線図の記号（イ、ロ…）。並べる順に使う */
  label: string;
}

/** 2 端子の接点（片切スイッチ、自動点滅器の接点など）。terms は左・右の端子名 */
export interface Contact {
  t: 'contact';
  device: string;
  name: string;
  label: string;
  terms: [string, string];
}

/** 3 路スイッチ 2 つ（間に 4 路スイッチ）。行 0・行 1 は 2 本の渡り線（行ごとにつながる端子名） */
export interface ThreeWay {
  t: 'threeway';
  first: { device: string; name: string; label: string; rows: [string, string] };
  mids: { device: string; name: string; label: string; left: [string, string]; right: [string, string] }[];
  last: { device: string; name: string; label: string; rows: [string, string] };
}

export type Via = Contact | ThreeWay;

/** 親の点から子の点へのスイッチ。parallel：同じ 2 点の間に並列に入るもの（異時点滅のパイロットランプ、位置表示灯など） */
export interface Branch {
  via: Via;
  parallel: (Load | Contact)[];
  child: CNode;
}

/** 電気的に同じ 1 点（ネット）。loads：ここから接地側の線へつながる負荷 */
export interface CNode {
  net: string;
  branches: Branch[];
  loads: (Load | Contact)[];
}

/** 電源の書き方。title は図の左に書く行（「1φ2W 100V」「電源」）。lines は線の名前（図の上から） */
export interface SourceInfo {
  device: string;
  name: string;
  title: string[];
  lines: string[];
}

/** 電源につながる遮断器。lines は遮断器が入る線（SourceInfo.lines の名前） */
export interface BreakerInfo {
  device: string;
  name: string;
  lines: string[];
}

export interface Section {
  /** hot：非接地側の線、ret：接地側の線（200V は L1・L2） */
  source: SourceInfo & { hot: string; ret: string };
  breakers: BreakerInfo[];
  root: CNode;
  /** 接地側の線のネット */
  retNet: string;
}

export interface ThreePhase {
  source: SourceInfo & { terms: string[] };
  breakers: BreakerInfo[];
  /** 負荷ごとに、端子がつながる線の番号（terms の何番目か） */
  loads: { device: string; name: string; kind: LoadKind; rails: number[]; terms: string[] }[];
}

export interface Circuit {
  sections: Section[];
  threePhase: ThreePhase[];
  /** 回路図の形にできなかった器具 */
  leftovers: { device: string; name: string }[];
  /** どこにもつないでいない器具 */
  unwired: { device: string; name: string }[];
  /** 描いていないものの説明 */
  omitted: string[];
  /** 電源の短絡など */
  problems: string[];
}

const SHORT: Partial<Record<DeviceKind, string>> = {
  receptacle: 'ランプレセプタクル',
  ceilingSq: '引掛シーリング',
  ceilingRd: '引掛シーリング',
  pilot: 'パイロットランプ',
  outlet: 'コンセント',
  outletExposed: '露出形コンセント',
  switch: '片切',
  switchH: '位置表示灯内蔵',
  switchL: '確認表示灯内蔵',
  switch3: '3路',
  switch4: '4路',
  switchP: 'プルスイッチ',
  autoBlink: '自動点滅器',
  timeSwitch: 'タイムスイッチ',
  remoteRelay: 'リモコンリレー',
  motor: '電動機',
  breaker: 'B',
  elcb: 'BE',
  bellTrans: 'ベル変圧器',
};

export function partName(d: Device): string {
  const base = d.kind === 'light' ? shortName(d) : (SHORT[d.kind] ?? DEVICE_DEFS[d.kind].short);
  const note = d.kind === 'outlet' ? outletNote(d) : '';
  return [base, d.label, note].filter(Boolean).join(' ');
}

const LOAD_KIND: Partial<Record<DeviceKind, LoadKind>> = {
  receptacle: 'lamp',
  ceilingSq: 'lamp',
  ceilingRd: 'lamp',
  light: 'lamp',
  pilot: 'pilot',
  outlet: 'outlet',
  outletExposed: 'outlet',
  // ベル変圧器の一次側（いつも 100V がかかる。二次側は小勢力回路なので描かない）
  bellTrans: 'internal',
};

/** 器具の中の回路（電源が要る器具） */
const INTERNAL_NAME: Partial<Record<DeviceKind, string>> = {
  autoBlink: '自動点滅器の CdS 回路',
  timeSwitch: 'タイムスイッチのモーター',
};

interface ContactEdge {
  c: Contact;
  na: string;
  nb: string;
  used: boolean;
}

interface LoadEdge {
  l: Load;
  na: string;
  nb: string;
  /** 器具の名前（表示灯や中の回路のときは、それを持つ器具） */
  owner: string;
}

export function buildCircuit(input: Doc): Circuit {
  const { doc, extraOf } = expandSubstitutes(input, terminalDefs);
  const back = (id: string) => extraOf.get(id) ?? id;
  const devices = new Map(doc.devices.map((d) => [d.id, d]));
  const joints = new Set(doc.joints.map((j) => j.id));
  const uf = new UnionFind();
  const wired = new Set<string>();
  let earthWire = false;
  for (const w of doc.wires) {
    const ok = [w.a, w.b].every((ep) => (isJointEp(ep) ? joints.has(ep.joint) : !!devices.get(ep.device) && hasTerminal(devices.get(ep.device)!, ep.terminal)));
    if (!ok) continue;
    uf.union(epKey(w.a), epKey(w.b));
    wired.add(epKey(w.a));
    wired.add(epKey(w.b));
    if (w.color === 'green') earthWire = true;
  }
  for (const d of doc.devices) for (const [p, q] of throughPairs(d)) uf.union(tkey(d.id, p), tkey(d.id, q));
  const net = (d: Device, t: string) => uf.find(tkey(d.id, t));
  const isWired = (d: Device) => terminalDefs(d).some((t) => wired.has(tkey(d.id, t.id)));

  const out: Circuit = { sections: [], threePhase: [], leftovers: [], unwired: [], omitted: [], problems: [] };
  const item = (d: Device) => ({ device: back(d.id), name: partName(d), label: d.label });

  // 電源と、その線
  const sources = doc.devices.filter((d) => simSpec(d).type === 'source');
  const rails = new Set<string>();
  for (const s of sources) for (const t of terminalDefs(s)) rails.add(net(s, t.id));

  // 接点と負荷
  const contacts: ContactEdge[] = [];
  const loads: LoadEdge[] = [];
  const s3s: Device[] = [];
  const s4s: Device[] = [];
  const motors: Device[] = [];
  const omitted = new Set<string>();
  for (const d of doc.devices) {
    const sim = simSpec(d);
    if (sim.type === 'source' || sim.type === 'through') {
      if (d.kind === 'meter' && isWired(d)) omitted.add('電力量計（Wh。電源から遮断器へそのまま通す）');
      continue;
    }
    if (!isWired(d)) {
      if (sim.type !== 'none' || d.kind === 'motor') out.unwired.push(item(d));
      continue;
    }
    if (d.kind === 'switch3') {
      s3s.push(d);
      continue;
    }
    if (d.kind === 'switch4') {
      s4s.push(d);
      continue;
    }
    if (d.kind === 'motor') {
      motors.push(d);
      continue;
    }
    if (sim.type === 'lamp' || sim.type === 'pilot' || sim.type === 'outlet') {
      // 換気扇は電動機の記号で描く
      const kind = isFan(d) ? 'motor' : (LOAD_KIND[d.kind] ?? 'lamp');
      loads.push({ l: { t: 'load', kind, ...item(d) }, na: net(d, sim.a), nb: net(d, sim.b), owner: partName(d) });
      continue;
    }
    if (sim.type === 'switch') {
      // 片方の状態で 1 組だけ閉じる接点（片切、位置表示灯内蔵、確認表示灯内蔵、自動点滅器、タイムスイッチ、リモコンリレー）
      const pair = sim.states.flatMap((s) => s.closed)[0];
      if (pair) contacts.push({ c: { t: 'contact', ...item(d), terms: [pair[0], pair[1]] }, na: net(d, pair[0]), nb: net(d, pair[1]), used: false });
      if (sim.indicator) {
        const name = `${d.kind === 'switchH' ? '位置' : '確認'}表示灯${d.label ? `（${d.label}）` : ''}`;
        loads.push({ l: { t: 'load', kind: 'indicator', device: back(d.id), name, label: d.label }, na: net(d, sim.indicator.a), nb: net(d, sim.indicator.b), owner: partName(d) });
      }
      if (sim.supply) {
        const name = INTERNAL_NAME[d.kind] ?? `${partName(d)} の中の回路`;
        loads.push({ l: { t: 'load', kind: 'internal', device: back(d.id), name, label: d.label }, na: net(d, sim.supply[0]), nb: net(d, sim.supply[1]), owner: partName(d) });
      }
      continue;
    }
    // 回路の計算に入らない器具
    if (d.kind === 'ground') omitted.add('接地極と接地線（緑）');
    else if (d.kind === 'remoteTrans' || d.kind === 'remoteSwitch') omitted.add('リモコンの操作回路（リモコン変圧器・リモコンスイッチ、24V）');
    else if (d.kind === 'block') omitted.add('汎用の端子台（中のつながりだけ使う）');
    else if (d.kind === 'pushButton' || d.kind === 'chime') omitted.add('小勢力回路（ベル変圧器の二次側・押しボタン・チャイム）');
  }
  if (earthWire) omitted.add('接地極と接地線（緑）');

  const used3 = new Set<string>();
  const used4 = new Set<string>();
  const placedLoads = new Set<LoadEdge>();

  /** 3 路スイッチ s（共通 0 が今の点）から、渡り線をたどって相手の 3 路スイッチまで */
  const threeWayFrom = (s: Device): { via: ThreeWay; child: string; devs: Device[] } | undefined => {
    let travelers: [string, string] = [net(s, '1'), net(s, '3')];
    if (travelers[0] === travelers[1]) return undefined;
    const mids: ThreeWay['mids'] = [];
    const devs: Device[] = [s];
    const same = (a: [string, string], b: [string, string]) => (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
    for (let step = 0; step < 8; step++) {
      const last = s3s.find((o) => o !== s && !used3.has(o.id) && !devs.includes(o) && same([net(o, '1'), net(o, '3')], travelers));
      if (last) {
        const rows = travelers.map((n) => (n === net(last, '1') ? '1' : '3')) as [string, string];
        devs.push(last);
        return {
          via: { t: 'threeway', first: { ...item(s), rows: ['1', '3'] }, mids, last: { ...item(last), rows } },
          child: net(last, '0'),
          devs,
        };
      }
      // 4 路：2・4 の側と 1・3 の側。まっすぐのとき 2–1、4–3 がつながる
      let found = false;
      for (const f of s4s) {
        if (used4.has(f.id) || devs.includes(f)) continue;
        for (const [inA, inB, outA, outB] of [
          ['2', '4', '1', '3'],
          ['1', '3', '2', '4'],
        ]) {
          if (!same([net(f, inA), net(f, inB)], travelers)) continue;
          const left = travelers.map((n) => (n === net(f, inA) ? inA : inB)) as [string, string];
          const right = left.map((t) => (t === inA ? outA : outB)) as [string, string];
          mids.push({ ...item(f), left, right });
          devs.push(f);
          travelers = [net(f, right[0]), net(f, right[1])];
          found = true;
          break;
        }
        if (found) break;
      }
      if (!found || travelers[0] === travelers[1]) return undefined;
    }
    return undefined;
  };

  const newNode = (n: string): CNode => ({ net: n, branches: [], loads: [] });

  for (const s of sources) {
    const sim = simSpec(s);
    if (sim.type !== 'source') continue;
    const terms = terminalDefs(s).map((t) => t.id);
    const omittedSource = !!s.host && s.id !== s.host;
    const sourceName = `${DEVICE_DEFS[s.kind].name}${omittedSource ? '（施工省略）' : ''}`;
    // 図の左に書く文字：筆記試験の図と同じく「1φ3W 100/200V」と「電源」
    const title = [DEVICE_DEFS[s.kind].name.replace(/^電源\s*/, ''), omittedSource ? '電源（施工省略）' : '電源'];
    const breakers: BreakerInfo[] = [];
    for (const b of doc.devices) {
      if (!isBreakerKind(b.kind)) continue;
      const lines = terms.filter((st) => terminalDefs(b).some((t) => net(b, t.id) === net(s, st)));
      if (lines.length > 0) breakers.push({ device: back(b.id), name: partName(b), lines });
    }

    if (s.kind === 'source3p') {
      // 三相：負荷の端子が R・S・T のどれにつながるか
      const railNets = terms.map((t) => net(s, t));
      const tp: ThreePhase = { source: { device: back(s.id), name: sourceName, title, lines: terms, terms }, breakers, loads: [] };
      for (const m of motors) {
        const mterms = terminalDefs(m).map((t) => t.id);
        const idx = mterms.map((t) => railNets.indexOf(net(m, t)));
        if (idx.some((i) => i >= 0)) tp.loads.push({ ...item(m), kind: 'motor', rails: idx, terms: mterms });
      }
      for (const e of loads) {
        const ia = railNets.indexOf(e.na);
        const ib = railNets.indexOf(e.nb);
        if (ia >= 0 && ib >= 0 && ia !== ib) {
          tp.loads.push({ device: e.l.device, name: e.l.name, kind: e.l.kind, rails: [ia, ib], terms: ['', ''] });
          placedLoads.add(e);
        }
      }
      out.threePhase.push(tp);
      continue;
    }

    // 単相：接地側（電位 0）が ret、もう一方が hot。200V は L1 が hot、L2 が ret。
    // 単相 3 線は L1–N、L2–N、L1–L2 の順に分けて、何かつながった組だけ入れる（どれにもなければ L1–N だけ）
    if (s.kind === 'source1p3w') {
      const info: SourceInfo = { device: back(s.id), name: sourceName, title, lines: ['L1', 'N', 'L2'] };
      const pairs: [string, string][] = [
        ['L1', 'N'],
        ['L2', 'N'],
        ['L1', 'L2'],
      ];
      const made = pairs.map(([hot, ret]) => singlePhase(s, hot, ret, info, breakers));
      const shown = made.filter((sec) => sec.root.branches.length + sec.root.loads.length > 0);
      out.sections.push(...(shown.length > 0 ? shown : [made[0]]));
      continue;
    }
    const ret = terms.find((t) => sim.potentials[t] === 0) ?? terms[terms.length - 1];
    const hot = terms.find((t) => t !== ret) ?? terms[0];
    out.sections.push(singlePhase(s, hot, ret, { device: back(s.id), name: sourceName, title, lines: [hot, ret] }, breakers));
  }

  /** 単相の 1 組（hot から ret へ）。スイッチをたどって木にし、負荷を置く。置いた負荷とスイッチは使用済みにする */
  function singlePhase(s: Device, hot: string, ret: string, info: SourceInfo, breakers: BreakerInfo[]): Section {
    const sourceName = info.name;
    const hotNet = net(s, hot);
    const retNet = net(s, ret);
    if (hotNet === retNet) out.problems.push(`${sourceName}の ${hot} と ${ret} が、電線で直接つながっています（短絡）。`);
    const root = newNode(hotNet);
    const nodes = new Map<string, CNode>([[hotNet, root]]);
    const queue: CNode[] = [root];
    while (queue.length > 0) {
      const node = queue.shift()!;
      const u = node.net;
      for (const e of contacts) {
        if (e.used || (e.na !== u && e.nb !== u)) continue;
        const forward = e.na === u;
        const v = forward ? e.nb : e.na;
        const c: Contact = forward ? e.c : { ...e.c, terms: [e.c.terms[1], e.c.terms[0]] };
        if (v === u) continue;
        if (v === retNet) {
          // スイッチが L と N を直接つなぐ（入れると短絡）
          e.used = true;
          node.loads.push(c);
          continue;
        }
        if (rails.has(v)) continue;
        const existing = nodes.get(v);
        if (existing) {
          const br = node.branches.find((b) => b.child === existing);
          if (br) {
            e.used = true;
            br.parallel.push(c);
          }
          continue;
        }
        e.used = true;
        const child = newNode(v);
        nodes.set(v, child);
        node.branches.push({ via: c, parallel: [], child });
        queue.push(child);
      }
      for (const s3 of s3s) {
        if (used3.has(s3.id) || net(s3, '0') !== u) continue;
        const tw = threeWayFrom(s3);
        if (!tw || tw.child === u || rails.has(tw.child) || nodes.has(tw.child)) continue;
        for (const d of tw.devs) (d.kind === 'switch3' ? used3 : used4).add(d.id);
        const child = newNode(tw.child);
        nodes.set(tw.child, child);
        node.branches.push({ via: tw.via, parallel: [], child });
        queue.push(child);
      }
    }
    // 負荷：接地側の線へつながるもの、スイッチと並列のもの
    for (const e of loads) {
      if (placedLoads.has(e)) continue;
      let placed = false;
      if (e.na !== e.nb) {
        if (e.nb === retNet && nodes.has(e.na)) {
          nodes.get(e.na)!.loads.push(e.l);
          placed = true;
        } else if (e.na === retNet && nodes.has(e.nb)) {
          nodes.get(e.nb)!.loads.push(e.l);
          placed = true;
        } else if (nodes.has(e.na) && nodes.has(e.nb)) {
          const a = nodes.get(e.na)!;
          const b = nodes.get(e.nb)!;
          const br = a.branches.find((x) => x.child === b) ?? b.branches.find((x) => x.child === a);
          if (br) {
            br.parallel.push(e.l);
            placed = true;
          }
        }
      }
      if (placed) placedLoads.add(e);
    }
    sortNode(root);
    return { source: { ...info, hot, ret }, breakers, root, retNet };
  }

  // 入れられなかった器具（器具ごとに 1 回）
  const left = new Map<string, string>();
  for (const e of contacts) if (!e.used) left.set(e.c.device, e.c.name);
  for (const e of loads) if (!placedLoads.has(e)) left.set(e.l.device, e.owner);
  for (const d of [...s3s, ...s4s]) if (!used3.has(d.id) && !used4.has(d.id)) left.set(back(d.id), partName(d));
  for (const m of motors) if (!out.threePhase.some((tp) => tp.loads.some((l) => l.device === back(m.id)))) left.set(back(m.id), partName(m));
  out.leftovers = [...left].map(([device, name]) => ({ device, name }));
  out.unwired = out.unwired.map(({ device, name }) => ({ device, name }));
  out.omitted = [...omitted];
  return out;
}

const IROHA = 'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス';

/** 記号の並び。単線図の記号はいろは順（イ・ロ・ハ…） */
export function labelOrder(a: string, b: string): number {
  const ia = IROHA.indexOf(a);
  const ib = IROHA.indexOf(b);
  if (a.length === 1 && b.length === 1 && ia >= 0 && ib >= 0) return ia - ib;
  return a.localeCompare(b, 'ja');
}

/** 記号（イ・ロ・ハ…）の順に並べる。コンセントのように電源から直接つながる負荷は、スイッチのあと */
function sortNode(node: CNode): void {
  const key = (v: Via | Load | Contact) => (v.t === 'threeway' ? v.first.label : v.label);
  // 記号のないスイッチ（自動点滅器など）は、その先の負荷の記号で並べる
  const firstLabel = (n: CNode): string => n.loads.map(key).find(Boolean) ?? n.branches.map((b) => key(b.via) || firstLabel(b.child)).find(Boolean) ?? '';
  const bkey = (b: Branch) => key(b.via) || firstLabel(b.child);
  node.branches.sort((a, b) => labelOrder(bkey(a), bkey(b)));
  // ランプ類（換気扇は motor）、表示灯、器具の中の回路、コンセントの順
  const order: Record<string, number> = { lamp: 0, motor: 0, pilot: 1, indicator: 1, internal: 2, outlet: 3 };
  node.loads.sort((a, b) => (a.t === 'load' ? (order[a.kind] ?? 2) : 4) - (b.t === 'load' ? (order[b.kind] ?? 2) : 4) || labelOrder(key(a), key(b)));
  for (const b of node.branches) sortNode(b.child);
}
