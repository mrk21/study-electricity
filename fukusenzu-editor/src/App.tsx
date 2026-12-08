import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Doc, WireColor, WireSize, WireStyle } from './model/types.ts';
import { COLOR_NAMES, WIRE_COLORS, WIRE_SIZES, emptyDoc, lookPatch } from './model/types.ts';
import { checkDoc } from './model/check.ts';
import type { AiReview } from './model/aiFormat.ts';
import { sampleNo1 } from './model/sample.ts';
import type { Selection, Tool } from './editor/editorTypes.ts';
import { Canvas } from './editor/Canvas.tsx';
import { CircuitView } from './editor/CircuitView.tsx';
import { contentBounds, deleteSelection, rotateDevice } from './editor/docOps.ts';
import { WIRE_STYLE } from './editor/symbols.tsx';
import { Palette } from './ui/Palette.tsx';
import { PropertyPanel } from './ui/PropertyPanel.tsx';
import { CheckPanel } from './ui/CheckPanel.tsx';
import { SingleLineView } from './editor/SingleLineView.tsx';
import { ReviewPanel } from './ui/ReviewPanel.tsx';
import { ProblemPanel } from './ui/ProblemPanel.tsx';
import { ConvertDialog } from './ui/ConvertDialog.tsx';
import type { AiSettings, ProgressEvent } from './api.ts';
import { healthApi, reviewApi } from './api.ts';
import { loadLinks } from './linkFiles.ts';
import { FilesPanel } from './ui/FilesPanel.tsx';
import { INDEX_KEY, deleteDoc, docKey, listDocs, loadDoc, migrateLegacy, newDocId, normalizeDoc, saveDoc } from './storage.ts';

const SETTINGS_KEY = 'fukusenzu-editor:settings';

/** 開くファイルを決める。?doc=<id> ならそのファイル、?new なら新しいファイル、どちらもなければ最後に保存したファイル */
function initialDoc(): { id: string; doc: Doc; saved: boolean } {
  migrateLegacy();
  const params = new URLSearchParams(location.search);
  if (params.has('new')) return { id: newDocId(), doc: emptyDoc(), saved: true };
  const want = params.get('doc');
  if (want) {
    const d = loadDoc(want);
    return d ? { id: want, doc: d, saved: true } : { id: want, doc: emptyDoc(), saved: true };
  }
  for (const e of listDocs()) {
    const d = loadDoc(e.id);
    if (d) return { id: e.id, doc: d, saved: true };
  }
  return { id: newDocId(), doc: sampleNo1(), saved: false };
}

/** 新しく引く電線の線の形（ツールバーの選択肢）。ブラウザに覚えておく */
const WIRE_LOOK_KEY = 'fukusenzu-editor:wireLook';
const WIRE_LOOKS: { value: string; label: string; look: WireLook }[] = [
  { value: 'straight', label: '直線', look: { style: 'straight', rounded: false } },
  { value: 'straight-r', label: '直線（角丸）', look: { style: 'straight', rounded: true } },
  { value: 'orthogonal', label: '直角', look: { style: 'orthogonal', rounded: false } },
  { value: 'orthogonal-r', label: '直角（角丸）', look: { style: 'orthogonal', rounded: true } },
  { value: 'curved', label: '曲線', look: { style: 'curved', rounded: false } },
];
type WireLook = { style: WireStyle; rounded: boolean };
const lookValue = (l: WireLook) => `${l.style}${l.rounded && l.style !== 'curved' ? '-r' : ''}`;

function loadWireLook(): WireLook {
  try {
    const v = localStorage.getItem(WIRE_LOOK_KEY);
    return WIRE_LOOKS.find((x) => x.value === v)?.look ?? WIRE_LOOKS[0].look;
  } catch {
    return WIRE_LOOKS[0].look;
  }
}

function loadSettings(): AiSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return { model: String(s.model ?? ''), effort: String(s.effort ?? '') };
  } catch {
    return { model: '', effort: '' };
  }
}

function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '_') || 'fukusenzu';

type Tab = 'props' | 'check' | 'review' | 'problem' | 'files';

/** 別のタブとの関係：同じファイルを開いている、別のタブで変更された */
type Conflict = 'open' | 'changed' | null;

export function App() {
  const [init] = useState(initialDoc);
  const [docId, setDocId] = useState(init.id);
  const [hist, setHist] = useState(() => ({ past: [] as Doc[], present: init.doc, future: [] as Doc[] }));
  const doc = hist.present;
  // 保存（または読み込み）した時点の doc。同じなら保存しない（開いただけの新規ファイルを一覧に増やさない）
  const savedDocRef = useRef<Doc | null>(init.saved ? init.doc : null);
  // 最後に自分で書いた JSON。別のタブの書き込みと見分ける
  const lastJsonRef = useRef<string | undefined>(undefined);
  const docIdRef = useRef(docId);
  docIdRef.current = docId;
  const [conflict, setConflict] = useState<Conflict>(null);
  const [docsVersion, setDocsVersion] = useState(0);
  const tabId = useMemo(() => newDocId(), []);
  const docRef = useRef(doc);
  docRef.current = doc;
  const dragSnap = useRef<Doc | null>(null);

  const [selection, setSelection] = useState<Selection>(null);
  const [tool, setTool] = useState<Tool>({ mode: 'select' });
  const [wireColor, setWireColor] = useState<WireColor>('black');
  const [wireSize, setWireSize] = useState<WireSize>('1.6');
  const [wireLook, setWireLook] = useState<WireLook>(loadWireLook);
  const [highlights, setHighlights] = useState<Set<string>>(new Set());
  // 複線図を描くか、そこから作った単線図・電気回路図を見るか
  const [view, setView] = useState<'wiring' | 'single' | 'circuit'>('wiring');
  // 配線や器具を置く操作を選んだら、複線図に戻る
  useEffect(() => {
    if (tool.mode !== 'select') setView('wiring');
  }, [tool.mode]);
  const [showColorLabels, setShowColorLabels] = useState(false);
  const [showBundles, setShowBundles] = useState(true);
  const [fitSignal, setFitSignal] = useState(0);
  const [tab, setTab] = useState<Tab>('check');
  const [convertOpen, setConvertOpen] = useState(false);
  const [settings, setSettings] = useState<AiSettings>(loadSettings);
  const [health, setHealth] = useState<{ ok: boolean; version?: string; error?: string; apiKeyIgnored?: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [review, setReview] = useState<(AiReview & { costUsd?: number; model?: string }) | null>(null);
  const [reviewRunning, setReviewRunning] = useState(false);
  const [reviewStatus, setReviewStatus] = useState('');
  const [reviewProgress, setReviewProgress] = useState<ProgressEvent | null>(null);
  const [reviewError, setReviewError] = useState('');
  const reviewAc = useRef<AbortController | null>(null);

  const commit = useCallback((next: Doc) => {
    setHist((h) => (next === h.present ? h : { past: [...h.past.slice(-199), h.present], present: next, future: [] }));
  }, []);
  const replace = useCallback((next: Doc) => setHist((h) => ({ ...h, present: next })), []);
  const dragStart = useCallback(() => {
    dragSnap.current = docRef.current;
  }, []);
  const dragEnd = useCallback(() => {
    const snap = dragSnap.current;
    dragSnap.current = null;
    setHist((h) => (!snap || snap === h.present ? h : { past: [...h.past.slice(-199), snap], present: h.present, future: [] }));
  }, []);
  const undo = useCallback(() => {
    setHist((h) => (h.past.length === 0 ? h : { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }));
  }, []);
  const redo = useCallback(() => {
    setHist((h) => (h.future.length === 0 ? h : { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }));
  }, []);

  const report = useMemo(() => checkDoc(doc), [doc]);

  // 自動保存（ファイルごと）。問題のファイルが大きくて入らないときは、それを除いて保存する
  const saveNow = useCallback((id: string, d: Doc) => {
    if (d === savedDocRef.current) return;
    const r = saveDoc(id, d);
    savedDocRef.current = d;
    lastJsonRef.current = r.json;
    setDocsVersion((n) => n + 1);
    setNotice(
      r.status === 'ok'
        ? ''
        : r.status === 'without-reference'
          ? '問題のファイルが大きいので、ブラウザへの自動保存からは外しました。「保存」で JSON に書き出すと残ります。'
          : 'ブラウザに自動保存できませんでした。',
    );
  }, []);
  useEffect(() => {
    const t = setTimeout(() => saveNow(docId, doc), 400);
    return () => clearTimeout(t);
  }, [doc, docId, saveNow]);
  // タブを閉じる・移るときは、待たずに保存する
  useEffect(() => {
    const flush = () => saveNow(docIdRef.current, docRef.current);
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [saveNow]);

  // URL とタブの題名を、開いているファイルに合わせる
  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.delete('new');
    url.searchParams.set('doc', docId);
    history.replaceState(null, '', url);
  }, [docId]);
  useEffect(() => {
    document.title = `${doc.title || '無題'} - 複線図エディタ`;
  }, [doc.title]);

  // 別のタブ：同じファイルを開いていないか（BroadcastChannel）、このファイルを書き換えていないか（storage イベント）
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('fukusenzu-editor');
    ch.onmessage = (e: MessageEvent) => {
      const m = e.data as { type: string; doc: string; tab: string };
      if (!m || m.doc !== docId || m.tab === tabId) return;
      if (m.type === 'open') ch.postMessage({ type: 'here', doc: docId, tab: tabId });
      setConflict((c) => c ?? 'open');
    };
    ch.postMessage({ type: 'open', doc: docId, tab: tabId });
    return () => ch.close();
  }, [docId, tabId]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === INDEX_KEY) setDocsVersion((n) => n + 1);
      if (e.key === docKey(docId) && e.newValue !== null && e.newValue !== lastJsonRef.current) setConflict('changed');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [docId]);

  /** 別のファイルに切り替える。今のファイルは待たずに保存してから */
  const switchDoc = useCallback(
    (id: string, next: Doc, alreadySaved: boolean) => {
      saveNow(docIdRef.current, docRef.current);
      savedDocRef.current = alreadySaved ? next : null;
      lastJsonRef.current = undefined;
      setDocId(id);
      setHist({ past: [], present: next, future: [] });
      setConflict(null);
      setSelection(null);
      setReview(null);
      setHighlights(new Set());
      setFitSignal((n) => n + 1);
    },
    [saveNow],
  );
  const reloadFromStorage = () => {
    const d = loadDoc(docId);
    if (d) {
      savedDocRef.current = d;
      setHist({ past: [], present: d, future: [] });
      setSelection(null);
    }
    setConflict(null);
  };
  const duplicate = () => switchDoc(newDocId(), { ...docRef.current, title: `${docRef.current.title}（複製）` }, false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const docs = useMemo(() => listDocs(), [docsVersion, docId]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* 保存できなくても動く */
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(WIRE_LOOK_KEY, lookValue(wireLook));
    } catch {
      /* 保存できなくても動く */
    }
  }, [wireLook]);

  useEffect(() => {
    healthApi().then(setHealth);
  }, []);

  // 選んでいたものが消えたら選択を外す
  useEffect(() => {
    if (!selection) return;
    const bundles = [...new Set(doc.wires.map((w) => w.bundle).filter(Boolean))].map((id) => ({ id }));
    const conduits = [...new Set(doc.wires.map((w) => w.conduit).filter(Boolean))].map((id) => ({ id }));
    const lists = { device: doc.devices, box: doc.boxes, joint: doc.joints, wire: doc.wires, region: doc.regions, memo: doc.memos, bundle: bundles, conduit: conduits };
    if (!lists[selection.type].some((x) => x.id === selection.id)) setSelection(null);
  }, [doc, selection]);

  const deleteSelected = useCallback(() => {
    if (!selection) return;
    commit(deleteSelection(docRef.current, selection));
    setSelection(null);
  }, [selection, commit]);

  const rotateSelected = useCallback(() => {
    if (selection?.type === 'device') commit(rotateDevice(docRef.current, selection.id));
  }, [selection, commit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod) {
        return;
      } else if (e.key === 'Delete' || (e.key === 'Backspace' && tool.mode !== 'wire')) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'v' || e.key === 'V') {
        setTool({ mode: 'select' });
      } else if (e.key === 'w' || e.key === 'W') {
        setTool({ mode: 'wire' });
      } else if (e.key === 't' || e.key === 'T') {
        setTool({ mode: 'place', item: { kind: 'memo' } });
      } else if (e.key === 'c' || e.key === 'C') {
        setTool({ mode: 'place', item: { kind: 'cable' } });
      } else if (e.key === 'p' || e.key === 'P') {
        setTool({ mode: 'place', item: { kind: 'conduit' } });
      } else if (e.key === 'r' || e.key === 'R') {
        rotateSelected();
      } else if (e.key >= '1' && e.key <= '5') {
        setWireColor(WIRE_COLORS[Number(e.key) - 1]);
      } else if (e.key === 'Escape') {
        if (tool.mode === 'place') setTool({ mode: 'select' });
        setHighlights(new Set());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, undo, redo, deleteSelected, rotateSelected]);

  const focus = (targets: string[]) => {
    // 代用の端子台から展開した器具の id は「端子台の id#区画」なので、# の前を強調する
    setHighlights(new Set(targets.map((t) => t.split('#')[0])));
  };

  const runReview = async () => {
    setReviewRunning(true);
    setReviewError('');
    setReviewProgress(null);
    setReviewStatus('');
    const ac = new AbortController();
    reviewAc.current = ac;
    try {
      const cur = docRef.current;
      if (cur.links.length > 0) setReviewStatus('URL のファイルを読み込み中');
      const linked = await loadLinks(cur.links);
      if (ac.signal.aborted) throw new Error('中止しました。');
      const done = await reviewApi(
        { ...cur, reference: [...cur.reference, ...linked] },
        settings,
        (e) => {
          if (e.type === 'status') setReviewStatus(e.message);
          else setReviewProgress(e);
        },
        ac.signal,
      );
      setReview({ ...done.review, costUsd: done.costUsd, model: done.model });
    } catch (e) {
      setReviewError(ac.signal.aborted ? '中止しました。' : (e as Error).message);
    } finally {
      setReviewRunning(false);
      reviewAc.current = null;
    }
  };

  const exportSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.querySelectorAll('.ui').forEach((el) => el.remove());
    const b = contentBounds(doc);
    const pad = 30;
    clone.setAttribute('viewBox', `${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`);
    clone.setAttribute('width', String(Math.round(b.w + pad * 2)));
    clone.setAttribute('height', String(Math.round(b.h + pad * 2)));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', String(b.x - pad));
    bg.setAttribute('y', String(b.y - pad));
    bg.setAttribute('width', String(b.w + pad * 2));
    bg.setAttribute('height', String(b.h + pad * 2));
    bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    download(`${safeName(doc.title)}.svg`, 'image/svg+xml', new XMLSerializer().serializeToString(clone));
  };

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const d = normalizeDoc(JSON.parse(await file.text()));
      if (!d) throw new Error('複線図エディタの JSON ではありません。');
      switchDoc(newDocId(), d, false);
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const errors = report.issues.filter((i) => i.level === 'error').length;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'props', label: 'プロパティ' },
    { id: 'check', label: `回路チェック${errors ? `（${errors}）` : ''}` },
    { id: 'review', label: 'AI 添削' },
    { id: 'problem', label: `問題${doc.reference.length + doc.links.length ? `（${doc.reference.length + doc.links.length}）` : ''}` },
    { id: 'files', label: 'ファイル' },
  ];

  return (
    <div className="app">
      <header className="toolbar">
        <input className="title" value={doc.title} onChange={(e) => replace({ ...doc, title: e.target.value })} />
        <div className="group">
          <button type="button" onClick={() => switchDoc(newDocId(), emptyDoc(), true)} title="今の図はそのまま保存され、「ファイル」タブから開けます">
            新規
          </button>
          <button type="button" onClick={() => fileRef.current?.click()}>
            開く
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => openFile(e.target.files?.[0])} />
          <button type="button" onClick={() => download(`${safeName(doc.title)}.fukusenzu.json`, 'application/json', JSON.stringify(doc, null, 2))}>
            保存
          </button>
          <button type="button" onClick={exportSvg}>
            SVG
          </button>
          <button
            type="button"
            onClick={() => switchDoc(newDocId(), sampleNo1(), false)}
            title="サンプルを新しいファイルとして開きます"
          >
            サンプル
          </button>
        </div>
        <div className="group">
          <button type="button" onClick={undo} disabled={hist.past.length === 0} title="Ctrl+Z">
            ↶
          </button>
          <button type="button" onClick={redo} disabled={hist.future.length === 0} title="Ctrl+Y">
            ↷
          </button>
        </div>
        <div className="group">
          <button type="button" className={tool.mode === 'select' ? 'active' : ''} onClick={() => setTool({ mode: 'select' })} title="V">
            選択
          </button>
          <button type="button" className={tool.mode === 'wire' ? 'active' : ''} onClick={() => setTool({ mode: 'wire' })} title="W">
            配線
          </button>
          <button
            type="button"
            className={tool.mode === 'place' && tool.item.kind === 'memo' ? 'active' : ''}
            onClick={() => setTool({ mode: 'place', item: { kind: 'memo' } })}
            title="図に文字のメモ（電線の長さなど）を書く（T）。置いた所でそのまま書ける"
          >
            メモ
          </button>
          <button
            type="button"
            className={tool.mode === 'place' && tool.item.kind === 'cable' ? 'active' : ''}
            onClick={() => setTool({ mode: 'place', item: { kind: 'cable' } })}
            title="1 本のケーブルに通す電線を、横切るようにドラッグして楕円で囲む（C）。楕円をクリックすると種類と長さを書ける"
          >
            ケーブル
          </button>
          <button
            type="button"
            className={tool.mode === 'place' && tool.item.kind === 'conduit' ? 'active' : ''}
            onClick={() => setTool({ mode: 'place', item: { kind: 'conduit' } })}
            title="1 本の管（金属管、PF 管など）に通す電線を、横切るようにドラッグして円柱で囲む（P）。ケーブルの心線は丸ごと入れる。円柱をクリックすると種類（E19 など）と長さを書ける"
          >
            管
          </button>
          {WIRE_COLORS.map((c, i) => (
            <button
              key={c}
              type="button"
              className={`swatch ${wireColor === c ? 'active' : ''}`}
              title={`${COLOR_NAMES[c]}（${i + 1}）`}
              onClick={() => setWireColor(c)}
            >
              <span style={{ background: WIRE_STYLE[c].stroke, borderColor: WIRE_STYLE[c].outline ?? WIRE_STYLE[c].stroke }} />
              {COLOR_NAMES[c].slice(0, 2)}
            </button>
          ))}
          <select value={wireSize} onChange={(e) => setWireSize(e.target.value as WireSize)} title="電線の太さ">
            {WIRE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}mm
              </option>
            ))}
          </select>
          <select
            value={lookValue(wireLook)}
            onChange={(e) => setWireLook(WIRE_LOOKS.find((x) => x.value === e.target.value)?.look ?? WIRE_LOOKS[0].look)}
            title="新しく引く電線の線の形"
            aria-label="線の形"
          >
            {WIRE_LOOKS.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
          <label className="check small">
            <input type="checkbox" checked={showColorLabels} onChange={(e) => setShowColorLabels(e.target.checked)} />
            色の文字
          </label>
          <label className="check small" title="ケーブルの楕円（囲んだ電線を 1 本のケーブルに通す）と管の円柱（囲んだ電線を 1 本の管に通す）と、その横の種類・長さ、線の横の種類・長さを図に出す">
            <input type="checkbox" checked={showBundles} onChange={(e) => setShowBundles(e.target.checked)} />
            ケーブル・管・線
          </label>
        </div>
        <div className="group">
          <button type="button" className="primary" onClick={() => setConvertOpen(true)}>
            単線図から変換（AI）
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              setTab('review');
              runReview();
            }}
            disabled={reviewRunning}
          >
            添削（AI）
          </button>
          <select value={settings.model} onChange={(e) => setSettings({ ...settings, model: e.target.value })} title="claude -p のモデル">
            <option value="">モデル：既定</option>
            <option value="opus">opus</option>
            <option value="sonnet">sonnet</option>
            <option value="fable">fable</option>
            <option value="haiku">haiku</option>
          </select>
          <select value={settings.effort} onChange={(e) => setSettings({ ...settings, effort: e.target.value })} title="effort">
            <option value="">effort：既定</option>
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
            <option value="xhigh">xhigh</option>
            <option value="max">max</option>
          </select>
          <span className={`health ${health?.ok ? 'ok' : health ? 'ng' : ''}`} title={health?.error ?? (health?.apiKeyIgnored ? 'ANTHROPIC_API_KEY は使わず、サブスクリプションで動かします' : '')}>
            {health ? (health.ok ? `● ${health.version}` : '● claude が使えません') : '…'}
          </span>
        </div>
      </header>
      {notice && <div className="notice">{notice}</div>}
      {conflict && (
        <div className="notice conflict">
          {conflict === 'open'
            ? 'このファイルは別のタブでも開いています。両方で編集すると、あとから保存したほうが残ります。'
            : '別のタブでこのファイルが変更されました。このタブで編集を続けると、別のタブの変更を上書きします。'}
          {conflict === 'changed' && (
            <button type="button" onClick={reloadFromStorage}>
              読み込み直す
            </button>
          )}
          <button type="button" onClick={duplicate}>
            このタブでは複製を編集する
          </button>
          <button type="button" onClick={() => setConflict(null)}>
            閉じる
          </button>
        </div>
      )}
      <main className="main">
        <Palette
          tool={tool}
          onPick={(item) => {
            setTool({ mode: 'place', item });
          }}
        />
        <div className="view-area">
          <div className="view-tabs">
            <button type="button" className={view === 'wiring' ? 'active' : ''} onClick={() => setView('wiring')}>
              複線図
            </button>
            <button type="button" className={view === 'single' ? 'active' : ''} onClick={() => setView('single')} title="複線図の電線から作った単線図（見るだけ）">
              単線図
            </button>
            <button type="button" className={view === 'circuit' ? 'active' : ''} onClick={() => setView('circuit')} title="複線図のつながりから描いた電気回路図（見るだけ）">
              回路図
            </button>
            {view === 'circuit' && <span className="muted small">複線図のつながりから描いた電気回路図です（見るだけ）。記号をクリックすると、その器具を選びます。</span>}
          </div>
          {view === 'single' && (
            <SingleLineView
              doc={doc}
              selection={selection}
              onSelect={(s) => {
                setSelection(s);
                if (s) setTab('props');
              }}
            />
          )}
          {view === 'circuit' && (
            <CircuitView
              doc={doc}
              selection={selection}
              onSelect={(s) => {
                setSelection(s);
                if (s) setTab('props');
              }}
            />
          )}
          <div className="view-body" style={view !== 'wiring' ? { display: 'none' } : undefined}>
            <Canvas
              doc={doc}
              selection={selection}
              tool={tool}
              wireColor={wireColor}
              wireSize={wireSize}
              wireLook={wireLook}
              highlights={highlights}
              showColorLabels={showColorLabels}
              showBundles={showBundles}
              fitSignal={fitSignal}
              svgRef={svgRef}
              onSelect={(s) => {
                setSelection(s);
                if (s) setTab('props');
              }}
              onCommit={commit}
              onReplace={replace}
              onDragStart={dragStart}
              onDragEnd={dragEnd}
              onToolDone={() => setTool({ mode: 'select' })}
            />
          </div>
        </div>
        <aside className="side">
          <nav className="tabs">
            {tabs.map((t) => (
              <button key={t.id} type="button" className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>
          {tab === 'props' && <PropertyPanel doc={doc} selection={selection} onCommit={commit} onDelete={deleteSelected} onRotate={rotateSelected} />}
          {tab === 'check' && <CheckPanel report={report} onFocus={focus} />}
          {tab === 'review' && (
            <ReviewPanel
              review={review}
              running={reviewRunning}
              status={reviewStatus}
              progress={reviewProgress}
              error={reviewError}
              hasReference={doc.reference.length + doc.links.length > 0}
              onRun={runReview}
              onCancel={() => reviewAc.current?.abort()}
              onFocus={focus}
            />
          )}
          {tab === 'problem' && <ProblemPanel doc={doc} onCommit={commit} onReplace={replace} onFocus={focus} />}
          {tab === 'files' && (
            <FilesPanel
              docs={docs}
              currentId={docId}
              onOpen={(id) => {
                const d = loadDoc(id);
                if (d) switchDoc(id, d, true);
              }}
              onNew={() => switchDoc(newDocId(), emptyDoc(), true)}
              onDuplicate={duplicate}
              onDelete={(id) => {
                deleteDoc(id);
                setDocsVersion((n) => n + 1);
              }}
            />
          )}
        </aside>
      </main>
      {convertOpen && (
        <ConvertDialog
          doc={doc}
          settings={settings}
          onLoaded={(d) => {
            // AI が描いた電線も、ツールバーで選んでいる線の形にする
            commit({ ...d, wires: d.wires.map((w) => (w.style ? w : { ...w, ...lookPatch(wireLook) })) });
            setSelection(null);
            setReview(null);
            setFitSignal((n) => n + 1);
            setTab('check');
          }}
          onClose={() => setConvertOpen(false)}
        />
      )}
    </div>
  );
}
