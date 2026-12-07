import type { BoxKind, Device, DeviceKind } from '../model/types.ts';

export type SelectionType = 'device' | 'box' | 'joint' | 'wire' | 'region' | 'memo';
export type Selection = { type: SelectionType; id: string } | null;

export type PlaceItem =
  | { kind: 'device'; device: DeviceKind; preset?: Partial<Device> }
  | { kind: 'box'; box: BoxKind }
  | { kind: 'region' }
  | { kind: 'memo' };

export type Tool = { mode: 'select' } | { mode: 'wire' } | { mode: 'place'; item: PlaceItem };
