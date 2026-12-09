// 単線図：複線図の電線と、ボックス・器具の場所から作る（見るだけ。描くのは editor/SingleLineView.tsx）。
// 場所（ボックス、器具、同じスイッチボックスの器具のまとまり）が単線図の記号、場所の組（区間）が単線図の線になる。
// 線に書くケーブルの種類と長さは、複線図に書いてあるもの（ケーブルの楕円の種類・長さ）を先に使い、
// なければ「単線図のケーブル」の表、それもなければ電線の本数と太さから推定する。
// 管（円柱）に入れた電線は「IV1.6×3(E19)」「VVF1.6-2C(PF16)」のように、中身のあとに括弧で管を書く。
// 線の長さは中のケーブルと電線の長さで、円柱に書いた管の長さ（材料の管の長さ）は使わない。
// 管の種類は円柱に書いたもの、なければ表の括弧の中。中身の絶縁電線の種類は、電線に指定した種類（IV）、
// 円柱に「IV1.6×3(E19)」と中身ごと書いたもの、表の順に使い、どれもなければ IV と推定する。

import type { Box, Device, Doc, Wire, WireSize } from './types.ts';
import type { SectionCable } from './check.ts';
import { bundlesOf, conduitsOf, hasPipe, isInsulatedSpec, normalizePlace, normSpec, pipePart, sectionCables, sectionName, sectionOf } from './check.ts';
import { contentsPart, insulatedLabel } from './conduit.ts';
import { terminalBlocks } from './terminalBlock.ts';

export interface SLPlace {
  /** check.ts の placeOf と同じ名前（ボックスの id、器具の id、"g:スイッチボックス名"、"tb:区画を並べた端子台"、"j:接続点の id"） */
  key: string;
  x: number;
  y: number;
  /** この場所の器具（スイッチボックスと端子台なら上から順） */
  devices: Device[];
  box?: Box;
}

/** 種類をどこから取ったか：note＝楕円に書いた種類、table＝単線図のケーブルの表、guess＝電線の本数と太さからの推定 */
export type SpecSource = 'note' | 'table' | 'guess';

export interface SLCable {
  spec: string;
  source: SpecSource;
  /** 楕円に書いた長さ */
  length?: string;
  /** このケーブルの電線（表から取った分で、どの電線か決まらないときは空） */
  wires: Wire[];
  /** ケーブル分けの名前 */
  bundle?: string;
  /** 管の名前（管に入れた電線をまとめたもの。spec は「中身(管)」） */
  conduit?: string;
}

export interface SLRun {
  /** 区間（両端の場所の名前を並べたもの） */
  key: string;
  a: string;
  b: string;
  cables: SLCable[];
  wires: Wire[];
  /** 単線図の表と合わないところ */
  problem?: string;
  /** 単線図の表にあるのに、複線図に電線がない区間 */
  missing?: boolean;
}

export interface SingleLine {
  places: SLPlace[];
  runs: SLRun[];
}

/** 電線の本数と太さからの推定：1 本の緑は接地線（E1.6 など）、ほかは VVF の心線数 */
export function guessSpec(wires: Wire[]): string {
  const count = new Map<WireSize, number>();
  for (const w of wires) count.set(w.size, (count.get(w.size) ?? 0) + 1);
  const size = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '1.6';
  if (wires.length === 1) return wires[0].color === 'green' ? `E${size}` : `IV${size}`;
  return `VVF${size}-${wires.length}C`;
}

function places(doc: Doc): Map<string, SLPlace> {
  const out = new Map<string, SLPlace>();
  for (const b of doc.boxes) out.set(b.id, { key: b.id, x: b.x, y: b.y, devices: [], box: b });
  // スイッチボックスの器具（"g:名前"）と、区画を並べた端子台の器具（"tb:…"）は 1 か所にまとめる
  const blocks = terminalBlocks(doc.devices);
  const groups = new Map<string, Device[]>();
  for (const d of doc.devices) {
    const key = d.group ? `g:${d.group}` : blocks.get(d.id);
    if (key) groups.set(key, [...(groups.get(key) ?? []), d]);
    else out.set(d.id, { key: d.id, x: d.x, y: d.y, devices: [d] });
  }
  for (const [key, ds] of groups) {
    const sorted = [...ds].sort((a, b) => a.y - b.y || a.x - b.x);
    const x = ds.reduce((s, d) => s + d.x, 0) / ds.length;
    const y = ds.reduce((s, d) => s + d.y, 0) / ds.length;
    out.set(key, { key, x, y, devices: sorted });
  }
  // ボックスの外の接続点（ふつうはない）
  for (const j of doc.joints) if (!j.box) out.set(`j:${j.id}`, { key: `j:${j.id}`, x: j.x, y: j.y, devices: [] });
  return out;
}

/** 電線に書いた長さ（同じものは 1 つに）。書いていなければ undefined */
function wireLengths(ws: Wire[]): string | undefined {
  return [...new Set(ws.map((w) => w.length?.trim()).filter((x): x is string => !!x))].join('、') || undefined;
}

export function buildSingleLine(doc: Doc): SingleLine {
  const placeMap = places(doc);
  const bySection = new Map<string, Wire[]>();
  for (const w of doc.wires) {
    const key = sectionOf(doc, w);
    if (!key) continue;
    const [a, b] = key.split('|');
    if (!placeMap.has(a) || !placeMap.has(b)) continue;
    bySection.set(key, [...(bySection.get(key) ?? []), w]);
  }
  const hasTable = doc.cables.length > 0;
  const runs: SLRun[] = [];

  for (const [key, wires] of bySection) {
    const [a, b] = key.split('|');
    const table = sectionCables(doc, key);
    const left = [...table];
    const takeTable = (ok: (c: SectionCable) => boolean) => {
      const i = left.findIndex(ok);
      return i >= 0 ? left.splice(i, 1)[0] : undefined;
    };
    const cables: SLCable[] = [];
    const problems: string[] = [];
    const used = new Set<string>();
    const usedBundles = new Set<string>();

    // ケーブル 1 本の種類：楕円に書いたもの、表、推定の順。inPipe：管の中のケーブル（表の種類の括弧の管は、管のほうに書く）
    const cableOf = (name: string, ws: Wire[], inPipe: boolean): { cable: SLCable; pipe?: string } => {
      const note = doc.bundles.find((n) => n.name === name);
      const written = note?.spec?.trim();
      const fromTable = takeTable((c) => c.cores === ws.length);
      const pipe = inPipe && fromTable && hasPipe(fromTable.spec) ? pipePart(fromTable.spec) : undefined;
      // 長さは楕円に書いたもの、なければ心線に書いたもの
      const base = { length: note?.length?.trim() || wireLengths(ws), wires: ws, bundle: name };
      if (written) {
        const known = table.some((c) => normSpec(c.spec) === normSpec(written) || (inPipe && normSpec(contentsPart(c.spec) ?? '') === normSpec(written)));
        if (hasTable && !known) problems.push(`ケーブル ${name} に書いた種類 ${written} は、単線図の表のこの区間にありません`);
        return { cable: { spec: written, source: 'note', ...base }, pipe };
      }
      if (fromTable) return { cable: { spec: pipe ? (contentsPart(fromTable.spec) ?? fromTable.spec) : fromTable.spec, source: 'table', ...base }, pipe };
      return { cable: { spec: guessSpec(ws), source: 'guess', ...base } };
    };

    // 管（電線が全部この区間にある管だけ）。中にあるケーブルと絶縁電線をまとめて「中身(管)」と書く
    for (const [name, ws] of conduitsOf(wires)) {
      if (doc.wires.some((w) => w.conduit === name && sectionOf(doc, w) !== key)) continue;
      const note = doc.conduits.find((n) => n.name === name);
      const written = note?.spec?.trim();
      const parts: { text: string; source: SpecSource }[] = [];
      // 線の長さ：中のケーブルと電線の長さ。円柱に書いた長さは管そのものの長さなので使わない
      const lengths: string[] = [];
      let pipeFromTable: string | undefined;
      // 丸ごと入っているケーブル
      const inner = [...bundlesOf(ws)].filter(([bn, bws]) => doc.wires.filter((w) => w.bundle === bn).length === bws.length);
      for (const [bn, bws] of inner) {
        const { cable, pipe } = cableOf(bn, bws, true);
        parts.push({ text: cable.spec, source: cable.source });
        if (cable.length) lengths.push(cable.length);
        pipeFromTable ??= pipe;
        usedBundles.add(bn);
      }
      const innerIds = new Set(inner.flatMap(([, bws]) => bws.map((w) => w.id)));
      const loose = ws.filter((w) => !innerIds.has(w.id));
      if (loose.length > 0) {
        const t = takeTable((c) => hasPipe(c.spec) && isInsulatedSpec(c.spec) && c.cores === loose.length);
        if (t) pipeFromTable ??= pipePart(t.spec);
        const writtenContents = written ? contentsPart(written) : undefined;
        if (writtenContents) parts.push({ text: writtenContents, source: 'note' });
        else if (loose.every((w) => w.kind)) parts.push({ text: insulatedLabel(loose), source: 'note' });
        else if (t) parts.push({ text: contentsPart(t.spec) ?? insulatedLabel(loose), source: 'table' });
        else parts.push({ text: insulatedLabel(loose), source: 'guess' });
      }
      const pipe: { text: string; source: SpecSource } = written
        ? { text: pipePart(written), source: 'note' }
        : pipeFromTable
          ? { text: pipeFromTable, source: 'table' }
          : { text: '管', source: 'guess' };
      if (written && hasTable && !table.some((c) => hasPipe(c.spec) && normSpec(pipePart(c.spec)) === normSpec(pipePart(written)))) {
        problems.push(`管 ${name} に書いた種類 ${written} は、単線図の表のこの区間にありません`);
      }
      const sources = [...parts.map((p) => p.source), pipe.source];
      const source: SpecSource = sources.includes('guess') ? 'guess' : sources.includes('table') ? 'table' : 'note';
      const looseLength = wireLengths(loose);
      if (looseLength) lengths.push(looseLength);
      const length = [...new Set(lengths)].join('、') || undefined;
      cables.push({ spec: `${parts.map((p) => p.text).join('、')}(${pipe.text})`, source, length, wires: ws, conduit: name });
      for (const w of ws) used.add(w.id);
    }

    // ケーブル分けしたもの（電線が全部この区間にあるケーブルだけ）
    for (const [name, ws] of bundlesOf(wires)) {
      if (usedBundles.has(name) || ws.some((w) => used.has(w.id))) continue;
      if (doc.wires.some((w) => w.bundle === name && sectionOf(doc, w) !== key)) continue;
      for (const w of ws) used.add(w.id);
      cables.push(cableOf(name, ws, false).cable);
    }
    // ケーブル分けしていない電線。種類（IV など）を指定したものは、1 本ずつの絶縁電線として書く
    const rest = wires.filter((w) => !used.has(w.id));
    const typed = rest.filter((w) => w.kind);
    if (typed.length > 0) {
      takeTable((c) => isInsulatedSpec(c.spec) && !hasPipe(c.spec) && c.cores === typed.length);
      cables.push({ spec: insulatedLabel(typed), source: 'note', length: wireLengths(typed), wires: typed });
    }
    const free = rest.filter((w) => !w.kind);
    if (free.length > 0) {
      const cores = left.reduce((s, c) => s + c.cores, 0);
      const length = wireLengths(free);
      if (left.length > 0 && cores === free.length) {
        for (const c of left) cables.push({ spec: c.spec, source: 'table', length, wires: left.length === 1 ? free : [] });
        left.length = 0;
      } else if (table.length === 0 && free.length <= 3) {
        cables.push({ spec: guessSpec(free), source: 'guess', length, wires: free });
      } else if (table.length === 0) {
        cables.push({ spec: `電線 ${free.length} 本`, source: 'guess', length, wires: free });
      } else {
        for (const c of left) cables.push({ spec: c.spec, source: 'table', length, wires: [] });
        left.length = 0;
      }
    }
    if (hasTable && table.length === 0) problems.push('単線図の表にない区間です');
    const tableCores = table.reduce((s, c) => s + c.cores, 0);
    if (table.length > 0 && tableCores !== wires.length) problems.push(`電線が ${wires.length} 本ですが、単線図の表では ${tableCores} 本です`);
    runs.push({ key, a, b, cables, wires, ...(problems.length > 0 ? { problem: `${sectionName(doc, key)}：${problems.join('。')}` } : {}) });
  }

  // 単線図の表にあるのに、複線図に電線がない区間
  const done = new Set(runs.map((r) => r.key));
  for (const c of doc.cables) {
    const key = [normalizePlace(doc, c.a), normalizePlace(doc, c.b)].sort().join('|');
    if (done.has(key)) continue;
    const [a, b] = key.split('|');
    if (!placeMap.has(a) || !placeMap.has(b)) continue;
    done.add(key);
    runs.push({
      key,
      a,
      b,
      cables: sectionCables(doc, key).map((x) => ({ spec: x.spec, source: 'table' as const, wires: [] })),
      wires: [],
      missing: true,
      problem: `${sectionName(doc, key)}：単線図の表にありますが、複線図に電線がありません`,
    });
  }
  return { places: [...placeMap.values()], runs };
}

export interface LabelPart {
  text: string;
  /** 電線の本数と太さからの推定（表にも楕円にも書いていない） */
  guessed: boolean;
}

/** 線に書く文字：種類（同じ種類が 2 本以上なら「×2」）と、楕円に書いた長さ */
export function runLabel(run: SLRun): { spec: LabelPart[]; length: string } {
  const groups: { spec: string; n: number; guessed: boolean }[] = [];
  for (const c of run.cables) {
    const g = groups.find((x) => normSpec(x.spec) === normSpec(c.spec));
    if (g) {
      g.n++;
      g.guessed = g.guessed && c.source === 'guess';
    } else groups.push({ spec: c.spec, n: 1, guessed: c.source === 'guess' });
  }
  const lengths = [...new Set(run.cables.map((c) => c.length?.trim()).filter((x): x is string => !!x))];
  return {
    spec: groups.map((g) => ({ text: g.n > 1 ? `${g.spec}×${g.n}` : g.spec, guessed: g.guessed })),
    length: lengths.join('、'),
  };
}
