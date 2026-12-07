import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitsFromElements, nextHit } from '../src/editor/pick.ts';
import type { Hit } from '../src/editor/pick.ts';

/** document.elementsFromPoint の結果の代わり。data-hit の値（なければ null）を手前から並べる */
const els = (...vals: (string | null)[]) =>
  vals.map((v) => ({ closest: () => (v === null ? null : { getAttribute: () => v }) }));

test('押した所にあるものを手前から並べる。同じものは 1 回だけ。印のない要素は飛ばす', () => {
  const hits = hitsFromElements(els('wire:b', null, 'wire:a', 'device:d', 'device:d', null));
  assert.deepEqual(hits, [
    { type: 'wire', id: 'b' },
    { type: 'wire', id: 'a' },
    { type: 'device', id: 'd' },
  ]);
});

test('いちばん手前が折れ点のつまみや文字なら、重なりは数えない', () => {
  assert.deepEqual(hitsFromElements(els(null, 'wire:a', 'wire:b')), []);
  // ボックスなど、数えない種類の印も飛ばす
  assert.deepEqual(hitsFromElements(els('wire:a', 'box:x')), [{ type: 'wire', id: 'a' }]);
});

test('同じ所をもう一度クリックすると、1 つ後ろを選ぶ。いちばん後ろの次は手前に戻る', () => {
  const hits: Hit[] = [
    { type: 'wire', id: 'b' },
    { type: 'wire', id: 'a' },
    { type: 'joint', id: 'j' },
  ];
  assert.deepEqual(nextHit(hits, { type: 'wire', id: 'b' }), { type: 'wire', id: 'a' });
  assert.deepEqual(nextHit(hits, { type: 'wire', id: 'a' }), { type: 'joint', id: 'j' });
  assert.deepEqual(nextHit(hits, { type: 'joint', id: 'j' }), { type: 'wire', id: 'b' });
  // 何も選んでいない、またはほかの所のものを選んでいたら、手前のまま
  assert.equal(nextHit(hits, null), undefined);
  assert.equal(nextHit(hits, { type: 'wire', id: 'z' }), undefined);
  // 重なっていなければ、切り替えない
  assert.equal(nextHit([{ type: 'wire', id: 'a' }], { type: 'wire', id: 'a' }), undefined);
});

test('メモも重なりに数える（メモの下の電線を、もう一度のクリックで選べる）', () => {
  const hits = hitsFromElements(els('memo:m', 'wire:a'));
  assert.deepEqual(hits, [
    { type: 'memo', id: 'm' },
    { type: 'wire', id: 'a' },
  ]);
  assert.deepEqual(nextHit(hits, { type: 'memo', id: 'm' }), { type: 'wire', id: 'a' });
});
