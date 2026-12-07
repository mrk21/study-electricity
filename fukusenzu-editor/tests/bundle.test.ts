// 複線図のケーブル分け（どの電線を 1 本のケーブルに通すか）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDoc } from '../src/model/check.ts';
import { autoBundle, bundleChoices, bundleInfos, clearBundles, nextBundleName } from '../src/model/bundle.ts';
import { sampleNo1 } from '../src/model/sample.ts';
import type { Doc } from '../src/model/types.ts';

const issueCodes = (doc: Doc) => checkDoc(doc).issues.map((i) => i.code);
const withBundles = (doc: Doc, map: Record<string, string>): Doc => ({
  ...doc,
  wires: doc.wires.map((w) => (w.id in map ? { ...w, bundle: map[w.id] } : w)),
});
const byWire = (doc: Doc) => Object.fromEntries(doc.wires.map((w) => [w.id, w.bundle]));

test('自動で分ける：R8 No.1 は 7 本。スイッチボックスへの 2 本は、どちらも黒と白', () => {
  const r = autoBundle(sampleNo1());
  assert.equal(r.made, 7);
  assert.deepEqual(r.skipped, []);
  const b = byWire(r.doc);
  // 渡り線（スイッチボックスの中）は入れない
  assert.equal(b.w12, undefined);
  assert.equal(b.w13, undefined);
  // 区間に 1 本のケーブルは、その区間の電線を全部入れる
  assert.equal(b.w5, b.w6);
  assert.equal(b.w6, b.w7);
  assert.equal(b.w1, b.w2);
  // A–スイッチボックス（VVF1.6-2C×2）：電源の黒 w8 と白 w9、黒 w10 と白 w11
  assert.equal(b.w8, b.w9);
  assert.equal(b.w10, b.w11);
  assert.notEqual(b.w8, b.w10);
  const infos = bundleInfos(r.doc);
  assert.equal(infos.length, 7);
  assert.ok(infos.every((i) => i.cable), '全部のケーブルに単線図の種類が合う');
  assert.equal(infos.find((i) => i.wires.some((w) => w.id === 'w5'))?.cable?.spec, 'VVF1.6-3C');
  // チェックはエラーなし、分けていない電線の知らせもなし
  const codes = issueCodes(r.doc);
  assert.ok(!codes.some((c) => c.startsWith('bundle')), codes.join(','));
  assert.deepEqual(
    checkDoc(r.doc).issues.filter((i) => i.level !== 'info'),
    [],
  );
});

test('分けていなければ、ケーブル分けのチェックは何も言わない', () => {
  assert.ok(!issueCodes(sampleNo1()).some((c) => c.startsWith('bundle')));
});

test('2 心のケーブルを黒黒・白白に分けるとエラー（区間全体の色は合っていても）', () => {
  const doc = withBundles(autoBundle(sampleNo1()).doc, { w8: 'x', w10: 'x', w9: 'y', w11: 'y' });
  const report = checkDoc(doc);
  const bad = report.issues.filter((i) => i.code === 'bundle-color');
  assert.equal(bad.length, 2);
  assert.match(bad[0].message, /黒・白 ですが/);
  assert.ok(!report.issues.some((i) => i.code === 'cable-color'), '区間の色の数は合っている');
});

test('別の区間の電線を同じケーブルにするとエラー', () => {
  const doc = withBundles(sampleNo1(), { w3: '1', w4: '1', w5: '1' });
  assert.ok(issueCodes(doc).includes('bundle-section'));
});

test('渡り線はケーブルに入れられない', () => {
  const s = sampleNo1();
  const w12 = s.wires.find((w) => w.id === 'w12');
  assert.ok(w12);
  assert.deepEqual(bundleChoices(s, w12), []);
  assert.ok(issueCodes(withBundles(s, { w12: '1' })).includes('bundle-local'));
});

test('単線図の本数より多く分けたり、心線数が合わなかったりするとエラー', () => {
  const doc = withBundles(sampleNo1(), { w5: '1', w6: '2', w7: '3' });
  const codes = issueCodes(doc);
  assert.ok(codes.includes('bundle-too-many'));
  assert.ok(codes.includes('bundle-count'));
  assert.ok(codes.includes('bundle-missing'), '分けていない電線があると知らせる');
});

test('自動で分けるとき、分けてある電線はそのまま。番号は空いているものを使う', () => {
  const start = withBundles(sampleNo1(), { w8: '5', w11: '5' });
  const r = autoBundle(start);
  const b = byWire(r.doc);
  assert.equal(b.w8, '5');
  assert.equal(b.w11, '5');
  assert.equal(b.w9, b.w10);
  assert.notEqual(b.w9, '5');
  assert.equal(r.made, 6);
  // 5 を飛ばして 1〜4、6、7 を使う
  assert.deepEqual([...new Set(Object.values(b).filter(Boolean))].sort(), ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(nextBundleName(r.doc), '8');
  // 同じ区間のケーブルだけ選べる
  const w9 = r.doc.wires.find((w) => w.id === 'w9');
  assert.ok(w9);
  assert.deepEqual(bundleChoices(r.doc, w9).sort(), [b.w9, '5'].sort());
  assert.ok(clearBundles(r.doc).wires.every((w) => w.bundle === undefined));
});

test('単線図のケーブルがない区間は、2〜3 本なら 1 本にまとめ、1 本と 4 本以上は分けない', () => {
  const r = autoBundle({ ...sampleNo1(), cables: [] });
  const b = byWire(r.doc);
  assert.equal(b.w8, undefined);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0], /4 本/);
  assert.ok(b.w5 && b.w5 === b.w7);
  // Hイ を取付枠から外すと、Hイ–ロ の渡り線が 1 本だけの区間になる（R8 No.2 のスイッチとパイロットランプでよくある）
  const s = sampleNo1();
  const loose = autoBundle({ ...s, cables: [], devices: s.devices.map((d) => (d.id === 'swi' ? { ...d, group: undefined } : d)) });
  assert.equal(byWire(loose.doc).w12, undefined);
  assert.ok(loose.skipped.some((t) => /1 本だけ.*スイッチボックス/.test(t)), loose.skipped.join('\n'));
});

test('楕円の書き込み：空の項目は消し、電線がなくなったケーブルの書き込みも消す', async () => {
  const { setBundleNote, setWireBundle, ungroupBundle } = await import('../src/model/bundle.ts');
  const { deleteSelection } = await import('../src/editor/docOps.ts');
  let doc = autoBundle(sampleNo1()).doc;
  const name = doc.wires.find((w) => w.id === 'w8')?.bundle as string;
  doc = setBundleNote(doc, name, { spec: 'VVF1.6-2C', length: '150mm' });
  assert.deepEqual(doc.bundles, [{ name, spec: 'VVF1.6-2C', length: '150mm' }]);
  doc = setBundleNote(doc, name, { spec: ' ', at: { x: 1, y: 2 } });
  assert.deepEqual(doc.bundles, [{ name, length: '150mm', at: { x: 1, y: 2 } }]);
  doc = setBundleNote(doc, name, { length: '', at: undefined });
  assert.deepEqual(doc.bundles, []);
  // 書き込みのある名前は、新しいケーブルに使わない
  doc = setBundleNote(doc, name, { length: '150mm' });
  doc = setWireBundle(setWireBundle(doc, 'w8', undefined), 'w9', undefined);
  assert.deepEqual(doc.bundles, [], '電線がなくなったら書き込みも消える');
  doc = setBundleNote(doc, '5', { length: '100mm' });
  assert.equal(nextBundleName(doc), '4');
  // 楕円を消す＝ケーブル分けを解く
  const solved = deleteSelection(doc, { type: 'bundle', id: '5' });
  assert.ok(solved.wires.every((w) => w.bundle !== '5'));
  assert.deepEqual(solved.bundles, []);
  assert.equal(ungroupBundle(doc, '5').wires.length, doc.wires.length);
});

test('楕円に書いた種類と比べる：太さ、心線数、単線図にない種類', async () => {
  const { setBundleNote } = await import('../src/model/bundle.ts');
  const base = autoBundle(sampleNo1()).doc;
  const name = base.wires.find((w) => w.id === 'w14')?.bundle as string; // B–ロ（VVF1.6-2C、黒・白）
  const issues = (spec: string) => checkDoc(setBundleNote(base, name, { spec })).issues.filter((i) => i.code.startsWith('bundle'));
  assert.deepEqual(issues('VVF1.6-2C'), []);
  assert.deepEqual(issues(' vvf1.6-2c '), [], '空白と大文字・小文字は問わない');
  const thick = issues('VVF2.0-2C').map((i) => i.code);
  assert.ok(thick.includes('bundle-size'));
  assert.ok(thick.includes('bundle-spec'));
  assert.ok(issues('VVF1.6-3C').some((i) => i.code === 'bundle-count'));
  // 単線図の表がない区間でも、書いた種類とは比べる
  const noTable = checkDoc(setBundleNote({ ...base, cables: [] }, name, { spec: 'VVF1.6-3C' })).issues.map((i) => i.code);
  assert.ok(noTable.includes('bundle-count'));
});

test('自動で分ける（図の形を見る）：色の合う組のうち、並んで走っている電線どうしを組にする', async () => {
  const { wireShape } = await import('../src/editor/wireGeom.ts');
  const { wireGap } = await import('../src/editor/bundleGeom.ts');
  const split = (s: Doc) =>
    byWire(
      autoBundle(s, (a, b) => {
        const sa = wireShape(s, a);
        const sb = wireShape(s, b);
        return sa && sb ? wireGap(sa.line, sb.line) : 0;
      }).doc,
    );
  // サンプルの図：ロ の帰り線（黒 w10、x=395）とハ の帰り線（白 w11、x=385）がいちばん近くを並んで走る
  const b = split(sampleNo1());
  assert.equal(b.w10, b.w11);
  assert.equal(b.w8, b.w9);
  // ハ の帰り線を電源の黒 w8（x=330）のすぐ横（x=340）に描き直すと、w8 と w11、w9 と w10 が組になる
  const s = sampleNo1();
  const moved = { ...s, wires: s.wires.map((w) => (w.id === 'w11' ? { ...w, points: [{ x: 340, y: 580 }, { x: 340, y: 335 }] } : w)) };
  const m = split(moved);
  assert.equal(m.w8, m.w11);
  assert.equal(m.w9, m.w10);
  assert.notEqual(m.w8, m.w9);
});

test('ケーブルの道具：横切った電線を 1 本のケーブルにし、横切った所に楕円を置く', async () => {
  const { cutBundle } = await import('../src/model/bundle.ts');
  const s = sampleNo1();
  const p = { x: 500, y: 300 };
  // A–B の 3 本と、渡り線 w12（入れない）
  const r = cutBundle(s, [
    { id: 'w5', p: { x: 500, y: 290 } },
    { id: 'w6', p: { x: 500, y: 300 } },
    { id: 'w7', p: { x: 500, y: 310 } },
    { id: 'w12', p },
  ]);
  assert.equal(r.name, '1');
  const b = byWire(r.doc);
  assert.equal(b.w5, '1');
  assert.equal(b.w7, '1');
  assert.equal(b.w12, undefined);
  assert.deepEqual(r.doc.bundles, [{ name: '1', at: { x: 500, y: 300 } }]);
  assert.match(r.message ?? '', /渡り線/);
  // 同じ電線をもう一度横切ると、新しく作らずに楕円を動かす
  const again = cutBundle(r.doc, ['w5', 'w6', 'w7'].map((id) => ({ id, p: { x: 600, y: 300 } })));
  assert.equal(again.name, '1');
  assert.deepEqual(again.doc.bundles, [{ name: '1', at: { x: 600, y: 300 } }]);
  // 一部だけ横切ると、新しいケーブルに移す
  const part = cutBundle(r.doc, [{ id: 'w7', p }]);
  assert.equal(part.name, '2');
  assert.equal(byWire(part.doc).w7, '2');
  assert.equal(byWire(part.doc).w5, '1');
  // 別の区間をまたいだら作らない
  const bad = cutBundle(s, [{ id: 'w5', p }, { id: 'w3', p }]);
  assert.equal(bad.name, undefined);
  assert.equal(bad.doc, s);
  assert.match(bad.message ?? '', /別の区間/);
  assert.equal(cutBundle(s, []).name, undefined);
});

test('楕円の横の文字：1 行目に種類、2 行目に長さ。書いていないほうは行ごと省く', async () => {
  const { bundleLabel } = await import('../src/model/bundle.ts');
  assert.deepEqual(bundleLabel({ name: '1', spec: 'VVF1.6-2C', length: '150mm' }), ['VVF1.6-2C', '150mm']);
  assert.deepEqual(bundleLabel({ name: '1', length: '150mm' }), ['150mm']);
  assert.deepEqual(bundleLabel({ name: '1', spec: ' ' }), []);
  assert.deepEqual(bundleLabel(undefined), []);
});
