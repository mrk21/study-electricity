import { useEffect, useState } from 'react';
import type { Box, BoxKind, BreakerPoles, Device, Doc, JoinMethod, LightFixture, MixedRule, OutletEarth, OutletRating, PilotMode, Rotation, SleeveMark, SleeveSize, WireColor, WireSize, WireStyle } from '../model/types.ts';
import { SUBSTITUTABLE } from '../model/substitute.ts';
import { COLOR_NAMES, LIGHT_FIXTURES, MEMO_SIZE, MEMO_SIZES, WIRE_COLORS, WIRE_SIZES, lookPatch } from '../model/types.ts';
import { DEVICE_DEFS, LIGHT_FIXTURE_NAMES, blockTerminalNames, hasPoles, lightFixture, terminalDefs } from '../model/devices.ts';
import { describeSizes } from '../model/sleeve.ts';
import { applyBoxRule, expectedMethod, METHOD_NAME, otherMethod, ruleText } from '../model/joinRule.ts';
import { bundleCableOf, endpointName, sectionName, sectionOf, wireName } from '../model/check.ts';
import { COMMON_CABLE_SPECS, bundleChoices, bundleInfos, bundleSummary, nextBundleName, setBundleNote, setWireBundle } from '../model/bundle.ts';
import type { Selection } from '../editor/editorTypes.ts';

const BOX_NAMES: Record<BoxKind, string> = { joint: 'ジョイントボックス', outlet: 'アウトレットボックス', pull: 'プルボックス' };
const MEMO_SIZE_NAMES: Record<(typeof MEMO_SIZES)[number], string> = { 10: '小', 12: '中', 16: '大', 20: '特大' };
import {
  addTerminal,
  orthogonalize,
  recommendFor,
  removeTerminal,
  renameTerminal,
  setBreakerPoles,
  setOutletProps,
  setSubstitute,
  terminalNameError,
  updateItem,
  wiresAtJoint,
  wiresAtTerminal,
} from '../editor/docOps.ts';

interface Props {
  doc: Doc;
  selection: Selection;
  onCommit(doc: Doc): void;
  onDelete(): void;
  onRotate(): void;
}

export function PropertyPanel({ doc, selection, onCommit, onDelete, onRotate }: Props) {
  if (!selection) {
    return (
      <div className="panel-body">
        <p className="muted">器具・ボックス・接続点・電線をクリックすると、ここで設定を変えられます。</p>
        <h4>操作</h4>
        <ul className="help">
          <li>左の一覧から器具を選び、キャンバスをクリックして置く</li>
          <li>「配線」（W）：端子 → 端子・接続点の順にクリック。ボックスの中の空きをクリックすると接続点を作る</li>
          <li>電線の色：1 黒、2 白、3 赤、4 緑、5 色問わず</li>
          <li>R：器具を回転、Delete：削除、Ctrl+Z / Ctrl+Y：元に戻す / やり直す</li>
          <li>「メモ」（T）：クリックした所に文字を書く（電線の長さなど）。メモのダブルクリックか、選んで Enter で書き直す</li>
          <li>「ケーブル」（C）：1 本のケーブルに通す電線を横切るようにドラッグすると、楕円で囲む。楕円をクリックすると種類と長さを書ける。全部まとめては「問題」タブの「自動で分ける」</li>
          <li>折れ点：電線を選ぶと線分の真ん中に ＋ が出る。＋ をドラッグで追加、□ をドラッグで移動、□ のダブルクリックか右クリックで削除（電線のダブルクリックでも追加）</li>
          <li>縦ホイールで拡大縮小、横ホイールで横スクロール、空いたところをドラッグでスクロール</li>
        </ul>
      </div>
    );
  }

  if (selection.type === 'device') {
    const d = doc.devices.find((x) => x.id === selection.id);
    if (!d) return null;
    const def = DEVICE_DEFS[d.kind];
    const groups = [...new Set(doc.devices.map((x) => x.group).filter(Boolean) as string[])];
    const set = (patch: Partial<typeof d>) => onCommit(updateItem(doc, 'devices', d.id, patch));
    return (
      <div className="panel-body">
        <h4>{def.name}</h4>
        <p className="muted small">
          {d.kind === 'block'
            ? 'ほかに当てはまらない端子台。端子の数と名前は下で変える。回路チェックでは内部の動作を考えない。'
            : d.substitute
              ? `${def.name}を端子台で代用（試験の図 2 の端子だけ）。縦に並べて置くと 1 つの端子台になる。回路チェックでは${def.name}として調べる。${d.kind === 'breaker' || d.kind === 'elcb' ? '端子は負荷側で、電源側（施工省略）は電源につながっているとみなす。' : ''}`
              : def.desc}
        </p>
        {SUBSTITUTABLE.includes(d.kind) && (
          <label className="check">
            <input type="checkbox" checked={!!d.substitute} onChange={(e) => onCommit(setSubstitute(doc, d.id, e.target.checked))} />
            端子台で代用（図 2 の形）
          </label>
        )}
        {d.kind !== 'ground' && d.kind !== 'motor' && (
          <label>
            記号（イ、ロ…）
            <input value={d.label} onChange={(e) => set({ label: e.target.value })} placeholder="例：イ" />
          </label>
        )}
        {/* パイロットランプ（埋込連用）も、スイッチと同じ取付枠に付けることが多い（R8 上期 No.2 の スイッチイ＋確認表示灯） */}
        {(def.category === 'スイッチ' || def.category === 'コンセント' || d.kind === 'remoteSwitch' || d.kind === 'pilot' || d.group) && (
          <label>
            スイッチボックス（同じ取付枠なら同じ名前）
            <input list="groups" value={d.group ?? ''} onChange={(e) => set({ group: e.target.value || undefined })} placeholder="例：S1" />
            <datalist id="groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </label>
        )}
        {d.kind === 'pilot' && (
          <label>
            点灯方式
            <select value={d.plMode ?? ''} onChange={(e) => set({ plMode: (e.target.value || undefined) as PilotMode | undefined })}>
              <option value="">指定なし</option>
              <option value="always">常時点灯</option>
              <option value="same">同時点滅</option>
              <option value="opposite">異時点滅</option>
            </select>
          </label>
        )}
        {d.kind === 'light' && (
          <label>
            種類（記号が変わるだけで、つなぎ方は同じ）
            <select value={lightFixture(d)} onChange={(e) => set({ fixture: e.target.value === 'fluorescent' ? undefined : (e.target.value as LightFixture) })}>
              {LIGHT_FIXTURES.map((f) => (
                <option key={f} value={f}>
                  {LIGHT_FIXTURE_NAMES[f]}
                </option>
              ))}
            </select>
          </label>
        )}
        {d.kind === 'block' && <BlockTerminals doc={doc} device={d} onCommit={onCommit} />}
        {d.kind === 'outlet' && (
          <>
            <label>
              定格（250V にすると端子が W・L から X・Y に変わる）
              <select value={d.rating ?? '15A125V'} onChange={(e) => onCommit(setOutletProps(doc, d.id, { rating: e.target.value as OutletRating }))}>
                <option value="15A125V">15A 125V（傍記なし）</option>
                <option value="20A125V">20A 125V（20A）</option>
                <option value="15A250V">15A 250V（250V）</option>
                <option value="20A250V">20A 250V（20A 250V）</option>
              </select>
            </label>
            <div className="row">
              <label>
                接地
                <select value={d.earth ?? 'none'} onChange={(e) => onCommit(setOutletProps(doc, d.id, { earth: e.target.value as OutletEarth }))}>
                  <option value="none">なし</option>
                  <option value="E">接地極付（E）</option>
                  <option value="ET">接地端子付（ET）</option>
                  <option value="EET">接地極付接地端子付（EET）</option>
                </select>
              </label>
              <label>
                口数
                <select value={d.ports ?? 1} onChange={(e) => onCommit(setOutletProps(doc, d.id, { ports: Number(e.target.value) }))}>
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={!!d.waterproof} onChange={(e) => set({ waterproof: e.target.checked || undefined })} />
              防雨形（傍記 WP。端子は変わらない）
            </label>
          </>
        )}
        {hasPoles(d.kind) && d.kind !== 'meter' && (
          <label>
            極と素子（なくなる端子の電線は消える）
            <select value={d.poles ?? '2P1E'} onChange={(e) => onCommit(setBreakerPoles(doc, d.id, e.target.value as BreakerPoles))}>
              <option value="2P1E">2P1E（単相 100V：N・L）</option>
              <option value="2P2E">2P2E（単相 200V：L1・L2）</option>
              <option value="3P2E">3P2E（単相 3 線 100/200V：L1・N・L2。単線図の「3P」）</option>
              <option value="3P3E">3P3E（三相 200V：R・S・T）</option>
            </select>
          </label>
        )}
        {d.kind === 'meter' && (
          <label>
            線式（なくなる端子の電線は消える）
            <select value={d.poles ?? '2P1E'} onChange={(e) => onCommit(setBreakerPoles(doc, d.id, e.target.value as BreakerPoles))}>
              <option value="2P1E">単相 2 線 100V（N・L）</option>
              <option value="2P2E">単相 2 線 200V（L1・L2）</option>
              <option value="3P2E">単相 3 線 100/200V（L1・N・L2）</option>
              <option value="3P3E">三相 3 線 200V（R・S・T）</option>
            </select>
          </label>
        )}
        <label>
          向き
          <select value={d.rotation} onChange={(e) => set({ rotation: Number(e.target.value) as Rotation })}>
            <option value={0}>0°</option>
            <option value={90}>90°</option>
            <option value={180}>180°</option>
            <option value={270}>270°</option>
          </select>
        </label>
        {d.kind !== 'block' && <p className="muted small">端子：{terminalDefs(d).map((t) => t.id).join('、')}</p>}
        <div className="row">
          <button type="button" onClick={onRotate}>
            回転（R）
          </button>
          <button type="button" className="danger" onClick={onDelete}>
            削除
          </button>
        </div>
      </div>
    );
  }

  if (selection.type === 'box') {
    const b = doc.boxes.find((x) => x.id === selection.id);
    if (!b) return null;
    const set = (patch: Partial<typeof b>) => onCommit(updateItem(doc, 'boxes', b.id, patch));
    // 施工条件を変えたら、中の接続点をその条件のとおりにする（接続点ごとに選ぶときはそのまま）
    const setRule = (method: JoinMethod, mixed: MixedRule | undefined) => {
      const { mixed: _old, ...rest } = b;
      const box: Box = { ...rest, method, ...(mixed ? { mixed } : {}) };
      onCommit(applyBoxRule({ ...doc, boxes: doc.boxes.map((x) => (x.id === b.id ? box : x)) }, b.id));
    };
    const ruleKind = b.mixed?.by ?? 'all';
    const mismatched = doc.joints.filter((j) => {
      if (j.box !== b.id) return false;
      const want = expectedMethod(doc, b, j.id);
      return want !== undefined && want !== j.method;
    }).length;
    return (
      <div className="panel-body">
        <h4>{BOX_NAMES[b.kind]}</h4>
        <label>
          名前
          <input value={b.label} onChange={(e) => set({ label: e.target.value })} placeholder="例：A" />
        </label>
        <label>
          接続方法（施工条件）
          <select
            value={ruleKind}
            onChange={(e) => {
              const k = e.target.value;
              if (k === 'all') setRule(b.method, undefined);
              // R8 上期の公表問題に多い形を最初の値にする（No.5・8 と No.11）
              else if (k === 'count') setRule('sleeve', { by: 'count', count: 4 });
              else if (k === 'source') setRule('connector', { by: 'source' });
              else setRule(b.method, { by: 'free' });
            }}
          >
            <option value="all">すべて同じ</option>
            <option value="count">本数で分ける</option>
            <option value="source">電源からの電線で分ける</option>
            <option value="free">接続点ごとに選ぶ（チェックしない）</option>
          </select>
        </label>
        {ruleKind === 'all' && (
          <label>
            接続材
            <select value={b.method} onChange={(e) => setRule(e.target.value as JoinMethod, undefined)}>
              <option value="sleeve">リングスリーブ</option>
              <option value="connector">差込形コネクタ</option>
            </select>
          </label>
        )}
        {b.mixed?.by === 'count' && (
          <div className="row wrap">
            <select
              value={b.mixed.count}
              onChange={(e) => setRule(b.method, { by: 'count', count: Number(e.target.value) })}
              aria-label="本数"
            >
              {[2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span className="small">本の接続箇所は</span>
            <MethodSelect value={otherMethod(b.method)} onChange={(m) => setRule(otherMethod(m), b.mixed)} />
          </div>
        )}
        {b.mixed?.by === 'source' && (
          <div className="row wrap">
            <span className="small">電源からの電線との接続箇所は</span>
            <MethodSelect value={otherMethod(b.method)} onChange={(m) => setRule(otherMethod(m), b.mixed)} />
          </div>
        )}
        {(b.mixed?.by === 'count' || b.mixed?.by === 'source') && <p className="small">その他の接続箇所は{METHOD_NAME[b.method]}</p>}
        {b.mixed?.by === 'source' && (
          <p className="muted small">電源からの電線：電源の端子、または遮断器の負荷側から、このボックスの接続点に直接つないだ電線。</p>
        )}
        {b.mixed?.by === 'free' && (
          <label>
            新しい接続点の接続材
            <select value={b.method} onChange={(e) => setRule(e.target.value as JoinMethod, b.mixed)}>
              <option value="sleeve">リングスリーブ</option>
              <option value="connector">差込形コネクタ</option>
            </select>
          </label>
        )}
        {mismatched > 0 && (
          <div className="row">
            <span className="small warn-text">条件と違う接続点：{mismatched} 個</span>
            <button type="button" className="small-btn" onClick={() => onCommit(applyBoxRule(doc, b.id))}>
              条件のとおりにする
            </button>
          </div>
        )}
        <label>
          形
          <select value={b.kind} onChange={(e) => set({ kind: e.target.value as BoxKind })}>
            <option value="joint">丸（ジョイントボックス）</option>
            <option value="outlet">四角（アウトレットボックス）</option>
            <option value="pull">四角に ×（プルボックス）</option>
          </select>
        </label>
        <label>
          大きさ
          <input type="range" min={35} max={140} step={5} value={b.size} onChange={(e) => set({ size: Number(e.target.value) })} />
        </label>
        <p className="muted small">中の接続点：{doc.joints.filter((j) => j.box === b.id).length} 個</p>
        <button type="button" className="danger" onClick={onDelete}>
          削除（中の接続点と電線も）
        </button>
      </div>
    );
  }

  if (selection.type === 'joint') {
    const j = doc.joints.find((x) => x.id === selection.id);
    if (!j) return null;
    const wires = wiresAtJoint(doc, j.id);
    const rec = recommendFor(doc, j.id);
    const box = j.box ? doc.boxes.find((x) => x.id === j.box) : undefined;
    const set = (patch: Partial<typeof j>) => onCommit(updateItem(doc, 'joints', j.id, patch));
    return (
      <div className="panel-body">
        <h4>接続点</h4>
        <p className="small">
          電線 {wires.length} 本（{describeSizes(wires.map((w) => w.size)) || 'なし'}）
        </p>
        <label>
          接続材
          <select value={j.method} onChange={(e) => set({ method: e.target.value as JoinMethod })}>
            <option value="sleeve">リングスリーブ</option>
            <option value="connector">差込形コネクタ</option>
          </select>
        </label>
        {box?.mixed && box.mixed.by !== 'free' && (
          <p className="muted small">
            ボックス {box.label} の施工条件：{ruleText(box)}
          </p>
        )}
        {j.method === 'sleeve' ? (
          <>
            <div className="row">
              <label>
                スリーブ
                <select value={j.sleeve ?? ''} onChange={(e) => set({ sleeve: (e.target.value || undefined) as SleeveSize | undefined })}>
                  <option value="">未指定</option>
                  <option value="小">小</option>
                  <option value="中">中</option>
                  <option value="大">大</option>
                </select>
              </label>
              <label>
                刻印
                <select value={j.mark ?? ''} onChange={(e) => set({ mark: (e.target.value || undefined) as SleeveMark | undefined })}>
                  <option value="">未指定</option>
                  <option value="○">○</option>
                  <option value="小">小</option>
                  <option value="中">中</option>
                  <option value="大">大</option>
                </select>
              </label>
            </div>
            {rec && (
              <button type="button" onClick={() => set({ sleeve: rec.sleeve, mark: rec.mark })}>
                表のとおりにする（答えが出ます）
              </button>
            )}
          </>
        ) : (
          <p className="small">差込形コネクタ：{wires.length} 本用</p>
        )}
        <h5>つながっている電線</h5>
        <ul className="small">
          {wires.map((w) => {
            const other = 'joint' in w.a && w.a.joint === j.id ? w.b : w.a;
            return (
              <li key={w.id}>
                {COLOR_NAMES[w.color]} {w.size}mm → {endpointName(doc, other)}
              </li>
            );
          })}
        </ul>
        <button type="button" className="danger" onClick={onDelete}>
          削除（つながる電線も）
        </button>
      </div>
    );
  }

  if (selection.type === 'wire') {
    const w = doc.wires.find((x) => x.id === selection.id);
    if (!w) return null;
    const set = (patch: Partial<typeof w>) => onCommit(updateItem(doc, 'wires', w.id, patch));
    // 直線・角丸なしは書かない（省略が既定）ので、前の値を消してから書く
    const setLook = (look: { style?: WireStyle; rounded?: boolean }) => set({ style: undefined, rounded: undefined, ...lookPatch(look) });
    // ケーブル分け：同じ区間のケーブルだけを選べる。渡り線とボックスの中の電線は入れない
    const local = !sectionOf(doc, w);
    const infos = new Map(bundleInfos(doc).map((b) => [b.name, b]));
    const choices = bundleChoices(doc, w);
    const fresh = nextBundleName(doc);
    const mine = w.bundle ? infos.get(w.bundle) : undefined;
    const mates = mine ? mine.wires.filter((x) => x.id !== w.id) : [];
    const colorsOf = (name: string) => (infos.get(name)?.wires ?? []).map((x) => COLOR_NAMES[x.color]).join('・');
    return (
      <div className="panel-body">
        <h4>電線</h4>
        <p className="small">
          {endpointName(doc, w.a)} → {endpointName(doc, w.b)}
        </p>
        <label>
          色
          <select value={w.color} onChange={(e) => set({ color: e.target.value as WireColor })}>
            {WIRE_COLORS.map((c) => (
              <option key={c} value={c}>
                {COLOR_NAMES[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          太さ
          <select value={w.size} onChange={(e) => set({ size: e.target.value as WireSize })}>
            {WIRE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} mm
              </option>
            ))}
          </select>
        </label>
        <label>
          ケーブル
          <select value={w.bundle ?? ''} disabled={local && !w.bundle} onChange={(e) => onCommit(setWireBundle(doc, w.id, e.target.value || undefined))}>
            <option value="">分けない</option>
            {w.bundle && !choices.includes(w.bundle) && <option value={w.bundle}>{w.bundle}（別の区間）</option>}
            {choices.map((n) => (
              <option key={n} value={n}>
                {n}（{colorsOf(n)}）
              </option>
            ))}
            {!local && <option value={fresh}>新しいケーブル（{fresh}）</option>}
          </select>
        </label>
        <p className="small muted">
          {local
            ? '渡り線やボックスの中の電線は、ケーブルに入れません。'
            : mine
              ? `ケーブル ${mine.name}：${bundleSummary(doc, mine)}。${mates.length > 0 ? `一緒に通す電線：${mates.map((x) => wireName(doc, x)).join('、')}` : 'ほかの電線はまだ入っていません。'}`
              : '施工で、どの電線を 1 本のケーブルに通すか。同じケーブルの電線を図の楕円で囲みます（「問題」タブの「自動で分ける」でまとめて分けられます）。'}
        </p>
        <div className="row wrap">
          <label>
            線の形
            <select value={w.style ?? 'straight'} onChange={(e) => setLook({ style: e.target.value as WireStyle, rounded: w.rounded })}>
              <option value="straight">直線</option>
              <option value="orthogonal">直角</option>
              <option value="curved">曲線</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={!!w.rounded}
              disabled={w.style === 'curved'}
              onChange={(e) => setLook({ style: w.style, rounded: e.target.checked })}
            />
            角を丸く
          </label>
        </div>
        <button
          type="button"
          onClick={() => onCommit({ ...doc, wires: doc.wires.map(({ style: _s, rounded: _r, ...x }) => ({ ...x, ...lookPatch(w) })) })}
        >
          すべての電線をこの線の形にする
        </button>
        <p className="small muted">
          折れ点 {w.points.length} 個。
          {(w.style ?? 'straight') === 'straight'
            ? '図の ＋ をドラッグで追加、'
            : '直角・曲線は、線分のつまみ（または線そのもの）をドラッグで縦横に平行移動。電線のダブルクリックで折れ点を追加、'}
          □ をドラッグで移動、□ のダブルクリックか右クリックで削除。隣の点と縦か横がそろう近くでは、そろえて止まる。
        </p>
        <div className="row">
          <button type="button" onClick={() => onCommit(orthogonalize(doc, w.id))}>
            L 字に整える
          </button>
          <button type="button" onClick={() => set({ points: [] })}>
            折れ点を消す
          </button>
        </div>
        <button type="button" onClick={() => set({ a: w.b, b: w.a, points: [...w.points].reverse() })}>
          向きを入れ替える
        </button>
        <button type="button" className="danger" onClick={onDelete}>
          削除
        </button>
      </div>
    );
  }

  if (selection.type === 'bundle') {
    const info = bundleInfos(doc).find((b) => b.name === selection.id);
    if (!info) return null;
    const note = info.note ?? { name: info.name };
    // 単線図の表から決まる種類（書き込みの候補）
    const fromTable = bundleCableOf(doc, info.section, info.wires.length)?.spec;
    const set = (patch: Parameters<typeof setBundleNote>[2]) => onCommit(setBundleNote(doc, info.name, patch));
    return (
      <div className="panel-body">
        <h4>ケーブル {info.name}（楕円）</h4>
        <p className="small">{info.section ? sectionName(doc, info.section) : '区間が 1 つに決まりません'}</p>
        <ul className="small bundle-list">
          {info.wires.map((x) => (
            <li key={x.id}>{wireName(doc, x)}</li>
          ))}
        </ul>
        <label>
          種類
          <input list="bundle-specs" value={note.spec ?? ''} placeholder={fromTable ? `単線図：${fromTable}` : '例：VVF1.6-2C'} onChange={(e) => set({ spec: e.target.value })} />
        </label>
        <datalist id="bundle-specs">
          {[...new Set([...(fromTable ? [fromTable] : []), ...COMMON_CABLE_SPECS])].map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        {fromTable && !note.spec && (
          <button type="button" onClick={() => set({ spec: fromTable })}>
            単線図の種類（{fromTable}）を書く
          </button>
        )}
        <label>
          長さ
          <input value={note.length ?? ''} placeholder="例：150mm" onChange={(e) => set({ length: e.target.value })} />
        </label>
        <p className="small muted">
          種類と長さは楕円の横に書きます（空なら書きません）。種類を書くと、回路チェックでこのケーブルの電線の本数・色・太さと比べます。長さは書くだけです。
        </p>
        <p className="small muted">楕円をドラッグすると電線に沿って動きます。文字をドラッグすると離して書き、楕円から線を引きます。</p>
        <button type="button" disabled={!note.at && !note.label} onClick={() => set({ at: undefined, label: undefined })}>
          楕円と文字を自動の位置に戻す
        </button>
        <button type="button" className="danger" onClick={onDelete}>
          ケーブル分けを解く（電線は残す）
        </button>
      </div>
    );
  }

  if (selection.type === 'memo') {
    const m = doc.memos.find((x) => x.id === selection.id);
    if (!m) return null;
    const set = (patch: Partial<typeof m>) => onCommit(updateItem(doc, 'memos', m.id, patch));
    return (
      <div className="panel-body">
        <h4>メモ</h4>
        <label>
          文字（Enter で改行）
          <textarea rows={Math.max(3, m.text.split('\n').length + 1)} value={m.text} onChange={(e) => set({ text: e.target.value })} />
        </label>
        <label>
          文字の大きさ
          <select
            value={m.size ?? MEMO_SIZE}
            onChange={(e) => {
              const v = Number(e.target.value);
              set({ size: v === MEMO_SIZE ? undefined : v });
            }}
          >
            {MEMO_SIZES.map((v) => (
              <option key={v} value={v}>
                {MEMO_SIZE_NAMES[v]}（{v}px）
              </option>
            ))}
          </select>
        </label>
        <p className="small muted">
          図のメモをダブルクリック（または選んで Enter）すると、図の上でそのまま書き直せます。ドラッグで移動。見た目だけのメモなので、回路チェックと AI には渡しません。
        </p>
        <button type="button" className="danger" onClick={onDelete}>
          削除
        </button>
      </div>
    );
  }

  const r = doc.regions.find((x) => x.id === selection.id);
  if (!r) return null;
  const set = (patch: Partial<typeof r>) => onCommit(updateItem(doc, 'regions', r.id, patch));
  return (
    <div className="panel-body">
      <h4>破線の枠</h4>
      <label>
        文字
        <input value={r.label} onChange={(e) => set({ label: e.target.value })} />
      </label>
      <div className="row">
        <label>
          幅
          <input type="number" step={10} value={r.w} onChange={(e) => set({ w: Math.max(20, Number(e.target.value)) })} />
        </label>
        <label>
          高さ
          <input type="number" step={10} value={r.h} onChange={(e) => set({ h: Math.max(20, Number(e.target.value)) })} />
        </label>
      </div>
      <button type="button" className="danger" onClick={onDelete}>
        削除
      </button>
    </div>
  );
}

/** 汎用の端子台の端子の一覧。名前を変えると、つながっている電線も付いてくる */
function MethodSelect({ value, onChange }: { value: JoinMethod; onChange(m: JoinMethod): void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as JoinMethod)}>
      <option value="sleeve">リングスリーブ</option>
      <option value="connector">差込形コネクタ</option>
    </select>
  );
}

function BlockTerminals({ doc, device, onCommit }: { doc: Doc; device: Device; onCommit(doc: Doc): void }) {
  const names = blockTerminalNames(device);
  return (
    <div className="block-terms">
      <span className="small">端子（図の上から順。左右どちらにもつなげて、左右は中でつながる）</span>
      {names.map((n, i) => {
        const wires = wiresAtTerminal(doc, device.id, n);
        return (
          <TerminalRow
            key={`${device.id}:${i}`}
            name={n}
            others={names.filter((_, k) => k !== i)}
            removeTitle={names.length <= 1 ? '最後の端子は外せません' : wires > 0 ? `端子 ${n} を外す（つながっている電線 ${wires} 本も消える。Ctrl+Z で戻せる）` : `端子 ${n} を外す`}
            canRemove={names.length > 1}
            onRename={(v) => onCommit(renameTerminal(doc, device.id, i, v))}
            onRemove={() => onCommit(removeTerminal(doc, device.id, i))}
          />
        );
      })}
      <button type="button" onClick={() => onCommit(addTerminal(doc, device.id))}>
        ＋ 端子を足す
      </button>
    </div>
  );
}

function TerminalRow(props: {
  name: string;
  others: string[];
  canRemove: boolean;
  removeTitle: string;
  onRename(name: string): void;
  onRemove(): void;
}) {
  // 入力中の文字。使える名前になった時点で確定し（電線も付け替える）、使えない間は図を変えない。
  const [draft, setDraft] = useState(props.name);
  useEffect(() => setDraft(props.name), [props.name]);
  const error = draft.trim() === props.name ? undefined : terminalNameError(draft, props.others);
  return (
    <div className="term-row">
      <div className="row">
        <input
          value={draft}
          aria-label="端子名"
          onChange={(e) => {
            setDraft(e.target.value);
            if (!terminalNameError(e.target.value, props.others)) props.onRename(e.target.value);
          }}
          onBlur={() => setDraft(props.name)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
          }}
        />
        <button type="button" className="small-btn" disabled={!props.canRemove} title={props.removeTitle} onClick={props.onRemove}>
          −
        </button>
      </div>
      {error && <p className="small error-text">{error}（このままだと元の「{props.name}」に戻る）</p>}
    </div>
  );
}
