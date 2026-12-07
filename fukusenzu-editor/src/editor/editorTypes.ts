import type { BoxKind, Device, DeviceKind } from '../model/types.ts';

/** bundle：複線図のケーブルの楕円（id は電線の bundle の名前） */
export type SelectionType = 'device' | 'box' | 'joint' | 'wire' | 'region' | 'memo' | 'bundle';
export type Selection = { type: SelectionType; id: string } | null;

export type PlaceItem =
  | { kind: 'device'; device: DeviceKind; preset?: Partial<Device> }
  | { kind: 'box'; box: BoxKind }
  | { kind: 'region' }
  | { kind: 'memo' }
  // ケーブル：電線を横切るようにドラッグして、横切った電線を 1 本のケーブルにする（楕円で囲む）
  | { kind: 'cable' };

export type Tool = { mode: 'select' } | { mode: 'wire' } | { mode: 'place'; item: PlaceItem };
