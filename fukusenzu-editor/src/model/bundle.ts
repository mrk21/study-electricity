// 複線図のケーブル分け：どの電線を 1 本のケーブル（VVF1.6-2C など）に通すか。
// 電線の bundle に名前（「1」「2」…）を入れ、同じ名前の電線を 1 本のケーブルとみなす。図では、その電線を楕円で囲む。
// 楕円に書く種類・長さと楕円の位置は Doc.bundles（BundleNote）。回路チェックは check.ts の checkBundles。

import type { BundleNote, Doc, Wire, WireColor } from './types.ts';
import { COLOR_NAMES } from './types.ts';
import type { SectionCable } from './check.ts';
import { bundleCableOf, bundlesOf, colorDiff, isInsulatedSpec, sameFrameHint, sectionCables, sectionName, sectionOf } from './check.ts';

/** ケーブルの種類の候補（入力欄の候補） */
export const COMMON_CABLE_SPECS = [
  'VVF1.6-2C',
  'VVF1.6-3C',
  'VVF2.0-2C',
  'VVF2.0-3C',
  'EM-EEF2.0-2C',
  'EM-EEF1.6-2C',
  'VVR1.6-2C',
  'VVR2.0-2C',
  'IV1.6×3(E19)',
  'IV1.6×3(PF16)',
  'IV1.6',
  'E1.6',
];

/** まだ使っていない一番小さい番号（電線にも書き込みにもない名前） */
export function nextBundleName(doc: Doc): string {
  const used = new Set<string>([...(doc.wires.map((w) => w.bundle).filter(Boolean) as string[]), ...doc.bundles.map((n) => n.name)]);
  let k = 1;
  while (used.has(String(k))) k++;
  return String(k);
}

/** 電線を入れられるケーブル（同じ区間のケーブルだけ）。渡り線やボックスの中の電線は入れられないので空 */
export function bundleChoices(doc: Doc, w: Wire): string[] {
  const key = sectionOf(doc, w);
  if (!key) return [];
  const out: string[] = [];
  for (const [name, ws] of bundlesOf(doc.wires)) {
    if (ws.every((x) => x.id === w.id || sectionOf(doc, x) === key)) out.push(name);
  }
  return out;
}

export interface BundleInfo {
  name: string;
  wires: Wire[];
  /** 区間（両端の場所）。区間が 1 つに決まらないときは undefined */
  section?: string;
  /** ケーブルの種類：書き込んだ種類、なければ単線図のケーブルのうち心線数が合うもの */
  cable?: SectionCable;
  /** 書き込み（種類・長さ・楕円の位置） */
  note?: BundleNote;
}

export function bundleInfos(doc: Doc): BundleInfo[] {
  return [...bundlesOf(doc.wires)].map(([name, wires]) => {
    const keys = [...new Set(wires.map((w) => sectionOf(doc, w)))];
    const section = keys.length === 1 && keys[0] ? keys[0] : undefined;
    const note = doc.bundles.find((n) => n.name === name);
    return { name, wires, section, cable: bundleCableOf(doc, section, wires.length, note?.spec), note };
  });
}

/** 「ボックス A–スイッチボックス「S1」 VVF1.6-2C 150mm（黒・白）」のような 1 行の説明 */
export function bundleSummary(doc: Doc, b: BundleInfo): string {
  const where = b.section ? sectionName(doc, b.section) : '区間が 1 つに決まらない';
  const spec = b.cable ? ` ${b.cable.spec}` : '';
  const length = b.note?.length ? ` ${b.note.length}` : '';
  return `${where}${spec}${length}（${b.wires.map((w) => COLOR_NAMES[w.color]).join('・')}）`;
}

/** 楕円の横に書く文字の行（1 行目に種類、2 行目に長さ。書いていないものは行ごと省く） */
export function bundleLabel(note: BundleNote | undefined): string[] {
  return [note?.spec?.trim(), note?.length?.trim()].filter((x): x is string => !!x);
}

/** 線（電線 1 本）の横に書く文字の行（1 行目に種類（指定したときだけ。例：IV1.6）、2 行目に長さ。ないものは行ごと省く） */
export function wireLabel(w: Wire): string[] {
  return [w.kind ? `${w.kind}${w.size}` : undefined, w.length?.trim()].filter((x): x is string => !!x);
}

/** 電線のケーブルを変える。電線がなくなったケーブルの書き込みは消す */
export function setWireBundle(doc: Doc, wireId: string, name: string | undefined): Doc {
  const wires = doc.wires.map((w) => {
    if (w.id !== wireId) return w;
    const { bundle: _b, ...rest } = w;
    return name ? { ...rest, bundle: name } : rest;
  });
  return pruneNotes({ ...doc, wires });
}

/** 書き込みを変える。空の項目は消し、何も残らなければ書き込みごと消す */
export function setBundleNote(doc: Doc, name: string, patch: Partial<Omit<BundleNote, 'name'>>): Doc {
  return { ...doc, bundles: updateNotes(doc.bundles, name, patch) };
}

/** 書き込みの並び（ケーブルの楕円か管の円柱）の 1 つを変える。空の項目は消し、何も残らなければ書き込みごと消す */
export function updateNotes(notes: BundleNote[], name: string, patch: Partial<Omit<BundleNote, 'name'>>): BundleNote[] {
  const cur = notes.find((n) => n.name === name) ?? { name };
  const next: BundleNote = { ...cur, ...patch };
  for (const k of ['spec', 'length'] as const) if (!next[k]?.trim()) delete next[k];
  for (const k of ['at', 'label'] as const) if (!next[k]) delete next[k];
  const keep = Object.keys(next).length > 1;
  const others = notes.filter((n) => n.name !== name);
  return keep ? [...others, next] : others;
}

export interface CutResult {
  doc: Doc;
  /** できた（または楕円を動かした）ケーブルの名前。できなかったら undefined */
  name?: string;
  /** 知らせること（できなかったわけ、入れなかった電線など） */
  message?: string;
}

/**
 * 電線を横切って引いた線で、ケーブルを作る（手で楕円を書くのと同じ）。hits：横切った電線と、横切った点。
 * 渡り線とボックスの中の電線は入れない。別の区間の電線をまたいだら作らない。
 * 横切った電線がちょうど 1 本のケーブルの電線全部なら、新しく作らずに、そのケーブルの楕円を横切った所へ動かす
 */
export function cutBundle(doc: Doc, hits: { id: string; p: { x: number; y: number } }[]): CutResult {
  const crossed = hits.map((h) => doc.wires.find((w) => w.id === h.id)).filter((w): w is Wire => !!w);
  // 種類（IV など）を指定した電線は、ケーブルの心線ではないので入れない
  const typed = crossed.filter((w) => w.kind);
  const wires = crossed.filter((w) => !w.kind);
  const through = wires.filter((w) => sectionOf(doc, w));
  const skipped = wires.length - through.length;
  const skipNote =
    (skipped > 0 ? `渡り線・ボックスの中の電線 ${skipped} 本は入れていません。` : '') +
    (typed.length > 0 ? `種類（${[...new Set(typed.map((w) => w.kind))].join('、')}）を指定した電線 ${typed.length} 本は、ケーブルの心線ではないので入れていません。` : '');
  if (through.length === 0) {
    if (typed.length > 0 && wires.length === 0) return { doc, message: skipNote };
    return { doc, message: wires.length > 0 ? '横切ったのは渡り線かボックスの中の電線だけです。ケーブルに入れるのは、2 か所の間を通る電線です。' : '電線を横切っていません。ケーブルにする電線を横切るようにドラッグします。' };
  }
  const keys = [...new Set(through.map((w) => sectionOf(doc, w) as string))];
  if (keys.length > 1) {
    return { doc, message: `別の区間の電線をまたいでいます（${keys.map((k) => sectionName(doc, k)).join('、')}）。1 本のケーブルは 2 か所の間だけを通ります。${sameFrameHint(doc, keys)}` };
  }
  const pts = hits.filter((h) => through.some((w) => w.id === h.id)).map((h) => h.p);
  const at = { x: Math.round(pts.reduce((s, p) => s + p.x, 0) / pts.length), y: Math.round(pts.reduce((s, p) => s + p.y, 0) / pts.length) };
  const ids = new Set(through.map((w) => w.id));
  const old = through[0].bundle;
  if (old && through.every((w) => w.bundle === old) && doc.wires.filter((w) => w.bundle === old).length === through.length) {
    return { doc: setBundleNote(doc, old, { at }), name: old, message: `ケーブル ${old} の楕円を動かしました。${skipNote}` };
  }
  const name = nextBundleName(doc);
  const moved = pruneNotes({ ...doc, wires: doc.wires.map((w) => (ids.has(w.id) ? { ...w, bundle: name } : w)) });
  return { doc: setBundleNote(moved, name, { at }), name, message: skipNote || undefined };
}

/** ケーブル分けを解く（電線はそのまま、楕円と書き込みを消す） */
export function ungroupBundle(doc: Doc, name: string): Doc {
  return {
    ...doc,
    wires: doc.wires.map((w) => {
      if (w.bundle !== name) return w;
      const { bundle: _b, ...rest } = w;
      return rest;
    }),
    bundles: doc.bundles.filter((n) => n.name !== name),
  };
}

/** 電線のないケーブルの書き込みを消す */
export function pruneNotes(doc: Doc): Doc {
  const used = new Set(doc.wires.map((w) => w.bundle).filter(Boolean));
  const bundles = doc.bundles.filter((n) => used.has(n.name));
  return bundles.length === doc.bundles.length ? doc : { ...doc, bundles };
}

export interface AutoBundleResult {
  doc: Doc;
  /** 新しく作ったケーブルの数 */
  made: number;
  /** 分けられなかった区間と、そのわけ */
  skipped: string[];
}

/**
 * まだケーブルに入れていない電線を、区間ごとに単線図のケーブルへ割り当てる。分けてある電線はそのまま。
 * 種類（IV など）を指定した電線と、ケーブルに入れずに管に入れた電線は、1 本ずつの絶縁電線なので分けない。
 * そのぶんの単線図のケーブル（IV1.6×3(E19) など、管に通すもの）も数えない。
 * 1 本のケーブルの色（2 心なら黒・白、3 心なら黒・白・赤）がそろうように、同じ色の電線から順に入れる。
 * 区間のケーブルが 2 本以上あるとき（スイッチボックスへの VVF1.6-2C×2 など）は、色の合う組のうち、
 * 図で並んで走っている電線どうしを組にする（gap：2 本の電線の離れ具合。なければ電線の順に組む）。どの組も 1 つの例にすぎない。
 * 単線図のケーブルがない区間は、電線が 2〜3 本なら 1 本のケーブルにまとめる。1 本だけ（同じ取付枠にし忘れた渡り線のことが多い）と
 * 4 本以上は分けない。
 */
export function autoBundle(doc: Doc, gap?: (a: Wire, b: Wire) => number): AutoBundleResult {
  const free = new Map<string, Wire[]>();
  // 管に直接入れた絶縁電線がある区間（単線図の管のケーブルは、その電線のぶん）
  const piped = new Set<string>();
  for (const w of doc.wires) {
    if (w.bundle) continue;
    if (w.kind || w.conduit) {
      const key = sectionOf(doc, w);
      if (key) piped.add(key);
      continue;
    }
    const key = sectionOf(doc, w);
    if (!key) continue;
    free.set(key, [...(free.get(key) ?? []), w]);
  }
  const used = new Set<string>([...(doc.wires.map((w) => w.bundle).filter(Boolean) as string[]), ...doc.bundles.map((n) => n.name)]);
  const fresh = (): string => {
    let k = 1;
    while (used.has(String(k))) k++;
    used.add(String(k));
    return String(k);
  };
  const assign = new Map<string, string>();
  const skipped: string[] = [];
  let made = 0;
  const existing = bundleInfos(doc);

  for (const [key, ws] of free) {
    const where = sectionName(doc, key);
    // 管に絶縁電線を直接通すもの（IV1.6×3(E19) など）は、管に入れた電線のぶんなので外す
    const all = sectionCables(doc, key).filter((c) => !(piped.has(key) && isInsulatedSpec(c.spec)));
    // 分けてあるケーブルの分を、単線図のケーブルから外す
    const rest = [...all];
    for (const b of existing) {
      if (b.section !== key) continue;
      const i = rest.findIndex((c) => c.cores === b.wires.length);
      if (i >= 0) rest.splice(i, 1);
    }
    if (all.length === 0) {
      if (existing.some((b) => b.section === key)) {
        skipped.push(`${where}：単線図のケーブルがないので、分けてあるケーブルに足せるかが決まりません`);
      } else if (ws.length === 1) {
        // スイッチとパイロットランプの間の渡り線を、同じ取付枠にしていないことが多い
        skipped.push(`${where}：電線が 1 本だけです。同じ取付枠の器具なら、プロパティの「スイッチボックス」の名前をそろえると渡り線になります`);
      } else if (ws.length <= 3) {
        const name = fresh();
        for (const w of ws) assign.set(w.id, name);
        made++;
      } else {
        skipped.push(`${where}：単線図のケーブルがなく、電線が ${ws.length} 本あるので、組が決まりません（「単線図のケーブル」の表に入れると分けられます）`);
      }
      continue;
    }
    const cores = rest.reduce((s, c) => s + c.cores, 0);
    if (rest.length === 0 || cores !== ws.length) {
      skipped.push(`${where}：まだ分けていない電線が ${ws.length} 本ですが、残りのケーブルの心線は ${cores} 本です`);
      continue;
    }
    // 心線の多いケーブルから。色の合う電線を先に入れ、余った席に残りの電線を入れる
    const cables = [...rest].sort((a, b) => b.cores - a.cores);
    const near = gap && cables.length > 1 ? closestSplit(ws, cables, gap) : undefined;
    if (near) {
      for (const g of near) {
        const name = fresh();
        for (const w of g) assign.set(w.id, name);
        made++;
      }
      continue;
    }
    const left = [...ws];
    const slots: { cable: number; color?: WireColor }[] = [];
    const groups: Wire[][] = cables.map(() => []);
    cables.forEach((c, ci) => {
      const colors = c.colors.length > 0 ? c.colors : Array<WireColor | undefined>(c.cores).fill(undefined);
      for (const color of colors) {
        const i = color ? left.findIndex((w) => w.color === color) : -1;
        if (i >= 0) groups[ci].push(left.splice(i, 1)[0]);
        else slots.push({ cable: ci, color });
      }
    });
    for (const s of slots) groups[s.cable].push(left.shift() as Wire);
    for (const g of groups) {
      const name = fresh();
      for (const w of g) assign.set(w.id, name);
      made++;
    }
  }
  if (assign.size === 0) return { doc, made, skipped };
  return {
    doc: { ...doc, wires: doc.wires.map((w) => (assign.has(w.id) ? { ...w, bundle: assign.get(w.id) } : w)) },
    made,
    skipped,
  };
}

/** 配列から k 個を選ぶ組み合わせ（並びの順） */
function combinations<T>(list: T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  list.forEach((x, i) => {
    for (const rest of combinations(list.slice(i + 1), k - 1)) out.push([x, ...rest]);
  });
  return out;
}

/**
 * 電線をケーブルに分ける組のうち、どのケーブルも色がそろい（色問わずの電線はどの色にもなる）、
 * 同じケーブルの電線どうしの離れ具合の合計がいちばん小さいもの。色のそろう組がなければ undefined
 */
function closestSplit(ws: Wire[], cables: SectionCable[], gap: (a: Wire, b: Wire) => number): Wire[][] | undefined {
  const memo = new Map<string, number>();
  const g = (a: Wire, b: Wire) => {
    const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    let v = memo.get(k);
    if (v === undefined) {
      v = gap(a, b);
      memo.set(k, v);
    }
    return v;
  };
  const cost = (group: Wire[]) => {
    let c = 0;
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) c += g(group[i], group[j]);
    return c;
  };
  let best: Wire[][] | undefined;
  let bestCost = Infinity;
  let tried = 0;
  const walk = (i: number, left: Wire[], acc: Wire[][], sum: number) => {
    if (tried > 20000 || sum >= bestCost) return;
    if (i === cables.length) {
      tried++;
      best = acc;
      bestCost = sum;
      return;
    }
    for (const group of combinations(left, cables[i].cores)) {
      if (cables[i].colors.length > 0 && colorDiff(cables[i].colors, group).extra.length > 0) continue;
      walk(i + 1, left.filter((w) => !group.includes(w)), [...acc, group], sum + cost(group));
    }
  };
  walk(0, ws, [], 0);
  return best;
}

/** ケーブル分けを全部消す（楕円と書き込みも） */
export function clearBundles(doc: Doc): Doc {
  return { ...doc, wires: doc.wires.map(({ bundle: _b, ...w }) => w), bundles: [] };
}
