// 複線図を、ブラウザ（localStorage）にファイルごとに保存する。
// ファイルは id で区別し、URL の ?doc=<id> でタブ（ウィンドウ）ごとに別のファイルを開く。

import type { BundleNote, Doc } from './model/types.ts';
import { WIRE_KINDS, WIRE_STYLES, emptyDoc, lookPatch } from './model/types.ts';
import { DEVICE_DEFS, migrateDevice } from './model/devices.ts';
import { migrateSubBlocks } from './model/substitute.ts';
import { normalizeMixed } from './model/joinRule.ts';

const PREFIX = 'fukusenzu-editor:';
export const INDEX_KEY = `${PREFIX}docs`;
/** 前の版の保存先（ファイルが 1 つだけだったころ） */
const LEGACY_KEY = `${PREFIX}doc`;
export const docKey = (id: string) => `${PREFIX}doc:${id}`;

export interface DocEntry {
  id: string;
  title: string;
  updatedAt: number;
}

/** 読み込んだ JSON を今の形にそろえる。複線図エディタの JSON でなければ null */
export function normalizeDoc(raw: unknown): Doc | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<Doc>;
  if (!Array.isArray(d.devices) || !Array.isArray(d.wires)) return null;
  const base = emptyDoc();
  // 知らない種類の器具（古い版や別の版の JSON）は、つながる電線ごと外す。描くときに落ちないように
  const split = migrateSubBlocks(d.devices.filter(Boolean).map(migrateDevice), d.wires);
  const devices = split.devices.filter((x) => x.kind in DEVICE_DEFS);
  const known = new Set(devices.map((x) => x.id));
  const wires = split.wires
    .filter((w) => [w.a, w.b].every((ep) => !ep || 'joint' in ep || known.has(ep.device)))
    // 知らない線の形は外す（直線になる）
    .map(({ style, rounded, bundle, conduit, kind, length, labelOffset, ...w }) => ({
      ...w,
      ...lookPatch({ style: (WIRE_STYLES as readonly unknown[]).includes(style) ? style : undefined, rounded: rounded === true }),
      // ケーブル分けと管の名前は、空でない文字だけ残す。電線の種類は知っているものだけ（前の版の JSON にはない）
      ...(typeof bundle === 'string' && bundle.trim() ? { bundle: bundle.trim() } : {}),
      ...(typeof conduit === 'string' && conduit.trim() ? { conduit: conduit.trim() } : {}),
      ...((WIRE_KINDS as readonly unknown[]).includes(kind) ? { kind } : {}),
      // 線の横に書く長さと、文字をずらした量（前の版の JSON にはない）
      ...(typeof length === 'string' && length.trim() ? { length } : {}),
      ...(finitePoint(labelOffset) ? { labelOffset: { x: labelOffset.x, y: labelOffset.y } } : {}),
    }));
  return {
    ...base,
    ...d,
    devices,
    wires,
    version: 1,
    boxes: (d.boxes ?? []).map(({ mixed, ...b }) => {
      const m = normalizeMixed(mixed);
      return m ? { ...b, mixed: m } : b;
    }),
    joints: d.joints ?? [],
    cables: d.cables ?? [],
    regions: d.regions ?? [],
    // メモは前の版の JSON にはない。形のおかしいものは外す
    memos: (Array.isArray(d.memos) ? d.memos : []).filter(
      (m) => m && typeof m.id === 'string' && typeof m.text === 'string' && Number.isFinite(m.x) && Number.isFinite(m.y),
    ),
    // ケーブルの楕円の書き込みは前の版の JSON にはない。電線のないケーブルの分と、形のおかしいものは外す
    bundles: normalizeNotes(d.bundles, new Set(wires.map((w) => w.bundle).filter(Boolean) as string[])),
    // 管の円柱の書き込みも同じ形（前の版の JSON にはない）
    conduits: normalizeNotes(d.conduits, new Set(wires.map((w) => w.conduit).filter(Boolean) as string[])),
    reference: d.reference ?? [],
    links: Array.isArray(d.links) ? d.links.filter((s): s is string => typeof s === 'string') : [],
    conditions: d.conditions ?? '',
  } as Doc;
}

const finitePoint = (p: unknown): p is { x: number; y: number } =>
  !!p && typeof p === 'object' && Number.isFinite((p as { x: unknown }).x) && Number.isFinite((p as { y: unknown }).y);

function normalizeNotes(raw: unknown, used: Set<string>): BundleNote[] {
  if (!Array.isArray(raw)) return [];
  const out: BundleNote[] = [];
  for (const n of raw) {
    if (!n || typeof n.name !== 'string' || !used.has(n.name) || out.some((x) => x.name === n.name)) continue;
    const note: BundleNote = { name: n.name };
    if (typeof n.spec === 'string' && n.spec.trim()) note.spec = n.spec;
    if (typeof n.length === 'string' && n.length.trim()) note.length = n.length;
    if (finitePoint(n.at)) note.at = { x: n.at.x, y: n.at.y };
    if (finitePoint(n.label)) note.label = { x: n.label.x, y: n.label.y };
    if (Object.keys(note).length > 1) out.push(note);
  }
  return out;
}

export function newDocId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function readIndex(): DocEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((e) => e && typeof e.id === 'string') : [];
  } catch {
    return [];
  }
}

function writeIndex(list: DocEntry[]): void {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(list));
  } catch {
    /* 一覧が書けなくても、図そのものは残る */
  }
}

/** 保存してあるファイルの一覧（新しく保存した順） */
export function listDocs(): DocEntry[] {
  return readIndex()
    .filter((e) => {
      try {
        return localStorage.getItem(docKey(e.id)) !== null;
      } catch {
        return false;
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadDoc(id: string): Doc | null {
  try {
    const s = localStorage.getItem(docKey(id));
    return s ? normalizeDoc(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}

export type SaveResult = { status: 'ok' | 'without-reference' | 'failed'; json?: string };

/** 保存する。問題のファイル（画像・PDF）が大きくて入らないときは、それを除いて保存する */
export function saveDoc(id: string, doc: Doc): SaveResult {
  let result: SaveResult = { status: 'failed' };
  for (const [status, d] of [
    ['ok', doc],
    ['without-reference', { ...doc, reference: [] }],
  ] as const) {
    const json = JSON.stringify(d);
    try {
      localStorage.setItem(docKey(id), json);
      result = { status, json };
      break;
    } catch {
      /* 次は問題のファイルを除いて試す */
    }
  }
  if (result.status !== 'failed') {
    const list = readIndex().filter((e) => e.id !== id);
    list.push({ id, title: doc.title, updatedAt: Date.now() });
    writeIndex(list);
  }
  return result;
}

export function deleteDoc(id: string): void {
  try {
    localStorage.removeItem(docKey(id));
  } catch {
    /* なくてもよい */
  }
  writeIndex(readIndex().filter((e) => e.id !== id));
}

/** 前の版の 1 つだけの保存を、一覧の 1 ファイルに移す。移したらその id を返す */
export function migrateLegacy(): string | undefined {
  try {
    const s = localStorage.getItem(LEGACY_KEY);
    if (s === null) return undefined;
    const d = normalizeDoc(JSON.parse(s));
    if (!d) {
      localStorage.removeItem(LEGACY_KEY);
      return undefined;
    }
    const id = newDocId();
    if (saveDoc(id, d).status === 'failed') return undefined; // 移せなかったら、前の保存は消さずに残す
    localStorage.removeItem(LEGACY_KEY);
    return id;
  } catch {
    return undefined;
  }
}
