import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromAiDoc, toAiDoc } from '../src/model/aiFormat.ts';
import { checkDoc } from '../src/model/check.ts';
import { sampleNo1 } from '../src/model/sample.ts';

test('AI 用の JSON に変換して戻しても、回路は同じ', () => {
  const doc = sampleNo1();
  const { ai, ids } = toAiDoc(doc);
  assert.equal(ai.wires[0].from, `${ids.toShort.get('src')}.N`);
  const { doc: back, warnings } = fromAiDoc(ai);
  assert.deepEqual(warnings, []);
  assert.equal(back.wires.length, doc.wires.length);
  assert.equal(back.cables.length, doc.cables.length);
  const before = checkDoc(doc);
  const after = checkDoc(back);
  assert.deepEqual(after.issues.filter((i) => i.level === 'error'), []);
  assert.deepEqual(
    after.rows.map((r) => Object.values(r.values)),
    before.rows.map((r) => Object.values(r.values)),
  );
});

test('おかしな電線は読み飛ばして warnings に入れる', () => {
  const { ai } = toAiDoc(sampleNo1());
  ai.wires.push({ from: 'd99.W', to: 'j1', color: 'white', size: '1.6' });
  ai.devices.push({ id: 'dx', kind: 'nope' as never, label: '', x: 0, y: 0 });
  const { doc, warnings } = fromAiDoc(ai);
  assert.equal(warnings.length, 2);
  assert.equal(doc.wires.length, 17);
});

test('遮断器の極（poles）と、_in・_out の端子が AI 用の JSON を通っても残る', () => {
  const doc = sampleNo1();
  doc.devices.push({ id: 'be', kind: 'elcb', label: '', x: 0, y: 0, rotation: 0, poles: '3P3E' });
  doc.devices.push({ id: 'm', kind: 'motor', label: '', x: 0, y: 0, rotation: 0 });
  doc.wires.push({ id: 'wm', a: { device: 'be', terminal: 'R_out' }, b: { device: 'm', terminal: 'U' }, color: 'red', size: '2.0', points: [] });
  const { ai } = toAiDoc(doc);
  const { doc: back, warnings } = fromAiDoc(ai);
  assert.deepEqual(warnings, []);
  assert.equal(back.devices.find((d) => d.kind === 'elcb')?.poles, '3P3E');
  assert.ok(back.wires.some((w) => 'terminal' in w.a && w.a.terminal === 'R_out'));
});

test('端子台で代用（substitute）と、代用の遮断器の端子（N）が、AI 用の JSON を通っても残る', () => {
  const doc = sampleNo1();
  doc.devices.push({ id: 'cb', kind: 'breaker', label: '', x: 0, y: 0, rotation: 0, poles: '2P1E', substitute: true });
  doc.wires.push({ id: 'wb', a: { device: 'cb', terminal: 'N' }, b: { device: 'rro', terminal: 'W' }, color: 'white', size: '2.0', points: [] });
  const { ai } = toAiDoc(doc);
  const { doc: back, warnings } = fromAiDoc(ai);
  assert.deepEqual(warnings, []);
  assert.equal(back.devices.find((d) => d.kind === 'breaker')?.substitute, true);
  const breakerId = back.devices.find((d) => d.kind === 'breaker')?.id;
  assert.ok(back.wires.some((w) => 'device' in w.a && w.a.device === breakerId && w.a.terminal === 'N'));
});

test('照明器具の種類（fixture）が AI 用の JSON を通っても残る。蛍光灯（既定）は書かない', () => {
  const doc = sampleNo1();
  doc.devices.push({ id: 'pd', kind: 'light', label: 'ニ', x: 0, y: 0, rotation: 0, fixture: 'pendant' });
  const { ai, ids } = toAiDoc(doc);
  assert.equal(ai.devices.find((d) => d.id === ids.toShort.get('pd'))?.fixture, 'pendant');
  assert.equal(ai.devices.find((d) => d.id === ids.toShort.get('lha'))?.fixture, undefined);
  ai.devices.push({ id: 'dz', kind: 'light', label: '', x: 0, y: 0, fixture: 'nope' as never });
  const { doc: back } = fromAiDoc(ai);
  assert.equal(back.devices.find((d) => d.label === 'ニ')?.fixture, 'pendant');
  assert.equal(back.devices.find((d) => d.id === 'dz')?.fixture, undefined);
});

test('防雨形（WP）と電力量計の線式が AI 用の JSON を通っても残る', () => {
  const doc = sampleNo1();
  doc.devices.push({ id: 'wp', kind: 'outlet', label: '', x: 0, y: 0, rotation: 0, waterproof: true });
  doc.devices.push({ id: 'wh', kind: 'meter', label: '', x: 0, y: 0, rotation: 0, poles: '3P2E' });
  const { ai, ids } = toAiDoc(doc);
  assert.equal(ai.devices.find((d) => d.id === ids.toShort.get('wp'))?.waterproof, true);
  assert.equal(ai.devices.find((d) => d.id === ids.toShort.get('wh'))?.poles, '3P2E');
  const { doc: back } = fromAiDoc(ai);
  assert.equal(back.devices.find((d) => d.kind === 'outlet' && d.waterproof)?.waterproof, true);
  assert.equal(back.devices.find((d) => d.kind === 'meter')?.poles, '3P2E');
});

test('プルボックスが AI 用の JSON を通っても残る。知らない形は丸（ジョイントボックス）にする', () => {
  const doc = sampleNo1();
  doc.boxes.push({ id: 'pb', kind: 'pull', label: 'P', x: 0, y: 0, size: 55, method: 'sleeve' });
  const { ai } = toAiDoc(doc);
  assert.ok(ai.boxes.some((b) => b.kind === 'pull'));
  ai.boxes.push({ ...ai.boxes[0], id: 'zz', kind: 'nope' as never });
  const { doc: back } = fromAiDoc(ai);
  assert.equal(back.boxes.find((b) => b.label === 'P')?.kind, 'pull');
  assert.equal(back.boxes.find((b) => b.id === 'zz')?.kind, 'joint');
});
