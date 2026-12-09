// 複線図のデータモデル。画面の描画、回路チェック、AI とのやりとりのすべてがこの形を使う。

export const DEVICE_KINDS = [
  'source100',
  'source200',
  'source3p',
  'source1p3w',
  'meter',
  'breaker',
  'elcb',
  'receptacle',
  'ceilingSq',
  'ceilingRd',
  'light',
  'pilot',
  'switch',
  'switchH',
  'switchL',
  'switch3',
  'switch4',
  'switchP',
  'outlet',
  'outletExposed',
  'autoBlink',
  'timeSwitch',
  'remoteRelay',
  'remoteTrans',
  'remoteSwitch',
  'bellTrans',
  'pushButton',
  'chime',
  'block',
  'motor',
  'ground',
] as const;

export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const BREAKER_POLES = ['2P1E', '2P2E', '3P2E', '3P3E'] as const;

/** コンセントの定格。傍記がなければ 15A125V（../電気回路.md「コンセントの種類と形」） */
export const OUTLET_RATINGS = ['15A125V', '20A125V', '15A250V', '20A250V'] as const;
export type OutletRating = (typeof OUTLET_RATINGS)[number];
/** 接地極（E）、接地端子（ET）、接地極付接地端子付（EET） */
export const OUTLET_EARTHS = ['none', 'E', 'ET', 'EET'] as const;
export type OutletEarth = (typeof OUTLET_EARTHS)[number];

export type BreakerPoles = (typeof BREAKER_POLES)[number];
/**
 * 極と素子の数に合う電源の相線式と電圧。書き方は技能試験の配線図の「電源 1φ2W 100V」「電源 3φ3W 200V」（R8 上期 No.4）、
 * 筆記試験の分電盤の「1φ3W 100/200V」と同じ。2P2E の 200V は単相 3 線の外側の 2 本（対地電圧 100V）
 */
export const POLES_SYSTEM: Record<BreakerPoles, string> = { '2P1E': '1φ2W 100V', '2P2E': '1φ2W 200V', '3P2E': '1φ3W 100/200V', '3P3E': '3φ3W 200V' };

export const WIRE_COLORS = ['black', 'white', 'red', 'green', 'any'] as const;
export type WireColor = (typeof WIRE_COLORS)[number];

export const WIRE_SIZES = ['1.6', '2.0', '2.6'] as const;
export type WireSize = (typeof WIRE_SIZES)[number];

/**
 * 電線の種類（ケーブルに入れずに 1 本ずつ使う絶縁電線）。省略は「指定しない」。
 * ケーブルの心線の種類はケーブルで決まるので、ここには書かない
 */
export const WIRE_KINDS = ['IV'] as const;
export type WireKind = (typeof WIRE_KINDS)[number];
export const WIRE_KIND_NAMES: Record<WireKind, string> = { IV: 'IV（600V ビニル絶縁電線）' };

/** 電線の線の形。straight＝折れ点を直線で結ぶ、orthogonal＝縦と横の線だけ、curved＝なめらかな曲線 */
export const WIRE_STYLES = ['straight', 'orthogonal', 'curved'] as const;
export type WireStyle = (typeof WIRE_STYLES)[number];

/** 線の形を電線に書くときの中身。直線・角丸なしは書かない（省略が既定） */
export function lookPatch(look?: { style?: WireStyle; rounded?: boolean }): Pick<Wire, 'style' | 'rounded'> {
  const style = look?.style && look.style !== 'straight' ? look.style : undefined;
  return {
    ...(style ? { style } : {}),
    ...(look?.rounded && style !== 'curved' ? { rounded: true } : {}),
  };
}

export type Rotation = 0 | 90 | 180 | 270;

/** パイロットランプの点灯方式：常時点灯、同時点滅、異時点滅 */
export type PilotMode = 'always' | 'same' | 'opposite';

/**
 * 照明器具（kind: light）の種類。どれも端子は W・L で、複線図では同じランプ類として扱う（換気扇も同じ扱い）。
 * 記号を描き分けるだけ。指定がなければ蛍光灯
 */
export const LIGHT_FIXTURES = ['fluorescent', 'fluorescentWall', 'incandescent', 'wall', 'pendant', 'ceiling', 'chandelier', 'downlight', 'outdoor', 'fan', 'fanCeiling'] as const;
export type LightFixture = (typeof LIGHT_FIXTURES)[number];

export type JoinMethod = 'sleeve' | 'connector';
export type SleeveSize = '小' | '中' | '大';
export type SleeveMark = '○' | '小' | '中' | '大';

export interface Point {
  x: number;
  y: number;
}

export interface Device {
  id: string;
  kind: DeviceKind;
  /** 単線図の記号（イ、ロ、ハ…）。スイッチとランプ類は同じ記号どうしが対応する */
  label: string;
  x: number;
  y: number;
  rotation: Rotation;
  /** 同じスイッチボックス（取付枠）に入る器具は同じ名前にする。ケーブルの本数を数えるときに 1 か所として扱う */
  group?: string;
  /** パイロットランプだけ */
  plMode?: PilotMode;
  /** 照明器具だけ：種類（既定 fluorescent） */
  fixture?: LightFixture;
  /** 汎用の端子台だけ：端子の名前 */
  terminals?: string[];
  /** 遮断器と電力量計だけ：極と素子の数（2P1E＝1φ2W 100V、2P2E＝1φ2W 200V、3P2E＝1φ3W 100/200V、3P3E＝3φ3W 200V）。電力量計は相と線式だけを表す */
  poles?: BreakerPoles;
  /** 埋込コンセントだけ：定格（既定 15A125V）、接地（既定 none）、口数（既定 1） */
  rating?: OutletRating;
  earth?: OutletEarth;
  ports?: number;
  /** 埋込コンセントだけ：防雨形（傍記 WP） */
  waterproof?: boolean;
  /** 端子台で代用する（遮断器、接地極、タイムスイッチ、自動点滅器、リモコンリレー、電動機）。端子台の 1 区画として描く */
  substitute?: boolean;
  /** 回路チェックの中だけ：端子台で代用した器具（とそれに足した電源）の、元の器具の id */
  host?: string;
  note?: string;
}

/**
 * ボックスの形：joint＝VVF 用ジョイントボックス（丸）、outlet＝アウトレットボックス（四角。JIS C 0303 ではジョイントボックス）、
 * pull＝プルボックス（四角に ×）。どれも中で電線を接続できる
 */
export const BOX_KINDS = ['joint', 'outlet', 'pull'] as const;
export type BoxKind = (typeof BOX_KINDS)[number];

/** ジョイントボックス（丸）、アウトレットボックス（四角）、プルボックス（四角に ×） */
export interface Box {
  id: string;
  kind: BoxKind;
  label: string;
  x: number;
  y: number;
  /** 丸なら半径、四角なら幅の半分 */
  size: number;
  /** 施工条件で決まる、この箱の中の接続方法（mixed があるときは「その他の接続箇所」の方法） */
  method: JoinMethod;
  /** 同じ箱の中で接続方法を分けるとき、もう一方の方法にする接続箇所（R8 上期 No.5・8・10・11） */
  mixed?: MixedRule;
}

/**
 * - count：電線が count 本の接続箇所（例：「4 本の接続箇所は差込形コネクタ、その他はリングスリーブ」）
 * - source：電源からの電線との接続箇所（例：「電源側電線との接続箇所はリングスリーブ、その他は差込形コネクタ」）
 * - free：接続点ごとに選ぶ（チェックしない）
 */
export type MixedRule = { by: 'count'; count: number } | { by: 'source' } | { by: 'free' };

/** 接続点。1 つの接続点に、接続材（リングスリーブか差込形コネクタ）を 1 個使う */
export interface Joint {
  id: string;
  box?: string;
  x: number;
  y: number;
  method: JoinMethod;
  sleeve?: SleeveSize;
  mark?: SleeveMark;
}

export type Endpoint = { device: string; terminal: string } | { joint: string };

export interface Wire {
  id: string;
  a: Endpoint;
  b: Endpoint;
  color: WireColor;
  size: WireSize;
  /** 折れ点（ワールド座標）。直角・曲線のときも、ここは必ず通る */
  points: Point[];
  /** 線の形。省略は直線 */
  style?: WireStyle;
  /** 角を丸く（直線・直角のとき） */
  rounded?: boolean;
  /**
   * 施工でこの電線を通すケーブルの名前（「1」「2」…）。同じ名前の電線が 1 本のケーブル（VVF の 2 心なら黒と白の 2 本）。
   * 単線図のケーブル（Doc.cables）の id ではない。図の楕円と回路チェックに使うだけで、AI には渡さない
   */
  bundle?: string;
  /** 電線の種類（IV など）。省略は指定しない */
  kind?: WireKind;
  /** 長さなど（例：150mm）。線の横に、種類（指定したとき）と一緒に書くだけで、チェックしない */
  length?: string;
  /** 線の横の文字を、自動の位置からずらす量。ずらすと線から引き出し線を引く */
  labelOffset?: Point;
  /**
   * 施工でこの電線を通す管の名前（「1」「2」…）。同じ名前の電線を 1 本の管（E19、PF16 など）に通す。
   * ケーブルの心線なら、そのケーブルの電線全部を同じ管に通す。単線図の Doc.cables とは別。AI には渡さない
   */
  conduit?: string;
}

/**
 * 複線図のケーブル（電線の bundle の名前ごと）に書き込むもの：楕円の位置と、種類・長さの文字。
 * 書き込みも動かしもしていないケーブルには、これがない（楕円は自動の位置に描く）。
 * 管（電線の conduit の名前ごと）の書き込みも同じ形で、楕円の代わりに円柱を描く（種類は E19、PF16 など）
 */
export interface BundleNote {
  /** 電線の bundle と同じ名前 */
  name: string;
  /** ケーブルの種類（例：VVF1.6-2C）。楕円の横に書き、回路チェックでこのケーブルの電線の本数・色・太さと比べる */
  spec?: string;
  /** 長さなど（例：150mm）。楕円の横に書くだけ */
  length?: string;
  /** 楕円を置く所。電線のこの点にいちばん近い所を横切る。省略は自動 */
  at?: Point;
  /** 文字を、楕円の端の横からずらす量。ずらすと楕円から線を引く */
  label?: Point;
}

/** 単線図に書かれたケーブル。a と b は場所（ボックスの id、器具の id、または "g:グループ名"） */
export interface Cable {
  id: string;
  a: string;
  b: string;
  /** 例：VVF1.6-2C、VVF1.6-3C、EM-EEF2.0-2C、IV1.6、E1.6 */
  spec: string;
  count: number;
}

/** 施工省略などを表す破線の枠（見た目だけ） */
export interface Region {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

/** メモの文字の大きさ（px） */
export const MEMO_SIZES = [10, 12, 16, 20] as const;
export const MEMO_SIZE = 12;

/**
 * 図に書き込む文字のメモ（電線の長さ、気づいたことなど）。見た目だけで、回路チェックにも AI にも渡さない。
 * x, y は 1 行目の左上
 */
export interface Memo {
  id: string;
  x: number;
  y: number;
  /** 改行で複数行 */
  text: string;
  /** 文字の大きさ（px）。省略は MEMO_SIZE */
  size?: number;
}

export interface RefFile {
  name: string;
  mediaType: string;
  /** base64 */
  data: string;
}

export interface Doc {
  version: 1;
  title: string;
  devices: Device[];
  boxes: Box[];
  joints: Joint[];
  wires: Wire[];
  cables: Cable[];
  regions: Region[];
  /** 図に書き込んだメモ */
  memos: Memo[];
  /** 複線図のケーブル（楕円）に書き込んだ種類・長さと、楕円の位置 */
  bundles: BundleNote[];
  /** 複線図の管（円柱）に書き込んだ種類（E19 など）・長さと、円柱の位置。形はケーブルの書き込みと同じ */
  conduits: BundleNote[];
  /** 施工条件などのメモ（AI に渡す） */
  conditions: string;
  /** 問題の単線図など（画像か PDF） */
  reference: RefFile[];
  /** 問題の単線図の URL（PDF か画像）。保存は URL だけで、中身は開いたときに読み込んでメモリに置き、AI にも見せる */
  links: string[];
}

export function emptyDoc(): Doc {
  return {
    version: 1,
    title: '無題の複線図',
    devices: [],
    boxes: [],
    joints: [],
    wires: [],
    cables: [],
    regions: [],
    memos: [],
    bundles: [],
    conduits: [],
    conditions: '',
    reference: [],
    links: [],
  };
}

/** リンクとして開いてよい URL か（http と https だけ。javascript: などは開かない） */
export function isWebUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isJointEp(ep: Endpoint): ep is { joint: string } {
  return 'joint' in ep;
}

export function epKey(ep: Endpoint): string {
  return isJointEp(ep) ? `j:${ep.joint}` : `t:${ep.device}.${ep.terminal}`;
}

export function sameEp(a: Endpoint, b: Endpoint): boolean {
  return epKey(a) === epKey(b);
}

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export const COLOR_NAMES: Record<WireColor, string> = {
  black: '黒',
  white: '白',
  red: '赤',
  green: '緑',
  any: '色問わず',
};
