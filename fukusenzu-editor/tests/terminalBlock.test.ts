// 代用の区画を並べた端子台を、ケーブル・管の区間では 1 か所として数えるテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDoc, placeName, sectionOf } from '../src/model/check.ts';
import { bundleChoices, cutBundle } from '../src/model/bundle.ts';
import { cutConduit } from '../src/model/conduit.ts';
import { buildSingleLine } from '../src/model/singleLine.ts';
import { terminalBlocks } from '../src/model/terminalBlock.ts';
import type { Device, Doc, Wire } from '../src/model/types.ts';
import { emptyDoc } from '../src/model/types.ts';

// No.5 の形：B（2 区画・高さ 40）、BE 200V（2 区画・高さ 40）、ET（1 区画・高さ 20）を上から並べ、200V の接地極付きコンセントへ
function no5Like(etY = 210): Doc {
  const devices: Device[] = [
    { id: 'B', kind: 'breaker', label: '', x: 190, y: 140, rotation: 0, substitute: true, poles: '2P1E' },
    { id: 'BE', kind: 'elcb', label: '', x: 190, y: 180, rotation: 0, substitute: true, poles: '2P2E' },
    { id: 'ET', kind: 'ground', label: '', x: 190, y: etY, rotation: 0, substitute: true },
    { id: 'C', kind: 'outlet', label: '', x: 290, y: 410, rotation: 0, rating: '20A250V', earth: 'E' },
  ];
  const wire = (id: string, a: [string, string], b: [string, string], color: Wire['color']): Wire => ({
    id,
    a: { device: a[0], terminal: a[1] },
    b: { device: b[0], terminal: b[1] },
    color,
    size: '2.0',
    points: [],
  });
  return {
    ...emptyDoc(),
    devices,
    wires: [wire('w1', ['BE', 'L1'], ['C', 'X'], 'white'), wire('w2', ['BE', 'L2'], ['C', 'Y'], 'black'), wire('w3', ['ET', 'E'], ['C', 'E'], 'green')],
  };
}

const codes = (doc: Doc) => checkDoc(doc).issues.map((i) => i.code);
const hits = (ids: string[]) => ids.map((id, i) => ({ id, p: { x: 240, y: 300 + i * 10 } }));

test('すき間なく並べた区画は 1 つの端子台：区間は「端子台–コンセント」の 1 つ', () => {
  const doc = no5Like();
  assert.deepEqual(Object.fromEntries(terminalBlocks(doc.devices)), { B: 'tb:B', BE: 'tb:B', ET: 'tb:B' });
  const keys = new Set(doc.wires.map((w) => sectionOf(doc, w)));
  assert.deepEqual([...keys], ['C|tb:B']);
  assert.equal(placeName(doc, 'tb:B'), '端子台（B・BE・ET）');
});

test('離して置いた区画は別の場所', () => {
  const doc = no5Like(260);
  assert.deepEqual(Object.fromEntries(terminalBlocks(doc.devices)), { B: 'tb:B', BE: 'tb:B' });
  assert.notEqual(sectionOf(doc, doc.wires[0]), sectionOf(doc, doc.wires[2]));
});

test('BE と ET から出る電線を 1 本のケーブル・1 本の管にできる', () => {
  const doc = no5Like();
  const r = cutBundle(doc, hits(['w1', 'w2', 'w3']));
  assert.equal(r.name, '1');
  assert.deepEqual(
    r.doc.wires.map((w) => w.bundle),
    ['1', '1', '1'],
  );
  assert.deepEqual(bundleChoices(r.doc, r.doc.wires[2]), ['1']);
  // 回路チェック（代用の器具を展開してから調べる）でも、別の区間とは言わない
  assert.ok(!codes(r.doc).includes('bundle-section'));
  const c = cutConduit(doc, hits(['w1', 'w2', 'w3']));
  assert.equal(c.name, '1');
  assert.deepEqual(
    c.doc.wires.map((w) => w.conduit),
    ['1', '1', '1'],
  );
  assert.ok(!codes(c.doc).some((x) => x.startsWith('conduit-section')));
});

test('単線図：端子台は 1 つの記号（上から B・BE・ET）で、コンセントへの線は 1 本', () => {
  const sl = buildSingleLine(cutBundle(no5Like(), hits(['w1', 'w2', 'w3'])).doc);
  const tb = sl.places.find((p) => p.key === 'tb:B');
  assert.deepEqual(
    tb?.devices.map((d) => d.id),
    ['B', 'BE', 'ET'],
  );
  assert.equal(sl.runs.length, 1);
  assert.equal(sl.runs[0].cables.length, 1);
  assert.equal(sl.runs[0].cables[0].spec, 'VVF2.0-3C');
});
