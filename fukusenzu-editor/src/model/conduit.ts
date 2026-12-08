// 複線図の管（金属管、PF 管など）：どの電線を 1 本の管に通すか。
// 電線の conduit に名前（「1」「2」…）を入れ、同じ名前の電線を 1 本の管とみなす。図では、その電線を円柱で囲む
// （公式解答の複線図、ほーざん・shikakuya の解説と同じ描き方）。
// 管には、1 本ずつの絶縁電線（IV など）と、ケーブル（丸ごと）を入れられる。電技解釈では、絶縁電線を直接通すのは
// 管の工事（第 158〜160 条）、ケーブルを通すのはケーブル工事（第 164 条）で、管はケーブルを守る防護装置の扱い。
// 円柱に書く種類・長さと円柱の位置は Doc.conduits（形はケーブルの BundleNote と同じ）。回路チェックは check.ts の checkConduits。

import type { BundleNote, Doc, Wire } from './types.ts';
import { COLOR_NAMES } from './types.ts';
import { bundlesOf, conduitsOf, pipePart, sameFrameHint, sectionName, sectionOf } from './check.ts';

export { pipePart };
import type { CutResult } from './bundle.ts';
import { updateNotes } from './bundle.ts';

/**
 * 管の種類の候補（プロパティのボタン）。表記は試験の配線図の形（E19 はねじなし電線管、(16) は厚鋼電線管、
 * PF16 は PF 管、VE28 は硬質ポリ塩化ビニル電線管、F2 17 は 2 種金属製可とう電線管、FEP は地中の波付硬質合成樹脂管）
 */
export const CONDUIT_PRESETS: { group: string; specs: string[] }[] = [
  { group: '金属管', specs: ['E19', 'E25', 'E31', '(16)'] },
  { group: '合成樹脂管', specs: ['PF16', 'PF22', 'VE28'] },
  { group: '可とう・地中', specs: ['F2 17', 'FEP'] },
];
export const COMMON_CONDUIT_SPECS = CONDUIT_PRESETS.flatMap((g) => g.specs);

/** 種類の管の部分だけを替える（「IV1.6×3(E19)」のように中身ごと書いてあれば、中身は残す） */
export function replacePipe(spec: string | undefined, pipe: string): string {
  const inside = spec ? contentsPart(spec) : undefined;
  return inside ? `${inside}(${pipe})` : pipe;
}

/** 種類の書き方をそろえる（空白、全角・半角、大文字・小文字の違いを無視） */
const norm = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toUpperCase();

/** 種類のうち中身の部分（「IV1.6×3(E19)」の IV1.6×3）。管だけ書いたときは undefined */
export function contentsPart(spec: string): string | undefined {
  const m = spec.trim().match(/^(.+?)\s*[(（][^)）]+[)）]\s*$/);
  return m ? m[1].trim() : undefined;
}

/** 管の表記の読み方。分からない表記は undefined（読み方は ../../電工二種配管.md の「図の表記の読み方」） */
export function conduitKindName(spec: string): string | undefined {
  const p = norm(pipePart(spec));
  if (/^HIVE/.test(p)) return '耐衝撃性硬質ポリ塩化ビニル電線管（合成樹脂管）';
  if (/^VE/.test(p)) return '硬質ポリ塩化ビニル電線管（合成樹脂管）';
  if (/^PF/.test(p)) return '合成樹脂製可とう電線管（PF 管）';
  if (/^CD/.test(p)) return '合成樹脂製可とう電線管（CD 管）';
  if (/^FEP/.test(p)) return '波付硬質合成樹脂管（地中）';
  if (/^F2/.test(p)) return '2 種金属製可とう電線管';
  if (/^E\d/.test(p)) return 'ねじなし電線管（金属管）。数字は外径';
  if (/^\d+$/.test(p)) return '鋼製の金属管（数字だけの (16) は厚鋼電線管）';
  return undefined;
}

/** まだ使っていない一番小さい番号（電線にも書き込みにもない名前） */
export function nextConduitName(doc: Doc): string {
  const used = new Set<string>([...(doc.wires.map((w) => w.conduit).filter(Boolean) as string[]), ...doc.conduits.map((n) => n.name)]);
  let k = 1;
  while (used.has(String(k))) k++;
  return String(k);
}

/** 電線と一緒に管に入れる電線：ケーブルの心線なら、そのケーブルの電線全部（ケーブルは丸ごと通す） */
export function withCableMates(doc: Doc, w: Wire): Wire[] {
  return w.bundle ? doc.wires.filter((x) => x.bundle === w.bundle) : [w];
}

/** 電線を入れられる管（同じ区間の管だけ）。渡り線やボックスの中の電線は入れられないので空 */
export function conduitChoices(doc: Doc, w: Wire): string[] {
  const key = sectionOf(doc, w);
  if (!key) return [];
  const mine = new Set(withCableMates(doc, w).map((x) => x.id));
  const out: string[] = [];
  for (const [name, ws] of conduitsOf(doc.wires)) {
    if (ws.every((x) => mine.has(x.id) || sectionOf(doc, x) === key)) out.push(name);
  }
  return out;
}

export interface ConduitInfo {
  name: string;
  wires: Wire[];
  /** 区間（両端の場所）。区間が 1 つに決まらないときは undefined */
  section?: string;
  /** 書き込み（種類・長さ・円柱の位置） */
  note?: BundleNote;
  /** 管に入っているケーブル（電線の bundle の名前） */
  cables: string[];
  /** ケーブルに入れずに管に入れた電線（1 本ずつの絶縁電線） */
  loose: Wire[];
}

export function conduitInfos(doc: Doc): ConduitInfo[] {
  return [...conduitsOf(doc.wires)].map(([name, wires]) => {
    const keys = [...new Set(wires.map((w) => sectionOf(doc, w)))];
    const section = keys.length === 1 && keys[0] ? keys[0] : undefined;
    return {
      name,
      wires,
      section,
      note: doc.conduits.find((n) => n.name === name),
      cables: [...bundlesOf(wires).keys()],
      loose: wires.filter((w) => !w.bundle),
    };
  });
}

/**
 * 1 本ずつの絶縁電線の書き方：種類と太さごとに「IV1.6×3」。種類を指定していない電線は fallback（ふつうは IV）として数える。
 * 電線がなければ空
 */
export function insulatedLabel(wires: Wire[], fallback = 'IV'): string {
  const groups = new Map<string, number>();
  for (const w of wires) {
    const k = `${w.kind ?? fallback}${w.size}`;
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  return [...groups.entries()].map(([k, n]) => (n > 1 ? `${k}×${n}` : k)).join('、');
}

/** 「ボックス A–取付枠 E19 120mm（IV1.6×3：黒・白・赤）」のような 1 行の説明 */
export function conduitSummary(doc: Doc, c: ConduitInfo): string {
  const where = c.section ? sectionName(doc, c.section) : '区間が 1 つに決まらない';
  const spec = c.note?.spec ? ` ${c.note.spec}` : '';
  const length = c.note?.length ? ` ${c.note.length}` : '';
  const inside = [
    ...c.cables.map((b) => `ケーブル ${b}`),
    ...(c.loose.length > 0 ? [`${insulatedLabel(c.loose)}：${c.loose.map((w) => COLOR_NAMES[w.color]).join('・')}`] : []),
  ];
  return `${where}${spec}${length}（${inside.join('、')}）`;
}

/** 書き込みを変える。空の項目は消し、何も残らなければ書き込みごと消す */
export function setConduitNote(doc: Doc, name: string, patch: Partial<Omit<BundleNote, 'name'>>): Doc {
  return { ...doc, conduits: updateNotes(doc.conduits, name, patch) };
}

/** 電線のない管の書き込みを消す */
export function pruneConduitNotes(doc: Doc): Doc {
  const used = new Set(doc.wires.map((w) => w.conduit).filter(Boolean));
  const conduits = doc.conduits.filter((n) => used.has(n.name));
  return conduits.length === doc.conduits.length ? doc : { ...doc, conduits };
}

/** 電線を管に入れる（name が undefined なら管から出す）。ケーブルの心線なら、そのケーブルの電線全部を一緒に動かす */
export function setWireConduit(doc: Doc, wireId: string, name: string | undefined): Doc {
  const w = doc.wires.find((x) => x.id === wireId);
  if (!w) return doc;
  const ids = new Set(withCableMates(doc, w).map((x) => x.id));
  const wires = doc.wires.map((x) => {
    if (!ids.has(x.id)) return x;
    const { conduit: _c, ...rest } = x;
    return name ? { ...rest, conduit: name } : rest;
  });
  return pruneConduitNotes({ ...doc, wires });
}

/**
 * 電線を横切って引いた線で、管を作る（手で円柱を描くのと同じ）。hits：横切った電線と、横切った点。
 * 横切った電線がケーブルの心線なら、そのケーブルの電線全部を入れる（ケーブルは丸ごと管に通す）。
 * 渡り線とボックスの中の電線は入れない。別の区間の電線をまたいだら作らない。
 * 入れる電線がちょうど 1 本の管の電線全部なら、新しく作らずに、その管の円柱を横切った所へ動かす
 */
export function cutConduit(doc: Doc, hits: { id: string; p: { x: number; y: number } }[]): CutResult {
  const wires = hits.map((h) => doc.wires.find((w) => w.id === h.id)).filter((w): w is Wire => !!w);
  const through = wires.filter((w) => sectionOf(doc, w));
  const skipped = wires.length - through.length;
  const notes: string[] = [];
  if (skipped > 0) notes.push(`渡り線・ボックスの中の電線 ${skipped} 本は入れていません。`);
  if (through.length === 0) {
    return { doc, message: wires.length > 0 ? '横切ったのは渡り線かボックスの中の電線だけです。管に入れるのは、2 か所の間を通る電線です。' : '電線を横切っていません。管に通す電線を横切るようにドラッグします。' };
  }
  // ケーブルは丸ごと
  const ids = new Set<string>();
  for (const w of through) for (const x of withCableMates(doc, w)) ids.add(x.id);
  const added = ids.size - new Set(through.map((w) => w.id)).size;
  if (added > 0) notes.push(`ケーブルは丸ごと管に通すので、横切っていない心線 ${added} 本も入れました。`);
  const all = doc.wires.filter((w) => ids.has(w.id));
  const keys = [...new Set(all.map((w) => sectionOf(doc, w) ?? '?'))];
  if (keys.length > 1) {
    return {
      doc,
      message: `別の区間の電線をまたいでいます（${keys.map((k) => (k === '?' ? '渡り線など' : sectionName(doc, k))).join('、')}）。1 本の管は 2 か所の間だけを通ります。${sameFrameHint(doc, keys.filter((k) => k !== '?'))}`,
    };
  }
  const pts = hits.filter((h) => through.some((w) => w.id === h.id)).map((h) => h.p);
  const at = { x: Math.round(pts.reduce((s, p) => s + p.x, 0) / pts.length), y: Math.round(pts.reduce((s, p) => s + p.y, 0) / pts.length) };
  const old = all[0].conduit;
  if (old && all.every((w) => w.conduit === old) && doc.wires.filter((w) => w.conduit === old).length === all.length) {
    return { doc: setConduitNote(doc, old, { at }), name: old, message: [`管 ${old} の円柱を動かしました。`, ...notes].join('') };
  }
  const name = nextConduitName(doc);
  const moved = pruneConduitNotes({ ...doc, wires: doc.wires.map((w) => (ids.has(w.id) ? { ...w, conduit: name } : w)) });
  return { doc: setConduitNote(moved, name, { at }), name, message: notes.join('') || undefined };
}

/** 管をなくす（電線はそのまま、円柱と書き込みを消す） */
export function ungroupConduit(doc: Doc, name: string): Doc {
  return {
    ...doc,
    wires: doc.wires.map((w) => {
      if (w.conduit !== name) return w;
      const { conduit: _c, ...rest } = w;
      return rest;
    }),
    conduits: doc.conduits.filter((n) => n.name !== name),
  };
}
