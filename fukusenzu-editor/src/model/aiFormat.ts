// AI（claude -p）とやりとりする JSON の形と、エディタのデータとの変換。
// AI には短い id（d1、b1、j1…）と「器具id.端子」の文字列で電線の両端を渡す。

import type {
  Box,
  BoxKind,
  BreakerPoles,
  Cable,
  Device,
  DeviceKind,
  Doc,
  Endpoint,
  JoinMethod,
  Joint,
  LightFixture,
  OutletEarth,
  OutletRating,
  PilotMode,
  Region,
  Rotation,
  SleeveMark,
  SleeveSize,
  Wire,
  WireColor,
  WireSize,
} from './types.ts';
import { BOX_KINDS, BREAKER_POLES, DEVICE_KINDS, LIGHT_FIXTURES, OUTLET_EARTHS, OUTLET_RATINGS, WIRE_COLORS, WIRE_SIZES, emptyDoc, isJointEp } from './types.ts';
import { SUBSTITUTABLE } from './substitute.ts';
import { BLOCK_LEFT_SUFFIX, hasPoles, hasTerminal } from './devices.ts';
import { recommendSleeve } from './sleeve.ts';
import { expectedMethod, normalizeMixed } from './joinRule.ts';

const aiMixed = (b: AiBox) =>
  normalizeMixed(b.mixed === 'count' ? { by: 'count', count: b.mixedCount } : b.mixed ? { by: b.mixed } : undefined);

export interface AiDevice {
  id: string;
  kind: DeviceKind;
  label: string;
  x: number;
  y: number;
  rotation?: number;
  group?: string;
  plMode?: PilotMode;
  fixture?: LightFixture;
  terminals?: string[];
  poles?: BreakerPoles;
  rating?: OutletRating;
  earth?: OutletEarth;
  ports?: number;
  waterproof?: boolean;
  substitute?: boolean;
}

export interface AiBox {
  id: string;
  kind: BoxKind;
  label: string;
  x: number;
  y: number;
  method: JoinMethod;
  /** 同じボックスの中で接続方法を分ける条件。count＝mixedCount 本の接続箇所、source＝電源からの電線との接続箇所を、method でないほうにする。free＝接続点ごと */
  mixed?: 'count' | 'source' | 'free';
  mixedCount?: number;
}

export interface AiJoint {
  id: string;
  box: string;
  purpose?: string;
  method?: JoinMethod;
  sleeve?: SleeveSize;
  mark?: SleeveMark;
}

export interface AiWire {
  id?: string;
  from: string;
  to: string;
  color: WireColor;
  size: WireSize;
}

export interface AiCable {
  a: string;
  b: string;
  spec: string;
  count?: number;
}

export interface AiRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

export interface AiDoc {
  title?: string;
  devices: AiDevice[];
  boxes: AiBox[];
  joints: AiJoint[];
  wires: AiWire[];
  cables: AiCable[];
  regions?: AiRegion[];
  notes?: string;
}

const str = { type: 'string' } as const;
const num = { type: 'number' } as const;

export const AI_DOC_SCHEMA = {
  type: 'object',
  properties: {
    title: str,
    notes: { type: 'string', description: '複線図を描いた手順と、判断した理由（日本語）' },
    devices: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: str,
          kind: { type: 'string', enum: [...DEVICE_KINDS] },
          label: str,
          x: num,
          y: num,
          rotation: { type: 'integer', enum: [0, 90, 180, 270] },
          group: str,
          plMode: { type: 'string', enum: ['always', 'same', 'opposite'] },
          fixture: { type: 'string', enum: [...LIGHT_FIXTURES] },
          terminals: { type: 'array', items: str },
          poles: { type: 'string', enum: [...BREAKER_POLES] },
          rating: { type: 'string', enum: [...OUTLET_RATINGS] },
          earth: { type: 'string', enum: [...OUTLET_EARTHS] },
          ports: { type: 'integer', enum: [1, 2, 3] },
          waterproof: { type: 'boolean' },
          substitute: { type: 'boolean' },
        },
        required: ['id', 'kind', 'label', 'x', 'y'],
      },
    },
    boxes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: str,
          kind: { type: 'string', enum: [...BOX_KINDS] },
          label: str,
          x: num,
          y: num,
          method: { type: 'string', enum: ['sleeve', 'connector'] },
          mixed: { type: 'string', enum: ['count', 'source', 'free'] },
          mixedCount: { type: 'integer', enum: [2, 3, 4, 5, 6] },
        },
        required: ['id', 'kind', 'label', 'x', 'y', 'method'],
      },
    },
    joints: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: str,
          box: str,
          purpose: str,
          method: { type: 'string', enum: ['sleeve', 'connector'] },
          sleeve: { type: 'string', enum: ['小', '中', '大'] },
          mark: { type: 'string', enum: ['○', '小', '中', '大'] },
        },
        required: ['id', 'box'],
      },
    },
    wires: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: str,
          from: str,
          to: str,
          color: { type: 'string', enum: [...WIRE_COLORS] },
          size: { type: 'string', enum: [...WIRE_SIZES] },
        },
        required: ['from', 'to', 'color', 'size'],
      },
    },
    cables: {
      type: 'array',
      items: {
        type: 'object',
        properties: { a: str, b: str, spec: str, count: { type: 'integer' } },
        required: ['a', 'b', 'spec'],
      },
    },
    regions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { x: num, y: num, w: num, h: num, label: str },
        required: ['x', 'y', 'w', 'h', 'label'],
      },
    },
  },
  required: ['devices', 'boxes', 'joints', 'wires', 'cables'],
} as const;

export interface AiFinding {
  level: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  targets: string[];
  criterion?: string;
}

export interface AiReview {
  verdict: 'pass' | 'fail' | 'unsure';
  summary: string;
  findings: AiFinding[];
}

export const AI_REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['pass', 'fail', 'unsure'] },
    summary: { type: 'string', description: '全体の講評（日本語、3 文以内）' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          level: { type: 'string', enum: ['error', 'warning', 'info'] },
          title: str,
          detail: str,
          targets: { type: 'array', items: str, description: '関係する器具・電線・接続点・ボックスの id（d1、w3、j2、b1 など）' },
          criterion: { type: 'string', description: '関係する欠陥の判断基準の番号（例：3、4、6-1）。なければ空' },
        },
        required: ['level', 'title', 'detail', 'targets'],
      },
    },
  },
  required: ['verdict', 'summary', 'findings'],
} as const;

/** AI 用の短い id と、エディタの id の対応 */
export interface IdMap {
  toShort: Map<string, string>;
  toLong: Map<string, string>;
}

export function toAiDoc(doc: Doc): { ai: AiDoc; ids: IdMap } {
  const toShort = new Map<string, string>();
  const toLong = new Map<string, string>();
  const assign = (prefix: string, list: { id: string }[]) =>
    list.forEach((x, i) => {
      const s = `${prefix}${i + 1}`;
      toShort.set(x.id, s);
      toLong.set(s, x.id);
    });
  assign('d', doc.devices);
  assign('b', doc.boxes);
  assign('j', doc.joints);
  assign('w', doc.wires);
  const ep = (e: Endpoint): string =>
    isJointEp(e) ? (toShort.get(e.joint) ?? e.joint) : `${toShort.get(e.device) ?? e.device}.${e.terminal}`;
  const place = (p: string): string => (p.startsWith('g:') ? p : (toShort.get(p) ?? p));
  const ai: AiDoc = {
    title: doc.title,
    devices: doc.devices.map((d) => ({
      id: toShort.get(d.id) as string,
      kind: d.kind,
      label: d.label,
      x: d.x,
      y: d.y,
      rotation: d.rotation,
      ...(d.group ? { group: d.group } : {}),
      ...(d.plMode ? { plMode: d.plMode } : {}),
      ...(d.kind === 'light' && d.fixture && d.fixture !== 'fluorescent' ? { fixture: d.fixture } : {}),
      ...(d.kind === 'block' && d.terminals ? { terminals: d.terminals } : {}),
      ...(hasPoles(d.kind) ? { poles: d.poles ?? '2P1E' } : {}),
      ...(d.kind === 'outlet' && d.rating && d.rating !== '15A125V' ? { rating: d.rating } : {}),
      ...(d.kind === 'outlet' && d.earth && d.earth !== 'none' ? { earth: d.earth } : {}),
      ...(d.kind === 'outlet' && (d.ports ?? 1) > 1 ? { ports: d.ports } : {}),
      ...(d.kind === 'outlet' && d.waterproof ? { waterproof: true } : {}),
      ...(d.substitute ? { substitute: true } : {}),
    })),
    boxes: doc.boxes.map((b) => ({
      id: toShort.get(b.id) as string,
      kind: b.kind,
      label: b.label,
      x: b.x,
      y: b.y,
      method: b.method,
      ...(b.mixed ? { mixed: b.mixed.by } : {}),
      ...(b.mixed?.by === 'count' ? { mixedCount: b.mixed.count } : {}),
    })),
    joints: doc.joints.map((j) => ({
      id: toShort.get(j.id) as string,
      box: j.box ? (toShort.get(j.box) ?? '') : '',
      method: j.method,
      ...(j.method === 'sleeve' && j.sleeve ? { sleeve: j.sleeve } : {}),
      ...(j.method === 'sleeve' && j.mark ? { mark: j.mark } : {}),
    })),
    wires: doc.wires.map((w) => ({
      id: toShort.get(w.id),
      from: ep(w.a),
      to: ep(w.b),
      color: w.color,
      size: w.size,
    })),
    cables: doc.cables.map((c) => ({ a: place(c.a), b: place(c.b), spec: c.spec, count: c.count })),
  };
  return { ai, ids: { toShort, toLong } };
}

const snap = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.round(n / 10) * 10;
};

const ROT = new Set([0, 90, 180, 270]);

/** ボックスの中に接続点を並べる */
export function arrangeJoints(box: Box, joints: Joint[]): void {
  const n = joints.length;
  if (n === 0) return;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const step = Math.min(30, (box.size * 1.3) / Math.max(cols, rows));
  joints.forEach((j, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const inRow = Math.min(cols, n - r * cols);
    j.x = Math.round(box.x + (c - (inRow - 1) / 2) * step);
    j.y = Math.round(box.y + (r - (rows - 1) / 2) * step);
  });
}

/** AI の出力をエディタのデータにする。おかしなところは warnings に入れて読み飛ばす */
export function fromAiDoc(ai: AiDoc, base?: Partial<Doc>): { doc: Doc; warnings: string[] } {
  const warnings: string[] = [];
  const doc: Doc = { ...emptyDoc(), ...base, devices: [], boxes: [], joints: [], wires: [], cables: [], regions: [], bundles: [], conduits: [] };
  if (ai.title) doc.title = ai.title;
  const kinds = new Set<string>(DEVICE_KINDS);
  const deviceIds = new Set<string>();
  for (const d of ai.devices ?? []) {
    if (!d || typeof d.id !== 'string' || !kinds.has(d.kind)) {
      warnings.push(`器具を読み飛ばしました：${JSON.stringify(d)}`);
      continue;
    }
    if (deviceIds.has(d.id)) {
      warnings.push(`器具の id が重複しています：${d.id}`);
      continue;
    }
    deviceIds.add(d.id);
    const dev: Device = {
      id: d.id,
      kind: d.kind,
      label: d.label ?? '',
      x: snap(d.x, 100),
      y: snap(d.y, 100),
      rotation: (ROT.has(d.rotation ?? 0) ? (d.rotation ?? 0) : 0) as Rotation,
    };
    if (d.group) dev.group = d.group;
    if (d.kind === 'pilot' && d.plMode) dev.plMode = d.plMode;
    if (d.kind === 'light' && LIGHT_FIXTURES.includes(d.fixture as LightFixture) && d.fixture !== 'fluorescent') dev.fixture = d.fixture;
    if (d.kind === 'block') {
      // 「（左）」で終わる名前は左の端子の id と重なるので使わない
      const names = (d.terminals ?? []).filter((n) => typeof n === 'string' && n && !n.endsWith(BLOCK_LEFT_SUFFIX));
      dev.terminals = names.length > 0 ? names : ['1', '2', '3'];
    }
    if (hasPoles(d.kind)) dev.poles = BREAKER_POLES.includes(d.poles as BreakerPoles) ? d.poles : '2P1E';
    if (d.substitute === true && SUBSTITUTABLE.includes(d.kind)) dev.substitute = true;
    if (d.kind === 'outlet') {
      if (OUTLET_RATINGS.includes(d.rating as OutletRating) && d.rating !== '15A125V') dev.rating = d.rating;
      if (OUTLET_EARTHS.includes(d.earth as OutletEarth) && d.earth !== 'none') dev.earth = d.earth;
      if (d.ports === 2 || d.ports === 3) dev.ports = d.ports;
      if (d.waterproof === true) dev.waterproof = true;
    }
    doc.devices.push(dev);
  }
  const boxIds = new Set<string>();
  for (const b of ai.boxes ?? []) {
    if (!b || typeof b.id !== 'string' || boxIds.has(b.id) || deviceIds.has(b.id)) {
      warnings.push(`ボックスを読み飛ばしました：${JSON.stringify(b)}`);
      continue;
    }
    boxIds.add(b.id);
    doc.boxes.push({
      id: b.id,
      kind: BOX_KINDS.includes(b.kind) ? b.kind : 'joint',
      label: b.label ?? '',
      x: snap(b.x, 300),
      y: snap(b.y, 300),
      size: b.kind === 'joint' || !BOX_KINDS.includes(b.kind) ? 65 : 55,
      method: b.method === 'connector' ? 'connector' : 'sleeve',
      ...(aiMixed(b) ? { mixed: aiMixed(b) } : {}),
    });
  }
  const jointIds = new Set<string>();
  const givenMethod = new Set<string>();
  for (const j of ai.joints ?? []) {
    if (!j || typeof j.id !== 'string' || jointIds.has(j.id) || deviceIds.has(j.id) || boxIds.has(j.id)) {
      warnings.push(`接続点を読み飛ばしました：${JSON.stringify(j)}`);
      continue;
    }
    jointIds.add(j.id);
    const box = doc.boxes.find((b) => b.id === j.box);
    if (!box) warnings.push(`接続点 ${j.id} のボックス ${j.box} がありません。`);
    const given = j.method === 'sleeve' || j.method === 'connector' ? j.method : undefined;
    if (given) givenMethod.add(j.id);
    const joint: Joint = { id: j.id, x: 0, y: 0, method: given ?? box?.method ?? 'sleeve' };
    if (box) joint.box = box.id;
    if (j.sleeve) joint.sleeve = j.sleeve;
    if (j.mark) joint.mark = j.mark;
    doc.joints.push(joint);
  }
  for (const box of doc.boxes) arrangeJoints(box, doc.joints.filter((j) => j.box === box.id));
  doc.joints
    .filter((j) => !j.box)
    .forEach((j, i) => {
      j.x = 60 + i * 30;
      j.y = 40;
    });

  const parseEp = (s: string): Endpoint | undefined => {
    if (jointIds.has(s)) return { joint: s };
    const i = s.lastIndexOf('.');
    if (i <= 0) return undefined;
    const device = doc.devices.find((d) => d.id === s.slice(0, i));
    const terminal = s.slice(i + 1);
    if (!device || !hasTerminal(device, terminal)) return undefined;
    return { device: device.id, terminal };
  };
  let wn = 0;
  for (const w of ai.wires ?? []) {
    const a = parseEp(String(w?.from ?? ''));
    const b = parseEp(String(w?.to ?? ''));
    if (!a || !b) {
      warnings.push(`電線を読み飛ばしました（端子が見つからない）：${w?.from} → ${w?.to}`);
      continue;
    }
    wn += 1;
    const wire: Wire = {
      id: `w${wn}`,
      a,
      b,
      color: (WIRE_COLORS as readonly string[]).includes(w.color) ? w.color : 'any',
      size: (WIRE_SIZES as readonly string[]).includes(w.size) ? w.size : '1.6',
      points: [],
    };
    doc.wires.push(wire);
  }
  // 接続方法の指定がない接続点は、ボックスの施工条件（本数・電源からの電線で分けるとき）で決める
  for (const j of doc.joints) {
    const box = doc.boxes.find((b) => b.id === j.box);
    if (!box || givenMethod.has(j.id)) continue;
    const want = expectedMethod(doc, box, j.id);
    if (want) j.method = want;
  }
  for (const j of doc.joints) {
    if (j.method === 'sleeve') continue;
    delete j.sleeve;
    delete j.mark;
  }
  // スリーブの指定がない接続点は、表から選んでおく
  for (const j of doc.joints) {
    if (j.method !== 'sleeve' || (j.sleeve && j.mark)) continue;
    const sizes = doc.wires
      .filter((w) => [w.a, w.b].some((e) => isJointEp(e) && e.joint === j.id))
      .map((w) => w.size);
    const rec = recommendSleeve(sizes);
    if (rec) {
      j.sleeve = rec.sleeve;
      j.mark = rec.mark;
    }
  }
  const groups = new Set(doc.devices.map((d) => d.group).filter(Boolean) as string[]);
  const place = (p: string): string | undefined => {
    if (p.startsWith('g:')) return groups.has(p.slice(2)) ? p : undefined;
    if (groups.has(p)) return `g:${p}`;
    if (boxIds.has(p)) return p;
    const d = doc.devices.find((x) => x.id === p);
    if (d) return d.group ? `g:${d.group}` : d.id;
    return undefined;
  };
  let cn = 0;
  for (const c of ai.cables ?? []) {
    const a = place(String(c?.a ?? ''));
    const b = place(String(c?.b ?? ''));
    if (!a || !b || !c.spec) {
      warnings.push(`ケーブルを読み飛ばしました：${JSON.stringify(c)}`);
      continue;
    }
    cn += 1;
    const cable: Cable = { id: `c${cn}`, a, b, spec: c.spec, count: Math.max(1, Math.round(c.count ?? 1)) };
    doc.cables.push(cable);
  }
  (ai.regions ?? []).forEach((r, i) => {
    const region: Region = { id: `r${i + 1}`, x: snap(r.x), y: snap(r.y), w: snap(r.w, 150), h: snap(r.h, 100), label: r.label || '施工省略' };
    doc.regions.push(region);
  });
  return { doc, warnings };
}
