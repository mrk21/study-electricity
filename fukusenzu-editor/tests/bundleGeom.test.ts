// ケーブルの楕円の形のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OVAL_RY, PIPE_HALF, alongDir, autoOval, lineLabel, ovalAt, ovalLabel, pipeOf } from '../src/editor/bundleGeom.ts';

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

test('管の円柱：縦に走る電線なら上の端が丸ごとの楕円、下の端は下にふくらむ半分。横に走る電線なら左が丸ごと', () => {
  const v = ovalAt(
    [
      [{ x: 100, y: 0 }, { x: 100, y: 200 }],
      [{ x: 110, y: 0 }, { x: 110, y: 200 }],
    ],
    { x: 105, y: 80 },
  );
  assert.deepEqual(alongDir(v), { x: 0, y: 1 });
  const p = pipeOf(v);
  near(p.top.y, 80 - PIPE_HALF);
  near(p.bottom.y, 80 + PIPE_HALF);
  // 左の線 → 下の端の半分（sweep 0 で下にふくらむ）→ 右の線
  assert.equal(p.d, `M 93 ${80 - PIPE_HALF} L 93 ${80 + PIPE_HALF} A 12 ${OVAL_RY} 0 0 0 117 ${80 + PIPE_HALF} L 117 ${80 - PIPE_HALF}`);
  const h = ovalAt(
    [
      [{ x: 0, y: 100 }, { x: 200, y: 100 }],
      [{ x: 0, y: 110 }, { x: 200, y: 110 }],
    ],
    { x: 80, y: 105 },
  );
  assert.deepEqual(alongDir(h), { x: 1, y: 0 });
  const q = pipeOf(h);
  near(q.top.x, 80 - PIPE_HALF);
  assert.match(q.d, / A 12 6 90 0 1 /, '右にふくらむ');
});

test('自動：管の円柱は、両端も電線が並んで走る所に置く', () => {
  // 2 本の電線は y=0〜100 で並び、そこから先は離れていく
  const lines = [
    [{ x: 100, y: 0 }, { x: 100, y: 100 }, { x: 40, y: 200 }],
    [{ x: 110, y: 0 }, { x: 110, y: 100 }, { x: 170, y: 200 }],
  ];
  const o = autoOval(lines, { others: [], blocked: () => false, placed: [], extent: PIPE_HALF });
  assert.ok(o.c.y + PIPE_HALF <= 100 + 1e-6, `円柱の下の端 ${o.c.y + PIPE_HALF} が、電線の離れ始める所より上`);
});

test('線の横の文字：横向きの線は真ん中の下、縦向きの線は真ん中の左。ずらすとその分だけ動く', () => {
  const h = lineLabel([{ x: 0, y: 50 }, { x: 200, y: 50 }], 2, 14);
  assert.equal(h.anchor, 'middle');
  near(h.end.x, 100);
  near(h.p.x, 100);
  assert.ok(h.p.y > 50, '線の下');
  const v = lineLabel([{ x: 80, y: 0 }, { x: 80, y: 100 }], 2, 14);
  assert.equal(v.anchor, 'end');
  assert.ok(v.p.x < 80, '線の左');
  near(v.p.y, 50 + 4 - 7);
  near(lineLabel([{ x: 80, y: 0 }, { x: 80, y: 100 }], 2, 14, { x: -10, y: 5 }).p.x, v.p.x - 10);
});

test('線の横の文字：真ん中に楕円や円柱があれば、線に沿ってずらす', () => {
  const line = [{ x: 0, y: 50 }, { x: 200, y: 50 }];
  near(lineLabel(line).end.x, 100);
  near(lineLabel(line, 1, 0, undefined, [{ c: { x: 100, y: 50 }, r: 30 }]).end.x, 60);
  near(lineLabel(line, 1, 0, undefined, [{ c: { x: 80, y: 50 }, r: 30 }]).end.x, 140);
});
