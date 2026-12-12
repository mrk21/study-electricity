// 複線図を描く SVG キャンバス。ドラッグで移動、縦ホイールで拡大縮小、横ホイールで横スクロール、空いたところのドラッグでスクロール。
// 配線モードでは、端子か接続点をクリックして始め、もう一方の端子か接続点をクリックして終える。
// ボックスの中の空いたところをクリックすると、そこに接続点を作ってつなぐ。ボックスの外をクリックすると折れ点になる。
// メモは、置いたところ（またはダブルクリック、Enter）でその場に書く欄を出す。書き終えるまでを、元に戻す 1 回分にする。

import type { PointerEvent as RPointerEvent, RefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Box, BundleNote, Device, Doc, Endpoint, Memo, Point, Wire, WireColor, WireSize, WireStyle } from '../model/types.ts';
import { DEVICE_DEFS, terminalDefs, terminalPos } from '../model/devices.ts';
import { MEMO_SIZE, newId, sameEp } from '../model/types.ts';
import type { Selection, Tool } from './editorTypes.ts';
import { DeviceBody, FONT, WIRE_STYLE, deviceBounds } from './symbols.tsx';
import { MEMO_EMPTY, MEMO_LINE, addJoint, addWire, boxAt, contentBounds, epPos, insideBox, memoBaseline, memoBounds, memoSize, snap, snapP, stackSnap, textWidth, updateItem } from './docOps.ts';
import { ruleShort } from '../model/joinRule.ts';
import { sleeveNote } from '../model/sleeve.ts';
import type { PlacedNote } from './jointNotes.ts';
import { NOTE_SIZE, placeJointNotes } from './jointNotes.ts';
import { alongMid, isHorizontal, moveSegment, nearestLeg, nearestOn, outDir, polyLength, routeOf, shapeOf, wireShape } from './wireGeom.ts';
import type { Hit } from './pick.ts';
import type { Oval, Pipe } from './bundleGeom.ts';
import { PIPE_HALF, autoOval, lineLabel, ovalAngle, ovalAt, ovalLabel, pipeOf, segmentCrossing } from './bundleGeom.ts';
import { bundleLabel, cutBundle, setBundleNote, wireLabel } from '../model/bundle.ts';
import { cutConduit, setConduitNote } from '../model/conduit.ts';
import { hitAttr, hitsFromElements, nextHit, sameHit } from './pick.ts';

interface Props {
  doc: Doc;
  selection: Selection;
  tool: Tool;
  wireColor: WireColor;
  wireSize: WireSize;
  /** 新しく引く電線の線の形 */
  wireLook: { style: WireStyle; rounded: boolean };
  highlights: Set<string>;
  showColorLabels: boolean;
  /** ケーブルの楕円と管の円柱、線の横の種類・長さを図に出す */
  showBundles: boolean;
  fitSignal: number;
  svgRef: RefObject<SVGSVGElement | null>;
  onSelect(sel: Selection): void;
  onCommit(doc: Doc): void;
  onReplace(doc: Doc): void;
  onDragStart(): void;
  onDragEnd(): void;
  onToolDone(): void;
}

type Drag =
  | { t: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean; world: Point }
  | {
      t: 'move';
      target: MoveTarget;
      id: string;
      start: Point;
      orig: Point;
      jointOrig: Map<string, Point>;
      moved: boolean;
    }
  // inserted：＋ から足したばかりの折れ点（動かさずに離しても、クリックとして数えない）
  | { t: 'waypoint'; wireId: string; index: number; start: Point; orig: Point; moved: boolean; inserted: boolean }
  // 直角・曲線の線分を縦横に平行移動する。route：つかんだときの道筋（角だけ）、k：線分の番号
  | { t: 'segment'; wireId: string; route: Point[]; k: number; start: Point; moved: boolean }
  // ケーブルの楕円か管の円柱（of）の、本体（oval：電線に沿って動かす）か、その横の文字（label：端からずらす）
  | { t: 'bundle'; of: Grouping; name: string; part: 'oval' | 'label'; start: Point; orig: Point; moved: boolean }
  // ケーブルか管の道具：電線を横切る線を引く（end：今の先）
  | { t: 'cut'; of: Grouping; start: Point; end: Point; moved: boolean }
  // 線の横の文字（種類・長さ）をずらす
  | { t: 'wireLabel'; wireId: string; start: Point; orig: Point; moved: boolean };

/** 電線のまとめ方：ケーブル（楕円）か管（円柱） */
type Grouping = 'bundle' | 'conduit';

type MoveTarget = 'device' | 'box' | 'joint' | 'region' | 'memo';

interface Draft {
  from: Endpoint;
  points: Point[];
}

/** その場で書いているメモ。base：書き始める前の図（取り消したら戻す）、fresh：置いたばかり（空のまま終えたら置かなかったことにする） */
interface MemoEdit {
  id: string;
  base: Doc;
  fresh: boolean;
}

/** メモの文字の色（器具の記号と見分けやすい、紙に鉛筆で書いたような濃い灰色） */
const MEMO_COLOR = '#334155';

/**
 * 選択モードで押したときの記録。hits：押した所にあるもの（手前から順）、prevSel：押す前の選択、
 * seqSel：続けて押した（ダブルクリックになりうる）ときの、最初に押す前の選択
 */
interface Press {
  cx: number;
  cy: number;
  t: number;
  hits: Hit[];
  prevSel: Selection;
  seqSel: Selection;
}

/** 続けて押したとみなす間隔（ミリ秒）と距離（画面の px） */
const SEQ_MS = 500;
const CLICK_PX = 4;

const COLOR_LABEL: Record<WireColor, string> = { black: '黒', white: '白', red: '赤', green: '緑', any: '' };

/** ケーブルの楕円と文字の色（電線の黒・白・赤・緑と見分けやすい橙。手書きの複線図の色ペンのつもり） */
const BUNDLE_COLOR = '#ea580c';
const BUNDLE_TEXT = '#c2410c';
const BUNDLE_FONT = 11;
/** 種類と長さの行の間隔 */
const BUNDLE_LINE = BUNDLE_FONT * 1.25;
/** 線の横の文字（種類・長さ）の色 */
const WIRE_TEXT = '#334155';
/** 管の円柱と文字の色（ケーブルの橙と見分ける青緑） */
const PIPE_COLOR = '#0e7490';
const PIPE_TEXT = '#155e75';
/** 道筋（角の並び）を線分の並びにする */
const segmentsOf = (route: Point[]) => route.slice(0, -1).map((q, k) => [q, route[k + 1]]);

/** 文字のまわりの細い白い縁取り（電線と重なっても読めるように） */
const HALO = { stroke: '#fff', strokeWidth: 2, strokeLinejoin: 'round', paintOrder: 'stroke' } as const;

export function Canvas(props: Props) {
  const { doc, selection, tool, highlights, svgRef } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState({ x: -40, y: -40, scale: 1 });
  const [cursor, setCursor] = useState<Point>({ x: 0, y: 0 });
  const [draft, setDraft] = useState<Draft | null>(null);
  /** ケーブルの道具で引いている線と、知らせること */
  const [cut, setCut] = useState<{ a: Point; b: Point } | null>(null);
  const [cutMsg, setCutMsg] = useState('');
  useEffect(() => setCutMsg(''), [tool]);
  const dragRef = useRef<Drag | null>(null);
  // 折れ点のダブルクリックは自前で数える。押した時点で svg がポインタを捕まえるので、
  // dblclick イベントは折れ点ではなく svg に届く。
  const lastTapRef = useRef<{ wireId: string; index: number; t: number } | null>(null);
  const pressRef = useRef<Press | null>(null);
  // 重なった所をクリックしたとき：選んだものが、重なりの何番目か（key は選んだもの）
  const [stack, setStack] = useState<{ key: string; i: number; n: number } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [edit, setEdit] = useState<MemoEdit | null>(null);
  // 書き終える処理が 2 回走らないように（Esc のあとの blur など）、state とは別に持つ
  const editRef = useRef<MemoEdit | null>(null);
  const editMemo = edit ? doc.memos.find((m) => m.id === edit.id) : undefined;

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    const b = contentBounds(doc);
    const el = wrapRef.current;
    const w = el?.clientWidth ?? size.w;
    const h = el?.clientHeight ?? size.h;
    const scale = Math.min(2, Math.max(0.2, Math.min(w / (b.w + 80), h / (b.h + 80))));
    setView({ scale, x: b.x + b.w / 2 - w / scale / 2, y: b.y + b.h / 2 - h / scale / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, size]);

  useEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.fitSignal]);

  useEffect(() => {
    if (tool.mode !== 'wire') setDraft(null);
  }, [tool.mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDraft(null);
      if (e.key === 'Backspace' && draft && draft.points.length > 0) {
        e.preventDefault();
        setDraft({ ...draft, points: draft.points.slice(0, -1) });
      }
      // 選んでいるメモを Enter か F2 で書き直す（入力欄やボタンにいるときは、そちらの操作を優先）
      const t = e.target as HTMLElement | null;
      const busy = t && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(t.tagName);
      if ((e.key === 'Enter' || e.key === 'F2') && !busy && !e.isComposing && selection?.type === 'memo') {
        e.preventDefault();
        startEdit(selection.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // 書いているメモが図から消えたら（別のファイルを開いたなど）、書く欄を閉じる
  useEffect(() => {
    if (edit && !editMemo) {
      editRef.current = null;
      setEdit(null);
    }
  }, [edit, editMemo]);

  // ホイールで拡大縮小（preventDefault のため passive: false で登録する）
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      // 横ホイール（チルト）は横スクロールにする。縦ホイールだけで拡大縮小する。
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const px = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaMode === 2 ? e.deltaX * svg.clientWidth : e.deltaX;
        setView({ ...v, x: v.x + px / v.scale });
        return;
      }
      if (e.deltaY === 0) return;
      const r = svg.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      const wx = v.x + cx / v.scale;
      const wy = v.y + cy / v.scale;
      const scale = Math.min(5, Math.max(0.2, v.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      setView({ scale, x: wx - cx / scale, y: wy - cy / scale });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [svgRef]);

  const toWorld = (e: { clientX: number; clientY: number }): Point => {
    const svg = svgRef.current;
    const r = svg ? svg.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: view.x + (e.clientX - r.left) / view.scale, y: view.y + (e.clientY - r.top) / view.scale };
  };

  const capture = (e: RPointerEvent) => {
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  // ---------------------------------------------------------------- 配線
  const finishWire = (target: Endpoint, base: Doc = doc) => {
    if (!draft) return;
    if (sameEp(draft.from, target)) return;
    const { doc: next, id } = addWire(base, draft.from, target, props.wireColor, props.wireSize, draft.points, props.wireLook);
    props.onCommit(next);
    props.onSelect({ type: 'wire', id });
    setDraft(null);
  };

  const clickEndpoint = (ep: Endpoint) => {
    if (!draft) setDraft({ from: ep, points: [] });
    else finishWire(ep);
  };

  const clickBackground = (p: Point) => {
    if (tool.mode === 'place') {
      placeItem(p);
      return;
    }
    if (tool.mode === 'wire') {
      const box = boxAt(doc, p);
      if (box) {
        const { doc: withJoint, joint } = addJoint(doc, snapP(p, 5), box);
        if (draft) finishWire({ joint: joint.id }, withJoint);
        else {
          props.onCommit(withJoint);
          setDraft({ from: { joint: joint.id }, points: [] });
        }
      } else if (draft) {
        setDraft({ ...draft, points: [...draft.points, snapP(p, 5)] });
      }
      return;
    }
    props.onSelect(null);
  };

  const placeItem = (raw: Point) => {
    if (tool.mode !== 'place') return;
    const p = snapP(raw);
    const item = tool.item;
    if (item.kind === 'device') {
      const def = DEVICE_DEFS[item.device];
      const device: Device = { ...item.preset, id: newId('d'), kind: item.device, label: '', x: p.x, y: p.y, rotation: 0 };
      Object.assign(device, stackSnap(doc, device, p.x, p.y));
      if (item.device === 'block') device.terminals = ['1', '2', '3'];
      // パイロットランプの点灯方式は、施工条件を見て自分で選ぶ（置いたときは指定なし。チェックは実際の点灯方式を知らせるだけ）
      if (def.category === '電源') device.label = '';
      props.onCommit({ ...doc, devices: [...doc.devices, device] });
      props.onSelect({ type: 'device', id: device.id });
    } else if (item.kind === 'box') {
      const used = new Set(doc.boxes.map((b) => b.label));
      const label = 'ABCDEFGHIJ'.split('').find((c) => !used.has(c)) ?? '';
      const box: Box = { id: newId('b'), kind: item.box, label, x: p.x, y: p.y, size: item.box === 'joint' ? 65 : 55, method: 'sleeve' };
      props.onCommit({ ...doc, boxes: [...doc.boxes, box] });
      props.onSelect({ type: 'box', id: box.id });
    } else if (item.kind === 'memo') {
      // 押した所が 1 行目の真ん中の高さになるように置き、そのまま書き始める
      const memo: Memo = { id: newId('m'), x: snap(raw.x, 5), y: snap(raw.y - MEMO_SIZE * 0.65, 5), text: '' };
      props.onDragStart();
      props.onReplace({ ...doc, memos: [...doc.memos, memo] });
      props.onSelect({ type: 'memo', id: memo.id });
      openEdit({ id: memo.id, base: doc, fresh: true });
    } else if (item.kind === 'region') {
      const region = { id: newId('r'), x: p.x - 80, y: p.y - 50, w: 160, h: 100, label: '施工省略' };
      props.onCommit({ ...doc, regions: [...doc.regions, region] });
      props.onSelect({ type: 'region', id: region.id });
    }
    props.onToolDone();
  };

  // ---------------------------------------------------------------- メモ
  const openEdit = (e: MemoEdit) => {
    editRef.current = e;
    setEdit(e);
  };

  /** 置いてあるメモを書き直し始める */
  const startEdit = (id: string) => {
    if (editRef.current || !doc.memos.some((m) => m.id === id)) return;
    props.onDragStart();
    openEdit({ id, base: doc, fresh: false });
  };

  /** 書き終える。cancel：書く前に戻す。空になったメモは消す（置いたばかりなら、置かなかったことにする） */
  const finishEdit = (cancel: boolean) => {
    const e = editRef.current;
    if (!e) return;
    editRef.current = null;
    setEdit(null);
    const m = doc.memos.find((x) => x.id === e.id);
    const text = m ? m.text.replace(/\s+$/, '') : '';
    if (cancel || (!text && e.fresh)) props.onReplace(e.base);
    else if (!text) props.onReplace({ ...doc, memos: doc.memos.filter((x) => x.id !== e.id) });
    else if (m && text !== m.text) props.onReplace(updateItem(doc, 'memos', e.id, { text }));
    props.onDragEnd();
  };

  // ---------------------------------------------------------------- ポインタ
  const startMove = (e: RPointerEvent, target: MoveTarget, id: string, orig: Point) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    props.onSelect({ type: target, id });
    const jointOrig = new Map<string, Point>();
    if (target === 'box') for (const j of doc.joints) if (j.box === id) jointOrig.set(j.id, { x: j.x, y: j.y });
    dragRef.current = { t: 'move', target, id, start: toWorld(e), orig, jointOrig, moved: false };
    props.onDragStart();
    capture(e);
  };

  /** 線分 a-b が横切る電線と、その点 */
  const crossedBy = (a: Point, b: Point) => {
    const out: { id: string; p: Point }[] = [];
    for (const w of doc.wires) {
      const shape = wireShape(doc, w);
      const p = shape && segmentCrossing(a, b, shape.line);
      if (p) out.push({ id: w.id, p });
    }
    return out;
  };

  const startBundleDrag = (e: RPointerEvent, of: Grouping, name: string, part: 'oval' | 'label', orig: Point) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    props.onSelect({ type: of, id: name });
    dragRef.current = { t: 'bundle', of, name, part, start: toWorld(e), orig, moved: false };
    props.onDragStart();
    capture(e);
  };

  const startWireLabelDrag = (e: RPointerEvent, wireId: string, orig: Point) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    props.onSelect({ type: 'wire', id: wireId });
    dragRef.current = { t: 'wireLabel', wireId, start: toWorld(e), orig, moved: false };
    props.onDragStart();
    capture(e);
  };

  /** 押した所にあるものを数えておく（重なったものを順に選ぶため）。各要素の onPointerDown より先に呼ばれる */
  const onPointerDownCapture = (e: RPointerEvent) => {
    const last = pressRef.current;
    pressRef.current = null;
    if (e.button !== 0 || tool.mode !== 'select') return;
    const hits = hitsFromElements(document.elementsFromPoint(e.clientX, e.clientY));
    const now = performance.now();
    const seq = last && now - last.t < SEQ_MS && Math.hypot(e.clientX - last.cx, e.clientY - last.cy) < CLICK_PX * 2;
    pressRef.current = { cx: e.clientX, cy: e.clientY, t: now, hits, prevSel: selection, seqSel: seq ? last.seqSel : selection };
  };

  /** 動かさずに離した：前に選んでいたものが重なりの中にあれば、その 1 つ後ろを選ぶ */
  const cyclePick = (press: Press) => {
    const { hits } = press;
    if (hits.length < 2) {
      setStack(null);
      return;
    }
    const next = nextHit(hits, press.prevSel);
    if (next) props.onSelect(next);
    const now = next ?? hits[0];
    setStack({ key: hitAttr(now), i: hits.indexOf(now), n: hits.length });
  };

  const onPointerDownBg = (e: RPointerEvent) => {
    if (e.button === 2) {
      setDraft(null);
      return;
    }
    if (tool.mode === 'place' && (tool.item.kind === 'cable' || tool.item.kind === 'conduit') && e.button === 0) {
      const p = toWorld(e);
      dragRef.current = { t: 'cut', of: tool.item.kind === 'cable' ? 'bundle' : 'conduit', start: p, end: p, moved: false };
      setCutMsg('');
      capture(e);
      return;
    }
    dragRef.current = { t: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, world: toWorld(e) };
    capture(e);
  };

  const onPointerMove = (e: RPointerEvent) => {
    const p = toWorld(e);
    setCursor(p);
    const d = dragRef.current;
    if (!d) return;
    if (d.t === 'pan') {
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (d.moved) setView({ ...view, x: d.vx - dx / view.scale, y: d.vy - dy / view.scale });
      return;
    }
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 3 / view.scale) return;
    d.moved = true;
    if (d.t === 'cut') {
      d.end = p;
      setCut({ a: d.start, b: p });
      return;
    }
    if (d.t === 'wireLabel') {
      props.onReplace(updateItem(doc, 'wires', d.wireId, { labelOffset: { x: Math.round(d.orig.x + dx), y: Math.round(d.orig.y + dy) } }));
      return;
    }
    if (d.t === 'bundle') {
      const q = { x: d.orig.x + dx, y: d.orig.y + dy };
      const r = { x: Math.round(q.x), y: Math.round(q.y) };
      const patch = d.part === 'oval' ? { at: r } : { label: r };
      props.onReplace(d.of === 'bundle' ? setBundleNote(doc, d.name, patch) : setConduitNote(doc, d.name, patch));
      return;
    }
    if (d.t === 'segment') {
      const horiz = isHorizontal(d.route, d.k);
      const orig = horiz ? d.route[d.k].y : d.route[d.k].x;
      const raw = orig + (horiz ? dy : dx);
      // 道筋のほかの角（端子・接続点を含む）と縦か横がそろう近くでは、そろえる。段を消しやすくするため
      const tol = 8 / view.scale;
      const others = d.route.filter((_, i) => i !== d.k && i !== d.k + 1).map((q) => (horiz ? q.y : q.x));
      const near = others.find((v) => Math.abs(v - raw) < tol);
      const to = near ?? snap(raw, 5);
      props.onReplace({
        ...doc,
        wires: doc.wires.map((w) => (w.id === d.wireId ? { ...w, points: moveSegment(d.route, d.k, to) } : w)),
      });
      return;
    }
    if (d.t === 'waypoint') {
      const w = doc.wires.find((x) => x.id === d.wireId);
      const a = w && epPos(doc, w.a);
      const b = w && epPos(doc, w.b);
      if (!w || !a || !b) return;
      // 隣の点（端子・接続点・折れ点）と縦か横がそろう近くでは、そろえる。L 字を作りやすくするため。
      const pts = [a, ...w.points, b];
      const raw = { x: d.orig.x + dx, y: d.orig.y + dy };
      const np = snapP(raw, 5);
      const tol = 8 / view.scale;
      for (const n of [pts[d.index], pts[d.index + 2]]) {
        if (Math.abs(raw.x - n.x) < tol) np.x = n.x;
        if (Math.abs(raw.y - n.y) < tol) np.y = n.y;
      }
      props.onReplace({
        ...doc,
        wires: doc.wires.map((w) => (w.id === d.wireId ? { ...w, points: w.points.map((q, i) => (i === d.index ? np : q)) } : w)),
      });
      return;
    }
    const g = d.target === 'joint' || d.target === 'memo' ? 5 : 10;
    const nx = snap(d.orig.x + dx, g);
    const ny = snap(d.orig.y + dy, g);
    if (d.target === 'device') {
      const moving = doc.devices.find((x) => x.id === d.id);
      const q = moving ? stackSnap(doc, moving, nx, ny) : { x: nx, y: ny };
      props.onReplace({ ...doc, devices: doc.devices.map((x) => (x.id === d.id ? { ...x, x: q.x, y: q.y } : x)) });
    } else if (d.target === 'region') {
      props.onReplace({ ...doc, regions: doc.regions.map((x) => (x.id === d.id ? { ...x, x: nx, y: ny } : x)) });
    } else if (d.target === 'memo') {
      props.onReplace({ ...doc, memos: doc.memos.map((x) => (x.id === d.id ? { ...x, x: nx, y: ny } : x)) });
    } else if (d.target === 'joint') {
      props.onReplace({ ...doc, joints: doc.joints.map((x) => (x.id === d.id ? { ...x, x: nx, y: ny } : x)) });
    } else {
      const ddx = nx - d.orig.x;
      const ddy = ny - d.orig.y;
      props.onReplace({
        ...doc,
        boxes: doc.boxes.map((x) => (x.id === d.id ? { ...x, x: nx, y: ny } : x)),
        joints: doc.joints.map((j) => {
          const o = d.jointOrig.get(j.id);
          return o ? { ...j, x: o.x + ddx, y: o.y + ddy } : j;
        }),
      });
    }
  };

  const onPointerUp = (e: RPointerEvent) => {
    const d = dragRef.current;
    const press = pressRef.current;
    if (press && !d?.moved && Math.hypot(e.clientX - press.cx, e.clientY - press.cy) < CLICK_PX) {
      endDrag(d);
      cyclePick(press);
      return;
    }
    endDrag(d);
  };

  const endDrag = (d: Drag | null) => {
    dragRef.current = null;
    if (!d) return;
    if (d.t === 'cut') {
      setCut(null);
      if (!d.moved) {
        setCutMsg(d.of === 'bundle' ? 'ケーブルにする電線を、横切るようにドラッグします。' : '管に通す電線を、横切るようにドラッグします。');
        return;
      }
      const hits = crossedBy(d.start, d.end);
      const r = d.of === 'bundle' ? cutBundle(doc, hits) : cutConduit(doc, hits);
      setCutMsg(r.message ?? '');
      if (r.name) {
        props.onCommit(r.doc);
        props.onSelect({ type: d.of, id: r.name });
      }
      return;
    }
    if (d.t === 'pan') {
      if (!d.moved) clickBackground(d.world);
      return;
    }
    if (d.t === 'waypoint' && !d.moved && !d.inserted) {
      // 動かさずに離した：2 回続けば削除
      props.onDragEnd();
      const now = performance.now();
      const last = lastTapRef.current;
      if (last && last.wireId === d.wireId && last.index === d.index && now - last.t < 400) {
        lastTapRef.current = null;
        removeWaypoint(d.wireId, d.index);
      } else {
        lastTapRef.current = { wireId: d.wireId, index: d.index, t: now };
      }
      return;
    }
    if (d.t === 'move' && d.target === 'joint' && d.moved) {
      // 接続点を動かしたら、入っているボックスを付け直す
      const j = doc.joints.find((x) => x.id === d.id);
      if (j) {
        const box = boxAt(doc, j);
        if ((box?.id ?? undefined) !== j.box) {
          props.onReplace({
            ...doc,
            joints: doc.joints.map((x) => (x.id === j.id ? { ...x, box: box?.id, method: box?.method ?? x.method } : x)),
          });
        }
      }
    }
    props.onDragEnd();
  };

  const removeWaypoint = (wireId: string, index: number) => {
    props.onCommit({
      ...doc,
      wires: doc.wires.map((x) => (x.id === wireId ? { ...x, points: x.points.filter((_, k) => k !== index) } : x)),
    });
  };

  const startWaypointDrag = (e: RPointerEvent, wireId: string, index: number, p: Point) => {
    e.stopPropagation();
    if (e.button === 2) {
      removeWaypoint(wireId, index);
      return;
    }
    if (e.button !== 0) return;
    dragRef.current = { t: 'waypoint', wireId, index, start: toWorld(e), orig: p, moved: false, inserted: false };
    props.onDragStart();
    capture(e);
  };

  /** 直角・曲線の線分をつかむ */
  const startSegmentDrag = (e: RPointerEvent, wireId: string, route: Point[], k: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    dragRef.current = { t: 'segment', wireId, route, k, start: toWorld(e), moved: false };
    props.onDragStart();
    capture(e);
  };

  /** 線分の真ん中の ＋ を押したとき：そこに折れ点を足して、そのままドラッグする（元に戻すと 1 回で消える） */
  const startInsert = (e: RPointerEvent, wireId: string, index: number, p: Point) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    props.onDragStart();
    const np = snapP(p, 5);
    props.onReplace({
      ...doc,
      wires: doc.wires.map((x) => (x.id === wireId ? { ...x, points: [...x.points.slice(0, index), np, ...x.points.slice(index)] } : x)),
    });
    // orig は格子に合わせる前の位置にする（合わせた分だけ、縦横そろえの判定がずれないように）
    dragRef.current = { t: 'waypoint', wireId, index, start: toWorld(e), orig: p, moved: false, inserted: true };
    capture(e);
  };

  /**
   * 電線を押したとき。選んである電線がここにあれば（手前にほかの電線が重なっていても）そちらを優先して、
   * 直角・曲線ならその線分をつかむ。そうでなければ、押した電線（いちばん手前）を選ぶ
   */
  const pressWire = (e: RPointerEvent, wireId: string) => {
    if (tool.mode !== 'select') return; // 背景のクリックとして扱う
    e.stopPropagation();
    const held =
      selection?.type === 'wire' && (selection.id === wireId || pressRef.current?.hits.some((h) => sameHit(h, selection)))
        ? selection.id
        : undefined;
    if (!held) {
      props.onSelect({ type: 'wire', id: wireId });
      return;
    }
    const w = doc.wires.find((x) => x.id === held);
    const shape = w && wireShape(doc, w);
    if (!w || !shape || (w.style ?? 'straight') === 'straight') return;
    const route = routeOf(shape);
    if (route.length < 2) return;
    startSegmentDrag(e, held, route, nearestLeg(segmentsOf(route), toWorld(e)));
  };

  /**
   * 電線のダブルクリックで折れ点を足す。直角・曲線の線分をつかむと svg がポインタを捕まえるので、
   * dblclick は svg で受ける。足す電線は、ダブルクリックを始める前に選んでいた電線がそこにあればそれ、なければいちばん手前の電線
   */
  const onDoubleClick = (e: React.MouseEvent) => {
    const press = pressRef.current;
    const top = press?.hits[0];
    if (top?.type === 'memo') {
      // メモのダブルクリック：その場で書き直す（2 回目のクリックで後ろのものに切り替わっていても、メモに戻す）
      props.onSelect(top);
      setStack(null);
      startEdit(top.id);
      return;
    }
    if (!press || press.hits[0]?.type !== 'wire') return;
    const sel = press.seqSel;
    const wireId = sel?.type === 'wire' && press.hits.some((h) => sameHit(h, sel)) ? sel.id : press.hits[0].id;
    const w = doc.wires.find((x) => x.id === wireId);
    const shape = w && wireShape(doc, w);
    if (!w || !shape) return;
    const p = snapP(toWorld(e), 5);
    const best = nearestLeg(shape.legs, p);
    const points = [...w.points];
    points.splice(best, 0, p);
    props.onCommit({ ...doc, wires: doc.wires.map((x) => (x.id === wireId ? { ...x, points } : x)) });
    props.onSelect({ type: 'wire', id: wireId });
    setStack(null);
  };

  // ---------------------------------------------------------------- 描画
  const groups = useMemo(() => {
    const map = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
    for (const d of doc.devices) {
      if (!d.group) continue;
      const b = deviceBounds(d);
      const g = map.get(d.group) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      g.x0 = Math.min(g.x0, b.x);
      g.y0 = Math.min(g.y0, b.y);
      g.x1 = Math.max(g.x1, b.x + b.w);
      g.y1 = Math.max(g.y1, b.y + b.h);
      map.set(d.group, g);
    }
    return [...map.entries()];
  }, [doc.devices]);

  // 接続点の横に書く文字：差込形コネクタは何本用か（つながっている電線の本数）、リングスリーブは刻印・本数・1.6 mm 換算
  // （sleeve.ts の sleeveNote）。ふつうは刻印と同じ右上で、重なるときは置き場所を変える（jointNotes.ts）
  const jointNotes = useMemo(() => {
    const sizes = new Map<string, WireSize[]>();
    for (const w of doc.wires) for (const e of [w.a, w.b]) if ('joint' in e) sizes.set(e.joint, [...(sizes.get(e.joint) ?? []), w.size]);
    const notes = doc.joints
      .map((j) => {
        const ss = sizes.get(j.id) ?? [];
        const text = j.method === 'connector' ? (ss.length > 0 ? String(ss.length) : '') : sleeveNote(ss, j.mark);
        return { id: j.id, x: j.x, y: j.y, text };
      })
      .filter((n) => n.text);
    const lines = doc.wires.map((w) => wireShape(doc, w)?.line).filter((l): l is Point[] => !!l);
    const at = placeJointNotes(notes, lines, doc.joints);
    return new Map(notes.map((n) => [n.id, { ...(at.get(n.id) as PlacedNote), text: n.text }]));
  }, [doc]);

  // ケーブルの楕円と管の円柱。動かしたものはその所に置き、ほかは自動で置く（動かしたものを先に置き、自動のものはそれと重ならないようにする）。
  // 管は楕円のあとに、楕円と重ならないように置く
  const { ovals, pipes } = useMemo(() => {
    const lines = new Map<string, Point[]>();
    for (const w of doc.wires) {
      const shape = wireShape(doc, w);
      if (shape) lines.set(w.id, shape.line);
    }
    const groups = new Map<string, Point[][]>();
    for (const w of doc.wires) {
      const l = lines.get(w.id);
      if (w.bundle && l) groups.set(w.bundle, [...(groups.get(w.bundle) ?? []), l]);
    }
    const notes = new Map(doc.bundles.map((n) => [n.name, n]));
    const order = [...groups.keys()].sort((a, b) => Number(!!notes.get(b)?.at) - Number(!!notes.get(a)?.at));
    const placed: Oval[] = [];
    const blocked = (p: Point) => doc.boxes.some((b) => insideBox(b, p));
    const out: { name: string; o: Oval; note?: BundleNote }[] = [];
    for (const name of order) {
      const ls = groups.get(name) as Point[][];
      const note = notes.get(name);
      const others = doc.wires.filter((w) => w.bundle !== name && lines.has(w.id)).map((w) => lines.get(w.id) as Point[]);
      const o = note?.at ? ovalAt(ls, note.at) : autoOval(ls, { others, blocked, placed });
      placed.push(o);
      out.push({ name, o, note });
    }
    const pipeLines = new Map<string, Point[][]>();
    for (const w of doc.wires) {
      const l = lines.get(w.id);
      if (w.conduit && l) pipeLines.set(w.conduit, [...(pipeLines.get(w.conduit) ?? []), l]);
    }
    const pipeNotes = new Map(doc.conduits.map((n) => [n.name, n]));
    const pipeOrder = [...pipeLines.keys()].sort((a, b) => Number(!!pipeNotes.get(b)?.at) - Number(!!pipeNotes.get(a)?.at));
    const pipes: { name: string; o: Oval; pipe: Pipe; note?: BundleNote }[] = [];
    for (const name of pipeOrder) {
      const ls = pipeLines.get(name) as Point[][];
      const note = pipeNotes.get(name);
      const others = doc.wires.filter((w) => w.conduit !== name && lines.has(w.id)).map((w) => lines.get(w.id) as Point[]);
      const o = note?.at ? ovalAt(ls, note.at) : autoOval(ls, { others, blocked, placed, extent: PIPE_HALF });
      placed.push(o);
      pipes.push({ name, o, pipe: pipeOf(o), note });
    }
    return { ovals: out, pipes };
  }, [doc]);

  const isSel = (type: string, id: string) => selection?.type === type && selection.id === id;
  // 線の横の文字が避ける所：ケーブルの楕円と管の円柱（文字の大きさのぶん広めに）
  const avoidShapes = [...ovals.map(({ o }) => ({ c: o.c, r: o.rx + 24 })), ...pipes.map(({ o }) => ({ c: o.c, r: o.rx + PIPE_HALF + 24 }))];
  const cutColor = tool.mode === 'place' && tool.item.kind === 'conduit' ? PIPE_COLOR : BUNDLE_COLOR;
  const wireMode = tool.mode === 'wire';
  const viewBox = `${view.x} ${view.y} ${size.w / view.scale} ${size.h / view.scale}`;
  const draftFrom = draft ? epPos(doc, draft.from) : undefined;
  const selWire = (() => {
    if (selection?.type !== 'wire') return undefined;
    const w = doc.wires.find((x) => x.id === selection.id);
    const shape = w && wireShape(doc, w);
    return w && shape ? { w, shape } : undefined;
  })();

  // 選んでいる電線と同じケーブルの電線（施工で一緒に通す相手）。楕円を選んでいるときは、そのケーブルの電線全部
  const mates = (() => {
    const b = selection?.type === 'bundle' ? selection.id : selWire?.w.bundle;
    return new Set(b ? doc.wires.filter((x) => x.bundle === b && x.id !== selWire?.w.id).map((x) => x.id) : []);
  })();
  // 円柱を選んでいるときは、その管に通す電線全部
  const pipeMates = new Set(selection?.type === 'conduit' ? doc.wires.filter((x) => x.conduit === selection.id).map((x) => x.id) : []);

  const wireStrokes = (w: Wire, d: string) => {
    const st = WIRE_STYLE[w.color];
    return (
      <>
        {st.outline && <path d={d} fill="none" stroke={st.outline} strokeWidth={4.2} strokeLinejoin="round" />}
        <path d={d} fill="none" stroke={st.stroke} strokeWidth={w.size === '1.6' ? 2 : 2.8} strokeLinejoin="round" />
      </>
    );
  };

  // 直角・曲線は、線分をつかんで縦横に動かす（draw.io と同じ）。直線は ＋ で折れ点を足す
  const wireHandles = (w: Wire, shape: NonNullable<ReturnType<typeof wireShape>>) => {
    const routed = (w.style ?? 'straight') !== 'straight';
    const route = routed ? routeOf(shape) : [];
    return (
      <g>
        {!wireMode &&
          routed &&
          route.slice(0, -1).map((p, k) => {
            const q = route[k + 1];
            if (Math.hypot(q.x - p.x, q.y - p.y) < 16) return null; // 短い線分には出さない
            const horiz = isHorizontal(route, k);
            const mm = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
            // 曲線は角を通らないので、線の上のいちばん近い点に出す
            const m = w.style === 'curved' ? nearestOn(shape.line, mm) : mm;
            return (
              <rect
                key={`seg${k}`}
                className={`ui seg-handle ${horiz ? 'ns' : 'ew'}`}
                x={m.x - (horiz ? 6 : 3)}
                y={m.y - (horiz ? 3 : 6)}
                width={horiz ? 12 : 6}
                height={horiz ? 6 : 12}
                rx={2}
                fill="#fff"
                stroke="#2563eb"
                strokeWidth={1.3}
                onPointerDown={(e) => startSegmentDrag(e, w.id, route, k)}
              >
                <title>{horiz ? 'ドラッグで上下に動かす' : 'ドラッグで左右に動かす'}</title>
              </rect>
            );
          })}
        {!wireMode &&
          !routed &&
          shape.legs.map((leg, i) => {
            if (polyLength(leg) < 24) return null; // 短い線分には出さない
            const m = alongMid(leg);
            return (
              <g key={`add${i}`} className="ui wp-add" onPointerDown={(e) => startInsert(e, w.id, i, m)}>
                <circle cx={m.x} cy={m.y} r={5.5} fill="#fff" stroke="#2563eb" strokeWidth={1.2} />
                <path d={`M ${m.x - 3} ${m.y} H ${m.x + 3} M ${m.x} ${m.y - 3} V ${m.y + 3}`} stroke="#2563eb" strokeWidth={1.3} />
                <title>ドラッグで折れ点を足す</title>
              </g>
            );
          })}
        {w.points.map((p, i) => (
          <rect
            key={i}
            className="ui waypoint"
            x={p.x - 4}
            y={p.y - 4}
            width={8}
            height={8}
            fill="#fff"
            stroke="#2563eb"
            strokeWidth={1.5}
            onPointerDown={(e) => startWaypointDrag(e, w.id, i, p)}
          >
            <title>ドラッグで動かす。ダブルクリックか右クリックで消す</title>
          </rect>
        ))}
      </g>
    );
  };

  /** その場で書く欄。図の文字と同じ位置・大きさに重ねる（拡大縮小にも合わせる） */
  const memoEditor = (m: Memo) => {
    const size = memoSize(m) * view.scale;
    const lineH = MEMO_LINE * size;
    const lines = m.text.split('\n');
    const pad = 3;
    const w = Math.max(4 * size, ...lines.map((l) => textWidth(l, size))) + 1.5 * size;
    return (
      <textarea
        className="memo-editor"
        autoFocus
        aria-label="メモ"
        value={m.text}
        wrap="off"
        spellCheck={false}
        style={{
          left: (m.x - view.x) * view.scale - pad - 1,
          // 行の中で文字は上下の真ん中に来るので、図の文字（ベースラインを 1 文字ぶん下に置く）より少し上になる。その分だけ下げる
          top: (m.y - view.y) * view.scale - (lineH - size) / 2 - pad - 1 + 0.13 * size,
          width: w + 2 * pad + 2,
          height: lines.length * lineH + 2 * pad + 2,
          padding: pad,
          fontSize: size,
          lineHeight: `${lineH}px`,
          fontFamily: FONT,
          color: MEMO_COLOR,
        }}
        onChange={(e) => props.onReplace(updateItem(doc, 'memos', m.id, { text: e.target.value }))}
        onBlur={() => finishEdit(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 日本語入力の変換中の Enter・Esc は変換に使う
          if (e.key === 'Escape') {
            e.preventDefault();
            finishEdit(true);
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            finishEdit(false);
          }
        }}
      />
    );
  };

  return (
    <div ref={wrapRef} className={`canvas-wrap mode-${tool.mode}`}>
      <svg
        ref={svgRef}
        width={size.w}
        height={size.h}
        viewBox={viewBox}
        onPointerDownCapture={onPointerDownCapture}
        onPointerDown={onPointerDownBg}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern id="grid" width={10} height={10} patternUnits="userSpaceOnUse">
            <circle cx={0} cy={0} r={0.7} fill="#cfd6df" />
          </pattern>
        </defs>
        <rect className="ui" x={view.x} y={view.y} width={size.w / view.scale} height={size.h / view.scale} fill="url(#grid)" />

        {/* 施工省略の枠 */}
        {doc.regions.map((r) => (
          <g key={r.id}>
            <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="none" stroke="#333" strokeWidth={1.2} strokeDasharray="12 4 3 4" />
            <text x={r.x + r.w - 6} y={r.y + 14} fontSize={11} fontFamily={FONT} textAnchor="end" fill="#333">
              {r.label}
            </text>
            <rect
              className="ui hit-stroke"
              x={r.x}
              y={r.y}
              width={r.w}
              height={r.h}
              fill="none"
              stroke={isSel('region', r.id) ? 'rgba(37,99,235,0.45)' : 'transparent'}
              strokeWidth={8}
              onPointerDown={(e) => {
                if (wireMode || tool.mode === 'place') return;
                startMove(e, 'region', r.id, { x: r.x, y: r.y });
              }}
            />
          </g>
        ))}

        {/* ボックス */}
        {doc.boxes.map((b) => {
          const hl = highlights.has(b.id);
          const sel = isSel('box', b.id);
          const common = {
            fill: 'rgba(255,255,255,0.001)',
            stroke: sel ? '#2563eb' : hl ? '#f97316' : '#222',
            strokeWidth: sel || hl ? 2.5 : 1.6,
            onPointerDown: (e: RPointerEvent) => {
              if (wireMode || tool.mode === 'place') return; // 背景のクリックとして扱う
              startMove(e, 'box', b.id, { x: b.x, y: b.y });
            },
          };
          return (
            <g key={b.id}>
              {b.kind === 'joint' ? (
                <circle cx={b.x} cy={b.y} r={b.size} {...common} />
              ) : (
                <rect x={b.x - b.size} y={b.y - b.size} width={b.size * 2} height={b.size * 2} {...common} />
              )}
              {/* プルボックスは四角に ×（JIS C 0303）。× は薄く描いて、中の接続点の邪魔をしない */}
              {b.kind === 'pull' && (
                <path
                  d={`M ${b.x - b.size} ${b.y - b.size} L ${b.x + b.size} ${b.y + b.size} M ${b.x + b.size} ${b.y - b.size} L ${b.x - b.size} ${b.y + b.size}`}
                  stroke="#cbd5e1"
                  strokeWidth={1.2}
                  pointerEvents="none"
                />
              )}
            </g>
          );
        })}

        {/* スイッチボックス（グループ） */}
        {groups.map(([name, g]) => (
          <g key={name} className="ui" pointerEvents="none">
            <rect x={g.x0 - 8} y={g.y0 - 8} width={g.x1 - g.x0 + 16} height={g.y1 - g.y0 + 16} rx={6} fill="none" stroke="#94a3b8" strokeDasharray="4 3" />
            <text x={g.x0 - 8} y={g.y0 - 12} fontSize={9} fontFamily={FONT} fill="#64748b">
              {name}
            </text>
          </g>
        ))}

        {/* 電線（後から引いたものほど手前） */}
        {doc.wires.map((w) => {
          const shape = wireShape(doc, w);
          if (!shape) return null;
          const d = shape.d;
          const mid = alongMid(shape.line);
          return (
            <g key={w.id}>
              {highlights.has(w.id) && !isSel('wire', w.id) && (
                <path className="ui" d={d} fill="none" stroke="rgba(249,115,22,0.5)" strokeWidth={9} strokeLinejoin="round" />
              )}
              {mates.has(w.id) && (
                <path className="ui" d={d} fill="none" stroke={BUNDLE_COLOR} strokeOpacity={0.28} strokeWidth={9} strokeLinejoin="round" />
              )}
              {pipeMates.has(w.id) && (
                <path className="ui" d={d} fill="none" stroke={PIPE_COLOR} strokeOpacity={0.28} strokeWidth={9} strokeLinejoin="round" />
              )}
              {wireStrokes(w, d)}
              {props.showColorLabels && COLOR_LABEL[w.color] && (
                <text x={mid.x + 4} y={mid.y - 4} fontSize={10} fontFamily={FONT} fill="#333" pointerEvents="none">
                  {COLOR_LABEL[w.color]}
                </text>
              )}
              <path
                className="ui hit-stroke"
                data-hit={hitAttr({ type: 'wire', id: w.id })}
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth={10}
                onPointerDown={(e) => pressWire(e, w.id)}
              />
            </g>
          );
        })}

        {/* 選んでいる電線は、ほかの電線と重なっていても見えるように、いちばん手前に描き直す（書き出しには入れない） */}
        {selWire && (
          <g className="ui" pointerEvents="none">
            <path d={selWire.shape.d} fill="none" stroke="rgba(37,99,235,0.35)" strokeWidth={9} strokeLinejoin="round" />
            {wireStrokes(selWire.w, selWire.shape.d)}
          </g>
        )}

        {/* ケーブルの楕円（囲んだ電線を 1 本のケーブルに通す）と、その横の種類・長さ。書き出しにも入れる */}
        {props.showBundles &&
          ovals.map(({ name, o, note }) => {
            const rows = bundleLabel(note);
            const text = rows.length > 0;
            const extra = Math.max(0, rows.length - 1) * BUNDLE_LINE;
            const lab = ovalLabel(o, note?.label, rows.length, BUNDLE_LINE);
            const sel = isSel('bundle', name);
            const rot = `rotate(${ovalAngle(o)} ${o.c.x} ${o.c.y})`;
            // 半角は textWidth の見積もり（0.6 文字ぶん）より少し広く出るので、選ぶ枠は 1 割半ほど広げる
            const tw = Math.max(0, ...rows.map((r) => textWidth(r, BUNDLE_FONT))) * 1.15;
            const tx = lab.anchor === 'start' ? lab.p.x : lab.p.x - tw / 2;
            const frame = { x: tx - 2, y: lab.p.y - BUNDLE_FONT, width: tw + 4, height: BUNDLE_FONT * 1.35 + extra };
            const away = !!note?.label && Math.hypot(note.label.x, note.label.y) > 1;
            // 引き出し線の先：右に書くときは行のまとまりの左の真ん中、上に書くときは最後の行の下
            const lead = lab.anchor === 'start' ? { x: lab.p.x - 2, y: lab.p.y - BUNDLE_FONT * 0.35 + extra / 2 } : { x: lab.p.x, y: lab.p.y + extra + 2 };
            const press = (part: 'oval' | 'label', orig: Point) => (e: RPointerEvent) => {
              if (tool.mode === 'place') return; // 背景のクリックとして扱う
              startBundleDrag(e, 'bundle', name, part, orig);
            };
            const hit = hitAttr({ type: 'bundle', id: name });
            return (
              <g key={`bundle-${name}`} pointerEvents={wireMode ? 'none' : undefined}>
                {sel && <ellipse className="ui" cx={o.c.x} cy={o.c.y} rx={o.rx + 2} ry={o.ry + 2} transform={rot} fill="none" stroke="rgba(37,99,235,0.45)" strokeWidth={4} />}
                <ellipse cx={o.c.x} cy={o.c.y} rx={o.rx} ry={o.ry} transform={rot} fill="none" stroke={BUNDLE_COLOR} strokeWidth={1.6} />
                {text && away && <line x1={lab.end.x} y1={lab.end.y} x2={lead.x} y2={lead.y} stroke={BUNDLE_COLOR} strokeWidth={1} />}
                {text && (
                  <text x={lab.p.x} y={lab.p.y} fontSize={BUNDLE_FONT} fontFamily={FONT} textAnchor={lab.anchor} fill={BUNDLE_TEXT} stroke="#fff" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
                    {rows.map((r, i) => (
                      <tspan key={i} x={lab.p.x} dy={i === 0 ? 0 : BUNDLE_LINE}>
                        {r}
                      </tspan>
                    ))}
                  </text>
                )}
                {text && sel && <rect className="ui" {...frame} rx={2} fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeWidth={0.8} />}
                <ellipse
                  className="ui"
                  data-hit={hit}
                  cx={o.c.x}
                  cy={o.c.y}
                  rx={o.rx}
                  ry={o.ry}
                  transform={rot}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={7}
                  onPointerDown={press('oval', note?.at ?? o.c)}
                >
                  <title>ケーブル {name}：ドラッグで電線に沿って動かす</title>
                </ellipse>
                {text && (
                  <rect className="ui" data-hit={hit} {...frame} fill="rgba(255,255,255,0.001)" onPointerDown={press('label', note?.label ?? { x: 0, y: 0 })}>
                    <title>ドラッグで離して書く（楕円から線を引く）</title>
                  </rect>
                )}
              </g>
            );
          })}

        {/* 管の円柱（囲んだ電線を 1 本の管に通す）と、その横の種類・長さ。書き出しにも入れる */}
        {props.showBundles &&
          pipes.map(({ name, o, pipe, note }) => {
            const rows = bundleLabel(note);
            const text = rows.length > 0;
            const extra = Math.max(0, rows.length - 1) * BUNDLE_LINE;
            const lab = ovalLabel(o, note?.label, rows.length, BUNDLE_LINE);
            const sel = isSel('conduit', name);
            const rot = `rotate(${ovalAngle(o)} ${pipe.top.x} ${pipe.top.y})`;
            const tw = Math.max(0, ...rows.map((r) => textWidth(r, BUNDLE_FONT))) * 1.15;
            const tx = lab.anchor === 'start' ? lab.p.x : lab.p.x - tw / 2;
            const frame = { x: tx - 2, y: lab.p.y - BUNDLE_FONT, width: tw + 4, height: BUNDLE_FONT * 1.35 + extra };
            const away = !!note?.label && Math.hypot(note.label.x, note.label.y) > 1;
            const lead = lab.anchor === 'start' ? { x: lab.p.x - 2, y: lab.p.y - BUNDLE_FONT * 0.35 + extra / 2 } : { x: lab.p.x, y: lab.p.y + extra + 2 };
            const press = (part: 'oval' | 'label', orig: Point) => (e: RPointerEvent) => {
              if (tool.mode === 'place') return; // 背景のクリックとして扱う
              startBundleDrag(e, 'conduit', name, part, orig);
            };
            const hit = hitAttr({ type: 'conduit', id: name });
            const outline = (
              <>
                <ellipse cx={pipe.top.x} cy={pipe.top.y} rx={o.rx} ry={o.ry} transform={rot} />
                <path d={pipe.d} />
              </>
            );
            return (
              <g key={`conduit-${name}`} pointerEvents={wireMode ? 'none' : undefined}>
                {sel && (
                  <g className="ui" fill="none" stroke="rgba(37,99,235,0.45)" strokeWidth={4}>
                    {outline}
                  </g>
                )}
                <g fill="none" stroke={PIPE_COLOR} strokeWidth={1.6}>
                  {outline}
                </g>
                {text && away && <line x1={lab.end.x} y1={lab.end.y} x2={lead.x} y2={lead.y} stroke={PIPE_COLOR} strokeWidth={1} />}
                {text && (
                  <text x={lab.p.x} y={lab.p.y} fontSize={BUNDLE_FONT} fontFamily={FONT} textAnchor={lab.anchor} fill={PIPE_TEXT} stroke="#fff" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
                    {rows.map((r, i) => (
                      <tspan key={i} x={lab.p.x} dy={i === 0 ? 0 : BUNDLE_LINE}>
                        {r}
                      </tspan>
                    ))}
                  </text>
                )}
                {text && sel && <rect className="ui" {...frame} rx={2} fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeWidth={0.8} />}
                <g className="ui" data-hit={hit} fill="none" stroke="transparent" strokeWidth={7} onPointerDown={press('oval', note?.at ?? o.c)}>
                  <title>管 {name}：ドラッグで電線に沿って動かす</title>
                  {outline}
                </g>
                {text && (
                  <rect className="ui" data-hit={hit} {...frame} fill="rgba(255,255,255,0.001)" onPointerDown={press('label', note?.label ?? { x: 0, y: 0 })}>
                    <title>ドラッグで離して書く（円柱から線を引く）</title>
                  </rect>
                )}
              </g>
            );
          })}

        {/* 線の横の種類（指定したとき。例：IV1.6）と長さ。書き出しにも入れる */}
        {props.showBundles &&
          doc.wires.map((w) => {
            const rows = wireLabel(w);
            if (rows.length === 0) return null;
            const shape = wireShape(doc, w);
            if (!shape) return null;
            const extra = Math.max(0, rows.length - 1) * BUNDLE_LINE;
            const lab = lineLabel(shape.line, rows.length, BUNDLE_LINE, w.labelOffset, avoidShapes);
            const tw = Math.max(0, ...rows.map((r) => textWidth(r, BUNDLE_FONT))) * 1.15;
            const tx = lab.anchor === 'middle' ? lab.p.x - tw / 2 : lab.p.x - tw;
            const frame = { x: tx - 2, y: lab.p.y - BUNDLE_FONT, width: tw + 4, height: BUNDLE_FONT * 1.35 + extra };
            const away = !!w.labelOffset && Math.hypot(w.labelOffset.x, w.labelOffset.y) > 1;
            // 引き出し線の先：下に書くときは 1 行目の上、左に書くときは行のまとまりの右の真ん中
            const lead = lab.anchor === 'middle' ? { x: lab.p.x, y: frame.y } : { x: lab.p.x + 2, y: lab.p.y - BUNDLE_FONT * 0.35 + extra / 2 };
            const sel = isSel('wire', w.id);
            return (
              <g key={`wl-${w.id}`} pointerEvents={wireMode ? 'none' : undefined}>
                {away && <line x1={lab.end.x} y1={lab.end.y} x2={lead.x} y2={lead.y} stroke={WIRE_TEXT} strokeWidth={0.8} />}
                <text x={lab.p.x} y={lab.p.y} fontSize={BUNDLE_FONT} fontFamily={FONT} textAnchor={lab.anchor} fill={WIRE_TEXT} stroke="#fff" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
                  {rows.map((r, i) => (
                    <tspan key={i} x={lab.p.x} dy={i === 0 ? 0 : BUNDLE_LINE}>
                      {r}
                    </tspan>
                  ))}
                </text>
                {sel && <rect className="ui" {...frame} rx={2} fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeWidth={0.8} />}
                <rect
                  className="ui"
                  data-hit={hitAttr({ type: 'wire', id: w.id })}
                  {...frame}
                  fill="rgba(255,255,255,0.001)"
                  onPointerDown={(e) => {
                    if (tool.mode === 'place') return; // 背景のクリックとして扱う
                    startWireLabelDrag(e, w.id, w.labelOffset ?? { x: 0, y: 0 });
                  }}
                >
                  <title>ドラッグで離して書く（線から引き出し線を引く）</title>
                </rect>
              </g>
            );
          })}

        {/* ケーブル・管の道具で引いている線と、横切っている電線（書き出しには入れない） */}
        {cut && (
          <g className="ui" pointerEvents="none">
            {crossedBy(cut.a, cut.b).map(({ id }) => {
              const w = doc.wires.find((x) => x.id === id);
              const shape = w && wireShape(doc, w);
              return shape ? <path key={id} d={shape.d} fill="none" stroke={cutColor} strokeOpacity={0.35} strokeWidth={9} strokeLinejoin="round" /> : null;
            })}
            <line x1={cut.a.x} y1={cut.a.y} x2={cut.b.x} y2={cut.b.y} stroke={cutColor} strokeWidth={1.5} strokeDasharray="5 3" />
          </g>
        )}

        {/* 器具 */}
        {doc.devices.map((dv) => {
          const bnd = deviceBounds(dv);
          const sel = isSel('device', dv.id);
          const hl = highlights.has(dv.id);
          return (
            <g key={dv.id}>
              {(sel || hl) && (
                <rect
                  className="ui"
                  x={bnd.x - 5}
                  y={bnd.y - 5}
                  width={bnd.w + 10}
                  height={bnd.h + 10}
                  rx={5}
                  fill={sel ? 'rgba(37,99,235,0.08)' : 'rgba(249,115,22,0.12)'}
                  stroke={sel ? '#2563eb' : '#f97316'}
                  strokeWidth={1.5}
                />
              )}
              <g
                data-hit={hitAttr({ type: 'device', id: dv.id })}
                onPointerDown={(e) => {
                  if (tool.mode === 'place') return;
                  startMove(e, 'device', dv.id, { x: dv.x, y: dv.y });
                }}
                style={{ cursor: 'move' }}
              >
                <DeviceBody device={dv} />
              </g>
              {dv.label && (
                <text x={bnd.x + bnd.w + 3} y={bnd.y + 8} fontSize={13} fontFamily={FONT} fontWeight={700} fill="#222">
                  {dv.label}
                </text>
              )}
              {terminalDefs(dv).map((t) => {
                const p = terminalPos(dv, t.id);
                if (!p) return null;
                const ep = { device: dv.id, terminal: t.id };
                const showLabel = !DEVICE_DEFS[dv.kind].ownLabels && !dv.substitute && DEVICE_DEFS[dv.kind].category !== '電源' && !['a', 'b'].includes(t.id) && !dv.kind.startsWith('switch');
                const lp = labelPos(dv, p);
                return (
                  <g key={t.id}>
                    <circle cx={p.x} cy={p.y} r={3} fill="#fff" stroke="#222" strokeWidth={1.2} />
                    {showLabel && (
                      <text x={lp.x} y={lp.y} fontSize={8} fontFamily={FONT} fill="#475569" textAnchor="middle" dominantBaseline="central">
                        {t.id}
                      </text>
                    )}
                    <circle
                      className={`ui term-hit${draft && sameEp(draft.from, ep) ? ' active' : ''}`}
                      data-hit={hitAttr({ type: 'device', id: dv.id })}
                      cx={p.x}
                      cy={p.y}
                      r={7}
                      onPointerDown={(e) => {
                        if (!wireMode) {
                          if (tool.mode === 'place') return;
                          startMove(e, 'device', dv.id, { x: dv.x, y: dv.y });
                          return;
                        }
                        e.stopPropagation();
                        clickEndpoint(ep);
                      }}
                    >
                      <title>{`${DEVICE_DEFS[dv.kind].name} ${dv.label} の端子 ${t.id}`}</title>
                    </circle>
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* ボックスの名前（右下）と接続材（左下）。電線より手前に、白い縁取りを付けて書き、電線と重なっても読めるようにする。
            丸は弧の外になる高さ、四角は下の辺の下に書く */}
        {doc.boxes.map((b) => {
          const y = b.y + b.size + (b.kind === 'joint' ? 4 : 14);
          return (
            <g key={b.id} pointerEvents="none">
              <text x={b.x + b.size * 0.75} y={y} fontSize={13} fontFamily={FONT} fontWeight={700} fill="#222" {...HALO} strokeWidth={2.5}>
                {b.label}
              </text>
              <text className="ui" x={b.x - b.size * 0.75} y={y} fontSize={9} fontFamily={FONT} fill="#64748b" textAnchor="end" {...HALO}>
                {ruleShort(b)}
              </text>
            </g>
          );
        })}

        {/* 接続点 */}
        {doc.joints.map((j) => {
          const sel = isSel('joint', j.id);
          const hl = highlights.has(j.id);
          const active = draft && 'joint' in draft.from && draft.from.joint === j.id;
          return (
            <g key={j.id}>
              {(sel || hl || active) && <circle className="ui" cx={j.x} cy={j.y} r={9} fill={sel || active ? 'rgba(37,99,235,0.25)' : 'rgba(249,115,22,0.35)'} />}
              {j.method === 'connector' ? (
                <>
                  <rect x={j.x - 5} y={j.y - 5} width={10} height={10} fill="#fff" stroke="#222" strokeWidth={1.2} />
                  <circle cx={j.x} cy={j.y} r={2.8} fill="#222" />
                </>
              ) : (
                <circle cx={j.x} cy={j.y} r={4.2} fill="#222" />
              )}
              {(() => {
                const n = jointNotes.get(j.id);
                return (
                  n && (
                    // 白い縁取りで、電線と重なっても読めるようにする
                    <text x={n.x} y={n.y} fontSize={NOTE_SIZE} fontFamily={FONT} fill="#1d4ed8" textAnchor={n.anchor} {...HALO} pointerEvents="none">
                      {n.text}
                    </text>
                  )
                );
              })()}
              <circle
                className="ui term-hit"
                data-hit={hitAttr({ type: 'joint', id: j.id })}
                cx={j.x}
                cy={j.y}
                r={8}
                onPointerDown={(e) => {
                  if (wireMode) {
                    e.stopPropagation();
                    clickEndpoint({ joint: j.id });
                    return;
                  }
                  if (tool.mode === 'place') return;
                  startMove(e, 'joint', j.id, { x: j.x, y: j.y });
                }}
              />
            </g>
          );
        })}

        {/* メモ（器具や電線より手前。配線中は下の端子をクリックできるように素通りさせる） */}
        {doc.memos.map((m) => {
          if (edit?.id === m.id) return null; // 書いている間は、書く欄だけを出す
          const size = memoSize(m);
          const b = memoBounds(m);
          const empty = !m.text.trim();
          const frame = { x: b.x - 4, y: b.y - 3, width: b.w + 8, height: b.h + 6 };
          return (
            <g key={m.id} pointerEvents={wireMode ? 'none' : undefined}>
              {isSel('memo', m.id) && <rect className="ui" {...frame} rx={3} fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeWidth={1.2} />}
              {/* 白い縁取りで、下の電線と重なっても読めるようにする */}
              <text
                className={empty ? 'ui' : undefined}
                fontSize={size}
                fontFamily={FONT}
                fill={empty ? '#94a3b8' : MEMO_COLOR}
                stroke="#fff"
                strokeWidth={size / 4}
                strokeLinejoin="round"
                paintOrder="stroke"
                pointerEvents="none"
              >
                {(empty ? MEMO_EMPTY : m.text).split('\n').map((line, i) => (
                  <tspan key={i} x={m.x} y={memoBaseline(m, i)}>
                    {line}
                  </tspan>
                ))}
              </text>
              <rect
                className="ui memo-hit"
                data-hit={hitAttr({ type: 'memo', id: m.id })}
                {...frame}
                fill="rgba(255,255,255,0.001)"
                onPointerDown={(e) => {
                  if (tool.mode === 'place') return; // 背景のクリックとして扱う
                  startMove(e, 'memo', m.id, { x: m.x, y: m.y });
                }}
              >
                <title>ドラッグで動かす。ダブルクリックか Enter で書き直す</title>
              </rect>
            </g>
          );
        })}

        {/* 選んでいる電線のつまみ。器具や接続点より手前に置いて、いつでもつかめるようにする */}
        {selWire && wireHandles(selWire.w, selWire.shape)}

        {/* 描きかけの電線 */}
        {draft && draftFrom && (
          <path
            className="ui"
            d={shapeOf([draftFrom, ...draft.points, cursor], props.wireLook.style, props.wireLook.rounded, outDir(doc, draft.from)).d}
            fill="none"
            stroke={props.wireColor === 'white' ? '#8a8a8a' : WIRE_STYLE[props.wireColor].stroke}
            strokeWidth={2}
            strokeDasharray="6 4"
            pointerEvents="none"
          />
        )}
      </svg>
      {editMemo && memoEditor(editMemo)}
      <div className="canvas-hud">
        <button type="button" onClick={fit} title="全体を表示">
          全体表示
        </button>
        <span>{Math.round(view.scale * 100)}%</span>
        {wireMode && <span className="hint">{draft ? 'つなぐ先の端子・接続点をクリック（ボックスの中なら接続点を作る、外なら折れ点）。Esc で取り消し' : '端子か接続点をクリックして配線を始める（ボックスの中の空きをクリックすると接続点を作る）'}</span>}
        {tool.mode === 'place' && (
          <span className="hint">
            {tool.item.kind === 'memo'
              ? 'メモを書く場所をクリック'
              : tool.item.kind === 'cable'
                ? cutMsg || '1 本のケーブルにする電線（同じ区間の 2〜3 本）を、横切るようにドラッグ。横切った所に楕円を描く。Esc で終わる'
                : tool.item.kind === 'conduit'
                  ? cutMsg || '1 本の管に通す電線（同じ区間）を、横切るようにドラッグ。ケーブルの心線は丸ごと入れる。横切った所に円柱を描く。Esc で終わる'
                  : '置く場所をクリック'}
          </span>
        )}
        {edit && <span className="hint">Enter で改行。Ctrl+Enter か図のほかの所をクリックで決定、Esc で取り消し。空にすると消える</span>}
        {tool.mode === 'select' && stack && selection && stack.key === hitAttr(selection) && (
          <span className="hint">{`ここには ${stack.n} 個重なっています（いま手前から ${stack.i + 1} 番目）。同じ所をもう一度クリックすると、後ろのものを選びます`}</span>
        )}
      </div>
    </div>
  );
}

/** 端子名を、端子から器具の外側へ少しずらした位置に置く */
function labelPos(device: Device, p: Point): Point {
  const dx = p.x - device.x;
  const dy = p.y - device.y;
  if (Math.abs(dy) >= Math.abs(dx)) return { x: p.x + (dx >= 0 ? 7 : -7), y: p.y + Math.sign(dy) * 7 };
  // 接地極付コンセントの縦に並んだ端子（上が L、下が W）は、下の端子の名前を下に書く
  const below = (device.kind === 'outlet' || device.kind === 'outletExposed') && dy > 0;
  return { x: p.x + Math.sign(dx) * 8, y: p.y + (below ? 7 : -7) };
}
