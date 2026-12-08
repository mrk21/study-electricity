import type { BoxKind, Device, DeviceKind } from '../model/types.ts';

/** bundle：複線図のケーブルの楕円（id は電線の bundle の名前）。conduit：管の円柱（id は電線の conduit の名前） */
export type SelectionType = 'device' | 'box' | 'joint' | 'wire' | 'region' | 'memo' | 'bundle' | 'conduit';
export type Selection = { type: SelectionType; id: string } | null;

export type PlaceItem =
  | { kind: 'device'; device: DeviceKind; preset?: Partial<Device> }
  | { kind: 'box'; box: BoxKind }
  | { kind: 'region' }
  | { kind: 'memo' }
  // ケーブル：電線を横切るようにドラッグして、横切った電線を 1 本のケーブルにする（楕円で囲む）
  | { kind: 'cable' }
  // 管：電線を横切るようにドラッグして、横切った電線（ケーブルは丸ごと）を 1 本の管に通す（円柱で囲む）
  | { kind: 'conduit' };

export type Tool = { mode: 'select' } | { mode: 'wire' } | { mode: 'place'; item: PlaceItem };
