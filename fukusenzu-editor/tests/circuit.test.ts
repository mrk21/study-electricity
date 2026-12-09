import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCircuit } from '../src/model/circuit.ts';
import type { CNode, ThreeWay } from '../src/model/circuit.ts';
import { layoutCircuit } from '../src/model/circuitLayout.ts';
import { sampleNo1 } from '../src/model/sample.ts';
import type { Device, DeviceKind, Doc, Wire } from '../src/model/types.ts';
import { emptyDoc } from '../src/model/types.ts';

/** 器具と電線だけの複線図。電線は「器具.端子」どうしを結ぶ（同じ端子に何本つないでもよい） */
function make(devs: [string, DeviceKind, Partial<Device>?][], wires: [string, string][]): Doc {
  const doc = emptyDoc();
  doc.devices = devs.map(([id, kind, extra]) => ({ id, kind, label: '', x: 0, y: 0, rotation: 0, ...extra }));
  doc.wires = wires.map(([a, b], i): Wire => {
    const ep = (s: string) => ({ device: s.slice(0, s.indexOf('.')), terminal: s.slice(s.indexOf('.') + 1) });
    return { id: `w${i}`, a: ep(a), b: ep(b), color: 'black', size: '1.6', points: [] };
  });
  return doc;
}

/** 木を文字にする：[スイッチ] の下に (負荷)、// のあとは並列のもの */
function show(n: CNode, ind = ''): string[] {
  const out: string[] = [];
  for (const b of n.branches) {
    const v = b.via.t === 'threeway' ? [b.via.first.name, ...b.via.mids.map((m) => m.name), b.via.last.name].join(' = ') : b.via.name;
    out.push(`${ind}[${v}]${b.parallel.length ? ` // ${b.parallel.map((p) => p.name).join(', ')}` : ''}`);
    out.push(...show(b.child, `${ind}  `));
  }
  for (const l of n.loads) out.push(`${ind}(${l.name})`);
  return out;
}

test('サンプル（No.1）：L から片切スイッチ、ランプ、N の順に並ぶ。記号はいろは順', () => {
  const c = buildCircuit(sampleNo1());
  assert.equal(c.sections.length, 1);
  assert.deepEqual(c.sections[0].source, { device: 'src', name: '電源 1φ2W 100V', title: ['1φ2W 100V', '電源'], lines: ['L', 'N'], hot: 'L', ret: 'N' });
  assert.deepEqual(show(c.sections[0].root), [
    '[位置表示灯内蔵 イ] // 位置表示灯（イ）',
    '  (引掛シーリング イ)',
    '[片切 ロ]',
    '  (ランプレセプタクル ロ)',
    '[片切 ハ]',
    '  (蛍光灯 ハ)',
  ]);
  assert.deepEqual([c.leftovers, c.unwired, c.problems], [[], [], []]);
});

test('3 路・4 路：2 つの 3 路スイッチと間の 4 路を、渡り線 2 本の 1 つの組にする', () => {
  const devs: [string, DeviceKind, Partial<Device>?][] = [
    ['src', 'source100'],
    ['a', 'switch3', { label: 'イ' }],
    ['m', 'switch4', { label: 'イ' }],
    ['b', 'switch3', { label: 'イ' }],
    ['r', 'receptacle', { label: 'イ' }],
  ];
  const base: [string, string][] = [
    ['src.L', 'a.0'],
    ['a.1', 'm.2'],
    ['a.3', 'm.4'],
    ['b.0', 'r.L'],
    ['r.W', 'src.N'],
  ];
  const c = buildCircuit(make(devs, [...base, ['m.1', 'b.1'], ['m.3', 'b.3']]));
  assert.deepEqual(show(c.sections[0].root), ['[3路 イ = 4路 イ = 3路 イ]', '  (ランプレセプタクル イ)']);
  const tw = c.sections[0].root.branches[0].via as ThreeWay;
  assert.deepEqual(tw.first.rows, ['1', '3']);
  assert.deepEqual(tw.mids[0].left, ['2', '4']);
  assert.deepEqual(tw.mids[0].right, ['1', '3']);
  assert.deepEqual(tw.last.rows, ['1', '3']);
  // 4 路から先の 3 路へ、1 と 3 を入れ替えてつないでも 3 路の組になる（行ごとの端子名が入れ替わる）
  const x = buildCircuit(make(devs, [...base, ['m.1', 'b.3'], ['m.3', 'b.1']]));
  assert.deepEqual((x.sections[0].root.branches[0].via as ThreeWay).last.rows, ['3', '1']);
  // 電源から遠い方の 3 路を先に置いても、電源側の 3 路が first になる
  const y = buildCircuit(make([devs[0], devs[3], devs[2], devs[1], devs[4]], [...base, ['m.1', 'b.1'], ['m.3', 'b.3']]));
  assert.equal((y.sections[0].root.branches[0].via as ThreeWay).first.device, 'a');
});

test('コンセントと常時点灯のパイロットランプは L と N の間。異時点滅はスイッチと並列', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source100'],
        ['s', 'switch', { label: 'イ' }],
        ['l', 'ceilingRd', { label: 'イ' }],
        ['pl', 'pilot'],
        ['pa', 'pilot'],
        ['o', 'outlet'],
      ],
      [
        ['src.L', 's.a'],
        ['s.b', 'l.L'],
        ['l.W', 'src.N'],
        ['pl.a', 's.a'],
        ['pl.b', 's.b'],
        ['pa.a', 'src.L'],
        ['pa.b', 'src.N'],
        ['o.L', 'src.L'],
        ['o.W', 'src.N'],
      ],
    ),
  );
  assert.deepEqual(show(c.sections[0].root), ['[片切 イ] // パイロットランプ', '  (引掛シーリング イ)', '(パイロットランプ)', '(コンセント)']);
});

test('自動点滅器：接点 1–3 がスイッチ、1–2 の CdS 回路は L と N の間。記号のない自動点滅器は、先のランプの記号の順', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source100'],
        ['a', 'autoBlink'],
        ['l', 'receptacle', { label: 'ロ' }],
        ['s', 'switch', { label: 'ハ' }],
        ['k', 'receptacle', { label: 'ハ' }],
        ['t', 'switch', { label: 'イ' }],
        ['j', 'receptacle', { label: 'イ' }],
      ],
      [
        ['src.L', 'a.1'],
        ['a.2', 'src.N'],
        ['a.3', 'l.L'],
        ['l.W', 'src.N'],
        ['src.L', 's.a'],
        ['s.b', 'k.L'],
        ['k.W', 'src.N'],
        ['src.L', 't.a'],
        ['t.b', 'j.L'],
        ['j.W', 'src.N'],
      ],
    ),
  );
  assert.deepEqual(show(c.sections[0].root), [
    '[片切 イ]',
    '  (ランプレセプタクル イ)',
    '[自動点滅器]',
    '  (ランプレセプタクル ロ)',
    '[片切 ハ]',
    '  (ランプレセプタクル ハ)',
    '(自動点滅器の CdS 回路)',
  ]);
  assert.deepEqual((c.sections[0].root.branches[1].via as { terms: string[] }).terms, ['1', '3']);
});

test('つなぎ方がおかしい器具は「入れられなかった器具」、つないでいない器具は別に数える', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source100'],
        ['l', 'receptacle', { label: 'イ' }],
        ['n', 'receptacle', { label: 'ロ' }],
        ['s', 'switch', { label: 'イ' }],
      ],
      [
        // ランプの両方の端子を L に（スイッチを通っていない）
        ['src.L', 'l.L'],
        ['src.L', 'l.W'],
        // スイッチで L と N を結ぶ（入れると短絡）
        ['src.L', 's.a'],
        ['s.b', 'src.N'],
      ],
    ),
  );
  assert.deepEqual(c.leftovers.map((x) => x.name), ['ランプレセプタクル イ']);
  assert.deepEqual(c.unwired.map((x) => x.name), ['ランプレセプタクル ロ']);
  assert.deepEqual(show(c.sections[0].root), ['(片切 イ)']);
});

test('200V：L1 を左、L2 を右。三相：R・S・T に電動機をつなぐ', () => {
  const c = buildCircuit(
    make(
      [
        ['s2', 'source200'],
        ['o', 'outlet', { rating: '20A250V', earth: 'E' }],
        ['s3', 'source3p'],
        ['m', 'motor'],
      ],
      [
        ['s2.L1', 'o.X'],
        ['s2.L2', 'o.Y'],
        ['s3.R', 'm.U'],
        ['s3.S', 'm.V'],
        ['s3.T', 'm.W'],
      ],
    ),
  );
  assert.equal(c.sections[0].source.hot, 'L1');
  assert.equal(c.sections[0].source.ret, 'L2');
  assert.deepEqual(show(c.sections[0].root), ['(コンセント 20A 250V E)']);
  assert.deepEqual(c.threePhase[0].loads.map((l) => [l.name, l.rails]), [['電動機', [0, 1, 2]]]);
});

test('端子台で代用した遮断器：施工省略の電源と、電源のすぐ右の遮断器', () => {
  const c = buildCircuit(
    make(
      [
        ['b', 'breaker', { substitute: true, poles: '2P1E' }],
        ['o', 'outlet'],
      ],
      [
        ['b.L', 'o.L'],
        ['b.N', 'o.W'],
      ],
    ),
  );
  assert.equal(c.sections[0].source.name, '電源 1φ2W 100V（施工省略）');
  assert.deepEqual(c.sections[0].source.title, ['1φ2W 100V', '電源（施工省略）']);
  assert.equal(c.sections[0].source.device, 'b');
  assert.deepEqual(c.sections[0].breakers, [{ device: 'b', name: 'B', lines: ['N', 'L'] }]);
  assert.deepEqual(show(c.sections[0].root), ['(コンセント)']);
});

test('照明器具の種類：名前は種類の名前、換気扇は電動機の記号。どれもランプ類としてスイッチの先に並ぶ', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source100'],
        ['s', 'switch', { label: 'イ' }],
        ['dl', 'light', { label: 'イ', fixture: 'downlight' }],
        ['f', 'light', { label: 'イ', fixture: 'fan' }],
        ['t', 'switch', { label: 'ロ' }],
        ['o', 'light', { label: 'ロ', fixture: 'outdoor' }],
      ],
      [
        ['src.L', 's.a'],
        ['s.b', 'dl.L'],
        ['s.b', 'f.L'],
        ['dl.W', 'src.N'],
        ['f.W', 'src.N'],
        ['src.L', 't.a'],
        ['t.b', 'o.L'],
        ['o.W', 'src.N'],
      ],
    ),
  );
  assert.deepEqual(show(c.sections[0].root), ['[片切 イ]', '  (埋込器具（DL） イ)', '  (換気扇 イ)', '[片切 ロ]', '  (屋外灯 ロ)']);
  const loads = c.sections[0].root.branches[0].child.loads;
  assert.deepEqual(
    loads.map((l) => (l.t === 'load' ? l.kind : l.t)),
    ['lamp', 'motor'],
  );
  const lay = layoutCircuit(c);
  assert.ok(lay.prims.some((p) => p.p === 'sym' && p.kind === 'motor' && p.device === 'f'));
});

test('単相 3 線：L1–N と L2–N の 100V、L1–L2 の 200V の組に分ける。何もない組は入れない', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source1p3w'],
        ['s', 'switch', { label: 'イ' }],
        ['l', 'receptacle', { label: 'イ' }],
        ['o', 'outlet', { rating: '20A250V', earth: 'E' }],
      ],
      [
        ['src.L1', 's.a'],
        ['s.b', 'l.L'],
        ['l.W', 'src.N'],
        ['src.L1', 'o.X'],
        ['src.L2', 'o.Y'],
      ],
    ),
  );
  assert.deepEqual(
    c.sections.map((x) => [x.source.name, x.source.lines, x.source.hot, x.source.ret]),
    [
      ['電源 1φ3W 100/200V', ['L1', 'N', 'L2'], 'L1', 'N'],
      ['電源 1φ3W 100/200V', ['L1', 'N', 'L2'], 'L1', 'L2'],
    ],
  );
  assert.deepEqual(show(c.sections[0].root), ['[片切 イ]', '  (ランプレセプタクル イ)']);
  assert.deepEqual(show(c.sections[1].root), ['(コンセント 20A 250V E)']);
  assert.deepEqual(c.threePhase, []);
  assert.deepEqual([c.leftovers, c.problems], [[], []]);
});

test('電力量計と 3P2E の遮断器：極ごとに通り抜ける。回路図の遮断器は B だけで、電力量計は描かないものに入る', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source1p3w'],
        ['wh', 'meter', { poles: '3P2E' }],
        ['b', 'breaker', { poles: '3P2E' }],
        ['l', 'receptacle'],
        ['k', 'receptacle'],
      ],
      [
        ['src.L1', 'wh.L1_in'],
        ['src.N', 'wh.N_in'],
        ['src.L2', 'wh.L2_in'],
        ['wh.L1_out', 'b.L1_in'],
        ['wh.N_out', 'b.N_in'],
        ['wh.L2_out', 'b.L2_in'],
        ['b.L1_out', 'l.L'],
        ['b.N_out', 'l.W'],
        ['b.L2_out', 'k.L'],
        ['b.N_out', 'k.W'],
      ],
    ),
  );
  assert.deepEqual(
    c.sections.map((x) => [x.source.hot, x.source.ret, x.breakers.map((b) => b.name), show(x.root)]),
    [
      ['L1', 'N', ['B'], ['(ランプレセプタクル)']],
      ['L2', 'N', ['B'], ['(ランプレセプタクル)']],
    ],
  );
  assert.ok(c.omitted.some((o) => o.startsWith('電力量計')));
});

test('ベル変圧器の一次側は L と N の間の負荷。押しボタンとチャイムは小勢力回路として描かない', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source100'],
        ['t', 'bellTrans'],
        ['p', 'pushButton'],
        ['ch', 'chime'],
      ],
      [
        ['src.L', 't.P1'],
        ['src.N', 't.P2'],
        ['t.S1', 'p.a'],
        ['p.b', 'ch.a'],
        ['ch.b', 't.S2'],
      ],
    ),
  );
  assert.deepEqual(show(c.sections[0].root), ['(ベル変圧器)']);
  assert.ok(c.omitted.some((o) => o.startsWith('小勢力回路')));
  assert.deepEqual([c.leftovers, c.unwired], [[], []]);
});

test('天井付の換気扇も、回路図では電動機の記号', () => {
  const c = buildCircuit(
    make(
      [
        ['src', 'source100'],
        ['s', 'switchP', { label: 'イ' }],
        ['f', 'light', { label: 'イ', fixture: 'fanCeiling' }],
      ],
      [
        ['src.L', 's.a'],
        ['s.b', 'f.L'],
        ['f.W', 'src.N'],
      ],
    ),
  );
  assert.deepEqual(show(c.sections[0].root), ['[プルスイッチ イ]', '  (換気扇（天井付） イ)']);
  assert.equal(c.sections[0].root.branches[0].child.loads[0].t === 'load' && c.sections[0].root.branches[0].child.loads[0].kind, 'motor');
});

test('置き場所：線は縦か横だけで、数がおかしくない', () => {
  for (const doc of [sampleNo1(), emptyDoc()]) {
    const lay = layoutCircuit(buildCircuit(doc));
    for (const p of lay.prims) {
      for (const v of Object.values(p)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
      if (p.p === 'line') assert.ok(p.x1 === p.x2 || p.y1 === p.y2);
    }
    assert.ok(lay.width > 0 && lay.height > 0);
  }
});

/** 電源の端子（○）の y を上から */
const terminalsOf = (lay: ReturnType<typeof layoutCircuit>) => lay.prims.flatMap((p) => (p.p === 'sym' && p.kind === 'terminal' ? [p] : []));
const textAt = (lay: ReturnType<typeof layoutCircuit>, text: string) => lay.prims.find((p) => p.p === 'text' && p.text === text) as { x: number; y: number } | undefined;
const symOfDevice = (lay: ReturnType<typeof layoutCircuit>, device: string) => lay.prims.find((p) => p.p === 'sym' && p.device === device) as { x: number; y: number } | undefined;

test('回路図の形：電源は左の端子で「1φ2W 100V」「電源」と書き、L を上、N を下の横線にする。スイッチと負荷は縦に並ぶ', () => {
  const lay = layoutCircuit(buildCircuit(sampleNo1()));
  const ts = terminalsOf(lay);
  assert.equal(ts.length, 2);
  assert.equal(ts[0].x, ts[1].x);
  assert.ok(ts[0].y < ts[1].y);
  const title = textAt(lay, '1φ2W 100V')!;
  assert.ok(title && textAt(lay, '電源') && title.x < ts[0].x);
  // N（下の線）には接地の記号
  const g = lay.prims.find((p) => p.p === 'sym' && p.kind === 'ground') as { y: number };
  assert.ok(g && Math.abs(g.y - ts[1].y) < 5);
  // スイッチ（上）とランプ（下）は同じ列で、2 本の線の間
  const c = buildCircuit(sampleNo1());
  const sw = c.sections[0].root.branches[0];
  const lamp = sw.child.loads[0];
  const s = symOfDevice(lay, sw.via.t === 'contact' ? sw.via.device : '')!;
  const l = symOfDevice(lay, lamp.device)!;
  assert.equal(s.x, l.x);
  assert.ok(ts[0].y < s.y && s.y < l.y && l.y < ts[1].y);
});

test('回路図の形：単相 3 線は L1・N・L2 の 3 本の線の 1 つの図。L2–N は L2 から上へ、200V は N の線の右の先で L1 から L2 へ', () => {
  const doc = make(
    [
      ['src', 'source1p3w'],
      ['a', 'receptacle', { label: 'イ' }],
      ['b', 'receptacle', { label: 'ロ' }],
      ['o', 'outlet', { rating: '20A250V', earth: 'E' }],
    ],
    [
      ['src.L1', 'a.L'],
      ['a.W', 'src.N'],
      ['src.L2', 'b.L'],
      ['b.W', 'src.N'],
      ['src.L1', 'o.X'],
      ['src.L2', 'o.Y'],
    ],
  );
  const c = buildCircuit(doc);
  assert.equal(c.sections.length, 3);
  const lay = layoutCircuit(c);
  const ts = terminalsOf(lay);
  assert.deepEqual(
    ts.map((t) => t.x),
    [ts[0].x, ts[0].x, ts[0].x],
  );
  const [y1, yN, y2] = ts.map((t) => t.y);
  assert.ok(y1 < yN && yN < y2);
  assert.ok(textAt(lay, '1φ3W 100/200V'));
  const a = symOfDevice(lay, 'a')!;
  const b = symOfDevice(lay, 'b')!;
  const o = symOfDevice(lay, 'o')!;
  assert.ok(y1 < a.y && a.y < yN, 'L1–N の負荷は L1 と N の間');
  assert.ok(yN < b.y && b.y < y2, 'L2–N の負荷は N と L2 の間');
  assert.ok(a.x < b.x && b.x < o.x, '200V の負荷はいちばん右');
  // N の線は 200V の列より手前で終わる（交わらない）
  const nEnd = Math.max(...lay.prims.flatMap((p) => (p.p === 'line' && !p.dash && p.y1 === yN && p.y2 === yN ? [p.x1, p.x2] : [])));
  assert.ok(nEnd < o.x);
  // 200V の負荷の列は L1 から L2 まで
  const col = lay.prims.filter((p) => p.p === 'line' && p.x1 === o.x && p.x2 === o.x) as { y1: number; y2: number }[];
  assert.equal(Math.min(...col.flatMap((l) => [l.y1, l.y2])), y1);
  assert.equal(Math.max(...col.flatMap((l) => [l.y1, l.y2])), y2);
});

test('回路図の形：三相は R・S・T の 3 本の端子と線、「3φ3W 200V」「電源」', () => {
  const lay = layoutCircuit(
    buildCircuit(
      make(
        [
          ['s3', 'source3p'],
          ['m', 'motor'],
        ],
        [
          ['s3.R', 'm.U'],
          ['s3.S', 'm.V'],
          ['s3.T', 'm.W'],
        ],
      ),
    ),
  );
  assert.equal(terminalsOf(lay).length, 3);
  assert.ok(textAt(lay, '3φ3W 200V') && textAt(lay, 'R') && textAt(lay, 'T'));
  assert.ok(lay.prims.some((p) => p.p === 'sym' && p.kind === 'motor'));
});
