// サンプル：令和 8 年度上期 技能試験 No.1 の複線図。
// 出典：令和8年度上期第二種電気工事士技能試験 No.1（試験問題と解答の複線図）を元に、エディタのデータに置き換えた。
// スイッチの結線は公式解答の「正解の例」と同じで、ほかにも正解になる結線がある。

import type { Doc } from './types.ts';

export function sampleNo1(): Doc {
  return {
    version: 1,
    title: '令和8年度 No.1（サンプル）',
    devices: [
      { id: 'src', kind: 'source100', label: '', x: 90, y: 300, rotation: 0 },
      { id: 'ci', kind: 'ceilingSq', label: 'イ', x: 360, y: 110, rotation: 0 },
      { id: 'rro', kind: 'receptacle', label: 'ロ', x: 640, y: 110, rotation: 0 },
      { id: 'lha', kind: 'light', label: 'ハ', x: 640, y: 540, rotation: 180 },
      { id: 'swi', kind: 'switchH', label: 'イ', x: 300, y: 500, rotation: 0, group: 'S1' },
      { id: 'swro', kind: 'switch', label: 'ロ', x: 300, y: 540, rotation: 0, group: 'S1' },
      { id: 'swha', kind: 'switch', label: 'ハ', x: 300, y: 580, rotation: 0, group: 'S1' },
    ],
    boxes: [
      { id: 'A', kind: 'joint', label: 'A', x: 360, y: 300, size: 70, method: 'sleeve' },
      { id: 'B', kind: 'joint', label: 'B', x: 640, y: 300, size: 70, method: 'connector' },
    ],
    joints: [
      { id: 'jA1', box: 'A', x: 350, y: 290, method: 'sleeve', sleeve: '小', mark: '小' },
      { id: 'jA2', box: 'A', x: 330, y: 310, method: 'sleeve', sleeve: '小', mark: '小' },
      { id: 'jA3', box: 'A', x: 370, y: 250, method: 'sleeve', sleeve: '小', mark: '○' },
      { id: 'jA4', box: 'A', x: 395, y: 300, method: 'sleeve', sleeve: '小', mark: '○' },
      { id: 'jA5', box: 'A', x: 385, y: 335, method: 'sleeve', sleeve: '小', mark: '○' },
      { id: 'jB1', box: 'B', x: 615, y: 290, method: 'connector' },
      { id: 'jB2', box: 'B', x: 650, y: 300, method: 'connector' },
      { id: 'jB3', box: 'B', x: 660, y: 335, method: 'connector' },
    ],
    wires: [
      { id: 'w1', a: { device: 'src', terminal: 'N' }, b: { joint: 'jA1' }, color: 'white', size: '2.0', points: [] },
      { id: 'w2', a: { device: 'src', terminal: 'L' }, b: { joint: 'jA2' }, color: 'black', size: '2.0', points: [] },
      { id: 'w3', a: { device: 'ci', terminal: 'W' }, b: { joint: 'jA1' }, color: 'white', size: '1.6', points: [] },
      { id: 'w4', a: { device: 'ci', terminal: 'L' }, b: { joint: 'jA3' }, color: 'black', size: '1.6', points: [] },
      { id: 'w5', a: { joint: 'jA1' }, b: { joint: 'jB1' }, color: 'white', size: '1.6', points: [] },
      { id: 'w6', a: { joint: 'jA4' }, b: { joint: 'jB2' }, color: 'black', size: '1.6', points: [] },
      { id: 'w7', a: { joint: 'jA5' }, b: { joint: 'jB3' }, color: 'red', size: '1.6', points: [] },
      { id: 'w8', a: { joint: 'jA2' }, b: { device: 'swi', terminal: 'a' }, color: 'black', size: '1.6', points: [{ x: 330, y: 430 }, { x: 274, y: 430 }] },
      { id: 'w9', a: { device: 'swi', terminal: 'b' }, b: { joint: 'jA3' }, color: 'white', size: '1.6', points: [{ x: 410, y: 500 }, { x: 410, y: 250 }] },
      { id: 'w10', a: { device: 'swro', terminal: 'b' }, b: { joint: 'jA4' }, color: 'black', size: '1.6', points: [{ x: 395, y: 540 }] },
      { id: 'w11', a: { device: 'swha', terminal: 'b' }, b: { joint: 'jA5' }, color: 'white', size: '1.6', points: [{ x: 385, y: 580 }] },
      { id: 'w12', a: { device: 'swi', terminal: 'a' }, b: { device: 'swro', terminal: 'a' }, color: 'black', size: '1.6', points: [] },
      { id: 'w13', a: { device: 'swro', terminal: 'a' }, b: { device: 'swha', terminal: 'a' }, color: 'black', size: '1.6', points: [] },
      { id: 'w14', a: { device: 'rro', terminal: 'W' }, b: { joint: 'jB1' }, color: 'white', size: '1.6', points: [{ x: 630, y: 290 }] },
      { id: 'w15', a: { device: 'rro', terminal: 'L' }, b: { joint: 'jB2' }, color: 'black', size: '1.6', points: [] },
      { id: 'w16', a: { device: 'lha', terminal: 'W' }, b: { joint: 'jB1' }, color: 'white', size: '1.6', points: [{ x: 650, y: 470 }, { x: 615, y: 470 }] },
      { id: 'w17', a: { device: 'lha', terminal: 'L' }, b: { joint: 'jB3' }, color: 'black', size: '1.6', points: [{ x: 630, y: 490 }, { x: 660, y: 490 }] },
    ],
    cables: [
      { id: 'c1', a: 'src', b: 'A', spec: 'EM-EEF2.0-2C', count: 1 },
      { id: 'c2', a: 'A', b: 'ci', spec: 'VVF1.6-2C', count: 1 },
      { id: 'c3', a: 'A', b: 'B', spec: 'VVF1.6-3C', count: 1 },
      { id: 'c4', a: 'A', b: 'g:S1', spec: 'VVF1.6-2C', count: 2 },
      { id: 'c5', a: 'B', b: 'rro', spec: 'VVF1.6-2C', count: 1 },
      { id: 'c6', a: 'B', b: 'lha', spec: 'VVF1.6-2C', count: 1 },
    ],
    regions: [{ id: 'r1', x: 560, y: 480, w: 170, h: 110, label: '施工省略' }],
    memos: [],
    bundles: [],
    conduits: [],
    conditions:
      'A はリングスリーブ、B は差込形コネクタで接続する。接地側はすべて白、電源からスイッチまでの非接地側はすべて黒。ランプレセプタクルの受金ねじ部の端子と、引掛シーリングの接地側の端子に白。3 個のスイッチは 1 枚の取付枠に付け、Hイ は位置表示灯内蔵、ロ は取付枠の中央。',
    reference: [],
    links: ['https://www.shiken.or.jp/construction/upload/20260718_co_second_q01.pdf'],
  };
}
