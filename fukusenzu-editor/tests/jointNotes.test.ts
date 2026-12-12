// 接続点の横に書く文字（刻印・本数・1.6 mm 換算）の置き場所のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeJointNotes } from '../src/editor/jointNotes.ts';

test('ふつうは刻印と同じ右上', () => {
  const at = placeJointNotes([{ id: 'a', x: 100, y: 100, text: '3(4): 小' }], [], [{ x: 100, y: 100 }]);
  assert.deepEqual(at.get('a'), { x: 106, y: 93, anchor: 'start' });
});

test('右上が隣の接続点の文字や電線と重なるときは、ほかの所へ動かす', () => {
  // 横に 40 離れた 2 つの接続点。左の文字が長いので、右の文字は右上に置けない
  const dots = [
    { x: 100, y: 100 },
    { x: 140, y: 100 },
  ];
  const at = placeJointNotes(
    [
      { id: 'a', x: 100, y: 100, text: '2(3): 小' },
      { id: 'b', x: 140, y: 100, text: '2(2): ○' },
    ],
    [],
    dots,
  );
  assert.equal(at.get('a')?.y, 93);
  assert.equal(at.get('b')?.y, 114);
  // 右上を電線が通るなら、通らない所へ
  const up = placeJointNotes([{ id: 'c', x: 100, y: 100, text: '2(2): ○' }], [[{ x: 110, y: 100 }, { x: 110, y: 50 }]], [{ x: 100, y: 100 }]);
  assert.notDeepEqual(up.get('c'), { x: 106, y: 93, anchor: 'start' });
});
