// AI を使わない回路チェック。
// 1. 電線と接続点でつながった端子の組（静的なネット）を求め、色、極性、接続材を調べる。
// 2. スイッチの入切をすべての組み合わせで切り替えて、各ノードの電圧を解き、
//    どのランプ類が点くか、短絡しないかを調べる（シミュレーション）。
// 3. 単線図のケーブル（区間と心線数）と、複線図の電線の本数・色を比べる。

import type { Device, Doc, Endpoint, Joint, Wire, WireColor, WireSize } from './types.ts';
import { COLOR_NAMES, epKey, isJointEp } from './types.ts';
import type { SimSpec, SwitchState } from './devices.ts';
import { DEVICE_DEFS, hasTerminal, shortName, simSpec, terminalDefs, throughPairs } from './devices.ts';
import { expandSubstitutes } from './substitute.ts';
import { terminalBlockName, terminalBlocks } from './terminalBlock.ts';
import { describeSizes, recommendSleeve } from './sleeve.ts';
import { expectedMethod, METHOD_NAME, ruleText, touchesSource } from './joinRule.ts';

export type IssueLevel = 'error' | 'warning' | 'info';

export interface Issue {
  level: IssueLevel;
  code: string;
  message: string;
  /** 関係する器具、電線、接続点、ボックスの id */
  targets: string[];
}

export interface SimColumn {
  key: string;
  label: string;
  kind: 'lamp' | 'pilot' | 'indicator' | 'outlet' | 'supply';
}

export interface SimRow {
  /** スイッチごとの状態の名前 */
  states: string[];
  short: boolean;
  /** 列ごとの点灯（電圧がかかっているか）。短絡した行は空 */
  values: Record<string, boolean>;
}

export interface CheckReport {
  issues: Issue[];
  switches: { id: string; label: string }[];
  columns: SimColumn[];
  rows: SimRow[];
  /** 組み合わせが多すぎて途中で打ち切ったか */
  truncated: boolean;
}

const MAX_COMBOS = 1024;
const LAMP_G = 1;
const HIGH_G = 0.001; // パイロットランプ、内蔵の表示灯（負荷よりずっと大きい抵抗）
const LIT = 0.5;

export class UnionFind {
  parent: Map<string, string>;
  constructor(from?: UnionFind) {
    this.parent = from ? new Map(from.parent) : new Map();
  }
  find(k: string): string {
    let p = this.parent.get(k);
    if (p === undefined) {
      this.parent.set(k, k);
      return k;
    }
    let root = k;
    while (p !== root) {
      root = p;
      p = this.parent.get(root) as string;
    }
    // 経路圧縮
    let cur = k;
    while (cur !== root) {
      const next = this.parent.get(cur) as string;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export function tkey(deviceId: string, terminal: string): string {
  return `t:${deviceId}.${terminal}`;
}

export function deviceName(d: Device): string {
  const short = shortName(d);
  const name = d.label ? `${short}「${d.label}」` : short;
  return d.host ? `${name}（端子台で代用）` : name;
}

export function endpointName(doc: Doc, ep: Endpoint): string {
  if (isJointEp(ep)) {
    const j = doc.joints.find((x) => x.id === ep.joint);
    const box = j?.box ? doc.boxes.find((b) => b.id === j.box) : undefined;
    return box ? `${box.label || 'ボックス'}の接続点` : '接続点';
  }
  const d = doc.devices.find((x) => x.id === ep.device);
  return d ? `${deviceName(d)}の${ep.terminal}` : `?${ep.terminal}`;
}

export function wireName(doc: Doc, w: Wire): string {
  return `${COLOR_NAMES[w.color]}（${endpointName(doc, w.a)}–${endpointName(doc, w.b)}）`;
}

function normLabel(s: string | undefined): string {
  return (s ?? '').replace(/\s/g, '');
}

/** 器具やボックスが 1 か所に入る場所の名前（ケーブルの区間を数えるのに使う） */
export function placeOf(doc: Doc, ep: Endpoint): string {
  if (isJointEp(ep)) {
    const j = doc.joints.find((x) => x.id === ep.joint);
    return j?.box ?? `j:${ep.joint}`;
  }
  let d = doc.devices.find((x) => x.id === ep.device);
  // 代用の端子台から展開した器具は、元の端子台の場所
  if (d?.host) d = doc.devices.find((x) => x.id === d?.host) ?? d;
  if (!d) return `?${ep.device}`;
  return normalizePlace(doc, d.id);
}

/** 器具の id を場所の名前にする：スイッチボックスの器具は "g:名前"、区画を並べた端子台の器具は "tb:…"（terminalBlock.ts） */
export function normalizePlace(doc: Doc, place: string): string {
  const d = doc.devices.find((x) => x.id === place);
  if (d?.group) return `g:${d.group}`;
  return terminalBlocks(doc.devices).get(place) ?? place;
}

export function placeName(doc: Doc, place: string): string {
  if (place.startsWith('g:')) return `スイッチボックス「${place.slice(2)}」`;
  if (place.startsWith('tb:')) return terminalBlockName(doc, place);
  const box = doc.boxes.find((b) => b.id === place);
  if (box) return `ボックス ${box.label || box.id}`;
  const d = doc.devices.find((x) => x.id === place);
  if (d) return deviceName(d);
  return place;
}

/** 電線が通る区間（両端の場所を並べた名前）。渡り線やボックスの中の電線のように、両端が同じ場所なら undefined */
export function sectionOf(doc: Doc, w: Wire): string | undefined {
  const pa = placeOf(doc, w.a);
  const pb = placeOf(doc, w.b);
  return pa === pb ? undefined : [pa, pb].sort().join('|');
}

/** 取付枠（スイッチボックス）に付けられる器具か。プロパティの「スイッチボックス」が出る器具と同じ */
export function canShareFrame(d: Device): boolean {
  const cat = DEVICE_DEFS[d.kind]?.category;
  return cat === 'スイッチ' || cat === 'コンセント' || d.kind === 'remoteSwitch' || d.kind === 'pilot' || !!d.group;
}

/**
 * 区間がいくつかに分かれていて、どれも片方の端が同じ場所（ボックスなど）で、もう片方がどれも取付枠に付けられる器具
 * （か、もうあるスイッチボックス）のとき、同じ取付枠にすれば 1 つの区間になることの案内。そうでなければ空
 */
export function sameFrameHint(doc: Doc, keys: string[]): string {
  if (keys.length < 2) return '';
  const ends = keys.map((k) => k.split('|'));
  const common = ends[0].find((p) => ends.every((e) => e.includes(p)));
  if (!common) return '';
  const others = ends.map((e) => e.find((p) => p !== common) ?? common);
  const ok = others.every((p) => {
    if (p.startsWith('g:')) return true;
    const d = doc.devices.find((x) => x.id === p);
    return !!d && canShareFrame(d);
  });
  if (!ok) return '';
  return '器具が同じ取付枠（スイッチボックス）に付くなら、それぞれの器具のプロパティの「スイッチボックス」に同じ名前（例：S1）を入れると、1 つの区間になります。';
}

export function sectionName(doc: Doc, key: string): string {
  return key
    .split('|')
    .map((p) => placeName(doc, p))
    .join('–');
}

export interface SectionCable {
  spec: string;
  cores: number;
  colors: WireColor[];
  size?: WireSize;
}

/** 区間に通す単線図のケーブルを、1 本ずつに並べたもの（本数 2 なら 2 つ） */
export function sectionCables(doc: Doc, key: string): SectionCable[] {
  const out: SectionCable[] = [];
  for (const c of doc.cables) {
    const k = [normalizePlace(doc, c.a), normalizePlace(doc, c.b)].sort().join('|');
    if (k !== key) continue;
    const spec = parseCableSpec(c.spec);
    for (let i = 0; i < Math.max(1, c.count || 1); i++) out.push({ spec: c.spec, ...spec });
  }
  return out;
}

/** 複線図のケーブル分け（電線の bundle）を、名前ごとにまとめる。名前は数の順 */
export function bundlesOf(wires: Wire[]): Map<string, Wire[]> {
  const map = new Map<string, Wire[]>();
  for (const w of wires) {
    if (!w.bundle) continue;
    const list = map.get(w.bundle) ?? [];
    list.push(w);
    map.set(w.bundle, list);
  }
  return new Map([...map.entries()].sort(([a], [b]) => a.localeCompare(b, 'ja', { numeric: true })));
}

/** 複線図の管（電線の conduit）を、名前ごとにまとめる。名前は数の順 */
export function conduitsOf(wires: Wire[]): Map<string, Wire[]> {
  const map = new Map<string, Wire[]>();
  for (const w of wires) {
    if (!w.conduit) continue;
    const list = map.get(w.conduit) ?? [];
    list.push(w);
    map.set(w.conduit, list);
  }
  return new Map([...map.entries()].sort(([a], [b]) => a.localeCompare(b, 'ja', { numeric: true })));
}

/** 種類の書き方をそろえる（空白、全角・半角、大文字・小文字の違いを無視） */
export function normSpec(spec: string): string {
  return spec.normalize('NFKC').replace(/\s/g, '').toUpperCase().replace(/[X*]/g, '×');
}

/** 種類のうち管の部分。「IV1.6×3(E19)」のように中身ごと書いたときは括弧の中、そうでなければ全体（E19） */
export function pipePart(spec: string): string {
  const s = spec.trim();
  const m = s.match(/[(（]([^)）]+)[)）]\s*$/);
  return (m ? m[1] : s).trim();
}

/** 単線図の種類が、管に通すもの（IV1.6×3(E19)、600V CV 5.5-2C (VE28) のように括弧で管を書いたもの）か */
export function hasPipe(spec: string): boolean {
  return /[(（][^)）]+[)）]\s*$/.test(spec.trim());
}

/** 単線図の種類が、ケーブルでなく 1 本ずつの絶縁電線（管に通す IV1.6×3(E19)、IV1.6 など）か */
export function isInsulatedSpec(spec: string): boolean {
  return /^IV/.test(normSpec(spec));
}

/**
 * ケーブル分けの 1 本の種類。書き込んだ種類（spec）があればそれ、なければ区間の単線図のケーブルのうち、
 * 心線数が電線の数（count）に合うもの
 */
export function bundleCableOf(doc: Doc, key: string | undefined, count: number, spec?: string): SectionCable | undefined {
  const s = spec?.trim();
  if (s) return { spec: s, ...parseCableSpec(s) };
  return key ? sectionCables(doc, key).find((c) => c.cores === count) : undefined;
}

/** 心線の色の数え方：期待の色にない電線と、足りない色。色問わずの電線は数えない */
export function colorDiff(expected: WireColor[], wires: Wire[]): { extra: Wire[]; missing: WireColor[] } {
  const missing = [...expected];
  const extra: Wire[] = [];
  for (const w of wires) {
    if (w.color === 'any') continue;
    const i = missing.indexOf(w.color);
    if (i >= 0) missing.splice(i, 1);
    else extra.push(w);
  }
  return { extra, missing };
}

export function parseCableSpec(spec: string): { cores: number; size?: WireSize; colors: WireColor[] } {
  const s = spec.replace(/\s/g, '').toUpperCase().replace(/[X＊*]/g, '×');
  const sizeMatch = s.match(/(1\.6|2\.0|2\.6)/);
  const size = sizeMatch ? (sizeMatch[1] as WireSize) : undefined;
  // 電線管に通す絶縁電線：IV1.6×3（E19）は 1.6mm の IV 線 3 本（R8 上期 No.11、No.12）。色は材料で決まるので問わない
  const insulated = s.match(/^IV(?:1\.6|2\.0|2\.6)?(?:×(\d))?/);
  if (insulated) return { cores: insulated[1] ? Number(insulated[1]) : 1, size, colors: [] };
  const coreMatch = s.match(/(\d)C/);
  const cores = coreMatch ? Number(coreMatch[1]) : 1;
  let colors: WireColor[];
  // 「E1.6」は接地線（緑）。「E19」はねじなし電線管なので、太さが続くときだけ接地線とみなす
  if (/^E(1\.6|2\.0|2\.6)/.test(s)) colors = ['green'];
  else if (cores === 2) colors = ['black', 'white'];
  else if (cores === 3) colors = ['black', 'white', 'red'];
  else if (cores === 4) colors = ['black', 'white', 'red', 'green'];
  else colors = [];
  return { cores, size, colors };
}

interface Ctx {
  doc: Doc;
  issues: Issue[];
  devices: Map<string, Device>;
  joints: Map<string, Joint>;
  wiresAt: Map<string, Wire[]>;
  staticUf: UnionFind;
  /** 静的なネットのうち、接地側（電位 0 の電源端子）を含むもの */
  groundedRoots: Set<string>;
  /** 静的なネットのうち、100V の L を含むもの */
  lineRoots: Set<string>;
}

function add(ctx: Ctx, level: IssueLevel, code: string, message: string, targets: string[]): void {
  ctx.issues.push({ level, code, message, targets });
}

/**
 * 回路チェック。端子台で代用した器具は、代用している器具に展開してから調べる（substitute.ts）。
 * 遮断器に足した施工省略の電源・電線の id は、元の器具の id に戻す。
 */
export function checkDoc(doc: Doc): CheckReport {
  const { doc: expanded, extraOf, substituteIds } = expandSubstitutes(doc, terminalDefs);
  const report = checkExpanded(expanded);
  if (substituteIds.size === 0) return report;
  const back = (id: string) => extraOf.get(id) ?? id;
  return {
    ...report,
    issues: report.issues.map((i) => ({
      ...i,
      // 代用の遮断器の負荷側（R_out など）は、端子台に書いてある記号（R）で示す
      message: i.targets.some((t) => substituteIds.has(back(t))) ? i.message.replace(/(N|L|L1|L2|R|S|T)_out/g, '$1') : i.message,
      targets: [...new Set(i.targets.map(back))],
    })),
  };
}

function checkExpanded(doc: Doc): CheckReport {
  const ctx: Ctx = {
    doc,
    issues: [],
    devices: new Map(doc.devices.map((d) => [d.id, d])),
    joints: new Map(doc.joints.map((j) => [j.id, j])),
    wiresAt: new Map(),
    staticUf: new UnionFind(),
    groundedRoots: new Set(),
    lineRoots: new Set(),
  };

  const validWires = checkWireRefs(ctx);
  for (const w of validWires) {
    for (const ep of [w.a, w.b]) {
      const k = epKey(ep);
      const list = ctx.wiresAt.get(k) ?? [];
      list.push(w);
      ctx.wiresAt.set(k, list);
    }
    ctx.staticUf.union(epKey(w.a), epKey(w.b));
  }
  for (const d of doc.devices) for (const [p, q] of throughPairs(d)) ctx.staticUf.union(tkey(d.id, p), tkey(d.id, q));

  for (const d of doc.devices) {
    const sim = simSpec(d);
    if (sim.type !== 'source') continue;
    for (const [t, v] of Object.entries(sim.potentials)) {
      const root = ctx.staticUf.find(tkey(d.id, t));
      if (v === 0) ctx.groundedRoots.add(root);
      if (sim.line100 === t) ctx.lineRoots.add(root);
    }
  }

  if (!doc.devices.some((d) => simSpec(d).type === 'source')) {
    add(ctx, 'warning', 'no-source', '電源がありません。回路のシミュレーションには電源が必要です。', []);
  }

  checkColors(ctx, validWires);
  checkPolarity(ctx);
  checkJoints(ctx);
  checkTerminalsConnected(ctx);
  checkCables(ctx, validWires);
  checkBundles(ctx, validWires);
  checkConduits(ctx, validWires);
  const sim = simulate(ctx, validWires);

  const order: Record<IssueLevel, number> = { error: 0, warning: 1, info: 2 };
  ctx.issues.sort((a, b) => order[a.level] - order[b.level]);
  return { issues: ctx.issues, ...sim };
}

function checkWireRefs(ctx: Ctx): Wire[] {
  const valid: Wire[] = [];
  const seen = new Map<string, Wire>();
  for (const w of ctx.doc.wires) {
    let ok = true;
    for (const ep of [w.a, w.b]) {
      if (isJointEp(ep)) {
        if (!ctx.joints.has(ep.joint)) ok = false;
      } else {
        const d = ctx.devices.get(ep.device);
        if (!d || !hasTerminal(d, ep.terminal)) ok = false;
      }
    }
    if (!ok) {
      add(ctx, 'error', 'bad-ref', '存在しない器具・端子・接続点につながっている電線があります。', [w.id]);
      continue;
    }
    if (epKey(w.a) === epKey(w.b)) {
      add(ctx, 'error', 'self-loop', '電線の両端が同じ端子です。', [w.id]);
      continue;
    }
    const pairKey = [epKey(w.a), epKey(w.b)].sort().join('|');
    const dup = seen.get(pairKey);
    if (dup) add(ctx, 'warning', 'dup-wire', '同じ 2 点を結ぶ電線が 2 本あります。', [w.id, dup.id]);
    seen.set(pairKey, w);
    valid.push(w);
  }
  return valid;
}

function checkColors(ctx: Ctx, wires: Wire[]): void {
  for (const w of wires) {
    const root = ctx.staticUf.find(epKey(w.a));
    const grounded = ctx.groundedRoots.has(root);
    const line = ctx.lineRoots.has(root);
    const eTerminal = [w.a, w.b].some((ep) => {
      if (isJointEp(ep)) return false;
      const d = ctx.devices.get(ep.device);
      if (!d) return false;
      return terminalDefs(d).find((t) => t.id === ep.terminal)?.pol === 'E';
    });
    if (w.color === 'any') continue;
    if (eTerminal && w.color !== 'green') {
      add(ctx, 'error', 'color-earth', `接地線（E 端子につながる線）は緑にします：${wireName(ctx.doc, w)}`, [w.id]);
    } else if (!eTerminal && w.color === 'green') {
      add(ctx, 'error', 'color-green', `緑は接地線にだけ使います：${wireName(ctx.doc, w)}`, [w.id]);
    } else if (grounded && w.color !== 'white') {
      add(
        ctx,
        'error',
        'color-grounded',
        `電源からの接地側の電線は白にします（施工条件の通常の指定）：${wireName(ctx.doc, w)}`,
        [w.id],
      );
    } else if (line && w.color !== 'black') {
      add(
        ctx,
        'warning',
        'color-line',
        `電源からスイッチ・コンセントまでの非接地側は黒にするのが通常の施工条件です（渡り線も黒）：${wireName(ctx.doc, w)}`,
        [w.id],
      );
    }
  }
}

function checkPolarity(ctx: Ctx): void {
  for (const d of ctx.doc.devices) {
    const sim = simSpec(d);
    for (const t of terminalDefs(d)) {
      const k = tkey(d.id, t.id);
      const wires = ctx.wiresAt.get(k) ?? [];
      if (wires.length === 0) continue;
      const grounded = ctx.groundedRoots.has(ctx.staticUf.find(k));
      if (t.pol === 'W') {
        if (!grounded) {
          add(ctx, 'error', 'polarity', `${deviceName(d)}の ${t.id} 端子（接地側）が、電源の接地側につながっていません。`, [d.id]);
        }
        for (const w of wires) {
          if (w.color !== 'white' && w.color !== 'any') {
            add(ctx, 'error', 'polarity-color', `${deviceName(d)}の ${t.id} 端子（接地側）には白をつなぎます。`, [d.id, w.id]);
          }
        }
      } else if (t.needsN && !grounded) {
        add(ctx, 'error', 'needs-n', `${deviceName(d)}の ${t.id} 端子は接地側につなぎます。`, [d.id]);
      }
    }
    if (sim.type === 'switch') {
      const contactTerms = new Set(sim.states.flatMap((s) => s.closed.flat()));
      for (const t of contactTerms) {
        const k = tkey(d.id, t);
        if ((ctx.wiresAt.get(k) ?? []).length === 0) continue;
        if (ctx.groundedRoots.has(ctx.staticUf.find(k))) {
          add(ctx, 'error', 'switch-grounded', `${deviceName(d)}の接点（${t}）に接地側がつながっています。スイッチは非接地側を入り切りします。`, [d.id]);
        }
      }
    }
    if (sim.type === 'lamp') {
      // ランプ類の非接地側が、スイッチを通らずに電源の L に直結していないか
      const k = tkey(d.id, sim.a);
      if ((ctx.wiresAt.get(k) ?? []).length > 0 && ctx.lineRoots.has(ctx.staticUf.find(k))) {
        add(ctx, 'warning', 'lamp-direct', `${deviceName(d)}が、スイッチを通らずに電源の非接地側に直接つながっています。`, [d.id]);
      }
    }
  }
}

function wireSizesAt(ctx: Ctx, key: string): WireSize[] {
  return (ctx.wiresAt.get(key) ?? []).map((w) => w.size);
}

function checkJoints(ctx: Ctx): void {
  for (const j of ctx.doc.joints) {
    const key = `j:${j.id}`;
    const wires = ctx.wiresAt.get(key) ?? [];
    const box = j.box ? ctx.doc.boxes.find((b) => b.id === j.box) : undefined;
    if (!box) {
      add(ctx, 'warning', 'joint-outside', '接続点がボックスの外にあります。電線の接続はボックスの中で行います。', [j.id]);
    } else {
      const want = expectedMethod(ctx.doc, box, j.id);
      if (want && want !== j.method) {
        const why =
          box.mixed?.by === 'count'
            ? `なので、この接続点（${wires.length} 本）は${METHOD_NAME[want]}です。今は`
            : box.mixed?.by === 'source'
              ? `なので、この接続点（電源からの電線${touchesSource(ctx.doc, j.id) ? 'あり' : 'なし'}）は${METHOD_NAME[want]}です。今は`
              : 'ですが、この接続点は';
        add(ctx, 'warning', 'joint-method', `ボックス ${box.label} は「${ruleText(box)}」の指定${why}${METHOD_NAME[j.method]}になっています。`, [j.id, box.id]);
      }
    }
    if (wires.length === 0) {
      add(ctx, 'warning', 'joint-empty', '電線がつながっていない接続点があります。', [j.id]);
      continue;
    }
    if (wires.length === 1) {
      add(ctx, 'warning', 'joint-single', '電線が 1 本しかない接続点があります。', [j.id, wires[0].id]);
      continue;
    }
    const sizes = wireSizesAt(ctx, key);
    if (j.method === 'sleeve') {
      const rec = recommendSleeve(sizes);
      if (!rec) continue;
      const where = box ? `ボックス ${box.label}` : '';
      if (!j.sleeve || !j.mark) {
        add(ctx, 'info', 'sleeve-unset', `${where}の接続点（${describeSizes(sizes)}）のスリーブと刻印を、プロパティで選んでください。`, [j.id]);
      } else if (j.sleeve !== rec.sleeve || j.mark !== rec.mark) {
        add(
          ctx,
          'error',
          'sleeve-wrong',
          `${where}の接続点（${describeSizes(sizes)}）は${rec.sleeve}スリーブ・刻印「${rec.mark}」ですが、${j.sleeve}スリーブ・刻印「${j.mark}」になっています。`,
          [j.id],
        );
      }
    }
  }
}

function checkTerminalsConnected(ctx: Ctx): void {
  for (const d of ctx.doc.devices) {
    const sim = simSpec(d);
    if (sim.type === 'none' || sim.type === 'source') continue;
    const missing = terminalDefs(d)
      .filter((t) => t.pol !== 'E' && !t.optional)
      .filter((t) => (ctx.wiresAt.get(tkey(d.id, t.id)) ?? []).length === 0)
      .map((t) => t.id);
    if (missing.length > 0) {
      add(ctx, 'warning', 'terminal-open', `${deviceName(d)}の端子 ${missing.join('、')} に電線がつながっていません。`, [d.id]);
    }
  }
}

function checkCables(ctx: Ctx, wires: Wire[]): void {
  const doc = ctx.doc;
  if (doc.cables.length === 0) return;
  const actual = new Map<string, Wire[]>();
  for (const w of wires) {
    const key = sectionOf(doc, w);
    if (!key) continue; // 渡り線、同じボックスの中
    const list = actual.get(key) ?? [];
    list.push(w);
    actual.set(key, list);
  }
  const expected = new Map<string, { cores: number; colors: WireColor[]; sizes: Set<WireSize>; specs: string[]; ids: string[] }>();
  for (const c of doc.cables) {
    const pa = normalizePlace(doc, c.a);
    const pb = normalizePlace(doc, c.b);
    const key = [pa, pb].sort().join('|');
    const spec = parseCableSpec(c.spec);
    const e = expected.get(key) ?? { cores: 0, colors: [], sizes: new Set<WireSize>(), specs: [], ids: [] };
    const n = Math.max(1, c.count || 1);
    e.cores += spec.cores * n;
    for (let i = 0; i < n; i++) e.colors.push(...spec.colors);
    if (spec.size) e.sizes.add(spec.size);
    e.specs.push(n > 1 ? `${c.spec}×${n}` : c.spec);
    e.ids.push(c.id);
    expected.set(key, e);
  }
  for (const [key, e] of expected) {
    const [pa, pb] = key.split('|');
    const ws = actual.get(key) ?? [];
    const section = `${placeName(doc, pa)}–${placeName(doc, pb)}（${e.specs.join('、')}）`;
    if (ws.length !== e.cores) {
      add(ctx, 'error', 'cable-count', `${section}は ${e.cores} 本のはずですが、複線図では ${ws.length} 本です。`, ws.map((w) => w.id));
    }
    if (e.colors.length > 0) {
      const remaining = [...e.colors];
      const bad: Wire[] = [];
      for (const w of ws) {
        if (w.color === 'any') continue;
        const i = remaining.indexOf(w.color);
        if (i >= 0) remaining.splice(i, 1);
        else bad.push(w);
      }
      if (bad.length > 0) {
        const allowed = e.colors.map((c) => COLOR_NAMES[c]).join('・');
        add(ctx, 'error', 'cable-color', `${section}の心線の色は ${allowed} ですが、合わない色の電線があります。`, bad.map((w) => w.id));
      }
    }
    if (e.sizes.size === 1) {
      const size = [...e.sizes][0];
      const bad = ws.filter((w) => w.size !== size);
      if (bad.length > 0) add(ctx, 'error', 'cable-size', `${section}の電線は ${size}mm です。`, bad.map((w) => w.id));
    }
  }
  for (const [key, ws] of actual) {
    if (expected.has(key)) continue;
    const [pa, pb] = key.split('|');
    add(ctx, 'warning', 'cable-missing', `${placeName(doc, pa)}–${placeName(doc, pb)}の間は単線図にケーブルがありません（${ws.length} 本）。`, ws.map((w) => w.id));
  }
}

/**
 * 複線図のケーブル分け（どの電線を 1 本のケーブルに通すか）を調べる。1 本も分けていなければ何も言わない。
 * 区間ごとの本数と色は checkCables が調べる。ここでは 1 本ずつのケーブルの中身を見る
 * （VVF1.6-2C が 2 本の区間で、黒黒と白白に分けていないか、など）。楕円に種類を書いてあれば、その種類と比べる。
 */
function checkBundles(ctx: Ctx, wires: Wire[]): void {
  const doc = ctx.doc;
  const bundles = bundlesOf(wires);
  if (bundles.size === 0) return;
  const perSection = new Map<string, string[]>();
  for (const [name, ws] of bundles) {
    const label = `ケーブル ${name}`;
    const local = ws.filter((w) => !sectionOf(doc, w));
    if (local.length > 0) {
      add(ctx, 'error', 'bundle-local', `${label}に、渡り線かボックスの中の電線が入っています。ケーブルに入れるのは、2 か所の間を通る電線だけです。`, local.map((w) => w.id));
    }
    const typed = ws.filter((w) => w.kind);
    if (typed.length > 0) {
      const kinds = [...new Set(typed.map((w) => w.kind))].join('、');
      add(ctx, 'warning', 'bundle-kind', `${label}に、種類（${kinds}）を指定した電線が入っています。ケーブルの中の電線は心線で、種類はケーブルで決まります（電線の種類は「指定しない」にします）。`, typed.map((w) => w.id));
    }
    const through = ws.filter((w) => sectionOf(doc, w));
    const ids = through.map((w) => w.id);
    const keys = [...new Set(through.map((w) => sectionOf(doc, w) as string))];
    if (keys.length > 1) {
      add(ctx, 'error', 'bundle-section', `${label}の電線が、${keys.map((k) => sectionName(doc, k)).join('、')} に分かれています。1 本のケーブルは 2 か所の間だけを通ります。`, ids);
      continue;
    }
    if (keys.length === 0) continue;
    const key = keys[0];
    perSection.set(key, [...(perSection.get(key) ?? []), name]);
    const where = sectionName(doc, key);
    const cables = sectionCables(doc, key);
    const specs = [...new Set(cables.map((c) => `${c.spec}（${c.cores} 心）`))].join('、');
    const written = doc.bundles.find((n) => n.name === name)?.spec?.trim();
    let cable: SectionCable | undefined;
    if (written) {
      cable = bundleCableOf(doc, key, through.length, written);
      if (cables.length > 0 && !cables.some((c) => normSpec(c.spec) === normSpec(written))) {
        add(ctx, 'warning', 'bundle-spec', `${label}（${where}）に書いた種類 ${written} は、単線図のこの区間のケーブル（${specs}）にありません。`, ids);
      }
      if (cable && cable.cores !== through.length) {
        add(ctx, 'error', 'bundle-count', `${label}（${where}）は ${through.length} 本ですが、書いた種類 ${written} は ${cable.cores} 心です。`, ids);
        continue;
      }
    } else {
      if (cables.length === 0) continue; // 単線図にない区間は cable-missing で知らせる
      cable = bundleCableOf(doc, key, through.length);
      if (!cable) {
        add(ctx, 'error', 'bundle-count', `${label}（${where}）は ${through.length} 本ですが、この区間のケーブルは ${specs} です。`, ids);
        continue;
      }
    }
    if (!cable) continue;
    if (isInsulatedSpec(cable.spec)) {
      add(ctx, 'info', 'bundle-insulated', `${label}（${where}）の種類 ${cable.spec} は、ケーブルでなく 1 本ずつの IV 線です。ケーブル分けを解いて、ツールバーの「管」で囲むと、管と IV 線として描けます。`, ids);
    }
    if (cable.colors.length > 0) {
      const { extra, missing } = colorDiff(cable.colors, through);
      if (extra.length > 0) {
        const want = cable.colors.map((c) => COLOR_NAMES[c]).join('・');
        const have = through.map((w) => COLOR_NAMES[w.color]).join('・');
        const lack = missing.length > 0 ? `（${missing.map((c) => COLOR_NAMES[c]).join('・')}がありません）` : '';
        add(ctx, 'error', 'bundle-color', `${label}（${where}、${cable.spec}）の心線は ${want} ですが、${have} になっています${lack}。`, extra.map((w) => w.id));
      }
    }
    // 太さは、書いた種類だけ比べる（単線図の種類の太さは checkCables が区間ごとに比べる）
    if (written && cable.size) {
      const bad = through.filter((w) => w.size !== cable.size);
      if (bad.length > 0) add(ctx, 'error', 'bundle-size', `${label}（${written}）の電線は ${cable.size}mm です。`, bad.map((w) => w.id));
    }
  }
  for (const [key, names] of perSection) {
    const n = sectionCables(doc, key).length;
    if (n > 0 && names.length > n) {
      add(ctx, 'error', 'bundle-too-many', `${sectionName(doc, key)}のケーブルは、単線図では ${n} 本ですが、${names.length} 本（${names.join('、')}）に分けています。`, wires.filter((w) => w.bundle && names.includes(w.bundle)).map((w) => w.id));
    }
  }
  // 種類（IV など）を指定した電線と管に入れた電線は 1 本ずつの絶縁電線。単線図で管に通す IV 線の区間の電線は checkConduits が知らせる
  const rest = wires.filter((w) => {
    if (w.bundle || w.kind || w.conduit) return false;
    const key = sectionOf(doc, w);
    if (!key) return false;
    const table = sectionCables(doc, key);
    return !(table.length > 0 && table.every((c) => isInsulatedSpec(c.spec)));
  });
  if (rest.length > 0) {
    add(ctx, 'info', 'bundle-missing', `ケーブル分けをしていない電線が ${rest.length} 本あります（ツールバーの「ケーブル」で電線を横切るようにドラッグするか、「問題」タブの「自動で分ける」で分けます）。`, rest.map((w) => w.id));
  }
}

/**
 * 複線図の管（どの電線を 1 本の管に通すか）を調べる。管は 2 か所の間だけを通り、ケーブルは丸ごと通す。
 * 円柱に種類を書いてあれば、単線図の表の管（IV1.6×3(E19) の E19 など）と比べる。
 * 単線図の表で管に通す区間なのに管で囲んでいなければ知らせる（ケーブル分けか管を 1 つでも使っているときだけ）
 */
function checkConduits(ctx: Ctx, wires: Wire[]): void {
  const doc = ctx.doc;
  const pipes = conduitsOf(wires);
  for (const [name, ws] of pipes) {
    const label = `管 ${name}`;
    const local = ws.filter((w) => !sectionOf(doc, w));
    if (local.length > 0) {
      add(ctx, 'error', 'conduit-local', `${label}に、渡り線かボックスの中の電線が入っています。管に入れるのは、2 か所の間を通る電線だけです。`, local.map((w) => w.id));
    }
    const through = ws.filter((w) => sectionOf(doc, w));
    const keys = [...new Set(through.map((w) => sectionOf(doc, w) as string))];
    if (keys.length > 1) {
      add(ctx, 'error', 'conduit-section', `${label}の電線が、${keys.map((k) => sectionName(doc, k)).join('、')} に分かれています。1 本の管は 2 か所の間だけを通ります。`, through.map((w) => w.id));
      continue;
    }
    // ケーブルは丸ごと管に通す
    for (const [b, cores] of bundlesOf(ws)) {
      const all = wires.filter((w) => w.bundle === b);
      if (all.length > cores.length) {
        add(ctx, 'error', 'conduit-cable-split', `ケーブル ${b} の心線の一部だけが${label}に入っています。ケーブルは丸ごと管に通します。`, all.map((w) => w.id));
      }
    }
    if (keys.length === 0) continue;
    const key = keys[0];
    const written = doc.conduits.find((n) => n.name === name)?.spec?.trim();
    const piped = sectionCables(doc, key).filter((c) => hasPipe(c.spec));
    if (written && piped.length > 0 && !piped.some((c) => normSpec(pipePart(c.spec)) === normSpec(pipePart(written)))) {
      const specs = [...new Set(piped.map((c) => c.spec))].join('、');
      add(ctx, 'warning', 'conduit-spec', `${label}（${sectionName(doc, key)}）に書いた種類 ${written} は、単線図のこの区間の管（${specs}）と違います。`, through.map((w) => w.id));
    }
  }
  if (pipes.size === 0 && !wires.some((w) => w.bundle)) return;
  const seen = new Set<string>();
  for (const c of doc.cables) {
    if (!hasPipe(c.spec)) continue;
    const key = [normalizePlace(doc, c.a), normalizePlace(doc, c.b)].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const ws = wires.filter((w) => sectionOf(doc, w) === key);
    if (ws.length === 0 || ws.some((w) => w.conduit)) continue;
    add(ctx, 'info', 'conduit-missing', `${sectionName(doc, key)}は、単線図では ${c.spec} ですが、複線図の電線を管で囲んでいません（ツールバーの「管」で電線を横切るようにドラッグします）。`, ws.map((w) => w.id));
  }
}

// ---------------------------------------------------------------- シミュレーション

interface Element {
  a: string;
  b: string;
  g: number;
}

function solveVoltages(uf: UnionFind, fixed: Map<string, number>, elements: Element[]): Map<string, number> {
  const adj = new Map<string, string[]>();
  const edges = elements
    .map((e) => ({ a: uf.find(e.a), b: uf.find(e.b), g: e.g }))
    .filter((e) => e.a !== e.b);
  for (const e of edges) {
    adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
  }
  // 電源から素子をたどって届くノードだけを解く（浮いたノードは電圧なし）
  const driven = new Set<string>(fixed.keys());
  const queue = [...fixed.keys()];
  while (queue.length > 0) {
    const n = queue.pop() as string;
    for (const m of adj.get(n) ?? []) {
      if (!driven.has(m)) {
        driven.add(m);
        queue.push(m);
      }
    }
  }
  const unknown = [...driven].filter((n) => !fixed.has(n));
  const index = new Map(unknown.map((n, i) => [n, i]));
  const size = unknown.length;
  const G = Array.from({ length: size }, () => new Array<number>(size + 1).fill(0));
  for (const e of edges) {
    const ia = index.get(e.a);
    const ib = index.get(e.b);
    if (ia !== undefined) {
      G[ia][ia] += e.g;
      if (ib !== undefined) G[ia][ib] -= e.g;
      else if (fixed.has(e.b)) G[ia][size] += e.g * (fixed.get(e.b) as number);
    }
    if (ib !== undefined) {
      G[ib][ib] += e.g;
      if (ia !== undefined) G[ib][ia] -= e.g;
      else if (fixed.has(e.a)) G[ib][size] += e.g * (fixed.get(e.a) as number);
    }
  }
  // ガウスの消去法
  for (let c = 0; c < size; c++) {
    let piv = c;
    for (let r = c + 1; r < size; r++) if (Math.abs(G[r][c]) > Math.abs(G[piv][c])) piv = r;
    [G[c], G[piv]] = [G[piv], G[c]];
    const p = G[c][c];
    if (Math.abs(p) < 1e-12) continue;
    for (let r = 0; r < size; r++) {
      if (r === c) continue;
      const f = G[r][c] / p;
      if (f === 0) continue;
      for (let k = c; k <= size; k++) G[r][k] -= f * G[c][k];
    }
  }
  const v = new Map(fixed);
  unknown.forEach((n, i) => {
    const p = G[i][i];
    v.set(n, Math.abs(p) < 1e-12 ? 0 : G[i][size] / p);
  });
  return v;
}

function simulate(ctx: Ctx, wires: Wire[]): Omit<CheckReport, 'issues'> {
  const doc = ctx.doc;
  const switches = doc.devices.filter((d) => simSpec(d).type === 'switch');
  const sources = doc.devices.filter((d) => simSpec(d).type === 'source');
  const columns: SimColumn[] = [];
  for (const d of doc.devices) {
    const sim = simSpec(d);
    const name = deviceName(d);
    if (sim.type === 'lamp') columns.push({ key: d.id, label: name, kind: 'lamp' });
    else if (sim.type === 'pilot') columns.push({ key: d.id, label: name, kind: 'pilot' });
    else if (sim.type === 'outlet') columns.push({ key: d.id, label: name, kind: 'outlet' });
    else if (sim.type === 'switch') {
      if (sim.indicator) columns.push({ key: `${d.id}#ind`, label: `${name}の表示灯`, kind: 'indicator' });
      if (sim.supply) columns.push({ key: `${d.id}#supply`, label: `${name}の電源`, kind: 'supply' });
    }
  }
  const switchInfo = switches.map((d) => ({ id: d.id, label: deviceName(d) }));
  if (sources.length === 0) return { switches: switchInfo, columns, rows: [], truncated: false };

  const stateLists: SwitchState[][] = switches.map((d) => (simSpec(d) as Extract<SimSpec, { type: 'switch' }>).states);
  let total = 1;
  for (const s of stateLists) total *= s.length;
  const truncated = total > MAX_COMBOS;
  const count = Math.min(total, MAX_COMBOS);

  const base = new UnionFind();
  for (const w of wires) base.union(epKey(w.a), epKey(w.b));
  for (const d of doc.devices) for (const [p, q] of throughPairs(d)) base.union(tkey(d.id, p), tkey(d.id, q));

  const rows: SimRow[] = [];
  for (let combo = 0; combo < count; combo++) {
    const idx: number[] = [];
    let rest = combo;
    for (const list of stateLists) {
      idx.push(rest % list.length);
      rest = Math.floor(rest / list.length);
    }
    const uf = new UnionFind(base);
    switches.forEach((d, i) => {
      for (const [p, q] of stateLists[i][idx[i]].closed) uf.union(tkey(d.id, p), tkey(d.id, q));
    });
    const fixed = new Map<string, number>();
    let short = false;
    for (const d of sources) {
      const sim = simSpec(d) as Extract<SimSpec, { type: 'source' }>;
      for (const [t, v] of Object.entries(sim.potentials)) {
        const r = uf.find(tkey(d.id, t));
        const prev = fixed.get(r);
        if (prev !== undefined && prev !== v) short = true;
        fixed.set(r, v);
      }
    }
    const states = switches.map((_, i) => stateLists[i][idx[i]].name);
    if (short) {
      rows.push({ states, short: true, values: {} });
      continue;
    }
    const elements: Element[] = [];
    for (const d of doc.devices) {
      const sim = simSpec(d);
      if (sim.type === 'lamp') elements.push({ a: tkey(d.id, sim.a), b: tkey(d.id, sim.b), g: LAMP_G });
      else if (sim.type === 'pilot') elements.push({ a: tkey(d.id, sim.a), b: tkey(d.id, sim.b), g: HIGH_G });
      else if (sim.type === 'switch' && sim.indicator) {
        elements.push({ a: tkey(d.id, sim.indicator.a), b: tkey(d.id, sim.indicator.b), g: HIGH_G });
      }
    }
    const v = solveVoltages(uf, fixed, elements);
    const across = (a: string, b: string): boolean => {
      const va = v.get(uf.find(a));
      const vb = v.get(uf.find(b));
      return va !== undefined && vb !== undefined && Math.abs(va - vb) > LIT;
    };
    const values: Record<string, boolean> = {};
    for (const d of doc.devices) {
      const sim = simSpec(d);
      if (sim.type === 'lamp' || sim.type === 'pilot' || sim.type === 'outlet') {
        values[d.id] = across(tkey(d.id, sim.a), tkey(d.id, sim.b));
      } else if (sim.type === 'switch') {
        if (sim.indicator) values[`${d.id}#ind`] = across(tkey(d.id, sim.indicator.a), tkey(d.id, sim.indicator.b));
        if (sim.supply) values[`${d.id}#supply`] = across(tkey(d.id, sim.supply[0]), tkey(d.id, sim.supply[1]));
      }
    }
    rows.push({ states, short: false, values });
  }

  if (truncated) {
    add(ctx, 'warning', 'sim-truncated', `スイッチの組み合わせが ${total} 通りあるので、最初の ${MAX_COMBOS} 通りだけ調べました。`, []);
  }
  judge(ctx, switches, stateLists, rows, count);
  return { switches: switchInfo, columns, rows, truncated };
}

function judge(ctx: Ctx, switches: Device[], stateLists: SwitchState[][], rows: SimRow[], count: number): void {
  const doc = ctx.doc;
  const shortRows = rows.filter((r) => r.short);
  if (shortRows.length > 0) {
    const example = shortRows[0].states.map((s, i) => `${deviceName(switches[i])}=${s}`).join('、');
    add(
      ctx,
      'error',
      'short',
      `短絡します（${shortRows.length} 通りの状態で電源の異なる極がつながる）。例：${example || 'スイッチによらず'}`,
      [],
    );
  }
  const radix = stateLists.map((l) => l.length);
  const comboOf = (idx: number[]): number => {
    let c = 0;
    for (let i = idx.length - 1; i >= 0; i--) c = c * radix[i] + idx[i];
    return c;
  };
  const idxOf = (combo: number): number[] => {
    const idx: number[] = [];
    let rest = combo;
    for (const r of radix) {
      idx.push(rest % r);
      rest = Math.floor(rest / r);
    }
    return idx;
  };

  const lamps = doc.devices.filter((d) => simSpec(d).type === 'lamp');
  const lampLitAt = (label: string, r: SimRow): boolean | undefined => {
    const ls = lamps.filter((l) => normLabel(l.label) === label);
    if (ls.length === 0 || r.short) return undefined;
    return ls.some((l) => r.values[l.id]);
  };

  for (const lamp of lamps) {
    const label = normLabel(lamp.label);
    const controllers = new Set(switches.filter((s) => label && normLabel(s.label) === label).map((s) => s.id));
    const valid = rows.filter((r) => !r.short);
    if (valid.length === 0) continue;
    const litRows = valid.filter((r) => r.values[lamp.id]);
    if (litRows.length === 0) {
      add(ctx, 'error', 'never-lit', `${deviceName(lamp)}は、どのスイッチの組み合わせでも点灯しません。`, [lamp.id]);
      continue;
    }
    if (controllers.size === 0) {
      if (litRows.length === valid.length) {
        // 記号のないランプ類（電源表示灯など）は、いつも点灯するのが正しいことがある（R8 上期 No.4）
        if (label) add(ctx, 'warning', 'no-controller', `${deviceName(lamp)}は常に点灯しています。同じ記号のスイッチがありません。`, [lamp.id]);
        else add(ctx, 'info', 'always-lit', `${deviceName(lamp)}は、記号がなくスイッチと対応しないので、いつも点灯します（電源表示灯など）。`, [lamp.id]);
      }
    }
    const reported = new Set<string>();
    for (let combo = 0; combo < count; combo++) {
      const r = rows[combo];
      if (r.short) continue;
      const idx = idxOf(combo);
      switches.forEach((s, si) => {
        for (let alt = 0; alt < radix[si]; alt++) {
          if (alt === idx[si]) continue;
          const nidx = [...idx];
          nidx[si] = alt;
          const c2 = comboOf(nidx);
          if (c2 >= count) continue;
          const r2 = rows[c2];
          if (r2.short) continue;
          const changed = r.values[lamp.id] !== r2.values[lamp.id];
          const isCtl = controllers.has(s.id);
          const key = `${s.id}:${isCtl}`;
          if (reported.has(key)) continue;
          if (isCtl && !changed) {
            reported.add(key);
            const at = r.states.map((st, i) => `${deviceName(switches[i])}=${st}`).join('、');
            add(ctx, 'error', 'not-controlled', `${deviceName(s)}を切り替えても${deviceName(lamp)}が変わらない状態があります（${at}）。`, [lamp.id, s.id]);
          } else if (!isCtl && changed) {
            reported.add(key);
            add(ctx, 'error', 'wrong-controller', `${deviceName(lamp)}が、記号の違う${deviceName(s)}で点滅します。`, [lamp.id, s.id]);
          }
        }
      });
    }
  }

  const valid = rows.filter((r) => !r.short);
  if (valid.length === 0) return;
  for (const d of doc.devices) {
    const sim = simSpec(d);
    if (sim.type === 'outlet') {
      if (valid.some((r) => !r.values[d.id])) {
        const what = d.kind === 'bellTrans' ? 'ベル変圧器の一次側' : 'コンセント';
        add(ctx, 'error', 'outlet-dead', `${deviceName(d)}に電圧がかからない状態があります。${what}はスイッチを通さずに電源につなぎます。`, [d.id]);
      }
    } else if (sim.type === 'pilot') {
      const label = normLabel(d.label);
      const lit = valid.map((r) => r.values[d.id]);
      const behavior = lit.every(Boolean)
        ? '常時点灯'
        : lit.every((x) => !x)
          ? '点灯しない'
          : valid.every((r) => r.values[d.id] === lampLitAt(label, r))
            ? '同時点滅'
            : valid.every((r) => lampLitAt(label, r) !== undefined && r.values[d.id] === !lampLitAt(label, r))
              ? '異時点滅'
              : '不明な点灯';
      const want = d.plMode === 'always' ? '常時点灯' : d.plMode === 'same' ? '同時点滅' : d.plMode === 'opposite' ? '異時点滅' : undefined;
      if (want && want !== behavior) {
        add(ctx, 'error', 'pilot-mode', `${deviceName(d)}は点灯方式（プロパティ）が${want}ですが、${behavior}になっています。`, [d.id]);
      } else if (!want) {
        add(ctx, 'info', 'pilot-observed', `${deviceName(d)}は${behavior}になっています（点灯方式が未指定）。`, [d.id]);
      }
    } else if (sim.type === 'switch') {
      const si = switches.findIndex((s) => s.id === d.id);
      if (sim.indicator) {
        const bad = valid.some((r) => {
          const on = r.states[si] !== sim.states[0].name;
          const want = sim.indicator?.litWhen === 'on' ? on : !on;
          return r.values[`${d.id}#ind`] !== want;
        });
        if (bad) {
          const when = sim.indicator.litWhen === 'on' ? '入のとき' : '切のとき';
          add(ctx, 'warning', 'indicator', `${deviceName(d)}の表示灯が「${when}だけ点灯」になりません。`, [d.id]);
        }
      }
      if (sim.supply && valid.some((r) => !r.values[`${d.id}#supply`])) {
        add(
          ctx,
          'error',
          'supply',
          `${deviceName(d)}の ${sim.supply[0]}–${sim.supply[1]} に電源が来ていません（${sim.supply[0]} に非接地側、${sim.supply[1]} に接地側）。`,
          [d.id],
        );
      }
    }
  }
}
