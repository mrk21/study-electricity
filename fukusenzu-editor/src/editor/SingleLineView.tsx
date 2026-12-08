// 単線図のビュー（見るだけ）。複線図から作った単線図（model/singleLine.ts）を、試験の配線図に近い形で描く。
// 記号は、令和 8 年度 技能試験 候補問題（K_R08K.pdf）の配線図に合わせた。そこに出てこない器具は、名前を書いた四角で描く。
// 記号をクリックするとその器具やボックスを、線をクリックするとその管（円柱）かケーブル（楕円）か電線を選ぶ。

import type { ReactNode } from 'react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Device, Doc, Point } from '../model/types.ts';
import type { Selection } from './editorTypes.ts';
import type { SLPlace, SLRun } from '../model/singleLine.ts';
import { buildSingleLine, runLabel } from '../model/singleLine.ts';
import { DEVICE_DEFS, lightFixture, outletNote } from '../model/devices.ts';
import { isSubstitute } from '../model/substitute.ts';
import { FONT } from './symbols.tsx';
import { textWidth } from './docOps.ts';

interface Props {
  doc: Doc;
  selection: Selection;
  onSelect(sel: Selection): void;
}

const INK = '#111827';
const SEL = '#2563eb';
const NG = '#dc2626';
const GUESS = '#94a3b8';
/** 試験の配線図の線は太い */
const LINE_W = 2.6;
const LABEL_FONT = 10;

// ---------------------------------------------------------------- 記号

/** 記号：中心が (0, 0)。hh は縦の半分（スイッチボックスで縦に並べるのに使う）、hw は横の半分（記号の文字を右に置くのに使う） */
interface Sym {
  draw(ink: string): ReactNode;
  hh: number;
  hw: number;
  /** 記号の右下に書く名前（イ、Hイ、Rイ…） */
  name: string;
  /** 名前の下に書く傍記（3、4、A、2 E…） */
  note?: string;
  /** 並べるときに、隣とすき間をあけない（スイッチの ● と表示灯の ○） */
  tight?: boolean;
}

const txt = (s: string, size: number, ink: string, dy = 0.36) => (
  <text x={0} y={size * dy} fontSize={size} fontFamily={FONT} fontWeight={700} textAnchor="middle" fill={ink} stroke="none">
    {s}
  </text>
);

/** 名前を書いた四角（候補問題の配線図にない器具。B・BE・TS は配線図と同じ） */
const boxed = (s: string, name = '', note?: string): Sym => {
  const w = Math.max(22, textWidth(s, 10) + 10);
  return {
    draw: (ink) => (
      <>
        <rect x={-w / 2} y={-9} width={w} height={18} fill="#fff" stroke={ink} strokeWidth={1.6} />
        {txt(s, 10, ink)}
      </>
    ),
    hh: 9,
    hw: w / 2,
    name,
    note,
  };
};

const earthLines = (ink: string, y = 0, s = 1) => (
  <>
    <line x1={-8 * s} y1={y} x2={8 * s} y2={y} stroke={ink} strokeWidth={1.6} />
    <line x1={-5 * s} y1={y + 4 * s} x2={5 * s} y2={y + 4 * s} stroke={ink} strokeWidth={1.6} />
    <line x1={-2 * s} y1={y + 8 * s} x2={2 * s} y2={y + 8 * s} stroke={ink} strokeWidth={1.6} />
  </>
);

function lightSym(d: Device): Sym {
  const f = lightFixture(d);
  const name = d.label;
  if (f === 'fluorescent' || f === 'fluorescentWall') {
    // 蛍光灯：横長の四角に丸（候補問題 No.1・No.5）。壁付は丸の上半分を黒く（複線図の記号と同じ）
    return {
      draw: (ink) => (
        <>
          <rect x={-24} y={-4} width={48} height={8} fill="#fff" stroke={ink} strokeWidth={1.6} />
          <circle r={9} fill="#fff" stroke={ink} strokeWidth={1.6} />
          {f === 'fluorescentWall' && <path d="M -9 0 A 9 9 0 0 1 9 0 Z" fill={ink} />}
        </>
      ),
      hh: 9,
      hw: 24,
      name,
    };
  }
  // ほかの照明器具は、複線図の記号と同じ形を小さくしたもの
  const r = 11;
  const k = Math.SQRT1_2;
  const text = { ceiling: 'CL', chandelier: 'CH', downlight: 'DL' }[f as string];
  return {
    draw: (ink) => (
      <>
        {f === 'fanCeiling' ? (
          <rect x={-r} y={-r} width={r * 2} height={r * 2} fill="#fff" stroke={ink} strokeWidth={1.6} />
        ) : (
          <circle r={r} fill="#fff" stroke={ink} strokeWidth={1.6} />
        )}
        {f === 'wall' && <path d={`M 0 ${-r} A ${r} ${r} 0 0 0 0 ${r} Z`} fill={ink} />}
        {f === 'pendant' && <line x1={-r} y1={0} x2={r} y2={0} stroke={ink} strokeWidth={1.4} />}
        {f === 'outdoor' && (
          <>
            <circle r={6} fill="none" stroke={ink} strokeWidth={1.2} />
            {[
              [1, 1],
              [-1, 1],
              [-1, -1],
              [1, -1],
            ].map(([c, s]) => (
              <line key={`${c}${s}`} x1={6 * k * c} y1={6 * k * s} x2={r * k * c} y2={r * k * s} stroke={ink} strokeWidth={1.2} />
            ))}
          </>
        )}
        {text && txt(text, 8, ink)}
        {(f === 'fan' || f === 'fanCeiling') && (
          <>
            <circle cx={-r / 2} r={r / 2} fill="none" stroke={ink} strokeWidth={1.2} />
            <circle cx={r / 2} r={r / 2} fill="none" stroke={ink} strokeWidth={1.2} />
          </>
        )}
      </>
    ),
    hh: r,
    hw: r,
    name,
  };
}

function symbolFor(d: Device): Sym {
  const label = d.label;
  const dot = (prefix = '', note?: string): Sym => ({ draw: (ink) => <circle r={5.5} fill={ink} />, hh: 5.5, hw: 5.5, name: prefix + label, note, tight: true });
  switch (d.kind) {
    case 'switch':
      return dot();
    case 'switchH':
      return dot('H');
    case 'switch3':
      return dot('', '3');
    case 'switch4':
      return dot('', '4');
    case 'switchL':
      // 確認表示灯内蔵：● のすぐ右に L（令和 8 年度上期 筆記の配線図 ③）
      return dot('L');
    case 'switchP':
      // プルスイッチ：● のすぐ右に P（同じ配線図の台所）
      return dot('P');
    case 'remoteSwitch':
      return dot('R');
    case 'autoBlink':
      // 候補問題 No.13：● に「A（3A）」。定格はエディタにないので A だけ
      return dot('', 'A');
    case 'pilot':
      return { draw: (ink) => <circle r={5.5} fill="#fff" stroke={ink} strokeWidth={1.6} />, hh: 5.5, hw: 5.5, name: label, tight: true };
    case 'outlet':
    case 'outletExposed': {
      // 埋込コンセント：丸に縦線 2 本、壁の側の半分を黒く（向きは器具の向き）
      const note = [outletNote(d), d.kind === 'outletExposed' ? '露出形' : ''].filter(Boolean).join(' ');
      return {
        draw: (ink) => (
          <g transform={d.rotation ? `rotate(${d.rotation})` : undefined}>
            <circle r={10} fill="#fff" stroke={ink} strokeWidth={1.6} />
            <path d="M -10 0 A 10 10 0 0 0 10 0 Z" fill={ink} />
            <line x1={-3.2} y1={-6.5} x2={-3.2} y2={0} stroke={ink} strokeWidth={1.6} />
            <line x1={3.2} y1={-6.5} x2={3.2} y2={0} stroke={ink} strokeWidth={1.6} />
          </g>
        ),
        hh: 10,
        hw: 10,
        name: label,
        note: note || undefined,
      };
    }
    case 'receptacle':
      return {
        draw: (ink) => (
          <>
            <circle r={13} fill="#fff" stroke={ink} strokeWidth={1.6} />
            {txt('R', 15, ink)}
          </>
        ),
        hh: 13,
        hw: 13,
        name: label,
      };
    case 'ceilingRd':
      return {
        draw: (ink) => (
          <>
            <circle r={13} fill="#fff" stroke={ink} strokeWidth={1.6} />
            {txt('( )', 11, ink)}
          </>
        ),
        hh: 13,
        hw: 13,
        name: label,
      };
    case 'ceilingSq':
      return {
        draw: (ink) => (
          <>
            <rect x={-19} y={-10} width={38} height={20} fill="#fff" stroke={ink} strokeWidth={1.6} />
            {txt('( )', 11, ink)}
          </>
        ),
        hh: 10,
        hw: 19,
        name: label,
      };
    case 'light':
      return lightSym(d);
    case 'timeSwitch':
      return boxed('TS', label);
    case 'breaker':
      return boxed('B', label);
    case 'elcb':
      return boxed('BE', label);
    case 'meter':
      return boxed('Wh', label);
    case 'motor':
      return {
        draw: (ink) => (
          <>
            <circle r={13} fill="#fff" stroke={ink} strokeWidth={1.6} />
            {txt('M', 13, ink)}
          </>
        ),
        hh: 13,
        hw: 13,
        name: label,
      };
    case 'ground':
      if (isSubstitute(d)) {
        // 接地端子（ET）：丸の中に接地の記号（候補問題 No.5）
        return {
          draw: (ink) => (
            <>
              <circle r={10} fill="#fff" stroke={ink} strokeWidth={1.6} />
              <line x1={0} y1={-7} x2={0} y2={-2} stroke={ink} strokeWidth={1.4} />
              {earthLines(ink, -2, 0.75)}
            </>
          ),
          hh: 10,
          hw: 10,
          name: label,
        };
      }
      // 接地極：接地の記号と ED（候補問題はどれも D 種）
      return { draw: (ink) => <>{earthLines(ink, -4)}</>, hh: 8, hw: 8, name: label, note: 'ED' };
    case 'remoteRelay':
      return { draw: (ink) => <polygon points="-5,-6 6,0 -5,6" fill={ink} />, hh: 6, hw: 6, name: label, tight: true };
    case 'pushButton':
      // 押しボタン：四角に黒丸（JIS C 0303。令和 8 年度上期 筆記の配線図の玄関）
      return {
        draw: (ink) => (
          <>
            <rect x={-8} y={-8} width={16} height={16} fill="#fff" stroke={ink} strokeWidth={1.6} />
            <circle r={4} fill={ink} />
          </>
        ),
        hh: 8,
        hw: 8,
        name: label,
      };
    case 'chime':
      // チャイム：四角に音符（同じ配線図）
      return {
        draw: (ink) => (
          <>
            <rect x={-8} y={-8} width={16} height={16} fill="#fff" stroke={ink} strokeWidth={1.6} />
            <ellipse cx={-1.5} cy={3.5} rx={2.8} ry={2} transform="rotate(-20 -1.5 3.5)" fill={ink} />
            <line x1={1.1} y1={3} x2={1.1} y2={-5.5} stroke={ink} strokeWidth={1.3} />
          </>
        ),
        hh: 8,
        hw: 8,
        name: label,
      };
    case 'bellTrans':
      // ベル変圧器：丸に T、傍記 B（JIS C 0303。試験の配線図はチャイムにつながる丸に T だけで、B を書かないこともある）
      return {
        draw: (ink) => (
          <>
            <circle r={9} fill="#fff" stroke={ink} strokeWidth={1.6} />
            {txt('T', 11, ink)}
          </>
        ),
        hh: 9,
        hw: 9,
        name: label,
        note: 'B',
      };
    case 'remoteTrans':
      return {
        draw: (ink) => (
          <>
            <circle r={9} fill="#fff" stroke={ink} strokeWidth={1.6} />
            {txt('T', 11, ink)}
          </>
        ),
        hh: 9,
        hw: 9,
        name: label,
        note: 'R',
      };
    default:
      return boxed(DEVICE_DEFS[d.kind].short, label);
  }
}

// ---------------------------------------------------------------- 線

type Side = 'L' | 'R' | 'U' | 'D';
const sideTo = (from: Point, to: Point): Side =>
  Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? (to.x > from.x ? 'R' : 'L') : to.y > from.y ? 'D' : 'U';

/**
 * 線の道筋を決める。ほぼそろっていれば直線。ずれが小さく、ボックスの記号の中で横（縦）にずらせば済むなら、ずらして直線。
 * それ以外は、ボックスから横に出て器具に縦に入る L 字（候補問題の配線図の多くと同じ）を先に試す。ボックスのその側からもう線が
 * 出ていれば、縦に出て縦に入る Z 字にする。器具に横から入るのは、器具の左からだけ（右には記号の名前を書くので）。
 * used：ボックスごとの、線が出ている側
 */
function route(a: Point, b: Point, aBox: boolean, bBox: boolean, used: Map<Point, Set<Side>>): Point[] {
  if (bBox && !aBox) return route(b, a, true, false, used).reverse();
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const mark = (pts: Point[]) => {
    if (aBox) used.get(a)?.add(sideTo(a, pts[1]));
    if (bBox) used.get(b)?.add(sideTo(b, pts[pts.length - 2]));
    return pts;
  };
  if (Math.abs(dx) < 4 || Math.abs(dy) < 4) return mark([a, b]);
  const SHIFT = 12; // ボックスの記号（半径 16）の中でずらしてよい量
  const vertical = Math.abs(dy) >= Math.abs(dx);
  if (aBox && vertical && Math.abs(dx) <= SHIFT) return mark([{ x: b.x, y: a.y }, b]);
  if (aBox && !vertical && Math.abs(dy) <= SHIFT) return mark([{ x: a.x, y: b.y }, b]);
  const my = (a.y + b.y) / 2;
  const mx = (a.x + b.x) / 2;
  const viaH = [a, { x: b.x, y: a.y }, b]; // a から横、b へ縦
  const viaV = [a, { x: a.x, y: b.y }, b]; // a から縦、b へ横
  const zV = [a, { x: a.x, y: my }, { x: b.x, y: my }, b]; // 縦に出て縦に入る
  const zH = [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]; // 横に出て横に入る
  const candidates =
    aBox && !bBox
      ? [viaH, ...(vertical ? [zV] : []), ...(b.x > a.x ? [viaV, zH] : []), zV]
      : [viaH, viaV, vertical ? zV : zH];
  const free = (pts: Point[]) =>
    (!aBox || !used.get(a)?.has(sideTo(a, pts[1]))) && (!bBox || !used.get(b)?.has(sideTo(b, pts[pts.length - 2])));
  return mark(candidates.find(free) ?? candidates[0]);
}

/** 角を丸めた道筋の path */
function roundedPath(pts: Point[], r = 12): string {
  const toward = (p: Point, q: Point, d: number) => {
    const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const k = Math.min(d, l / 2) / l;
    return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
  };
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p1 = toward(pts[i], pts[i - 1], r);
    const p2 = toward(pts[i], pts[i + 1], r);
    d += ` L ${p1.x} ${p1.y} Q ${pts[i].x} ${pts[i].y} ${p2.x} ${p2.y}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

/** 文字を置く線分：いちばん長い線分の真ん中 */
function labelSpot(pts: Point[]): { p: Point; vertical: boolean } {
  let best = { p: pts[0], vertical: false, l: -1 };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > best.l) best = { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, vertical: Math.abs(b.y - a.y) > Math.abs(b.x - a.x), l };
  }
  return best;
}

const SOURCE_TEXT: Record<string, string[]> = {
  source100: ['電源', '1φ2W', '100V'],
  source200: ['電源', '1φ2W', '200V'],
  source3p: ['電源', '3φ3W', '200V'],
  source1p3w: ['電源', '1φ3W', '100/200V'],
};

// ---------------------------------------------------------------- ビュー

interface Placed {
  place: SLPlace;
  /** 図の上の位置（複線図の位置を縮めたもの） */
  at: Point;
  /** 器具ごとの記号と中心 */
  items: { d: Device; sym: Sym; x: number; y: number }[];
  isBox: boolean;
  source?: string[];
}

function arrange(place: SLPlace, at: Point): Placed {
  const isBox = !!place.box || place.key.startsWith('j:');
  const d0 = place.devices[0];
  if (d0 && place.devices.length === 1 && SOURCE_TEXT[d0.kind]) return { place, at, items: [], isBox, source: SOURCE_TEXT[d0.kind] };
  const syms = place.devices.map((d) => ({ d, sym: symbolFor(d) }));
  // スイッチボックスの器具は、上から順に縦に並べる（● と ○ はすき間なし）
  const gap = (i: number) => (i === 0 || (syms[i].sym.tight && syms[i - 1].sym.tight) ? 0 : 3);
  const total = syms.reduce((s, x, i) => s + x.sym.hh * 2 + gap(i), 0);
  let y = at.y - total / 2;
  const items = syms.map((s, i) => {
    y += gap(i);
    const cy = y + s.sym.hh;
    y += s.sym.hh * 2;
    return { ...s, x: at.x, y: cy };
  });
  return { place, at, items, isBox };
}

export function SingleLineView({ doc, selection, onSelect }: Props) {
  const sl = useMemo(() => buildSingleLine(doc), [doc]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 800, h: 600 });
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // 複線図の位置を、画面に収まるように縮める（記号と文字の大きさはそのまま。複線図はボックスが大きく間が広いので）
  const shown = sl.places.filter((p) => p.devices.length > 0 || p.box || p.key.startsWith('j:'));
  const wx = [...shown.map((p) => p.x), ...doc.regions.flatMap((r) => [r.x, r.x + r.w])];
  const wy = [...shown.map((p) => p.y), ...doc.regions.flatMap((r) => [r.y, r.y + r.h])];
  const empty = shown.length === 0;
  const x0 = Math.min(...wx);
  const y0 = Math.min(...wy);
  const ww = Math.max(...wx) - x0 || 1;
  const wh = Math.max(...wy) - y0 || 1;
  const M = 80; // 記号と文字の分の余白
  const f = Math.min(1.2, Math.max(0.4, Math.min((box.w - M * 2) / ww, (box.h - M * 2 - 80) / wh)));
  const T = (p: Point): Point => ({ x: M + (p.x - x0) * f, y: M + (p.y - y0) * f });
  const width = ww * f + M * 2;
  const height = wh * f + M * 2;

  const placed = new Map(sl.places.map((p) => [p.key, arrange(p, T(p))]));
  // ボックスとだけつながる器具が、ボックスのほぼ真上・真下・真横にあれば、そろえて直線にする（配線図はそう描く）
  const runCount = new Map<string, number>();
  for (const r of sl.runs) for (const k of [r.a, r.b]) runCount.set(k, (runCount.get(k) ?? 0) + 1);
  const ALIGN = 40;
  for (const r of sl.runs) {
    const [pa, pb] = [placed.get(r.a) as Placed, placed.get(r.b) as Placed];
    const [bx, dv] = pa.isBox && !pb.isBox ? [pa, pb] : pb.isBox && !pa.isBox ? [pb, pa] : [];
    if (!bx || !dv || runCount.get(dv.place.key) !== 1) continue;
    const dx = dv.at.x - bx.at.x;
    const dy = dv.at.y - bx.at.y;
    let at: Point | undefined;
    if (Math.abs(dx) > 0 && Math.abs(dx) <= ALIGN && Math.abs(dy) > Math.abs(dx) * 2) at = { x: bx.at.x, y: dv.at.y };
    else if (Math.abs(dy) > 0 && Math.abs(dy) <= ALIGN && Math.abs(dx) > Math.abs(dy) * 2) at = { x: dv.at.x, y: bx.at.y };
    if (at) placed.set(dv.place.key, arrange(dv.place, at));
  }
  const used = new Map<Point, Set<Side>>();
  for (const p of placed.values()) if (p.isBox) used.set(p.at, new Set());
  // 直線になるものを先に引いて、ボックスのその側をふさぐ
  const straight = (r: SLRun) => {
    const a = (placed.get(r.a) as Placed).at;
    const b = (placed.get(r.b) as Placed).at;
    return Math.abs(a.x - b.x) < 4 || Math.abs(a.y - b.y) < 4 ? 0 : 1;
  };
  const runs = [...sl.runs]
    .sort((r1, r2) => straight(r1) - straight(r2))
    .map((run) => {
      const a = placed.get(run.a) as Placed;
      const b = placed.get(run.b) as Placed;
      const pts = route(a.at, b.at, a.isBox, b.isBox, used);
      return { run, pts, label: runLabel(run), spot: labelSpot(pts) };
    });

  // 選んでいるもの
  const selDevice = selection?.type === 'device' ? selection.id : undefined;
  const selBox = selection?.type === 'box' ? selection.id : undefined;
  const runSelected = (run: SLRun) =>
    (selection?.type === 'bundle' && run.cables.some((c) => c.bundle === selection.id)) ||
    (selection?.type === 'conduit' && run.cables.some((c) => c.conduit === selection.id)) ||
    (selection?.type === 'wire' && run.wires.some((x) => x.id === selection.id));
  const pickRun = (run: SLRun) => {
    const p = run.cables.find((c) => c.conduit)?.conduit;
    const b = run.cables.find((c) => c.bundle)?.bundle;
    if (p) onSelect({ type: 'conduit', id: p });
    else if (b) onSelect({ type: 'bundle', id: b });
    else if (run.wires[0]) onSelect({ type: 'wire', id: run.wires[0].id });
  };

  const problems = sl.runs.filter((r) => r.problem);
  const guessed = runs.some((r) => r.label.spec.some((s) => s.guessed));

  return (
    <div ref={wrapRef} className="circuit-view">
      {empty ? (
        <p className="circuit-empty">器具とボックスを置いて電線でつなぐと、ここに単線図ができます。</p>
      ) : (
        <svg
          className="circuit-svg single-line-svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelect(null);
          }}
        >
          {/* 施工省略の枠（一点鎖線） */}
          {doc.regions.map((r) => {
            const p = T(r);
            return (
              <g key={r.id} pointerEvents="none">
                <rect x={p.x} y={p.y} width={r.w * f} height={r.h * f} fill="none" stroke={INK} strokeWidth={1} strokeDasharray="12 4 3 4" />
                <text x={p.x + r.w * f} y={p.y - 4} fontSize={11} fontFamily={FONT} textAnchor="end" fill={INK}>
                  {r.label}
                </text>
              </g>
            );
          })}

          {/* 線（ケーブル） */}
          {runs.map(({ run, pts }) => {
            const ink = runSelected(run) ? SEL : run.problem ? NG : INK;
            const d = roundedPath(pts);
            return (
              <g key={run.key} onClick={() => pickRun(run)} style={{ cursor: 'pointer' }}>
                <path d={d} fill="none" stroke={ink} strokeWidth={LINE_W} strokeDasharray={run.missing ? '8 5' : undefined} />
                <path d={d} fill="none" stroke="transparent" strokeWidth={12}>
                  {run.problem && <title>{run.problem}</title>}
                </path>
              </g>
            );
          })}

          {/* ボックス */}
          {[...placed.values()].map((p) => {
            const b = p.place.box;
            if (!b) {
              if (!p.place.key.startsWith('j:')) return null;
              return <circle key={p.place.key} cx={p.at.x} cy={p.at.y} r={3} fill={INK} />;
            }
            const ink = selBox === b.id ? SEL : INK;
            const clip = `sl-clip-${b.id}`;
            return (
              <g key={b.id} transform={`translate(${p.at.x} ${p.at.y})`} onClick={() => onSelect({ type: 'box', id: b.id })} style={{ cursor: 'pointer' }}>
                {b.kind === 'joint' ? (
                  <>
                    {/* VVF 用ジョイントボックス：斜線の入った丸 */}
                    <clipPath id={clip}>
                      <circle r={16} />
                    </clipPath>
                    <circle r={16} fill="#fff" stroke={ink} strokeWidth={2} />
                    <g clipPath={`url(#${clip})`}>
                      {[-12, -6, 0, 6, 12].map((k) => (
                        <line key={k} x1={-20 + k} y1={20 + k} x2={20 + k} y2={-20 + k} stroke={ink} strokeWidth={1.8} />
                      ))}
                    </g>
                    <circle r={16} fill="none" stroke={ink} strokeWidth={2} />
                  </>
                ) : (
                  <>
                    <rect x={-16} y={-16} width={32} height={32} fill="#fff" stroke={ink} strokeWidth={2} />
                    {b.kind === 'pull' && (
                      <>
                        <line x1={-16} y1={-16} x2={16} y2={16} stroke={ink} strokeWidth={1.4} />
                        <line x1={-16} y1={16} x2={16} y2={-16} stroke={ink} strokeWidth={1.4} />
                      </>
                    )}
                  </>
                )}
                {b.label && (
                  <text x={18} y={26} fontSize={11} fontFamily={FONT} fill={ink}>
                    {b.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* 線の文字：種類（楕円に書いたもの > 単線図の表 > 推定）と長さ */}
          {runs.map(({ run, label, spot }) => {
            if (label.spec.length === 0 && !label.length) return null;
            const { p, vertical } = spot;
            const ink = runSelected(run) ? SEL : run.problem ? NG : INK;
            const rot = vertical ? `rotate(-90 ${p.x} ${p.y})` : undefined;
            return (
              <g key={`l-${run.key}`} transform={rot} pointerEvents="none" fontFamily={FONT} fontSize={LABEL_FONT} textAnchor="middle">
                <text x={p.x} y={p.y - 6} fill={ink} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                  {label.spec.map((s, i) => (
                    <tspan key={i} fill={run.problem || runSelected(run) ? ink : s.guessed ? GUESS : INK}>
                      {i > 0 ? '、' : ''}
                      {s.text}
                    </tspan>
                  ))}
                </text>
                {label.length && (
                  <text x={p.x} y={p.y + 14} fill={ink} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                    {label.length}
                  </text>
                )}
              </g>
            );
          })}

          {/* 器具 */}
          {[...placed.values()].map((p) => {
            if (p.source) {
              const d = p.place.devices[0];
              const ink = selDevice === d.id ? SEL : INK;
              const lw = Math.max(...p.source.map((s) => textWidth(s, 11))) + 8;
              return (
                <g key={p.place.key} onClick={() => onSelect({ type: 'device', id: d.id })} style={{ cursor: 'pointer' }}>
                  <rect x={p.at.x - lw / 2} y={p.at.y - 22} width={lw} height={44} fill="#fff" />
                  {p.source.map((s, i) => (
                    <text key={s} x={p.at.x} y={p.at.y - 9 + i * 13} fontSize={11} fontFamily={FONT} textAnchor="middle" fill={ink} fontWeight={i === 0 ? 700 : 400}>
                      {s}
                    </text>
                  ))}
                </g>
              );
            }
            return p.items.map(({ d, sym, x, y }) => {
              const ink = selDevice === d.id ? SEL : INK;
              return (
                <g key={d.id} transform={`translate(${x} ${y})`} onClick={() => onSelect({ type: 'device', id: d.id })} style={{ cursor: 'pointer' }}>
                  <rect x={-sym.hw - 3} y={-sym.hh - 3} width={sym.hw * 2 + 6} height={sym.hh * 2 + 6} fill="transparent" />
                  {sym.draw(ink)}
                  {sym.name && (
                    <text x={sym.hw + 2} y={sym.hh * 0.4 + 4} fontSize={10} fontFamily={FONT} fill={ink}>
                      {sym.name}
                    </text>
                  )}
                  {sym.note && (
                    <text x={sym.hw + 2} y={sym.hh * 0.4 + (sym.name ? 15 : 4)} fontSize={9} fontFamily={FONT} fill={ink}>
                      {sym.note === 'ED' ? (
                        <>
                          E<tspan fontSize={7} dy={2}>D</tspan>
                        </>
                      ) : (
                        sym.note
                      )}
                    </text>
                  )}
                </g>
              );
            });
          })}
        </svg>
      )}
      {!empty && (
        <div className="circuit-notes">
          <div className="muted">
            複線図の電線から作った単線図です（見るだけ）。線に書くケーブルの種類と長さは、ケーブルの楕円に書いたもの、なければ「問題」タブの単線図のケーブルの表から取ります。
            管の円柱で囲んだ電線は「IV1.6×3(E19)」のように、中身のあとに括弧で管を書きます。
            {guessed && ' 灰色の種類は、どちらにも書いていないので、電線の本数と太さから推定したものです。'}
            記号をクリックするとその器具を、線をクリックするとその管かケーブルを選びます。
          </div>
          {problems.map((r) => (
            <div key={r.key} className="ng">
              {r.problem}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
