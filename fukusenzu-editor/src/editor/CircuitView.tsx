// 電気回路図のビュー。複線図のつながりから描く（circuit.ts、circuitLayout.ts）。見るだけで、編集はしない。
// 記号をクリックすると、複線図の同じ器具を選ぶ（プロパティに出る）。

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Doc } from '../model/types.ts';
import type { Selection } from './editorTypes.ts';
import { buildCircuit } from '../model/circuit.ts';
import type { Prim } from '../model/circuitLayout.ts';
import { layoutCircuit } from '../model/circuitLayout.ts';
import { FONT } from './symbols.tsx';

interface Props {
  doc: Doc;
  selection: Selection;
  onSelect(sel: Selection): void;
}

const INK = '#1f2937';
const SEL = '#2563eb';
const MUTED = '#64748b';

export function CircuitView({ doc, selection, onSelect }: Props) {
  const circuit = useMemo(() => buildCircuit(doc), [doc]);
  const layout = useMemo(() => layoutCircuit(circuit), [circuit]);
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

  // 画面に収まる大きさ（小さい回路を大きくしすぎない、大きい回路は小さくしすぎずにスクロール）
  const pad = 24;
  const scale = Math.min(1.6, Math.max(0.6, Math.min((box.w - pad * 2) / layout.width, (box.h - pad * 2 - 90) / layout.height)));
  const selDevice = selection?.type === 'device' ? selection.id : undefined;
  const pick = (device?: string) => (device ? () => onSelect({ type: 'device', id: device }) : undefined);
  const empty = circuit.sections.length === 0 && circuit.threePhase.length === 0;
  const notes: { key: string; label: string; items: { device: string; name: string }[]; cls: string }[] = [
    ...circuit.problems.map((p) => ({ key: p, label: p, items: [], cls: 'ng' })),
    ...(circuit.leftovers.length > 0
      ? [{ key: 'left', label: '回路図の形にできなかった器具（つなぎ方を回路チェックで確かめてください）', items: circuit.leftovers, cls: 'ng' }]
      : []),
    ...(circuit.unwired.length > 0 ? [{ key: 'unwired', label: 'まだつないでいない器具', items: circuit.unwired, cls: '' }] : []),
  ];

  return (
    <div ref={wrapRef} className="circuit-view">
      {empty ? (
        <p className="circuit-empty">電源を置いて、器具とつなぐと、ここに電気回路図ができます。</p>
      ) : (
        <svg
          className="circuit-svg"
          width={layout.width * scale + pad * 2}
          height={layout.height * scale + pad * 2}
          viewBox={`${-pad / scale} ${-pad / scale} ${layout.width + (pad * 2) / scale} ${layout.height + (pad * 2) / scale}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelect(null);
          }}
        >
          {layout.prims.map((p, i) => (
            <PrimView key={i} prim={p} selected={deviceOf(p) !== undefined && deviceOf(p) === selDevice} onClick={pick(deviceOf(p))} />
          ))}
        </svg>
      )}
      {(notes.length > 0 || circuit.omitted.length > 0) && (
        <div className="circuit-notes">
          {notes.map((n) => (
            <div key={n.key} className={n.cls}>
              {n.label}
              {n.items.length > 0 && '：'}
              {n.items.map((it, i) => (
                <span key={it.device}>
                  {i > 0 && '、'}
                  <button type="button" className="link" onClick={() => onSelect({ type: 'device', id: it.device })}>
                    {it.name}
                  </button>
                </span>
              ))}
            </div>
          ))}
          {circuit.omitted.length > 0 && <div className="muted">描いていないもの：{circuit.omitted.join('、')}</div>}
        </div>
      )}
    </div>
  );
}

const deviceOf = (p: Prim) => (p.p === 'text' || p.p === 'sym' ? p.device : undefined);

function PrimView({ prim: p, selected, onClick }: { prim: Prim; selected: boolean; onClick?: () => void }) {
  const ink = selected ? SEL : INK;
  const clickable = onClick ? { onClick, style: { cursor: 'pointer' } } : {};
  switch (p.p) {
    case 'line':
      return <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={INK} strokeWidth={p.dash ? 1 : 1.6} strokeDasharray={p.dash ? '4 3' : undefined} />;
    case 'dot':
      return <circle cx={p.x} cy={p.y} r={3} fill={INK} />;
    case 'text':
      return (
        <text
          x={p.x}
          y={p.y}
          textAnchor={p.anchor ?? 'start'}
          fontSize={p.small ? 9 : 11}
          fontFamily={FONT}
          fill={selected ? SEL : p.small ? MUTED : INK}
          fontWeight={selected ? 700 : 400}
          {...clickable}
        >
          {p.text}
        </text>
      );
    case 'sym':
      return (
        <g {...clickable} stroke={ink} strokeWidth={selected ? 2.2 : 1.6} fill="none" transform={orientOf(p)}>
          {onClick && <rect x={p.x - 16} y={p.y - 16} width={32} height={32 + (p.dy ?? 0)} fill="transparent" stroke="none" transform={hitShift(p)} />}
          <Symbol prim={p} ink={ink} />
        </g>
      );
  }
}

/** 縦の線に入れる記号（接点、3 路、4 路、四角）は、横向きの形を回す：横の x が縦（orient の向き）、横の y が右になる */
const TURNS = new Set(['contact', 'spdt', 'four', 'box']);
function orientOf(p: Extract<Prim, { p: 'sym' }>): string | undefined {
  if (!p.orient || !TURNS.has(p.kind)) return undefined;
  return `translate(${p.x} ${p.y}) matrix(0 ${p.orient} 1 0 0 0) translate(${-p.x} ${-p.y})`;
}

/** 3 路スイッチは共通の端子から片側に広がるので、クリックの範囲もそちらへずらす */
function hitShift(p: Extract<Prim, { p: 'sym' }>): string | undefined {
  if (p.kind === 'spdt') return `translate(${(p.dir ?? 1) * 18} 0)`;
  return undefined;
}

const term = (x: number, y: number) => <circle cx={x} cy={y} r={2.3} fill="#fff" />;

function Symbol({ prim: p, ink }: { prim: Extract<Prim, { p: 'sym' }>; ink: string }) {
  const { x, y } = p;
  switch (p.kind) {
    case 'contact':
      // 開いた接点（a 接点）：左の端子から右上へ倒れたレバー
      return (
        <>
          <line x1={x - 10} y1={y - 1} x2={x + 12} y2={y - 10} />
          {term(x - 12, y)}
          {term(x + 12, y)}
        </>
      );
    case 'spdt': {
      // 3 路：共通の端子から、上の端子（同じ行）と下の端子（下の行へ下りる）のどちらかへ倒れる
      const d = p.dir ?? 1;
      const dy = p.dy ?? 54;
      return (
        <>
          <line x1={x + d * 30} y1={y} x2={x + d * 36} y2={y} />
          <polyline points={`${x + d * 30},${y + 14} ${x + d * 36},${y + 14} ${x + d * 36},${y + dy}`} />
          <line x1={x + d * 2} y1={y - 1} x2={x + d * 28} y2={y - 6} />
          {term(x, y)}
          {term(x + d * 30, y)}
          {term(x + d * 30, y + 14)}
        </>
      );
    }
    case 'four': {
      // 4 路：実線が「まっすぐ」、点線が「たすき掛け」
      const dy = p.dy ?? 54;
      return (
        <>
          <line x1={x - 18} y1={y} x2={x - 12} y2={y} />
          <line x1={x - 18} y1={y + dy} x2={x - 12} y2={y + dy} />
          <line x1={x + 12} y1={y} x2={x + 18} y2={y} />
          <line x1={x + 12} y1={y + dy} x2={x + 18} y2={y + dy} />
          <line x1={x - 12} y1={y} x2={x + 12} y2={y} />
          <line x1={x - 12} y1={y + dy} x2={x + 12} y2={y + dy} />
          <line x1={x - 12} y1={y} x2={x + 12} y2={y + dy} strokeDasharray="3 3" strokeWidth={1} />
          <line x1={x - 12} y1={y + dy} x2={x + 12} y2={y} strokeDasharray="3 3" strokeWidth={1} />
          {term(x - 12, y)}
          {term(x - 12, y + dy)}
          {term(x + 12, y)}
          {term(x + 12, y + dy)}
        </>
      );
    }
    case 'lamp':
    case 'pilot': {
      const r = p.kind === 'lamp' ? 10 : 7;
      const k = r * 0.7;
      return (
        <>
          <circle cx={x} cy={y} r={r} fill="#fff" />
          <line x1={x - k} y1={y - k} x2={x + k} y2={y + k} />
          <line x1={x - k} y1={y + k} x2={x + k} y2={y - k} />
        </>
      );
    }
    case 'outlet':
      return (
        <>
          <circle cx={x} cy={y} r={10} fill="#fff" />
          <line x1={x - 3.5} y1={y - 4.5} x2={x - 3.5} y2={y + 4.5} />
          <line x1={x + 3.5} y1={y - 4.5} x2={x + 3.5} y2={y + 4.5} />
        </>
      );
    case 'box':
      return <rect x={x - 14} y={y - 6} width={28} height={12} fill="#fff" />;
    case 'motor':
      return (
        <>
          <circle cx={x} cy={y} r={14} fill="#fff" />
          <text x={x} y={y + 4.5} textAnchor="middle" fontSize={13} fontFamily={FONT} stroke="none" fill={ink}>
            M
          </text>
        </>
      );
    case 'terminal':
      // 電源の端子（筆記試験の図の ○）
      return <circle cx={x} cy={y} r={3} fill="#fff" />;
    case 'ground':
      return (
        <>
          <line x1={x} y1={y} x2={x} y2={y + 9} />
          <line x1={x - 7} y1={y + 9} x2={x + 7} y2={y + 9} />
          <line x1={x - 4.5} y1={y + 12} x2={x + 4.5} y2={y + 12} />
          <line x1={x - 2} y1={y + 15} x2={x + 2} y2={y + 15} />
        </>
      );
  }
}
