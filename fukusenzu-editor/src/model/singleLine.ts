// 単線図：複線図の電線と、ボックス・器具の場所から作る（見るだけ。描くのは editor/SingleLineView.tsx）。
// 場所（ボックス、器具、同じスイッチボックスの器具のまとまり）が単線図の記号、場所の組（区間）が単線図の線になる。
// 線に書くケーブルの種類と長さは、複線図に書いてあるもの（ケーブルの楕円の種類・長さ）を先に使い、
// なければ「単線図のケーブル」の表、それもなければ電線の本数と太さから推定する。

import type { Box, Device, Doc, Wire, WireSize } from './types.ts';
import { bundlesOf, normSpec, sectionCables, sectionName, sectionOf } from './check.ts';

export interface SLPlace {
  /** check.ts の placeOf と同じ名前（ボックスの id、器具の id、"g:スイッチボックス名"、"j:接続点の id"） */
  key: string;
  x: number;
  y: number;
  /** この場所の器具（スイッチボックスなら上から順） */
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
  const groups = new Map<string, Device[]>();
  for (const d of doc.devices) {
    if (d.group) groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
    else out.set(d.id, { key: d.id, x: d.x, y: d.y, devices: [d] });
  }
  for (const [name, ds] of groups) {
    const sorted = [...ds].sort((a, b) => a.y - b.y || a.x - b.x);
    const x = ds.reduce((s, d) => s + d.x, 0) / ds.length;
    const y = ds.reduce((s, d) => s + d.y, 0) / ds.length;
    out.set(`g:${name}`, { key: `g:${name}`, x, y, devices: sorted });
  }
  // ボックスの外の接続点（ふつうはない）
  for (const j of doc.joints) if (!j.box) out.set(`j:${j.id}`, { key: `j:${j.id}`, x: j.x, y: j.y, devices: [] });
  return out;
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
    const takeTable = (cores: number) => {
      const i = left.findIndex((c) => c.cores === cores);
      return i >= 0 ? left.splice(i, 1)[0] : undefined;
    };
    const cables: SLCable[] = [];
    const problems: string[] = [];
    // ケーブル分けしたもの（電線が全部この区間にあるケーブルだけ）
    const used = new Set<string>();
    for (const [name, ws] of bundlesOf(wires)) {
      if (doc.wires.some((w) => w.bundle === name && sectionOf(doc, w) !== key)) continue;
      for (const w of ws) used.add(w.id);
      const note = doc.bundles.find((n) => n.name === name);
      const written = note?.spec?.trim();
      const fromTable = takeTable(ws.length);
      if (written) {
        cables.push({ spec: written, source: 'note', length: note?.length, wires: ws, bundle: name });
        if (hasTable && !table.some((c) => normSpec(c.spec) === normSpec(written))) {
          problems.push(`ケーブル ${name} に書いた種類 ${written} は、単線図の表のこの区間にありません`);
        }
      } else if (fromTable) {
        cables.push({ spec: fromTable.spec, source: 'table', length: note?.length, wires: ws, bundle: name });
      } else {
        cables.push({ spec: guessSpec(ws), source: 'guess', length: note?.length, wires: ws, bundle: name });
      }
    }
    // ケーブル分けしていない電線
    const free = wires.filter((w) => !used.has(w.id));
    if (free.length > 0) {
      const cores = left.reduce((s, c) => s + c.cores, 0);
      if (left.length > 0 && cores === free.length) {
        for (const c of left) cables.push({ spec: c.spec, source: 'table', wires: left.length === 1 ? free : [] });
        left.length = 0;
      } else if (table.length === 0 && free.length <= 3) {
        cables.push({ spec: guessSpec(free), source: 'guess', wires: free });
      } else if (table.length === 0) {
        cables.push({ spec: `電線 ${free.length} 本`, source: 'guess', wires: free });
      } else {
        for (const c of left) cables.push({ spec: c.spec, source: 'table', wires: [] });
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
    const key = [c.a, c.b]
      .map((p) => {
        const d = doc.devices.find((x) => x.id === p);
        return d?.group ? `g:${d.group}` : p;
      })
      .sort()
      .join('|');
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
