// ファイルごとの保存（localStorage）のテスト。node には localStorage がないので、メモリ上の代わりを置く
import { test } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  map = new Map<string, string>();
  limit = Infinity;
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    if (v.length > this.limit) throw new Error('QuotaExceededError');
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}
const store = new MemoryStorage();
(globalThis as { localStorage?: unknown }).localStorage = store;

const { deleteDoc, docKey, listDocs, loadDoc, migrateLegacy, normalizeDoc, saveDoc } = await import('../src/storage.ts');
const { emptyDoc } = await import('../src/model/types.ts');
const { sampleNo1 } = await import('../src/model/sample.ts');

test('ファイルごとに保存し、一覧は新しく保存した順', async () => {
  store.map.clear();
  saveDoc('a', { ...emptyDoc(), title: 'A' });
  await new Promise((r) => setTimeout(r, 5));
  saveDoc('b', { ...sampleNo1(), title: 'B' });
  assert.deepEqual(listDocs().map((e) => e.title), ['B', 'A']);
  assert.equal(loadDoc('b')?.devices.length, sampleNo1().devices.length);
  deleteDoc('b');
  assert.deepEqual(listDocs().map((e) => e.id), ['a']);
  assert.equal(loadDoc('b'), null);
});

test('問題のファイルが大きくて入らないときは、それを除いて保存する', () => {
  store.map.clear();
  const big = { ...emptyDoc(), reference: [{ name: 'q.pdf', mediaType: 'application/pdf', data: 'x'.repeat(5000) }] };
  store.limit = 2000;
  try {
    assert.equal(saveDoc('c', big).status, 'without-reference');
    assert.deepEqual(loadDoc('c')?.reference, []);
  } finally {
    store.limit = Infinity;
  }
});

test('前の版の 1 つだけの保存は、一覧の 1 ファイルに移す', () => {
  store.map.clear();
  store.setItem('fukusenzu-editor:doc', JSON.stringify({ ...sampleNo1(), title: '前の図' }));
  const id = migrateLegacy();
  assert.ok(id);
  assert.equal(store.getItem('fukusenzu-editor:doc'), null);
  assert.equal(loadDoc(id as string)?.title, '前の図');
  assert.ok(store.getItem(docKey(id as string)));
  assert.equal(migrateLegacy(), undefined);
});

test('一時的にあった「端子台（代用）」は、区画ごとの代用の器具に分けて縦に並べ、電線も付け替える', () => {
  store.map.clear();
  const old = {
    ...emptyDoc(),
    devices: [
      { id: 'tb', kind: 'subBlock', label: '', x: 100, y: 100, rotation: 0, sections: [{ id: 'B', kind: 'breaker', poles: '2P1E' }, { id: 'ET', kind: 'earth' }] },
      { id: 'r', kind: 'receptacle', label: '', x: 0, y: 0, rotation: 0 },
    ],
    wires: [{ id: 'w', a: { device: 'tb', terminal: 'B:N' }, b: { device: 'r', terminal: 'W' }, color: 'white', size: '1.6', points: [] }],
  };
  store.setItem(docKey('x'), JSON.stringify(old));
  const d = loadDoc('x');
  assert.deepEqual(
    d?.devices.filter((x) => x.substitute).map((x) => [x.id, x.kind, x.y]),
    [
      ['tb_B', 'breaker', 90],
      ['tb_ET', 'ground', 120],
    ],
  );
  assert.deepEqual(d?.wires[0].a, { device: 'tb_B', terminal: 'N' });
});

test('メモのない前の版の JSON はメモなしで読み、形のおかしいメモは外す', () => {
  const { memos: _drop, ...old } = emptyDoc();
  assert.deepEqual(normalizeDoc(old)?.memos, []);
  const memo = { id: 'm1', x: 10, y: 20, text: '150mm', size: 16 };
  const d = normalizeDoc({ ...emptyDoc(), memos: [memo, null, { id: 'm2', x: 'a', y: 0, text: 'x' }, { id: 'm3', x: 0, y: 0 }] });
  assert.deepEqual(d?.memos, [memo]);
});

test('読み込むとき、ケーブル分けの名前は空でない文字だけ残す', () => {
  const base = sampleNo1();
  const wires = base.wires.map((w, i) => ({ ...w, bundle: i === 0 ? ' 1 ' : i === 1 ? '' : i === 2 ? 3 : undefined })) as unknown as typeof base.wires;
  const d = normalizeDoc({ ...base, wires });
  assert.equal(d?.wires[0].bundle, '1');
  assert.equal('bundle' in (d?.wires[1] ?? {}), false);
  assert.equal('bundle' in (d?.wires[2] ?? {}), false);
});

test('読み込むとき、ケーブルの楕円の書き込みは電線のあるケーブルの分と、形の正しいものだけ残す', () => {
  const base = sampleNo1();
  const wires = base.wires.map((w) => (w.id === 'w1' || w.id === 'w2' ? { ...w, bundle: '1' } : w));
  const bundles = [
    { name: '1', spec: 'EM-EEF2.0-2C', length: '150mm', at: { x: 10, y: 'a' }, label: { x: 3, y: 4 } },
    { name: '1', spec: '重複' },
    { name: '9', spec: 'VVF1.6-2C' },
    { name: 2 },
    null,
  ];
  const d = normalizeDoc({ ...base, wires, bundles });
  assert.deepEqual(d?.bundles, [{ name: '1', spec: 'EM-EEF2.0-2C', length: '150mm', label: { x: 3, y: 4 } }]);
  const { bundles: _drop, ...old } = base;
  assert.deepEqual(normalizeDoc(old)?.bundles, []);
});

test('読み込むとき、管の名前は空でない文字だけ、電線の種類は知っているもの（IV）だけ残す。円柱の書き込みは電線のある管の分だけ', () => {
  const base = sampleNo1();
  const wires = base.wires.map((w, i) =>
    i === 0 ? { ...w, conduit: ' 1 ', kind: 'IV' } : i === 1 ? { ...w, conduit: '', kind: 'OW' } : i === 2 ? { ...w, conduit: 2, kind: 3 } : w,
  ) as unknown as typeof base.wires;
  const conduits = [{ name: '1', spec: 'E19', at: { x: 1, y: 2 } }, { name: '9', spec: 'PF16' }, { name: '1', spec: '重複' }];
  const d = normalizeDoc({ ...base, wires, conduits });
  assert.equal(d?.wires[0].conduit, '1');
  assert.equal(d?.wires[0].kind, 'IV');
  assert.equal('conduit' in (d?.wires[1] ?? {}), false);
  assert.equal('kind' in (d?.wires[1] ?? {}), false);
  assert.equal('conduit' in (d?.wires[2] ?? {}), false);
  assert.equal('kind' in (d?.wires[2] ?? {}), false);
  assert.deepEqual(d?.conduits, [{ name: '1', spec: 'E19', at: { x: 1, y: 2 } }]);
  // 前の版の JSON には管がない
  const { conduits: _drop, ...old } = base;
  assert.deepEqual(normalizeDoc(old)?.conduits, []);
});

test('読み込むとき、線の長さは空でない文字だけ、文字をずらした量は形の正しいものだけ残す', () => {
  const base = sampleNo1();
  const wires = base.wires.map((w, i) =>
    i === 0 ? { ...w, length: '150mm', labelOffset: { x: 3, y: -4 } } : i === 1 ? { ...w, length: ' ', labelOffset: { x: 'a', y: 1 } } : w,
  ) as unknown as typeof base.wires;
  const d = normalizeDoc({ ...base, wires });
  assert.equal(d?.wires[0].length, '150mm');
  assert.deepEqual(d?.wires[0].labelOffset, { x: 3, y: -4 });
  assert.equal('length' in (d?.wires[1] ?? {}), false);
  assert.equal('labelOffset' in (d?.wires[1] ?? {}), false);
});
