// 汎用の端子台の端子を足す・外す・名前を変える操作のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Doc } from '../src/model/types.ts';
import { emptyDoc } from '../src/model/types.ts';
import { addTerminal, contentBounds, deleteSelection, memoBaseline, memoBounds, removeTerminal, renameTerminal, setBreakerPoles, setOutletProps, setSubstitute, stackSnap, terminalNameError, textWidth, updateItem, wiresAtTerminal } from '../src/editor/docOps.ts';
import { migrateDevice, terminalDefs, throughPairs } from '../src/model/devices.ts';

function docWithBlock(): Doc {
  return {
    ...emptyDoc(),
    devices: [
      { id: 'tb', kind: 'block', label: '', x: 0, y: 0, rotation: 0, terminals: ['1', '2', '3'] },
      { id: 'src', kind: 'source100', label: '', x: -100, y: 0, rotation: 0 },
    ],
    wires: [
      { id: 'w1', a: { device: 'src', terminal: 'L' }, b: { device: 'tb', terminal: '1' }, color: 'black', size: '1.6', points: [] },
      { id: 'w2', a: { device: 'tb', terminal: '3' }, b: { device: 'src', terminal: 'N' }, color: 'white', size: '1.6', points: [] },
    ],
  };
}

const terms = (doc: Doc) => doc.devices.find((d) => d.id === 'tb')!.terminals;

test('名前を変えると、つながっている電線も新しい名前を指す', () => {
  const doc = renameTerminal(docWithBlock(), 'tb', 2, ' L1 ');
  assert.deepEqual(terms(doc), ['1', '2', 'L1']);
  assert.deepEqual(doc.wires.find((w) => w.id === 'w2')!.a, { device: 'tb', terminal: 'L1' });
  assert.deepEqual(doc.wires.find((w) => w.id === 'w1')!.b, { device: 'tb', terminal: '1' });
});

test('空・重複・「.」を含む名前には変えない', () => {
  const base = docWithBlock();
  for (const bad of ['', '  ', '2', 'a.b']) assert.equal(renameTerminal(base, 'tb', 0, bad), base, bad);
  assert.equal(terminalNameError('2', ['1', '2']), '同じ名前の端子があります');
});

test('足すと、使っていない一番小さい番号が末尾に付く', () => {
  const doc = addTerminal(renameTerminal(docWithBlock(), 'tb', 0, '4'), 'tb');
  assert.deepEqual(terms(doc), ['4', '2', '3', '1']);
});

test('外すと、その端子の電線だけ消え、最後の 1 つは外せない', () => {
  let doc = removeTerminal(docWithBlock(), 'tb', 2);
  assert.deepEqual(terms(doc), ['1', '2']);
  assert.deepEqual(doc.wires.map((w) => w.id), ['w1']);
  doc = removeTerminal(removeTerminal(doc, 'tb', 1), 'tb', 0);
  assert.deepEqual(terms(doc), ['1']);
});

test('端子台は端子ごとに左右 2 か所（右は名前、左は「名前（左）」）。名前を変える・外すと左右の電線を一緒に扱う', () => {
  const base = docWithBlock();
  base.wires.push({ id: 'w3', a: { device: 'tb', terminal: '3（左）' }, b: { device: 'src', terminal: 'N' }, color: 'white', size: '1.6', points: [] });
  const tb = base.devices[0];
  assert.deepEqual(
    terminalDefs(tb).map((t) => `${t.id}@${t.x}`),
    ['1@42', '1（左）@-42', '2@42', '2（左）@-42', '3@42', '3（左）@-42'],
  );
  assert.deepEqual(throughPairs(tb), [['1', '1（左）'], ['2', '2（左）'], ['3', '3（左）']]);
  assert.equal(wiresAtTerminal(base, 'tb', '3'), 2);
  const renamed = renameTerminal(base, 'tb', 2, 'N');
  assert.deepEqual(renamed.wires.find((w) => w.id === 'w2')!.a, { device: 'tb', terminal: 'N' });
  assert.deepEqual(renamed.wires.find((w) => w.id === 'w3')!.a, { device: 'tb', terminal: 'N（左）' });
  assert.deepEqual(removeTerminal(base, 'tb', 2).wires.map((w) => w.id), ['w1']);
  assert.ok(terminalNameError('1（左）', ['2']));
});

test('端子名を持たない端子台（既定の 1、2、3）でも動く', () => {
  const base = docWithBlock();
  base.devices[0] = { ...base.devices[0], terminals: undefined };
  assert.deepEqual(terms(addTerminal(base, 'tb')), ['1', '2', '3', '4']);
});

test('遮断器の極を変えると、なくなる端子の電線だけ消える', () => {
  const doc: Doc = {
    ...emptyDoc(),
    devices: [
      { id: 'cb', kind: 'breaker', label: '', x: 0, y: 0, rotation: 0, poles: '3P3E' },
      { id: 'm', kind: 'motor', label: '', x: 0, y: 0, rotation: 0 },
    ],
    wires: [
      { id: 'r', a: { device: 'cb', terminal: 'R_out' }, b: { device: 'm', terminal: 'U' }, color: 'red', size: '2.0', points: [] },
      { id: 's', a: { device: 'cb', terminal: 'S_out' }, b: { device: 'm', terminal: 'V' }, color: 'white', size: '2.0', points: [] },
    ],
  };
  const next = setBreakerPoles(doc, 'cb', '2P1E');
  assert.equal(next.devices[0].poles, '2P1E');
  assert.deepEqual(next.wires.map((w) => w.id), []);
  assert.deepEqual(setBreakerPoles(doc, 'cb', '3P3E').wires.length, 2);
});

test('コンセントを 125V から 250V にすると W・L の電線が X・Y に移り、接地をなしにすると E の電線が消える', () => {
  const doc: Doc = {
    ...emptyDoc(),
    devices: [
      { id: 'o', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, earth: 'E' },
      { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
      { id: 'g', kind: 'ground', label: '', x: 0, y: 0, rotation: 0 },
    ],
    wires: [
      { id: 'n', a: { device: 'src', terminal: 'N' }, b: { device: 'o', terminal: 'W' }, color: 'white', size: '1.6', points: [] },
      { id: 'l', a: { device: 'src', terminal: 'L' }, b: { device: 'o', terminal: 'L' }, color: 'black', size: '1.6', points: [] },
      { id: 'e', a: { device: 'g', terminal: 'E' }, b: { device: 'o', terminal: 'E' }, color: 'green', size: '1.6', points: [] },
    ],
  };
  const hv = setOutletProps(doc, 'o', { rating: '20A250V' });
  assert.deepEqual(hv.wires.map((w) => (w.b as { terminal: string }).terminal), ['X', 'Y', 'E']);
  const back = setOutletProps(hv, 'o', { rating: '15A125V', earth: 'none' });
  assert.deepEqual(back.wires.map((w) => (w.b as { terminal: string }).terminal), ['W', 'L']);
});

test('前の版の 2 口・接地極付・20A250V のコンセントは、埋込コンセントのプロパティに直して読む', () => {
  const base = { id: 'o', label: '', x: 0, y: 0, rotation: 0 as const };
  assert.deepEqual(migrateDevice({ ...base, kind: 'outlet2' as never }), { ...base, kind: 'outlet', ports: 2 });
  assert.deepEqual(migrateDevice({ ...base, kind: 'outletE' as never }), { ...base, kind: 'outlet', earth: 'E' });
  assert.deepEqual(migrateDevice({ ...base, kind: 'outlet250' as never }), { ...base, kind: 'outlet', rating: '20A250V', earth: 'E' });
});

test('遮断器を端子台で代用にすると負荷側の電線が N・L に移り、電源側の電線は消える。戻すと N_out・L_out に戻る', () => {
  const doc: Doc = {
    ...emptyDoc(),
    devices: [
      { id: 'cb', kind: 'breaker', label: '', x: 0, y: 0, rotation: 0, poles: '2P1E' },
      { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
      { id: 'r', kind: 'receptacle', label: '', x: 0, y: 0, rotation: 0 },
    ],
    wires: [
      { id: 'in', a: { device: 'src', terminal: 'N' }, b: { device: 'cb', terminal: 'N_in' }, color: 'white', size: '2.0', points: [] },
      { id: 'out', a: { device: 'cb', terminal: 'N_out' }, b: { device: 'r', terminal: 'W' }, color: 'white', size: '1.6', points: [] },
    ],
  };
  const sub = setSubstitute(doc, 'cb', true);
  assert.deepEqual(sub.wires.map((w) => [w.id, (w.a as { terminal: string }).terminal]), [['out', 'N']]);
  const back = setSubstitute(sub, 'cb', false);
  assert.deepEqual(back.wires.map((w) => (w.a as { terminal: string }).terminal), ['N_out']);
});

test('代用の器具は、上の代用の器具のすぐ下に寄る', () => {
  const doc: Doc = {
    ...emptyDoc(),
    devices: [{ id: 'cb', kind: 'breaker', label: '', x: 100, y: 100, rotation: 0, poles: '2P1E', substitute: true }],
  };
  const ry = { id: 'ry', kind: 'remoteRelay' as const, label: '', x: 0, y: 0, rotation: 0 as const, substitute: true };
  assert.deepEqual(stackSnap(doc, ry, 110, 150), { x: 100, y: 140 }); // B（高さ 40）の下端 120 に、RY（高さ 40）の上端
  assert.deepEqual(stackSnap(doc, ry, 300, 150), { x: 300, y: 150 });
});

test('メモの範囲：全角は 1 文字ぶん、半角は 0.6 文字ぶんの幅で、行の数だけ高くなる', () => {
  assert.equal(textWidth('長さ', 10), 20);
  assert.equal(textWidth('150mm', 10), 30);
  assert.equal(textWidth('ｱｲ', 10), 12); // 半角カナは半角
  const m = { id: 'm', x: 100, y: 50, text: 'A–B 間\n150mm' };
  const b = memoBounds(m);
  assert.deepEqual([b.x, b.y], [100, 50]);
  assert.equal(b.w, textWidth('A–B 間', 12));
  assert.equal(b.h, 12 * (1.3 + 1.25));
  assert.equal(memoBaseline(m, 1), 50 + 12 * 2.3);
  // 空のメモも、つかめる大きさにする
  assert.ok(memoBounds({ ...m, text: '' }).w > 0);
});

test('メモは、全体表示と書き出しの範囲に入り、選んで消せる。文字と大きさを変えられる', () => {
  const doc: Doc = { ...emptyDoc(), memos: [{ id: 'm', x: 1000, y: 800, text: '200mm' }] };
  const b = contentBounds(doc);
  assert.ok(b.x <= 1000 && b.x + b.w >= 1000 + textWidth('200mm', 12));
  assert.ok(b.y <= 800 && b.y + b.h >= 800 + 12);
  const edited = updateItem(doc, 'memos', 'm', { text: '250mm', size: 16 });
  assert.deepEqual(edited.memos[0], { id: 'm', x: 1000, y: 800, text: '250mm', size: 16 });
  assert.deepEqual(deleteSelection(doc, { type: 'memo', id: 'm' }).memos, []);
});
