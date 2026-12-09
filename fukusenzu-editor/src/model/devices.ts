// 器具の一覧：端子の位置、回路チェック用の動作、AI に渡す説明。
// 端子の割り当ては、令和 8 年度上期の公式解答（No.1、3、4、5、8、13 の複線図）と
// 試験に出た接点の図（四路は R8 上 問 50）で確かめたもの。

import type { BreakerPoles, Device, DeviceKind, LightFixture, Point, Rotation } from './types.ts';
import { isSubstitute, substituteTerminals } from './substitute.ts';

export interface TerminalDef {
  id: string;
  x: number;
  y: number;
  /** W：接地側（白をつなぐ端子）、E：接地極（緑） */
  pol?: 'W' | 'E';
  /** 白の指定はないが、接地側につなぐ必要がある端子（確認表示灯内蔵スイッチの 3） */
  needsN?: boolean;
  /** つながっていなくてよい端子（リモコンリレーの操作側など、試験では施工省略の側） */
  optional?: boolean;
}

export type SwitchState = { name: string; closed: [string, string][] };

export type SimSpec =
  | {
      type: 'source';
      potentials: Record<string, number>;
      /** 100V の非接地側の端子。ここからスイッチ・コンセントまでの電線は黒（施工条件の通常の指定） */
      line100?: string;
    }
  | { type: 'lamp'; a: string; b: string }
  | { type: 'pilot'; a: string; b: string }
  | { type: 'outlet'; a: string; b: string }
  /** 遮断器：いつも閉じていて、極ごとに電源側と負荷側がつながる（throughPairs） */
  | { type: 'through' }
  | {
      type: 'switch';
      states: SwitchState[];
      /** 内蔵の表示灯 */
      indicator?: { a: string; b: string; litWhen: 'off' | 'on' };
      /** 動作に電源が必要な器具（タイムスイッチ、自動点滅器）：この 2 端子の間に電圧が必要 */
      supply?: [string, string];
    }
  | { type: 'none' };

export type Category = '電源' | 'ランプ類' | 'スイッチ' | 'コンセント' | '制御' | 'その他';

export interface DeviceDef {
  kind: DeviceKind;
  name: string;
  /** 画面とログで使う短い名前 */
  short: string;
  category: Category;
  w: number;
  h: number;
  terminals: TerminalDef[];
  sim: SimSpec;
  /** AI に渡す説明（端子の意味） */
  desc: string;
  /** 端子名を図記号の中に自分で描く（キャンバスは端子名を描かない） */
  ownLabels?: boolean;
}

const ONOFF = (a: string, b: string): SwitchState[] => [
  { name: '切', closed: [] },
  { name: '入', closed: [[a, b]] },
];

const lampTerms = (y = 24): TerminalDef[] => [
  { id: 'W', x: -10, y, pol: 'W' },
  { id: 'L', x: 10, y },
];

export const DEVICE_DEFS: Record<DeviceKind, DeviceDef> = {
  source100: {
    kind: 'source100',
    name: '電源 1φ2W 100V',
    short: '電源100V',
    category: '電源',
    w: 80,
    h: 60,
    terminals: [
      { id: 'N', x: 40, y: -10 },
      { id: 'L', x: 40, y: 10 },
    ],
    sim: { type: 'source', potentials: { L: 1, N: 0 }, line100: 'L' },
    desc: '端子 N＝接地側（白）、L＝非接地側（黒）',
  },
  source200: {
    kind: 'source200',
    name: '電源 1φ2W 200V',
    short: '電源200V',
    category: '電源',
    w: 80,
    h: 60,
    terminals: [
      { id: 'L1', x: 40, y: -10 },
      { id: 'L2', x: 40, y: 10 },
    ],
    sim: { type: 'source', potentials: { L1: 1, L2: -1 } },
    desc: '単相 200V（対地電圧 150V 以下）。端子 L1、L2 はどちらも非接地側。接地線は別に接地極（ground）を置く',
  },
  source3p: {
    kind: 'source3p',
    name: '電源 3φ3W 200V',
    short: '電源3φ',
    category: '電源',
    w: 80,
    h: 70,
    terminals: [
      { id: 'R', x: 40, y: -20 },
      { id: 'S', x: 40, y: 0 },
      { id: 'T', x: 40, y: 20 },
    ],
    sim: { type: 'source', potentials: { R: 1, S: 0, T: -1 } },
    desc: '三相 200V。端子 R＝赤、S＝白（接地側）、T＝黒（公式解答の例）',
  },
  // 単相 3 線式：住宅の引込み（筆記の配線図の「1φ3W 100/200V」）。L1–N と L2–N が 100V、L1–L2 が 200V。
  // 「黒にする」チェックは L1 だけ（L2 の色は施工条件しだいなので調べない）
  source1p3w: {
    kind: 'source1p3w',
    name: '電源 1φ3W 100/200V',
    short: '電源1φ3W',
    category: '電源',
    w: 80,
    h: 70,
    terminals: [
      { id: 'L1', x: 40, y: -20 },
      { id: 'N', x: 40, y: 0 },
      { id: 'L2', x: 40, y: 20 },
    ],
    sim: { type: 'source', potentials: { L1: 1, N: 0, L2: -1 }, line100: 'L1' },
    desc: '単相 3 線式 100/200V（住宅の引込み）。端子 L1・L2＝非接地側（対地電圧 100V）、N＝中性線（接地側、白）。L1–N と L2–N が 100V、L1–L2 が 200V',
  },
  // 電力量計：遮断器と同じく、極（線）ごとに電源側と負荷側がつながるだけ（hasPoles）
  meter: {
    kind: 'meter',
    name: '電力量計（Wh）',
    short: 'Wh',
    category: '電源',
    w: 64,
    h: 60,
    terminals: [],
    sim: { type: 'through' },
    ownLabels: true,
    desc: '単線図の Wh（電力量計）。遮断器と同じく、左が電源側（端子名の末尾 _in）、右が負荷側（_out）で、中で同じ線どうしがつながる。poles で線式を選ぶ：2P1E（1φ2W 100V：N・L）、2P2E（1φ2W 200V：L1・L2）、3P2E（1φ3W 100/200V：L1・N・L2）、3P3E（3φ3W 200V：R・S・T）',
  },
  // 遮断器：電源側（_in）と負荷側（_out）に端子があり、中で極ごとにつながる。端子は poles で決まる（breakerTerminals）。
  // 試験で端子台で代用するとき（R8 上期 No.4、No.5）は substitute を付ける（substitute.ts）。
  breaker: {
    kind: 'breaker',
    name: '配線用遮断器（B）',
    short: 'B',
    category: '電源',
    w: 64,
    h: 60,
    terminals: [],
    sim: { type: 'through' },
    ownLabels: true,
    desc: '単線図の B。左が電源側（端子名の末尾 _in）、右が負荷側（_out）で、中で同じ極どうしがつながる。poles で極を選ぶ：2P1E（1φ2W 100V、極 N・L）、2P2E（1φ2W 200V、極 L1・L2）、3P2E（1φ3W 100/200V の主幹など、極 L1・N・L2。単線図では「3P」）、3P3E（3φ3W 200V、極 R・S・T）。N は接地側（白、施工条件「記号 N の端子に白」）',
  },
  elcb: {
    kind: 'elcb',
    name: '漏電遮断器（BE）',
    short: 'BE',
    category: '電源',
    w: 64,
    h: 60,
    terminals: [],
    sim: { type: 'through' },
    ownLabels: true,
    desc: '単線図の BE（過負荷保護付）。端子と poles は breaker と同じ（_in＝電源側、_out＝負荷側。2P1E は N・L、2P2E は L1・L2、3P2E は L1・N・L2、3P3E は R・S・T）',
  },
  receptacle: {
    kind: 'receptacle',
    name: 'ランプレセプタクル',
    short: 'R',
    category: 'ランプ類',
    w: 40,
    h: 40,
    terminals: lampTerms(),
    sim: { type: 'lamp', a: 'L', b: 'W' },
    desc: '端子 W＝受金ねじ部（接地側、白）、L＝中心接点側',
  },
  ceilingSq: {
    kind: 'ceilingSq',
    name: '引掛シーリング（角）',
    short: 'CL角',
    category: 'ランプ類',
    w: 48,
    h: 28,
    terminals: lampTerms(22),
    sim: { type: 'lamp', a: 'L', b: 'W' },
    desc: '端子 W＝接地側（白、「接地側」と表示）、L＝もう一方',
  },
  ceilingRd: {
    kind: 'ceilingRd',
    name: '引掛シーリング（丸）',
    short: 'CL丸',
    category: 'ランプ類',
    w: 40,
    h: 40,
    terminals: lampTerms(),
    sim: { type: 'lamp', a: 'L', b: 'W' },
    desc: '端子 W＝接地側（白）、L＝もう一方',
  },
  light: {
    kind: 'light',
    name: '照明器具・換気扇',
    short: '照明',
    category: 'ランプ類',
    w: 70,
    h: 28,
    terminals: lampTerms(22),
    sim: { type: 'lamp', a: 'L', b: 'W' },
    desc: '蛍光灯（天井付・壁付）、白熱灯、ペンダント、シーリング（CL）、シャンデリア（CH）、埋込器具（DL）、屋外灯、換気扇（壁付・天井付）などのランプ類（試験では施工省略が多い）。fixture で種類を指定する（記号が変わるだけ）。端子 W＝接地側（白）、L＝もう一方',
  },
  pilot: {
    kind: 'pilot',
    name: 'パイロットランプ（確認表示灯）',
    short: 'PL',
    category: 'ランプ類',
    // スイッチと同じ取付枠に付けるので、スイッチと同じ大きさで端子を左右に出す（実物も両端に差込穴がある）
    w: 36,
    h: 24,
    terminals: [
      { id: 'a', x: -26, y: 0 },
      { id: 'b', x: 26, y: 0 },
    ],
    sim: { type: 'pilot', a: 'a', b: 'b' },
    desc: '端子 a、b（極性なし）。plMode で点灯方式（always＝常時点灯：L と N の間、same＝同時点滅：負荷と並列、opposite＝異時点滅：スイッチと並列）を指定する',
  },
  switch: {
    kind: 'switch',
    name: '片切スイッチ',
    short: 'S',
    category: 'スイッチ',
    w: 36,
    h: 24,
    terminals: [
      { id: 'a', x: -26, y: 0 },
      { id: 'b', x: 26, y: 0 },
    ],
    sim: { type: 'switch', states: ONOFF('a', 'b') },
    desc: '端子 a、b（極性なし）。片方に非接地側（黒）、もう片方から帰り線',
  },
  switchH: {
    kind: 'switchH',
    name: '位置表示灯内蔵スイッチ（H）',
    short: 'H',
    category: 'スイッチ',
    w: 36,
    h: 24,
    terminals: [
      { id: 'a', x: -26, y: 0 },
      { id: 'b', x: 26, y: 0 },
    ],
    sim: { type: 'switch', states: ONOFF('a', 'b'), indicator: { a: 'a', b: 'b', litWhen: 'off' } },
    desc: '表示灯が接点と並列（切で点灯）。端子 a、b で、結線は片切スイッチと同じ',
  },
  switchL: {
    kind: 'switchL',
    name: '確認表示灯内蔵スイッチ（L）',
    short: 'L',
    category: 'スイッチ',
    w: 36,
    h: 32,
    terminals: [
      { id: '0', x: -26, y: 0 },
      { id: '1', x: 26, y: -8 },
      { id: '3', x: 26, y: 8, needsN: true },
    ],
    sim: {
      type: 'switch',
      states: ONOFF('0', '1'),
      indicator: { a: '1', b: '3', litWhen: 'on' },
    },
    desc: '端子 0、1、3。0 と 1 が接点、表示灯は 1 と 3 の間（入で点灯）。0＝非接地側、1＝負荷へ、3＝接地側',
  },
  switch3: {
    kind: 'switch3',
    name: '3路スイッチ',
    short: '3路',
    category: 'スイッチ',
    w: 36,
    h: 32,
    // 0（共通）が右、左に上から 3・1
    terminals: [
      { id: '3', x: -26, y: -8 },
      { id: '1', x: -26, y: 8 },
      { id: '0', x: 26, y: 0 },
    ],
    sim: {
      type: 'switch',
      states: [
        { name: '0-1', closed: [['0', '1']] },
        { name: '0-3', closed: [['0', '3']] },
      ],
    },
    desc: '端子 0（共通）、1、3。0 が 1 か 3 に切り替わる。3路どうしは 1 と 1、3 と 3 を結ぶ',
  },
  switch4: {
    kind: 'switch4',
    name: '4路スイッチ',
    short: '4路',
    category: 'スイッチ',
    w: 36,
    h: 32,
    // 左に上から 2・4、右に上から 1・3
    terminals: [
      { id: '2', x: -26, y: -8 },
      { id: '4', x: -26, y: 8 },
      { id: '1', x: 26, y: -8 },
      { id: '3', x: 26, y: 8 },
    ],
    sim: {
      type: 'switch',
      states: [
        { name: '1-2/3-4', closed: [['1', '2'], ['3', '4']] },
        { name: '1-4/2-3', closed: [['1', '4'], ['2', '3']] },
      ],
    },
    desc: '端子 1、2、3、4。「1-2 と 3-4（まっすぐ）」と「1-4 と 2-3（たすき掛け）」が切り替わる',
  },
  switchP: {
    kind: 'switchP',
    name: 'プルスイッチ（P）',
    short: 'P',
    category: 'スイッチ',
    w: 36,
    h: 24,
    terminals: [
      { id: 'a', x: -26, y: 0 },
      { id: 'b', x: 26, y: 0 },
    ],
    sim: { type: 'switch', states: ONOFF('a', 'b') },
    desc: '単線図の ●P。ひもを引いて入・切する片切スイッチ（照明器具に付いているもの）。端子 a、b（極性なし）で、結線は片切スイッチと同じ',
  },
  // 埋込コンセント：定格・接地・口数はプロパティで選ぶ。端子は定格と接地で決まる（outletTerminals）
  outlet: {
    kind: 'outlet',
    name: '埋込コンセント',
    short: 'コンセント',
    category: 'コンセント',
    w: 36,
    h: 36,
    terminals: [],
    sim: { type: 'outlet', a: 'L', b: 'W' },
    desc: '埋込コンセント。rating（定格）：15A125V（既定、傍記なし）、20A125V（傍記 20A）、15A250V（傍記 250V）、20A250V（傍記 20A 250V）。earth：none（既定）、E（接地極付）、ET（接地端子付）、EET（接地極付接地端子付）。ports：口数（既定 1、傍記 2 なら 2）。125V は端子 W＝接地側極（白、「W」と表示）、L＝非接地側（黒）。250V は端子 X、Y（どちらも非接地側、極性なし）。earth が none 以外なら端子 E＝接地（緑の接地線）',
  },
  outletExposed: {
    kind: 'outletExposed',
    name: '露出形コンセント',
    short: '露出コン',
    category: 'コンセント',
    w: 40,
    h: 40,
    // 実物（カバーを外した形）に近い並び：ねじは左右 2 列で、ケーブルは下から入り、左下に W（白）、右下に L（黒）
    terminals: [
      { id: 'W', x: -12, y: 30, pol: 'W' },
      { id: 'L', x: 12, y: 30 },
    ],
    sim: { type: 'outlet', a: 'L', b: 'W' },
    desc: '端子 W＝接地側（白）、L＝非接地側（黒）',
  },
  // 自動点滅器・タイムスイッチ・リモコンリレーは実物の形。端子の記号は、R8 上期 No.13・No.3・No.8 の図 2
  // （試験では端子台で代用することが多く、そのときは substitute を付ける。図 2 には実物の内部結線と端子の記号が載っている）。
  autoBlink: {
    kind: 'autoBlink',
    name: '自動点滅器（A）',
    short: '自動点滅器',
    category: '制御',
    w: 70,
    h: 70,
    terminals: [
      { id: '1', x: 35, y: -20 },
      { id: '2', x: 35, y: 0, pol: 'W' },
      { id: '3', x: 35, y: 20 },
    ],
    sim: {
      type: 'switch',
      states: [
        { name: '明', closed: [] },
        { name: '暗', closed: [['1', '3']] },
      ],
      supply: ['1', '2'],
    },
    ownLabels: true,
    desc: '端子 1＝非接地側（黒）、2＝接地側（白。施工条件「記号 2 の端子に白」）、3＝負荷（ランプ類）へ。内部は 1 から CdS 回路を通って 2、1 と 3 の間が接点で、暗いときにつながる（R8 上期 No.13 の図 2）',
  },
  timeSwitch: {
    kind: 'timeSwitch',
    name: 'タイムスイッチ（TS）',
    short: 'TS',
    category: '制御',
    w: 70,
    h: 70,
    terminals: [
      { id: 'S1', x: 35, y: -20 },
      { id: 'S2', x: 35, y: 0, pol: 'W' },
      { id: 'L1', x: 35, y: 20 },
    ],
    sim: {
      type: 'switch',
      states: [
        { name: '切', closed: [] },
        { name: '入', closed: [['S1', 'L1']] },
      ],
      supply: ['S1', 'S2'],
    },
    ownLabels: true,
    desc: '端子 S1＝非接地側（黒）、S2＝接地側（白。施工条件「記号 S2 の端子に白」）、L1＝負荷へ。内部は S1 からモーター（M）を通って S2、S1 と L1 の間が接点（R8 上期 No.3 の図 2）。負荷の白は S2 からつないでよい（公式解答）',
  },
  remoteRelay: {
    kind: 'remoteRelay',
    name: 'リモコンリレー',
    short: 'RY',
    category: '制御',
    w: 70,
    h: 50,
    terminals: [
      { id: 'a', x: 35, y: -10 },
      { id: 'b', x: 35, y: 10 },
      { id: 'c1', x: -35, y: -10, optional: true },
      { id: 'c2', x: -35, y: 10, optional: true },
    ],
    sim: { type: 'switch', states: ONOFF('a', 'b') },
    ownLabels: true,
    desc: '右が主回路側の接点 a、b（極性なし。片切スイッチと同じに結線する）。左が操作側（コイル）c1、c2 で、リモコントランス・リモコンスイッチへ（試験では施工省略なので、つながなくてよい）。label はリモコンスイッチの記号（イ、ロ…）にそろえる（R8 上期 No.8 の図 2 と公式解答）',
  },
  remoteTrans: {
    kind: 'remoteTrans',
    name: 'リモコン変圧器（T R）',
    short: 'リモコン変圧器',
    category: '制御',
    w: 60,
    h: 44,
    terminals: [
      { id: 'P1', x: -30, y: -8 },
      { id: 'P2', x: -30, y: 8 },
      { id: 'S1', x: 30, y: -8 },
      { id: 'S2', x: 30, y: 8 },
    ],
    sim: { type: 'none' },
    ownLabels: true,
    desc: '単線図で丸に T、傍記 R のもの（JIS C 0303 の小形変圧器で、R＝リモコン変圧器）。左が一次側 P1、P2（100V の電源へ）、右が二次側 S1、S2（リモコンスイッチ・リモコンリレーの操作側へ）。R8 上期 No.8 では施工省略。回路チェックでは中の動作を計算しない',
  },
  // リモコンスイッチ（2 本式）。Panasonic の用語辞典「リモコンスイッチ」：口出線が 2 本で、リレー側が赤、変圧器側が白。
  // 接点は押している間だけ閉じ、リレーはそのパルスで入・切が切り替わる。24V の操作回路だけにあり、主回路の計算には入らない。
  remoteSwitch: {
    kind: 'remoteSwitch',
    name: 'リモコンスイッチ（● R）',
    short: 'リモコンスイッチ',
    category: '制御',
    w: 40,
    h: 26,
    terminals: [
      { id: 'TR', x: -28, y: 0 },
      { id: 'RY', x: 28, y: 0 },
    ],
    sim: { type: 'none' },
    ownLabels: true,
    desc: '2 本式のリモコンスイッチ。端子 TR＝変圧器側（白の口出線）、RY＝リレー側（赤の口出線）。押している間だけ閉じ、リモコンリレーの入・切を切り替える。結線はリモコン変圧器の二次側 → TR、RY → リモコンリレーの操作側 c1、リレーの c2 → 変圧器の二次側のもう一方。label は操作するリモコンリレーと同じ記号（イ、ロ…）。主回路の点灯の計算には入らない（リレーの入・切で計算する）。R8 上期 No.8 では施工省略',
  },
  // 小勢力回路（玄関のチャイムなど）：ベル変圧器の一次側は 100V の回路の負荷（いつも電圧がかかる）、二次側から押しボタン・チャイムへ。
  // 二次側は小勢力回路なので、回路チェックの計算には入れない
  bellTrans: {
    kind: 'bellTrans',
    name: 'ベル変圧器（T）',
    short: 'ベル変圧器',
    category: 'その他',
    w: 60,
    h: 44,
    terminals: [
      { id: 'P1', x: -30, y: -8 },
      { id: 'P2', x: -30, y: 8 },
      { id: 'S1', x: 30, y: -8, optional: true },
      { id: 'S2', x: 30, y: 8, optional: true },
    ],
    sim: { type: 'outlet', a: 'P1', b: 'P2' },
    ownLabels: true,
    desc: '単線図の丸に T（ベル変圧器）。左が一次側 P1、P2（100V。コンセントと同じく、スイッチを通さずに電源の非接地側と接地側へ）、右が二次側 S1、S2（小勢力回路：押しボタン・チャイムへ。つながなくてよい）',
  },
  pushButton: {
    kind: 'pushButton',
    name: '押しボタン',
    short: '押しボタン',
    category: 'その他',
    w: 36,
    h: 24,
    terminals: [
      { id: 'a', x: -26, y: 0 },
      { id: 'b', x: 26, y: 0 },
    ],
    sim: { type: 'none' },
    desc: '小勢力回路の押しボタン（玄関のチャイム用など）。端子 a、b（極性なし）。ベル変圧器の二次側とチャイムの間に入れる。回路チェックの計算には入らない',
  },
  chime: {
    kind: 'chime',
    name: 'チャイム',
    short: 'チャイム',
    category: 'その他',
    w: 36,
    h: 36,
    terminals: [
      { id: 'a', x: -10, y: 24 },
      { id: 'b', x: 10, y: 24 },
    ],
    sim: { type: 'none' },
    desc: '小勢力回路のチャイム。端子 a、b（極性なし）。ベル変圧器の二次側から押しボタンを通してつなぐ。回路チェックの計算には入らない',
  },
  block: {
    kind: 'block',
    name: '端子台（汎用）',
    short: '端子台',
    category: 'その他',
    w: 84, // deviceSize では SUBSTITUTE_W（端子台で代用した器具と同じ幅）
    h: 70,
    terminals: [],
    sim: { type: 'none' },
    ownLabels: true,
    desc: 'ほかに当てはまらない端子台。terminals に端子名を並べる。実物と同じく端子ごとに左右 2 か所でつなげて、左右は中でつながっている。右の端子は「端子名」、左の端子は「端子名（左）」（例：1 と 1（左））。回路チェックでは内部の動作を考えない',
  },
  motor: {
    kind: 'motor',
    name: '電動機（三相、施工省略）',
    short: 'M',
    category: 'その他',
    w: 40,
    h: 40,
    terminals: [
      { id: 'U', x: -12, y: -26 },
      { id: 'V', x: 0, y: -26 },
      { id: 'W', x: 12, y: -26 },
    ],
    sim: { type: 'none' },
    desc: '三相 200V の電動機。端子 U、V、W',
  },
  ground: {
    kind: 'ground',
    name: '接地極（ED、ET）',
    short: '接地',
    category: 'その他',
    w: 30,
    h: 30,
    terminals: [{ id: 'E', x: 0, y: -18, pol: 'E' }],
    sim: { type: 'none' },
    desc: '接地極、接地端子。端子 E に緑の接地線',
  },
};

export function deviceDef(kind: DeviceKind): DeviceDef {
  return DEVICE_DEFS[kind];
}

/**
 * 照明器具の種類の名前（パレット、プロパティ、回路チェックと回路図の名前）。
 * 図記号は JIS C 0303 による（試験の図の注）。確かめた資料は symbols.tsx の照明器具のところに書いた
 */
export const LIGHT_FIXTURE_NAMES: Record<LightFixture, string> = {
  fluorescent: '蛍光灯',
  fluorescentWall: '蛍光灯（壁付）',
  incandescent: '白熱灯（天井付）',
  wall: '白熱灯（壁付）',
  pendant: 'ペンダント',
  ceiling: 'シーリング（CL）',
  chandelier: 'シャンデリア（CH）',
  downlight: '埋込器具（DL）',
  outdoor: '屋外灯',
  fan: '換気扇',
  fanCeiling: '換気扇（天井付）',
};

/** 換気扇（回路図では電動機の記号で描く） */
export const isFan = (d: Pick<Device, 'kind' | 'fixture'>) => d.kind === 'light' && (lightFixture(d) === 'fan' || lightFixture(d) === 'fanCeiling');

export const lightFixture = (d: Pick<Device, 'fixture'>): LightFixture =>
  d.fixture && d.fixture in LIGHT_FIXTURE_NAMES ? d.fixture : 'fluorescent';

/** 画面とログで使う器具の短い名前（照明器具は種類の名前） */
export function shortName(d: Pick<Device, 'kind' | 'fixture'>): string {
  return d.kind === 'light' ? LIGHT_FIXTURE_NAMES[lightFixture(d)] : DEVICE_DEFS[d.kind].short;
}

/** 汎用の端子台は端子の数が変わるので、器具ごとに端子を求める */
const POLE_NAMES: Record<BreakerPoles, string[]> = { '2P1E': ['N', 'L'], '2P2E': ['L1', 'L2'], '3P2E': ['L1', 'N', 'L2'], '3P3E': ['R', 'S', 'T'] };

export const isBreakerKind = (kind: DeviceKind) => kind === 'breaker' || kind === 'elcb';
/** 極（線）ごとに電源側と負荷側の端子を持ち、中でつながる器具（遮断器と電力量計）。poles で端子が決まる */
export const hasPoles = (kind: DeviceKind) => isBreakerKind(kind) || kind === 'meter';

/** 電力量計の poles の読み方（電力量計に素子の数はないので、線式だけ。記号の中に書くので短く） */
export const METER_SYSTEMS: Record<BreakerPoles, string> = { '2P1E': '1φ2W', '2P2E': '1φ2W', '3P2E': '1φ3W', '3P3E': '3φ3W' };

/** 遮断器の極の名前（上から） */
export function breakerPoles(device: Pick<Device, 'poles'>): string[] {
  return POLE_NAMES[device.poles ?? '2P1E'] ?? POLE_NAMES['2P1E'];
}

/** 遮断器の端子：左に電源側（極_in）、右に負荷側（極_out）。N は接地側 */
function breakerTerminals(device: Pick<Device, 'poles'>): TerminalDef[] {
  const poles = breakerPoles(device);
  const top = -((poles.length - 1) * 20) / 2;
  return poles.flatMap((p, i) => {
    const pol = p === 'N' ? ({ pol: 'W' } as const) : {};
    return [
      { id: `${p}_in`, x: -32, y: top + i * 20, ...pol },
      { id: `${p}_out`, x: 32, y: top + i * 20, ...pol },
    ];
  });
}

/** 汎用の端子台の端子名（指定がなければ 1、2、3） */
export function blockTerminalNames(device: Pick<Device, 'terminals'>): string[] {
  return device.terminals && device.terminals.length > 0 ? device.terminals : ['1', '2', '3'];
}

/** 汎用の端子台の左の端子の id。右の端子は端子名のまま（前の版で右にだけあった電線がそのまま残る） */
export const BLOCK_LEFT_SUFFIX = '（左）';
export const blockLeftId = (name: string) => `${name}${BLOCK_LEFT_SUFFIX}`;

/** いつもつながっている端子の組（遮断器の極ごとの電源側と負荷側、汎用の端子台の左右） */
export function throughPairs(device: Pick<Device, 'kind' | 'poles' | 'terminals'>): [string, string][] {
  if (device.kind === 'block') return blockTerminalNames(device).map((n) => [n, blockLeftId(n)]);
  if (!hasPoles(device.kind)) return [];
  return breakerPoles(device).map((p) => [`${p}_in`, `${p}_out`]);
}

type OutletProps = Pick<Device, 'rating' | 'earth' | 'ports'>;

export const is250V = (d: OutletProps) => (d.rating ?? '15A125V').endsWith('250V');

/**
 * 埋込コンセントの端子：125V は W・L、250V は X・Y（W↔X、L↔Y が同じ位置）。接地付きなら E。
 * 実物に近い並び：接地なしは左右（正面から見て左が W）。
 * 接地端子付（ET・EET）は取付枠 2 個分の大きさで、下半分が接地端子（WN1131 など。TAC の令和 8 年 No.9 の解答では
 * 白が左、黒が右、緑の接地線が下の「アース」の部分につながる）ので、W・L は左右、E は下。
 * 2 口以上で接地付きのもの（接地ダブルコンセントなど）も縦に長いので、同じく E を下にする（実物の端子の位置は未確認）。
 * 1 口の接地極付（E）は W 側に上から L・W、反対側に E（TAC の令和 8 年 No.3 の解答）
 */
/** 接地の端子 E を下に出すか（接地端子付、または 2 口以上の接地付き） */
export const earthBelow = (d: OutletProps) => {
  const earth = d.earth ?? 'none';
  return earth === 'ET' || earth === 'EET' || (earth !== 'none' && (d.ports ?? 1) > 1);
};

function outletTerminals(device: OutletProps): TerminalDef[] {
  const hv = is250V(device);
  const w: TerminalDef = hv ? { id: 'X', x: -26, y: 0 } : { id: 'W', x: -26, y: 0, pol: 'W' };
  const l: TerminalDef = { id: hv ? 'Y' : 'L', x: 26, y: 0 };
  const earth = device.earth ?? 'none';
  if (earth === 'none') return [w, l];
  if (earthBelow(device)) return [w, l, { id: 'E', x: 0, y: 30, pol: 'E' }];
  return [
    { ...l, x: -26, y: -8 },
    { ...w, y: 8 },
    { id: 'E', x: 26, y: 0, pol: 'E' },
  ];
}

/** 単線図の傍記（例：2 20A 250V E、WP）。15A125V・接地なし・1 口・防雨形でないなら空 */
export function outletNote(device: OutletProps & Pick<Device, 'waterproof'>): string {
  const parts: string[] = [];
  if ((device.ports ?? 1) > 1) parts.push(String(device.ports));
  const r = device.rating ?? '15A125V';
  if (r === '20A125V') parts.push('20A');
  else if (r === '15A250V') parts.push('250V');
  else if (r === '20A250V') parts.push('20A 250V');
  if ((device.earth ?? 'none') !== 'none') parts.push(device.earth as string);
  if (device.waterproof) parts.push('WP');
  return parts.join(' ');
}

/** 器具ごとの動作。埋込コンセントは定格で端子が変わる */
export function simSpec(device: Pick<Device, 'kind'> & OutletProps): SimSpec {
  if (device.kind === 'outlet' && is250V(device)) return { type: 'outlet', a: 'X', b: 'Y' };
  return DEVICE_DEFS[device.kind].sim;
}

/** 前の版の器具の種類を、今の形に直す（2 口・接地極付・20A250V はプロパティになった） */
export function migrateDevice(d: Device): Device {
  const kind = d.kind as string;
  if (kind === 'outlet2') return { ...d, kind: 'outlet', ports: 2 };
  if (kind === 'outletE') return { ...d, kind: 'outlet', earth: 'E' };
  if (kind === 'outlet250') return { ...d, kind: 'outlet', rating: '20A250V', earth: 'E' };
  return d;
}

type TermProps = Pick<Device, 'kind' | 'terminals' | 'poles' | 'substitute' | 'fixture'> & OutletProps;

/** 端子台で代用した器具の幅。縦に並べたとき 1 つの端子台に見えるよう、どれも同じ幅にする */
export const SUBSTITUTE_W = 84;

export function terminalDefs(device: TermProps): TerminalDef[] {
  if (isSubstitute(device)) {
    // 端子台の 1 区画：右に端子が 20 間隔で並ぶ（高さも 20 の倍数なので、並べると端子の間隔がそろう）
    const terms = substituteTerminals(device, realTerminalDefs(device));
    const top = -((terms.length - 1) * 20) / 2;
    return terms.map((t, i) => ({ id: t.id, x: SUBSTITUTE_W / 2, y: top + i * 20, ...(t.pol ? { pol: t.pol } : {}) }));
  }
  return realTerminalDefs(device);
}

function realTerminalDefs(device: TermProps): TerminalDef[] {
  if (device.kind === 'outlet') return outletTerminals(device);
  if (hasPoles(device.kind)) return breakerTerminals(device);
  if (device.kind === 'block') {
    // 端子ごとに右（端子名）と左（端子名（左））。中でつながる（throughPairs）
    const names = blockTerminalNames(device);
    const top = -((names.length - 1) * 20) / 2;
    // 幅は端子台で代用した器具と同じ
    return names.flatMap((id, i) => [
      { id, x: SUBSTITUTE_W / 2, y: top + i * 20 },
      { id: blockLeftId(id), x: -SUBSTITUTE_W / 2, y: top + i * 20 },
    ]);
  }
  return DEVICE_DEFS[device.kind].terminals;
}

export function deviceSize(device: TermProps): { w: number; h: number } {
  const def = DEVICE_DEFS[device.kind];
  if (isSubstitute(device)) return { w: SUBSTITUTE_W, h: terminalDefs(device).length * 20 };
  if (hasPoles(device.kind)) return { w: def.w, h: breakerPoles(device).length * 20 + 30 };
  if (device.kind === 'block') {
    const n = blockTerminalNames(device).length;
    return { w: SUBSTITUTE_W, h: Math.max(40, n * 20 + 20) };
  }
  // 蛍光灯（天井付・壁付）だけ横に長い。ほかの照明器具は丸（半径 16）
  if (device.kind === 'light' && !lightFixture(device).startsWith('fluorescent')) return { w: 36, h: 36 };
  return { w: def.w, h: def.h };
}

export function rotate(p: Point, rot: Rotation): Point {
  switch (rot) {
    case 90:
      return { x: -p.y, y: p.x };
    case 180:
      return { x: -p.x, y: -p.y };
    case 270:
      return { x: p.y, y: -p.x };
    default:
      return { x: p.x, y: p.y };
  }
}

export function terminalPos(device: Device, terminalId: string): Point | undefined {
  const t = terminalDefs(device).find((d) => d.id === terminalId);
  if (!t) return undefined;
  const r = rotate(t, device.rotation);
  return { x: device.x + r.x, y: device.y + r.y };
}

export function hasTerminal(device: Device, terminalId: string): boolean {
  return terminalDefs(device).some((t) => t.id === terminalId);
}

export const CATEGORIES: Category[] = ['電源', 'ランプ類', 'スイッチ', 'コンセント', '制御', 'その他'];

export function isLampKind(kind: DeviceKind): boolean {
  return DEVICE_DEFS[kind].sim.type === 'lamp';
}

export function isSwitchKind(kind: DeviceKind): boolean {
  return DEVICE_DEFS[kind].sim.type === 'switch';
}
