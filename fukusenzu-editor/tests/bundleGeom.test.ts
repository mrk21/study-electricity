// ケーブルの楕円の形のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OVAL_RY, autoOval, ovalAt, ovalLabel } from '../src/editor/bundleGeom.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test('縦に並ぶ 2 本：横向きの楕円で、2 本の間の真ん中を横切る', () => {
  const o = ovalAt(
    [
      [{ x: 100, y: 0 }, { x: 100, y: 200 }],
      [{ x: 110, y: 0 }, { x: 110, y: 200 }],
    ],
    { x: 300, y: 80 },
  );
  near(o.c.x, 105);
  near(o.c.y, 80);
  near(o.u.x, 1);
  near(o.u.y, 0);
  near(o.rx, 5 + 7);
  assert.equal(o.ry, OVAL_RY);
  // 文字は右の端の右
  const lab = ovalLabel(o);
  assert.equal(lab.anchor, 'start');
  near(lab.end.x, 117);
  near(lab.p.x, 122);
  // ずらすと、その分だけ動く
  near(ovalLabel(o, { x: 10, y: -20 }).p.y, lab.p.y - 20);
});

test('横に並ぶ 3 本：縦向きの楕円。文字は上の端の上', () => {
  const lines = [0, 10, 20].map((y) => [{ x: 0, y }, { x: 300, y }]);
  const o = ovalAt(lines, { x: 150, y: 50 });
  near(o.u.x, 0);
  near(o.u.y, 1);
  near(o.c.y, 10);
  const lab = ovalLabel(o);
  assert.equal(lab.anchor, 'middle');
  near(lab.end.y, 10 - (10 + 7));
});

test('1 本だけ：その所の電線に直角', () => {
  const o = ovalAt([[{ x: 0, y: 0 }, { x: 0, y: 100 }]], { x: 5, y: 40 });
  near(Math.abs(o.u.x), 1);
  near(o.c.y, 40);
  near(o.rx, 7);
});

test('自動：ボックスの中と、ほかの電線を横切る所は避ける', () => {
  // 縦に並ぶ 2 本（x=100、110）。何もなければ真ん中（y=100）、そこがボックスの中なら外へ、
  // 2 本の間をほかの電線が通る所（y=90〜110）なら、そこを避ける
  const lines = [
    [{ x: 100, y: 0 }, { x: 100, y: 200 }],
    [{ x: 110, y: 0 }, { x: 110, y: 200 }],
  ];
  const free = autoOval(lines, { others: [], blocked: () => false, placed: [] });
  near(free.c.y, 100);
  const avoid = autoOval(lines, { others: [], blocked: (p) => p.y > 60 && p.y < 140, placed: [] });
  assert.ok(avoid.c.y <= 60 || avoid.c.y >= 140, `${avoid.c.y}`);
  const crossing = autoOval(lines, { others: [[{ x: 105, y: 90 }, { x: 105, y: 110 }]], blocked: () => false, placed: [] });
  assert.ok(crossing.c.y < 90 || crossing.c.y > 110, `${crossing.c.y}`);
});

test('線分と折れ線の交わる点：始点にいちばん近いもの。交わらなければ undefined', async () => {
  const { segmentCrossing } = await import('../src/editor/bundleGeom.ts');
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  assert.deepEqual(segmentCrossing({ x: 50, y: -10 }, { x: 50, y: 10 }, line), { x: 50, y: 0 });
  // 2 か所で交わる：始点に近いほう
  assert.deepEqual(segmentCrossing({ x: 150, y: 50 }, { x: 50, y: -50 }, line), { x: 100, y: 0 });
  assert.equal(segmentCrossing({ x: 0, y: 10 }, { x: 90, y: 10 }, line), undefined);
});

test('2 行の文字：右に書くときは行のまとまりの真ん中を端にそろえ、上に書くときは最後の行を端の上に置く', () => {
  const v = ovalAt(
    [
      [{ x: 100, y: 0 }, { x: 100, y: 200 }],
      [{ x: 110, y: 0 }, { x: 110, y: 200 }],
    ],
    { x: 105, y: 80 },
  );
  near(ovalLabel(v, undefined, 2, 14).p.y, ovalLabel(v).p.y - 7);
  const h = ovalAt([0, 10].map((y) => [{ x: 0, y }, { x: 300, y }]), { x: 150, y: 5 });
  near(ovalLabel(h, undefined, 2, 14).p.y, ovalLabel(h).p.y - 14);
});
