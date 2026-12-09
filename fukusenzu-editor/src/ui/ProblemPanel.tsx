import { useMemo, useState } from 'react';
import type { Cable, Doc } from '../model/types.ts';
import { newId } from '../model/types.ts';
import { normalizePlace, placeName } from '../model/check.ts';
import { terminalBlocks } from '../model/terminalBlock.ts';
import { COMMON_CABLE_SPECS, autoBundle, bundleInfos, bundleSummary, clearBundles } from '../model/bundle.ts';
import { conduitInfos, conduitSummary } from '../model/conduit.ts';
import { wireShape } from '../editor/wireGeom.ts';
import { wireGap } from '../editor/bundleGeom.ts';
import { readFileAsRef } from '../api.ts';
import { LinkView, RefView, UrlInput } from './refs.tsx';

interface Props {
  doc: Doc;
  onCommit(doc: Doc): void;
  onReplace(doc: Doc): void;
  /** 図の上で強調する（電線の id など） */
  onFocus(targets: string[]): void;
}

export function ProblemPanel({ doc, onCommit, onReplace, onFocus }: Props) {
  const [adding, setAdding] = useState(false);
  const [bundleNote, setBundleNote] = useState<string[]>([]);
  const bundles = useMemo(() => bundleInfos(doc), [doc]);
  const conduits = useMemo(() => conduitInfos(doc), [doc]);
  const places = useMemo(() => {
    const list: string[] = [];
    for (const b of doc.boxes) list.push(b.id);
    const groups = new Set<string>();
    // 区画を並べた端子台は 1 か所なので、一番上の区画の器具だけを出す（名前は「端子台（B・BE）」）
    const blocks = terminalBlocks(doc.devices);
    for (const d of doc.devices) {
      if (d.group) groups.add(d.group);
      else if (!blocks.has(d.id) || blocks.get(d.id) === `tb:${d.id}`) list.push(d.id);
    }
    for (const g of groups) list.push(`g:${g}`);
    return list;
  }, [doc.boxes, doc.devices]);
  /** 端子台の区画の器具は、選択肢に出している一番上の区画の器具にする */
  const blockTop = (p: string) => terminalBlocks(doc.devices).get(p)?.slice(3) ?? p;

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    setAdding(true);
    try {
      const refs = await Promise.all([...files].map(readFileAsRef));
      onCommit({ ...doc, reference: [...doc.reference, ...refs] });
    } finally {
      setAdding(false);
    }
  };

  const setCable = (id: string, patch: Partial<Cable>) => onCommit({ ...doc, cables: doc.cables.map((c) => (c.id === id ? { ...c, ...patch } : c)) });

  return (
    <div className="panel-body">
      <h4>問題の単線図</h4>
      <p className="muted small">
        画像（PNG、JPEG、WebP）か PDF を、ファイルか URL で入れます。AI の変換と添削で AI に見せるので、解答の PDF は入れないでください。公式の試験問題の PDF（材料表・配線図・施工条件の 3 ページ）をそのまま入れても読めます。
      </p>
      <p className="muted small">
        URL で入れたものは、保存（JSON・自動保存）に URL だけが残ります。中身は手元のサーバー経由で読み込んでこのページのメモリに置き、開き直すと読み込み直します。ファイルで入れたものは、JSON に中身ごと入ります。
      </p>
      <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" multiple onChange={(e) => addFiles(e.target.files)} disabled={adding} />
      <UrlInput existing={doc.links} onAdd={(url) => onCommit({ ...doc, links: [...doc.links, url] })} />
      {doc.links.map((url) => (
        <LinkView key={url} url={url} onRemove={() => onCommit({ ...doc, links: doc.links.filter((x) => x !== url) })} />
      ))}
      {doc.reference.map((f, i) => (
        <RefView key={i} file={f} onRemove={() => onCommit({ ...doc, reference: doc.reference.filter((_, k) => k !== i) })} />
      ))}

      <h4>施工条件のメモ</h4>
      <textarea
        rows={5}
        value={doc.conditions}
        onChange={(e) => onReplace({ ...doc, conditions: e.target.value })}
        placeholder="例：A はリングスリーブ、B は差込形コネクタ。接地側は白、電源からスイッチまでの非接地側は黒。"
      />

      <h4>単線図のケーブル</h4>
      <p className="muted small">区間ごとのケーブル。回路チェックで、複線図の電線の本数と色を比べます。</p>
      <table className="cables">
        <thead>
          <tr>
            <th>から</th>
            <th>まで</th>
            <th>種類</th>
            <th>本数</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {doc.cables.map((c) => (
            <tr key={c.id}>
              {(['a', 'b'] as const).map((k) => (
                <td key={k}>
                  <select value={blockTop(c[k])} onChange={(e) => setCable(c.id, { [k]: e.target.value })}>
                    {!places.includes(blockTop(c[k])) && <option value={c[k]}>{placeName(doc, normalizePlace(doc, c[k]))}</option>}
                    {places.map((p) => (
                      <option key={p} value={p}>
                        {placeName(doc, normalizePlace(doc, p))}
                      </option>
                    ))}
                  </select>
                </td>
              ))}
              <td>
                <input list="cable-specs" value={c.spec} onChange={(e) => setCable(c.id, { spec: e.target.value })} />
              </td>
              <td>
                <input type="number" min={1} max={9} value={c.count} onChange={(e) => setCable(c.id, { count: Math.max(1, Number(e.target.value)) })} />
              </td>
              <td>
                <button type="button" className="small-btn" onClick={() => onCommit({ ...doc, cables: doc.cables.filter((x) => x.id !== c.id) })}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="cable-specs">
        {COMMON_CABLE_SPECS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <button
        type="button"
        disabled={places.length < 2}
        onClick={() => onCommit({ ...doc, cables: [...doc.cables, { id: newId('c'), a: places[0], b: places[1], spec: 'VVF1.6-2C', count: 1 }] })}
      >
        ケーブルを追加
      </button>

      <h4>複線図のケーブル分けと管</h4>
      <p className="muted small">
        施工のときに、どの電線を 1 本のケーブルに通すか。同じケーブルの電線を、図で楕円で囲みます。楕円を選ぶと、種類（VVF1.6-2C など）と長さを書けます。回路チェックで、1
        本ごとの心線の本数と色（2 心は黒・白、3 心は黒・白・赤）を調べます。1 本ずつは、ツールバーの「ケーブル」（C）で電線を横切るようにドラッグするか、電線を選んでプロパティの「ケーブル」で分けます。
      </p>
      <p className="muted small">
        管（金属管、PF 管など）に通す電線は、ツールバーの「管」（P）で横切るようにドラッグして、円柱で囲みます。円柱を選ぶと、種類（E19、PF16 など）と長さを書けます。
        ケーブルに入れずに管に入れた電線は 1 本ずつの絶縁電線（IV など）で、「自動で分ける」でもケーブルにしません。ケーブルの心線は、ケーブルごと管に入ります。
      </p>
      <div className="row wrap">
        <button
          type="button"
          onClick={() => {
            // 図で並んで走っている電線どうしを、同じケーブルにする
            const r = autoBundle(doc, (a, b) => {
              const sa = wireShape(doc, a);
              const sb = wireShape(doc, b);
              return sa && sb ? wireGap(sa.line, sb.line) : 0;
            });
            if (r.made > 0) onCommit(r.doc);
            setBundleNote([r.made > 0 ? `${r.made} 本のケーブルに分けました。` : '新しく分けた電線はありません。', ...r.skipped]);
          }}
        >
          自動で分ける
        </button>
        <button
          type="button"
          disabled={bundles.length === 0}
          onClick={() => {
            onCommit(clearBundles(doc));
            setBundleNote([]);
          }}
        >
          全部消す
        </button>
      </div>
      <p className="muted small">
        「自動で分ける」は、まだ分けていない電線を、上の表の区間ごとに分けます。同じ区間にケーブルが 2 本以上あるとき（スイッチボックスへの VVF1.6-2C×2
        など）は、色の合う組のうち、図で並んで走っている電線どうしを組にします。どの組も 1 つの例なので、施工しやすい組に直してください。同じケーブルの電線を並べて描くと、楕円がきれいに付きます。
      </p>
      {bundleNote.length > 0 && (
        <ul className="small">
          {bundleNote.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      )}
      {bundles.length > 0 && (
        <ul className="bundle-list small">
          {bundles.map((b) => (
            <li key={b.name}>
              <button type="button" className="link-btn" title="図で強調する" onClick={() => onFocus(b.wires.map((w) => w.id))}>
                {b.name}
              </button>
              ：{bundleSummary(doc, b)}
            </li>
          ))}
        </ul>
      )}
      {conduits.length > 0 && (
        <ul className="bundle-list small">
          {conduits.map((c) => (
            <li key={c.name}>
              <button type="button" className="link-btn" title="図で強調する" onClick={() => onFocus(c.wires.map((w) => w.id))}>
                管 {c.name}
              </button>
              ：{conduitSummary(doc, c)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

