// 複線図から作る単線図のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSingleLine, guessSpec, runLabel } from '../src/model/singleLine.ts';
import { autoBundle, setBundleNote } from '../src/model/bundle.ts';
import { sampleNo1 } from '../src/model/sample.ts';
import type { Doc } from '../src/model/types.ts';

const labels = (doc: Doc) =>
  Object.fromEntries(
    buildSingleLine(doc).runs.map((r) => {
      const l = runLabel(r);
      return [r.key, [l.spec.map((s) => (s.guessed ? `?${s.text}` : s.text)).join('、'), l.length].filter(Boolean).join(' / ')];
    }),
  );

test('R8 No.1：区間が単線図の線になり、種類は単線図の表から取る。スイッチボックスは 1 か所', () => {
  const sl = buildSingleLine(sampleNo1());
  assert.deepEqual(labels(sampleNo1()), {
    'A|src': 'EM-EEF2.0-2C',
    'A|ci': 'VVF1.6-2C',
    'A|B': 'VVF1.6-3C',
    'A|g:S1': 'VVF1.6-2C×2',
    'B|rro': 'VVF1.6-2C',
    'B|lha': 'VVF1.6-2C',
  });
  assert.ok(sl.runs.every((r) => !r.problem && !r.missing));
  const s1 = sl.places.find((p) => p.key === 'g:S1');
  assert.deepEqual(
    s1?.devices.map((d) => d.id),
    ['swi', 'swro', 'swha'],
    'スイッチボックスの器具は上から順',
  );
  assert.equal(s1?.y, 540);
});

test('楕円に書いた種類と長さを先に使う', () => {
  let doc = autoBundle(sampleNo1()).doc;
  const name = doc.wires.find((w) => w.id === 'w5')?.bundle as string;
  doc = setBundleNote(doc, name, { spec: 'VVF1.6-3C', length: '150mm' });
  const run = buildSingleLine(doc).runs.find((r) => r.key === 'A|B');
  assert.equal(run?.cables[0].source, 'note');
  assert.equal(labels(doc)['A|B'], 'VVF1.6-3C / 150mm');
  // 長さだけ書いたときは、種類は表から
  const onlyLength = setBundleNote(doc, name, { spec: '' });
  assert.equal(labels(onlyLength)['A|B'], 'VVF1.6-3C / 150mm');
  assert.equal(buildSingleLine(onlyLength).runs.find((r) => r.key === 'A|B')?.cables[0].source, 'table');
  // 表にない種類を書いたら知らせる
  const wrong = setBundleNote(doc, name, { spec: 'VVF2.0-3C' });
  assert.match(buildSingleLine(wrong).runs.find((r) => r.key === 'A|B')?.problem ?? '', /VVF2\.0-3C/);
});

test('表も楕円もないときは、電線の本数と太さから推定する（4 本以上は決めない）', () => {
  const doc = { ...sampleNo1(), cables: [] };
  assert.deepEqual(labels(doc), {
    'A|src': '?VVF2.0-2C',
    'A|ci': '?VVF1.6-2C',
    'A|B': '?VVF1.6-3C',
    'A|g:S1': '?電線 4 本',
    'B|rro': '?VVF1.6-2C',
    'B|lha': '?VVF1.6-2C',
  });
  assert.ok(buildSingleLine(doc).runs.every((r) => !r.problem), '表がなければ食い違いは言わない');
  assert.equal(guessSpec([{ id: 'e', a: { joint: 'j' }, b: { joint: 'k' }, color: 'green', size: '1.6', points: [] }]), 'E1.6');
});

test('表と食い違う区間と、表にあるのに複線図にない区間', () => {
  const s = sampleNo1();
  const doc = { ...s, wires: s.wires.filter((w) => !['w7', 'w14', 'w15'].includes(w.id)) };
  const sl = buildSingleLine(doc);
  assert.match(sl.runs.find((r) => r.key === 'A|B')?.problem ?? '', /電線が 2 本ですが、単線図の表では 3 本/);
  const missing = sl.runs.find((r) => r.key === 'B|rro');
  assert.equal(missing?.missing, true);
  assert.match(missing?.problem ?? '', /複線図に電線がありません/);
  // 表にない区間
  const extra = { ...s, cables: s.cables.filter((c) => c.id !== 'c6') };
  assert.match(buildSingleLine(extra).runs.find((r) => r.key === 'B|lha')?.problem ?? '', /表にない区間/);
});
