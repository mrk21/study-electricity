import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDoc, parseCableSpec } from '../src/model/check.ts';
import { sampleNo1 } from '../src/model/sample.ts';
import { count16, recommendSleeve, sleeveNote } from '../src/model/sleeve.ts';
import type { Doc, Wire } from '../src/model/types.ts';
import { emptyDoc } from '../src/model/types.ts';

const errors = (doc: Doc) => checkDoc(doc).issues.filter((i) => i.level === 'error');
const codes = (doc: Doc) => errors(doc).map((i) => i.code);

test('サンプル（R8 No.1 の公式解答）はエラーなし', () => {
  const report = checkDoc(sampleNo1());
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info'),
    [],
  );
  assert.equal(report.rows.length, 8);
  // Hイ だけ入：イ だけ点灯、Hイ の表示灯は消灯
  const row = report.rows.find((r) => r.states.join(',') === '入,切,切');
  assert.ok(row);
  assert.equal(row.values.ci, true);
  assert.equal(row.values.rro, false);
  assert.equal(row.values.lha, false);
  assert.equal(row.values['swi#ind'], false);
  const allOff = report.rows.find((r) => r.states.join(',') === '切,切,切');
  assert.equal(allOff?.values['swi#ind'], true);
});

test('電源の黒とロの帰り線を取り違えると見つかる（ノートの「Hイだけ入」の確かめ方）', () => {
  const doc = sampleNo1();
  // jA2（電源の黒）と jA4（3C の黒＝ロの帰り線）に入るスイッチ側の線を入れ替える
  const w8 = doc.wires.find((w) => w.id === 'w8') as Wire;
  const w10 = doc.wires.find((w) => w.id === 'w10') as Wire;
  w8.b = { device: 'swro', terminal: 'b' };
  w10.a = { device: 'swi', terminal: 'a' };
  const c = codes(doc);
  assert.ok(c.includes('not-controlled') || c.includes('wrong-controller') || c.includes('never-lit'), c.join(','));
});

test('受金ねじ部に黒をつなぐと極性のエラー', () => {
  const doc = sampleNo1();
  const w14 = doc.wires.find((w) => w.id === 'w14') as Wire;
  const w15 = doc.wires.find((w) => w.id === 'w15') as Wire;
  w14.a = { device: 'rro', terminal: 'L' };
  w15.a = { device: 'rro', terminal: 'W' };
  const c = codes(doc);
  assert.ok(c.includes('polarity'), c.join(','));
});

test('接地側と非接地側をつなぐと短絡', () => {
  const doc = sampleNo1();
  doc.wires.push({ id: 'x', a: { joint: 'jA1' }, b: { joint: 'jA2' }, color: 'white', size: '1.6', points: [] });
  assert.ok(codes(doc).includes('short'));
});

test('スリーブの刻印を間違えるとエラー', () => {
  const doc = sampleNo1();
  const j = doc.joints.find((x) => x.id === 'jA2');
  if (j) j.mark = '○';
  assert.ok(codes(doc).includes('sleeve-wrong'));
});

test('ケーブルの心線数が合わないとエラー', () => {
  const doc = sampleNo1();
  doc.wires = doc.wires.filter((w) => w.id !== 'w7');
  assert.ok(codes(doc).includes('cable-count'));
});

function threeWay(withFourWay: boolean): Doc {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'lamp', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 's1', kind: 'switch3', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 's2', kind: 'switch3', label: 'イ', x: 0, y: 0, rotation: 0 },
  ];
  doc.boxes = [{ id: 'A', kind: 'joint', label: 'A', x: 0, y: 0, size: 60, method: 'connector' }];
  doc.joints = [
    { id: 'n', box: 'A', x: 0, y: 0, method: 'connector' },
    { id: 'l', box: 'A', x: 0, y: 0, method: 'connector' },
    { id: 'r', box: 'A', x: 0, y: 0, method: 'connector' },
  ];
  let i = 0;
  const w = (a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id: `w${i++}`, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w({ device: 'src', terminal: 'N' }, { joint: 'n' }, 'white'),
    w({ device: 'src', terminal: 'L' }, { joint: 'l' }, 'black'),
    w({ device: 'lamp', terminal: 'W' }, { joint: 'n' }, 'white'),
    w({ device: 'lamp', terminal: 'L' }, { joint: 'r' }, 'black'),
    w({ device: 's1', terminal: '0' }, { joint: 'l' }, 'black'),
    w({ device: 's2', terminal: '0' }, { joint: 'r' }, 'any'),
  ];
  if (withFourWay) {
    doc.devices.push({ id: 's4', kind: 'switch4', label: 'イ', x: 0, y: 0, rotation: 0 });
    doc.wires.push(
      w({ device: 's1', terminal: '1' }, { device: 's4', terminal: '1' }, 'any'),
      w({ device: 's1', terminal: '3' }, { device: 's4', terminal: '3' }, 'any'),
      w({ device: 's4', terminal: '2' }, { device: 's2', terminal: '1' }, 'any'),
      w({ device: 's4', terminal: '4' }, { device: 's2', terminal: '3' }, 'any'),
    );
  } else {
    doc.wires.push(
      w({ device: 's1', terminal: '1' }, { device: 's2', terminal: '1' }, 'any'),
      w({ device: 's1', terminal: '3' }, { device: 's2', terminal: '3' }, 'any'),
    );
  }
  return doc;
}

test('3路スイッチ 2 個：どちらでも点滅できる', () => {
  assert.deepEqual(codes(threeWay(false)), []);
});

test('3路 2 個＋4路 1 個：どれでも点滅できる', () => {
  assert.deepEqual(codes(threeWay(true)), []);
});

test('3路の 1 と 3 を取り違えると、点滅できない状態がある', () => {
  const doc = threeWay(true);
  const bad = doc.wires.find((x) => 'device' in x.a && x.a.device === 's4' && x.a.terminal === '2') as Wire;
  bad.a = { device: 's4', terminal: '3' };
  const w2 = doc.wires.find((x) => 'device' in x.a && x.a.device === 's1' && x.a.terminal === '3') as Wire;
  w2.b = { device: 's4', terminal: '2' };
  assert.ok(codes(doc).length > 0);
});

test('パイロットランプ：異時点滅（スイッチと並列）', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'lamp', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 's', kind: 'switch', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'pl', kind: 'pilot', label: 'イ', x: 0, y: 0, rotation: 0, plMode: 'opposite' },
  ];
  doc.wires = [
    { id: '1', a: { device: 'src', terminal: 'N' }, b: { device: 'lamp', terminal: 'W' }, color: 'white', size: '1.6', points: [] },
    { id: '2', a: { device: 'src', terminal: 'L' }, b: { device: 's', terminal: 'a' }, color: 'black', size: '1.6', points: [] },
    { id: '3', a: { device: 's', terminal: 'b' }, b: { device: 'lamp', terminal: 'L' }, color: 'any', size: '1.6', points: [] },
    { id: '4', a: { device: 'pl', terminal: 'a' }, b: { device: 's', terminal: 'a' }, color: 'black', size: '1.6', points: [] },
    { id: '5', a: { device: 'pl', terminal: 'b' }, b: { device: 's', terminal: 'b' }, color: 'any', size: '1.6', points: [] },
  ];
  const report = checkDoc(doc);
  assert.deepEqual(report.issues.filter((i) => i.level === 'error').map((i) => i.code), []);
  const off = report.rows.find((r) => r.states[0] === '切');
  assert.equal(off?.values.pl, true);
  assert.equal(off?.values.lamp, false);
  doc.devices[3].plMode = 'same';
  assert.ok(codes(doc).includes('pilot-mode'));
});

test('リングスリーブの選び方（ノートの表）', () => {
  assert.deepEqual(recommendSleeve(['1.6', '1.6']), { sleeve: '小', mark: '○' });
  assert.deepEqual(recommendSleeve(['1.6', '1.6', '1.6', '1.6']), { sleeve: '小', mark: '小' });
  assert.deepEqual(recommendSleeve(['2.0', '1.6', '1.6']), { sleeve: '小', mark: '小' });
  assert.deepEqual(recommendSleeve(['2.0', '2.0']), { sleeve: '小', mark: '小' });
  assert.deepEqual(recommendSleeve(['2.0', '2.0', '1.6']), { sleeve: '中', mark: '中' });
  assert.deepEqual(recommendSleeve(['1.6', '1.6', '1.6', '1.6', '1.6']), { sleeve: '中', mark: '中' });
  assert.deepEqual(recommendSleeve(['2.0', '2.0', '2.0', '2.0']), { sleeve: '中', mark: '中' });
  assert.deepEqual(recommendSleeve(Array(7).fill('1.6')), { sleeve: '大', mark: '大' });
  assert.deepEqual(recommendSleeve(['2.0', ...Array(6).fill('1.6')]), { sleeve: '大', mark: '大' });
});

// 遮断器（R8 上期 No.4 の形を本物の遮断器で描く）：電源 → B（2P1E）→ 片切スイッチとランプレセプタクル、
// 三相電源 → BE（3P3E）→ S–T に電源表示灯
function breakerDoc(): Doc {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'cb', kind: 'breaker', label: '', x: 0, y: 0, rotation: 0, poles: '2P1E' },
    { id: 'src3', kind: 'source3p', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'be', kind: 'elcb', label: '', x: 0, y: 0, rotation: 0, poles: '3P3E' },
    { id: 'r', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 's', kind: 'switch', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'pl', kind: 'receptacle', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'm', kind: 'motor', label: '', x: 0, y: 0, rotation: 0 },
  ];
  const w = (id: string, a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w('n', { device: 'cb', terminal: 'N_out' }, { device: 'r', terminal: 'W' }, 'white'),
    w('l', { device: 'cb', terminal: 'L_out' }, { device: 's', terminal: 'a' }, 'black'),
    w('ret', { device: 's', terminal: 'b' }, { device: 'r', terminal: 'L' }, 'red'),
    w('ps', { device: 'be', terminal: 'S_out' }, { device: 'pl', terminal: 'W' }, 'white'),
    w('pt', { device: 'be', terminal: 'T_out' }, { device: 'pl', terminal: 'L' }, 'black'),
    w('mu', { device: 'be', terminal: 'R_out' }, { device: 'm', terminal: 'U' }, 'red'),
    w('mv', { device: 'be', terminal: 'S_out' }, { device: 'm', terminal: 'V' }, 'white'),
    w('mw', { device: 'be', terminal: 'T_out' }, { device: 'm', terminal: 'W' }, 'black'),
    // 電源側（試験では施工省略の部分）
    w('in-n', { device: 'src', terminal: 'N' }, { device: 'cb', terminal: 'N_in' }, 'white'),
    w('in-l', { device: 'src', terminal: 'L' }, { device: 'cb', terminal: 'L_in' }, 'black'),
    w('in-r', { device: 'src3', terminal: 'R' }, { device: 'be', terminal: 'R_in' }, 'red'),
    w('in-s', { device: 'src3', terminal: 'S' }, { device: 'be', terminal: 'S_in' }, 'white'),
    w('in-t', { device: 'src3', terminal: 'T' }, { device: 'be', terminal: 'T_in' }, 'black'),
  ];
  return doc;
}

test('遮断器（B・BE）を通して点灯を計算し、エラーなし', () => {
  const report = checkDoc(breakerDoc());
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    [],
  );
  const on = report.rows.find((r) => r.states.join(',') === '入');
  const off = report.rows.find((r) => r.states.join(',') === '切');
  assert.equal(on?.values.r, true);
  assert.equal(off?.values.r, false);
  assert.equal(off?.values.pl, true); // 電源表示灯は S–T 間でいつも点灯
});

test('遮断器の負荷側の N に白以外、L に黒以外をつなぐと見つかる', () => {
  const doc = breakerDoc();
  doc.wires[0].color = 'black';
  assert.ok(codes(doc).includes('color-grounded'), codes(doc).join(','));
  const doc2 = breakerDoc();
  doc2.wires[1].color = 'red';
  const warns = checkDoc(doc2).issues.map((i) => i.code);
  assert.ok(warns.includes('color-line'), warns.join(','));
});

test('遮断器の電源側がつながっていないと、ランプは点かない', () => {
  const doc = breakerDoc();
  doc.wires = doc.wires.filter((w) => !w.id.startsWith('in-'));
  const report = checkDoc(doc);
  assert.ok(report.issues.some((i) => i.code === 'terminal-open'));
  assert.ok(report.rows.every((r) => r.values.r !== true));
});

test('電線管の IV 線（IV1.6×3(E19)）を 3 本と読み、E19 を接地線と取り違えない', () => {
  assert.deepEqual(parseCableSpec('IV1.6×3(E19)'), { cores: 3, size: '1.6', colors: [] });
  assert.deepEqual(parseCableSpec('IV 1.6x3 (PF16)'), { cores: 3, size: '1.6', colors: [] });
  assert.deepEqual(parseCableSpec('E1.6'), { cores: 1, size: '1.6', colors: ['green'] });
  assert.deepEqual(parseCableSpec('VVF1.6-3C'), { cores: 3, size: '1.6', colors: ['black', 'white', 'red'] });
});

test('リモコンリレー（実物）：操作側はつながなくてよく、主回路側の接点で同じ記号のランプ類が点滅する', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'ry', kind: 'remoteRelay', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'r', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'o', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, ports: 2 },
  ];
  const w = (id: string, a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w('l', { device: 'src', terminal: 'L' }, { device: 'ry', terminal: 'a' }, 'black'),
    w('ret', { device: 'ry', terminal: 'b' }, { device: 'r', terminal: 'L' }, 'red'),
    w('n', { device: 'src', terminal: 'N' }, { device: 'r', terminal: 'W' }, 'white'),
    w('ol', { device: 'src', terminal: 'L' }, { device: 'o', terminal: 'L' }, 'black'),
    w('on', { device: 'src', terminal: 'N' }, { device: 'o', terminal: 'W' }, 'white'),
  ];
  const report = checkDoc(doc);
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    [],
  );
  assert.equal(report.rows.find((r) => r.states.join(',') === '入')?.values.r, true);
  assert.equal(report.rows.find((r) => r.states.join(',') === '切')?.values.r, false);
  assert.ok(report.rows.every((r) => r.values.o === true)); // 2 口コンセントはいつも電圧がかかる
});

test('コンセントの定格：15A250V（接地極付）は 200V の電源で通電し、20A125V は W に白が要る', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src2', kind: 'source200', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'g', kind: 'ground', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'o250', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, rating: '15A250V', earth: 'E' },
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'o20', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, rating: '20A125V' },
  ];
  const w = (id: string, a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id, a, b, color, size: '2.0', points: [] });
  doc.wires = [
    w('x', { device: 'src2', terminal: 'L1' }, { device: 'o250', terminal: 'X' }, 'any'),
    w('y', { device: 'src2', terminal: 'L2' }, { device: 'o250', terminal: 'Y' }, 'any'),
    w('e', { device: 'g', terminal: 'E' }, { device: 'o250', terminal: 'E' }, 'green'),
    w('l', { device: 'src', terminal: 'L' }, { device: 'o20', terminal: 'L' }, 'black'),
    w('n', { device: 'src', terminal: 'N' }, { device: 'o20', terminal: 'W' }, 'white'),
  ];
  const report = checkDoc(doc);
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    [],
  );
  assert.ok(report.rows.every((r) => r.values.o250 === true && r.values.o20 === true));
  doc.wires[4].color = 'black';
  assert.ok(codes(doc).includes('polarity-color'), codes(doc).join(','));
});

test('リモコン変圧器とリモコンスイッチ：変圧器の二次側 → リモコンスイッチ → リレーの操作側 → 変圧器とつないでもエラーにならず、点灯はリレーで決まる', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'tr', kind: 'remoteTrans', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'rs', kind: 'remoteSwitch', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'ry', kind: 'remoteRelay', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'r', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
  ];
  const w = (id: string, a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w('p1', { device: 'src', terminal: 'L' }, { device: 'tr', terminal: 'P1' }, 'black'),
    w('p2', { device: 'src', terminal: 'N' }, { device: 'tr', terminal: 'P2' }, 'white'),
    w('s1', { device: 'tr', terminal: 'S1' }, { device: 'rs', terminal: 'TR' }, 'any'),
    w('sw', { device: 'rs', terminal: 'RY' }, { device: 'ry', terminal: 'c1' }, 'any'),
    w('s2', { device: 'tr', terminal: 'S2' }, { device: 'ry', terminal: 'c2' }, 'any'),
    w('l', { device: 'src', terminal: 'L' }, { device: 'ry', terminal: 'a' }, 'black'),
    w('ret', { device: 'ry', terminal: 'b' }, { device: 'r', terminal: 'L' }, 'red'),
    w('n', { device: 'src', terminal: 'N' }, { device: 'r', terminal: 'W' }, 'white'),
  ];
  const report = checkDoc(doc);
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    [],
  );
  assert.deepEqual(report.switches.map((x) => x.id), ['ry']); // リモコンスイッチは点灯の表の列にならない
  assert.equal(report.rows.find((r) => r.states.join(',') === '入')?.values.r, true);
});

// 端子台で代用（R8 上期 No.4 の形）：B と BE（3φ）を代用の器具として縦に並べる。電源側は施工省略なので電源は置かない
function substituteDoc(): Doc {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'cb', kind: 'breaker', label: '', x: 0, y: 0, rotation: 0, poles: '2P1E', substitute: true },
    { id: 'be', kind: 'elcb', label: '', x: 0, y: 50, rotation: 0, poles: '3P3E', substitute: true },
    { id: 'r', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 's', kind: 'switch', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'pl', kind: 'receptacle', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'm', kind: 'motor', label: '', x: 0, y: 0, rotation: 0 },
  ];
  const w = (id: string, a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w('n', { device: 'cb', terminal: 'N' }, { device: 'r', terminal: 'W' }, 'white'),
    w('l', { device: 'cb', terminal: 'L' }, { device: 's', terminal: 'a' }, 'black'),
    w('ret', { device: 's', terminal: 'b' }, { device: 'r', terminal: 'L' }, 'red'),
    w('ps', { device: 'be', terminal: 'S' }, { device: 'pl', terminal: 'W' }, 'white'),
    w('pt', { device: 'be', terminal: 'T' }, { device: 'pl', terminal: 'L' }, 'black'),
    w('mu', { device: 'be', terminal: 'R' }, { device: 'm', terminal: 'U' }, 'red'),
    w('mv', { device: 'be', terminal: 'S' }, { device: 'm', terminal: 'V' }, 'white'),
    w('mw', { device: 'be', terminal: 'T' }, { device: 'm', terminal: 'W' }, 'black'),
  ];
  return doc;
}

test('端子台で代用した B・BE は遮断器（電源側は施工省略）として点灯を計算し、エラーなし', () => {
  const report = checkDoc(substituteDoc());
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    [],
  );
  assert.equal(report.rows.find((r) => r.states.join(',') === '入')?.values.r, true);
  assert.equal(report.rows.find((r) => r.states.join(',') === '切')?.values.r, false);
  assert.equal(report.rows.find((r) => r.states.join(',') === '切')?.values.pl, true);
});

test('代用の B の N に黒をつなぐと、指摘の対象は代用の器具で、名前に「端子台で代用」が付く', () => {
  const doc = substituteDoc();
  doc.wires[0].color = 'black';
  const issues = checkDoc(doc).issues.filter((i) => i.code === 'polarity-color' || i.code === 'color-grounded');
  assert.ok(issues.length > 0);
  for (const i of issues) for (const t of i.targets) assert.ok(!t.includes('#'), t);
  assert.ok(issues.some((i) => i.targets.includes('cb')));
  assert.ok(issues.some((i) => i.message.includes('端子台で代用')), issues.map((i) => i.message).join(' / '));
});

test('代用のリモコンリレー 2 つは、それぞれ同じ記号のランプ類を点滅させる。代用の ET は接地極として緑を要る', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'cb', kind: 'breaker', label: '', x: 0, y: 0, rotation: 0, poles: '2P1E', substitute: true },
    { id: 'ry1', kind: 'remoteRelay', label: 'イ', x: 0, y: 40, rotation: 0, substitute: true },
    { id: 'ry2', kind: 'remoteRelay', label: 'ロ', x: 0, y: 80, rotation: 0, substitute: true },
    { id: 'et', kind: 'ground', label: '', x: 0, y: 110, rotation: 0, substitute: true },
    { id: 'ri', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'ro', kind: 'ceilingSq', label: 'ロ', x: 0, y: 0, rotation: 0 },
    { id: 'o', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, earth: 'E' },
  ];
  const w = (id: string, a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w('l1', { device: 'cb', terminal: 'L' }, { device: 'ry1', terminal: 'a' }, 'black'),
    w('l2', { device: 'ry1', terminal: 'a' }, { device: 'ry2', terminal: 'a' }, 'black'),
    w('ri', { device: 'ry1', terminal: 'b' }, { device: 'ri', terminal: 'L' }, 'red'),
    w('ro', { device: 'ry2', terminal: 'b' }, { device: 'ro', terminal: 'L' }, 'red'),
    w('n1', { device: 'cb', terminal: 'N' }, { device: 'ri', terminal: 'W' }, 'white'),
    w('n2', { device: 'cb', terminal: 'N' }, { device: 'ro', terminal: 'W' }, 'white'),
    w('ol', { device: 'cb', terminal: 'L' }, { device: 'o', terminal: 'L' }, 'black'),
    w('on', { device: 'cb', terminal: 'N' }, { device: 'o', terminal: 'W' }, 'white'),
    w('oe', { device: 'et', terminal: 'E' }, { device: 'o', terminal: 'E' }, 'green'),
  ];
  const report = checkDoc(doc);
  assert.deepEqual(
    report.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    [],
  );
  assert.deepEqual(report.switches.map((s) => s.id), ['ry1', 'ry2']);
  const row = report.rows.find((r) => r.states.join(',') === '入,切');
  assert.equal(row?.values.ri, true);
  assert.equal(row?.values.ro, false);
  doc.wires[8].color = 'black';
  assert.ok(codes(doc).includes('color-earth'), codes(doc).join(','));
});

test('汎用の端子台の左右は中でつながる（左から入って右から出る）', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'tb', kind: 'block', label: '', x: 0, y: 0, rotation: 0, terminals: ['1'] },
    { id: 'sw', kind: 'switch', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 'lamp', kind: 'receptacle', label: 'イ', x: 0, y: 0, rotation: 0 },
  ];
  let i = 0;
  const w = (a: Wire['a'], b: Wire['b'], color: Wire['color']): Wire => ({ id: `w${i++}`, a, b, color, size: '1.6', points: [] });
  doc.wires = [
    w({ device: 'src', terminal: 'L' }, { device: 'tb', terminal: '1（左）' }, 'black'),
    w({ device: 'tb', terminal: '1' }, { device: 'sw', terminal: 'a' }, 'black'),
    w({ device: 'sw', terminal: 'b' }, { device: 'lamp', terminal: 'L' }, 'black'),
    w({ device: 'src', terminal: 'N' }, { device: 'lamp', terminal: 'W' }, 'white'),
  ];
  const report = checkDoc(doc);
  assert.deepEqual(report.issues.filter((x) => x.level === 'error').map((x) => x.code), []);
  assert.equal(report.rows.find((r) => r.states.join(',') === '入')?.values.lamp, true);
  assert.equal(report.rows.find((r) => r.states.join(',') === '切')?.values.lamp, false);
});

test('ベル変圧器：一次側をスイッチの先につなぐとエラー。二次側（小勢力回路）はつながなくてよい', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source100', label: '', x: 0, y: 0, rotation: 0 },
    { id: 's', kind: 'switch', label: 'イ', x: 0, y: 0, rotation: 0 },
    { id: 't', kind: 'bellTrans', label: '', x: 0, y: 0, rotation: 0 },
  ];
  const w = (id: string, a: [string, string], b: [string, string], color: Wire['color']): Wire => ({
    id,
    a: { device: a[0], terminal: a[1] },
    b: { device: b[0], terminal: b[1] },
    color,
    size: '1.6',
    points: [],
  });
  doc.wires = [w('w1', ['src', 'N'], ['t', 'P2'], 'white'), w('w2', ['src', 'L'], ['t', 'P1'], 'black')];
  assert.deepEqual(checkDoc(doc).issues.filter((i) => i.level !== 'info' && i.code !== 'terminal-open').map((i) => i.code), []);
  assert.ok(!checkDoc(doc).issues.some((i) => i.code === 'terminal-open' && i.targets.includes('t')));
  doc.wires = [w('w1', ['src', 'N'], ['t', 'P2'], 'white'), w('w2', ['src', 'L'], ['s', 'a'], 'black'), w('w3', ['s', 'b'], ['t', 'P1'], 'any')];
  const dead = checkDoc(doc).issues.find((i) => i.code === 'outlet-dead');
  assert.ok(dead?.message.includes('ベル変圧器の一次側'));
});

test('単相 3 線：N は接地側、L1–L2 の 200V コンセントは L1 と L2 につなぐとエラーなし', () => {
  const doc = emptyDoc();
  doc.devices = [
    { id: 'src', kind: 'source1p3w', label: '', x: 0, y: 0, rotation: 0 },
    { id: 'o', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, rating: '20A250V' },
    { id: 'k', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0 },
  ];
  const w = (id: string, a: [string, string], b: [string, string], color: Wire['color']): Wire => ({
    id,
    a: { device: a[0], terminal: a[1] },
    b: { device: b[0], terminal: b[1] },
    color,
    size: '2.0',
    points: [],
  });
  doc.wires = [w('w1', ['src', 'L1'], ['o', 'X'], 'black'), w('w2', ['src', 'L2'], ['o', 'Y'], 'red'), w('w3', ['src', 'L2'], ['k', 'L'], 'red'), w('w4', ['src', 'N'], ['k', 'W'], 'white')];
  assert.deepEqual(errors(doc), []);
  const row = checkDoc(doc).rows[0];
  assert.deepEqual([row.values.o, row.values.k], [true, true]);
});

test('1.6 mm 換算：2.0 mm を 2 本分と数える。図には「本数(1.6 mm 換算): 刻印」と書く', () => {
  assert.equal(count16(['1.6', '1.6', '1.6']), 3);
  assert.equal(count16(['2.0', '1.6', '1.6']), 4);
  assert.equal(count16(['2.0', '2.0']), 4);
  assert.equal(count16(['2.6', '1.6']), undefined);
  assert.equal(sleeveNote(['1.6', '1.6'], '○'), '2(2): ○');
  assert.equal(sleeveNote(['2.0', '1.6', '1.6'], '小'), '3(4): 小');
  assert.equal(sleeveNote(['2.0', '1.6', '1.6']), '3(4)');
  assert.equal(sleeveNote(['2.6', '1.6'], '小'), '2: 小');
  assert.equal(sleeveNote([], '小'), '小');
  assert.equal(sleeveNote([]), '');
});
