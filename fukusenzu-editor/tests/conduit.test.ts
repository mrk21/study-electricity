// 複線図の管（どの電線を 1 本の管に通すか）と、電線の種類（IV）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDoc } from '../src/model/check.ts';
import { autoBundle, cutBundle, setWireBundle } from '../src/model/bundle.ts';
import {
  conduitInfos,
  conduitKindName,
  contentsPart,
  cutConduit,
  insulatedLabel,
  pipePart,
  setConduitNote,
  setWireConduit,
  ungroupConduit,
} from '../src/model/conduit.ts';
import { buildSingleLine, runLabel } from '../src/model/singleLine.ts';
import { sampleNo1 } from '../src/model/sample.ts';
import type { Doc } from '../src/model/types.ts';

const codes = (doc: Doc) => checkDoc(doc).issues.map((i) => i.code);
const issue = (doc: Doc, code: string) => checkDoc(doc).issues.find((i) => i.code === code);
const byConduit = (doc: Doc) => Object.fromEntries(doc.wires.map((w) => [w.id, w.conduit]));
const label = (doc: Doc, key: string) => {
  const run = buildSingleLine(doc).runs.find((r) => r.key === key);
  return run && runLabel(run).spec.map((s) => (s.guessed ? `?${s.text}` : s.text)).join('、');
};
/** R8 No.1 の A–B（白 w5、黒 w6、赤 w7）を、単線図で IV1.6×3(E19) にしたもの */
const ivSample = (): Doc => {
  const s = sampleNo1();
  return { ...s, cables: s.cables.map((c) => (c.id === 'c3' ? { ...c, spec: 'IV1.6×3(E19)' } : c)) };
};
const AB = ['w5', 'w6', 'w7'];
const across = (ids: string[], x = 500) => ids.map((id, i) => ({ id, p: { x, y: 290 + i * 10 } }));

test('管の道具：横切った電線を 1 本の管にし、横切った所に円柱を置く。同じ電線なら円柱を動かす', () => {
  const s = ivSample();
  const r = cutConduit(s, [...across(AB), { id: 'w12', p: { x: 500, y: 320 } }]);
  assert.equal(r.name, '1');
  assert.deepEqual(
    AB.map((id) => byConduit(r.doc)[id]),
    ['1', '1', '1'],
  );
  assert.equal(byConduit(r.doc).w12, undefined, '渡り線は入れない');
  assert.match(r.message ?? '', /渡り線/);
  assert.deepEqual(r.doc.conduits, [{ name: '1', at: { x: 500, y: 300 } }]);
  const again = cutConduit(r.doc, across(AB, 600));
  assert.equal(again.name, '1');
  assert.deepEqual(again.doc.conduits, [{ name: '1', at: { x: 600, y: 300 } }]);
  // 別の区間をまたいだら作らない
  const bad = cutConduit(s, [...across(['w5']), { id: 'w3', p: { x: 0, y: 0 } }]);
  assert.equal(bad.name, undefined);
  assert.equal(bad.doc, s);
  assert.match(bad.message ?? '', /別の区間/);
  // なくすと、電線は残して円柱と書き込みを消す
  const un = ungroupConduit(setConduitNote(r.doc, '1', { spec: 'E19' }), '1');
  assert.ok(un.wires.every((w) => !w.conduit));
  assert.deepEqual(un.conduits, []);
  assert.equal(un.wires.length, s.wires.length);
});

test('管に IV 線を直接通す：単線図の表の IV1.6×3(E19) と合い、チェックは何も言わない', () => {
  let doc = cutConduit(ivSample(), across(AB)).doc;
  assert.equal(label(doc, 'A|B'), 'IV1.6×3(E19)', '中身と管は単線図の表から');
  assert.equal(buildSingleLine(doc).runs.find((r) => r.key === 'A|B')?.cables[0].source, 'table');
  // ほかの区間をケーブルに分けても、管の IV 線はケーブルにしない
  const auto = autoBundle(doc);
  assert.equal(auto.made, 6);
  assert.deepEqual(auto.skipped, []);
  assert.ok(auto.doc.wires.filter((w) => AB.includes(w.id)).every((w) => !w.bundle));
  doc = auto.doc;
  assert.deepEqual(
    checkDoc(doc).issues.map((i) => `${i.level}:${i.code}`),
    [],
  );
  // 円柱に書いた種類が先。表と違えば知らせる
  const pf = setConduitNote(doc, '1', { spec: 'PF16', length: '70mm' });
  assert.equal(label(pf, 'A|B'), 'IV1.6×3(PF16)');
  assert.match(issue(pf, 'conduit-spec')?.message ?? '', /PF16/);
  assert.match(buildSingleLine(pf).runs.find((r) => r.key === 'A|B')?.problem ?? '', /PF16/);
  assert.equal(runLabel(buildSingleLine(pf).runs.find((r) => r.key === 'A|B')!).length, '', '管の長さは線の長さにしない');
  // 中身ごと書いてもよい
  const full = setConduitNote(doc, '1', { spec: 'IV1.6×3(E19)' });
  assert.equal(label(full, 'A|B'), 'IV1.6×3(E19)');
  assert.ok(!codes(full).includes('conduit-spec'));
});

test('表に管がなく、何も書いていなければ、IV と「管」を推定（灰色）。電線に種類を指定すればそれを使う', () => {
  const s = sampleNo1();
  let doc = cutConduit({ ...s, cables: [] }, across(AB)).doc;
  assert.equal(label(doc, 'A|B'), '?IV1.6×3(管)');
  doc = setConduitNote(doc, '1', { spec: 'E19' });
  assert.equal(label(doc, 'A|B'), '?IV1.6×3(E19)', '中身は推定のまま');
  doc = { ...doc, wires: doc.wires.map((w) => (AB.includes(w.id) ? { ...w, kind: 'IV' as const } : w)) };
  assert.equal(label(doc, 'A|B'), 'IV1.6×3(E19)');
});

test('ケーブルは丸ごと管に通す：心線 1 本を横切っても、選んでも、ケーブルの電線全部が入る', () => {
  const doc = autoBundle(sampleNo1()).doc;
  const mate = (id: string) => doc.wires.filter((w) => w.bundle === doc.wires.find((x) => x.id === id)?.bundle).map((w) => w.id);
  const w8cable = mate('w8');
  assert.equal(w8cable.length, 2);
  const r = cutConduit(doc, across(['w8']));
  assert.equal(r.name, '1');
  assert.match(r.message ?? '', /丸ごと/);
  assert.deepEqual(
    r.doc.wires.filter((w) => w.conduit === '1').map((w) => w.id),
    w8cable,
  );
  const viaPanel = setWireConduit(doc, 'w8', '2');
  assert.deepEqual(
    viaPanel.wires.filter((w) => w.conduit === '2').map((w) => w.id),
    w8cable,
  );
  // 管の中のケーブル：単線図は「ケーブルの種類(管)」と、管の外のもう 1 本
  const pf = setConduitNote(r.doc, '1', { spec: 'PF16' });
  assert.equal(label(pf, 'A|g:S1'), 'VVF1.6-2C(PF16)、VVF1.6-2C');
  const info = conduitInfos(pf)[0];
  assert.equal(info.cables.length, 1);
  assert.deepEqual(info.loose, []);
  assert.ok(!codes(pf).some((c) => c.startsWith('conduit')), codes(pf).join(','));
  // 心線の一部だけを管に入れるとエラー
  const split = { ...doc, wires: doc.wires.map((w) => (w.id === 'w8' ? { ...w, conduit: '1' } : w)) };
  assert.match(issue(split, 'conduit-cable-split')?.message ?? '', /丸ごと/);
});

test('管のチェック：別の区間、渡り線、表で管に通す区間を囲んでいない', () => {
  const s = sampleNo1();
  const set = (doc: Doc, ids: string[], name: string): Doc => ({ ...doc, wires: doc.wires.map((w) => (ids.includes(w.id) ? { ...w, conduit: name } : w)) });
  assert.ok(codes(set(s, ['w5', 'w1'], '1')).includes('conduit-section'));
  assert.ok(codes(set(s, ['w12'], '1')).includes('conduit-local'));
  // 表で IV1.6×3(E19) の区間：ケーブル分けか管を使っていれば、囲んでいないことを知らせる
  const iv = autoBundle(ivSample()).doc;
  assert.equal(issue(iv, 'conduit-missing')?.level, 'info');
  assert.deepEqual(issue(iv, 'conduit-missing')?.targets.sort(), AB);
  // その区間の電線は「ケーブル分けをしていない」とは言わない（管で囲むのが正しいので）
  assert.ok(!(issue(iv, 'bundle-missing')?.targets ?? []).some((id) => AB.includes(id)));
  // 何も分けていなければ何も言わない
  assert.ok(!codes(ivSample()).includes('conduit-missing'));
});

test('電線の種類：ケーブルの心線に IV を指定したら知らせ、ケーブルの道具は IV の電線を入れない', () => {
  const doc = autoBundle(sampleNo1()).doc;
  const typed = { ...doc, wires: doc.wires.map((w) => (w.id === 'w5' ? { ...w, kind: 'IV' as const } : w)) };
  assert.equal(issue(typed, 'bundle-kind')?.level, 'warning');
  const s = { ...sampleNo1(), wires: sampleNo1().wires.map((w) => (AB.includes(w.id) ? { ...w, kind: 'IV' as const } : w)) };
  const r = cutBundle(s, across(AB));
  assert.equal(r.name, undefined);
  assert.match(r.message ?? '', /IV/);
  // 種類を指定した電線は、管に入れなくても 1 本ずつの絶縁電線として単線図に書く
  assert.equal(label({ ...s, cables: [] }, 'A|B'), 'IV1.6×3');
  // 自動で分けるときも、ケーブルにしない
  assert.ok(autoBundle(s).doc.wires.filter((w) => AB.includes(w.id)).every((w) => !w.bundle));
});

test('IV の種類を書いたケーブル（前の版の書き方）は、管と IV 線で描けることを知らせる', () => {
  const iv = ivSample();
  const doc = setWireBundle(setWireBundle(setWireBundle(iv, 'w5', '1'), 'w6', '1'), 'w7', '1');
  assert.equal(issue(doc, 'bundle-insulated')?.level, 'info');
  assert.equal(label(doc, 'A|B'), 'IV1.6×3(E19)', '単線図は前と同じ');
});

test('種類の書き方：管の部分、中身の部分、管の読み方、管の部分だけ替える、IV 線の数え方', async () => {
  assert.equal(pipePart('E19'), 'E19');
  assert.equal(pipePart('IV1.6×3(E19)'), 'E19');
  assert.equal(pipePart('600V CV 5.5-2C (VE28)'), 'VE28');
  assert.equal(pipePart('IV1.6×3（PF16）'), 'PF16');
  assert.equal(contentsPart('IV1.6×3(E19)'), 'IV1.6×3');
  assert.equal(contentsPart('E19'), undefined);
  assert.match(conduitKindName('E19') ?? '', /ねじなし/);
  assert.match(conduitKindName('IV1.6×3(PF16)') ?? '', /PF 管/);
  assert.match(conduitKindName('(16)') ?? '', /厚鋼/);
  assert.equal(conduitKindName('なにか'), undefined);
  const { replacePipe } = await import('../src/model/conduit.ts');
  assert.equal(replacePipe(undefined, 'PF16'), 'PF16');
  assert.equal(replacePipe('E19', 'PF16'), 'PF16');
  assert.equal(replacePipe('IV1.6×3(E19)', 'PF16'), 'IV1.6×3(PF16)');
  const w = sampleNo1().wires;
  assert.equal(insulatedLabel([w[4], w[5], w[6]]), 'IV1.6×3');
  assert.equal(insulatedLabel([w[0], w[4]]), 'IV2.0、IV1.6');
});

test('線の横の文字：1 行目に種類（指定したとき。IV1.6 など）、2 行目に長さ。単線図の長さにも使う', async () => {
  const { wireLabel } = await import('../src/model/bundle.ts');
  const w = sampleNo1().wires[4];
  assert.deepEqual(wireLabel(w), []);
  assert.deepEqual(wireLabel({ ...w, kind: 'IV' }), ['IV1.6']);
  assert.deepEqual(wireLabel({ ...w, length: '250mm' }), ['250mm']);
  assert.deepEqual(wireLabel({ ...w, kind: 'IV', length: ' 250mm ' }), ['IV1.6', '250mm']);
  // 種類を指定した電線の長さは、単線図にも書く
  const s = sampleNo1();
  const typed: Doc = { ...s, cables: [], wires: s.wires.map((x) => (AB.includes(x.id) ? { ...x, kind: 'IV' as const, length: '150mm' } : x)) };
  assert.equal(runLabel(buildSingleLine(typed).runs.find((r) => r.key === 'A|B')!).length, '150mm');
  // 管の区間の長さは、管に入れた電線の長さ。円柱に書いた長さ（管そのものの長さ）は使わない
  let piped = cutConduit({ ...s, wires: s.wires.map((x) => (AB.includes(x.id) ? { ...x, length: '250mm' } : x)) }, across(AB)).doc;
  assert.equal(runLabel(buildSingleLine(piped).runs.find((r) => r.key === 'A|B')!).length, '250mm');
  piped = setConduitNote(piped, '1', { length: '120mm' });
  assert.equal(runLabel(buildSingleLine(piped).runs.find((r) => r.key === 'A|B')!).length, '250mm');
  const pipeOnly = setConduitNote(cutConduit(s, across(AB)).doc, '1', { length: '120mm' });
  assert.equal(runLabel(buildSingleLine(pipeOnly).runs.find((r) => r.key === 'A|B')!).length, '');
  // ケーブルは楕円に書いた長さ、なければ心線に書いた長さ
  const bundled = autoBundle({ ...s, wires: s.wires.map((x) => (AB.includes(x.id) ? { ...x, length: '150mm' } : x)) }).doc;
  assert.equal(runLabel(buildSingleLine(bundled).runs.find((r) => r.key === 'A|B')!).length, '150mm');
});

test('別の区間をまたいだとき、片方の端が同じボックスで、もう片方がどれも取付枠に付けられる器具なら、同じ取付枠にする案内を出す', async () => {
  const { sameFrameHint } = await import('../src/model/check.ts');
  const s = sampleNo1();
  // S1 の 3 個のスイッチをばらばらにした図：A–Hイ と A–ロ は、同じ取付枠にすれば 1 つの区間
  const loose: Doc = { ...s, devices: s.devices.map(({ group: _g, ...d }) => d) };
  assert.match(sameFrameHint(loose, ['A|swi', 'A|swro']), /スイッチボックス/);
  // もう片方がボックス（B）や照明（引掛シーリング）なら出さない。片方の端が同じでなくても出さない
  assert.equal(sameFrameHint(s, ['A|B', 'A|ci']), '');
  assert.equal(sameFrameHint(loose, ['A|swi', 'B|swro']), '');
  assert.equal(sameFrameHint(s, ['A|B']), '');
  const r = cutConduit(s, [...across(['w5']), { id: 'w3', p: { x: 0, y: 0 } }]);
  assert.doesNotMatch(r.message ?? '', /取付枠/);
});
