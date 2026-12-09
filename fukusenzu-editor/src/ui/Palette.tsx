import { CATEGORIES, DEVICE_DEFS, LIGHT_FIXTURE_NAMES } from '../model/devices.ts';
import type { Device, DeviceKind } from '../model/types.ts';
import { LIGHT_FIXTURES } from '../model/types.ts';
import type { PlaceItem, Tool } from '../editor/editorTypes.ts';

interface Props {
  tool: Tool;
  onPick(item: PlaceItem): void;
}

const same = (tool: Tool, item: PlaceItem) => {
  if (tool.mode !== 'place') return false;
  const t = tool.item;
  if (t.kind !== item.kind) return false;
  if (t.kind === 'device' && item.kind === 'device') return t.device === item.device && JSON.stringify(t.preset ?? {}) === JSON.stringify(item.preset ?? {});
  if (t.kind === 'box' && item.kind === 'box') return t.box === item.box;
  return true;
};

/** 埋込コンセントのよく使う組み合わせ（ほかはプロパティで選ぶ） */
const OUTLET_PRESETS: { name: string; preset: Partial<Device> }[] = [
  { name: '埋込コンセント', preset: {} },
  { name: '埋込コンセント（2 口）', preset: { ports: 2 } },
  { name: '接地極付コンセント（E）', preset: { earth: 'E' } },
  { name: '接地極付接地端子付（EET）', preset: { earth: 'EET' } },
  { name: 'コンセント 20A125V（20A）', preset: { rating: '20A125V' } },
  { name: 'コンセント 15A250V（250V E）', preset: { rating: '15A250V', earth: 'E' } },
  { name: 'コンセント 20A250V（20A 250V E）', preset: { rating: '20A250V', earth: 'E' } },
  { name: '防雨形コンセント（WP）', preset: { waterproof: true } },
];

/** 置いたときの既定（住宅の電力量計は単相 3 線） */
const DEVICE_PRESETS: Partial<Record<DeviceKind, Partial<Device>>> = {
  meter: { poles: '3P2E' },
};

/** 端子台で代用する器具（R8 上期 No.3・4・5・8・13 の図 2）。縦に並べて置くと 1 つの端子台になる */
const SUBSTITUTE_PRESETS: { name: string; device: DeviceKind; preset: Partial<Device> }[] = [
  { name: '配線用遮断器 B 1φ2W 100V', device: 'breaker', preset: { substitute: true, poles: '2P1E' } },
  { name: '漏電遮断器 BE 3φ3W 200V', device: 'elcb', preset: { substitute: true, poles: '3P3E' } },
  { name: '漏電遮断器 BE 1φ2W 200V', device: 'elcb', preset: { substitute: true, poles: '2P2E' } },
  { name: '接地端子 ET', device: 'ground', preset: { substitute: true } },
  { name: 'タイムスイッチ TS', device: 'timeSwitch', preset: { substitute: true } },
  { name: '自動点滅器 A', device: 'autoBlink', preset: { substitute: true } },
  { name: 'リモコンリレー', device: 'remoteRelay', preset: { substitute: true } },
  { name: '電動機 M', device: 'motor', preset: { substitute: true } },
];

export function Palette({ tool, onPick }: Props) {
  const boxItems: { item: PlaceItem; name: string }[] = [
    { item: { kind: 'box', box: 'joint' }, name: 'ジョイントボックス（丸）' },
    { item: { kind: 'box', box: 'outlet' }, name: 'アウトレットボックス（四角）' },
    { item: { kind: 'box', box: 'pull' }, name: 'プルボックス（四角に ×）' },
  ];
  // 回路には関わらない、見た目だけの書き込み
  const noteItems: { item: PlaceItem; name: string; title: string }[] = [
    { item: { kind: 'memo' }, name: 'メモ（文字）', title: '電線の長さなど、好きな文字を図に書く（T）。置いた所でそのまま書ける。回路チェックと AI には渡さない' },
    { item: { kind: 'cable' }, name: 'ケーブル（楕円）', title: '1 本のケーブルに通す電線を、横切るようにドラッグして楕円で囲む（C）。楕円をクリックすると種類と長さを書ける' },
    { item: { kind: 'conduit' }, name: '管（円柱）', title: '1 本の管（金属管、PF 管など）に通す電線を、横切るようにドラッグして円柱で囲む（P）。円柱をクリックすると種類（E19 など）と長さを書ける' },
    { item: { kind: 'region' }, name: '施工省略の枠', title: '施工省略の部分を囲む破線の枠' },
  ];
  return (
    <div className="palette">
      <h4>ボックス</h4>
      {boxItems.map(({ item, name }) => (
        <button key={name} type="button" className={same(tool, item) ? 'active' : ''} onClick={() => onPick(item)}>
          {name}
        </button>
      ))}
      <h4>書き込み</h4>
      {noteItems.map(({ item, name, title }) => (
        <button key={name} type="button" title={title} className={same(tool, item) ? 'active' : ''} onClick={() => onPick(item)}>
          {name}
        </button>
      ))}
      {CATEGORIES.map((cat) => (
        <div key={cat}>
          <h4>{cat}</h4>
          {Object.values(DEVICE_DEFS)
            .filter((d) => d.category === cat)
            .flatMap((d) => {
              if (d.kind === 'light') {
                // 照明器具は種類ごとに並べる（蛍光灯は既定なので fixture を書かない）
                return LIGHT_FIXTURES.map((f) => {
                  const item: PlaceItem = { kind: 'device', device: 'light', preset: f === 'fluorescent' ? {} : { fixture: f } };
                  return (
                    <button key={f} type="button" title={`${d.desc}（種類は、置いたあとプロパティで変えられる）`} className={same(tool, item) ? 'active' : ''} onClick={() => onPick(item)}>
                      {LIGHT_FIXTURE_NAMES[f]}
                    </button>
                  );
                });
              }
              if (d.kind === 'outlet') {
                return OUTLET_PRESETS.map(({ name, preset }) => {
                  const item: PlaceItem = { kind: 'device', device: 'outlet', preset };
                  return (
                    <button key={name} type="button" title={`${d.desc}（定格・接地・口数は、置いたあとプロパティで変えられる）`} className={same(tool, item) ? 'active' : ''} onClick={() => onPick(item)}>
                      {name}
                    </button>
                  );
                });
              }
              const preset = DEVICE_PRESETS[d.kind];
              const item: PlaceItem = preset ? { kind: 'device', device: d.kind, preset } : { kind: 'device', device: d.kind };
              return (
                <button key={d.kind} type="button" title={d.desc} className={same(tool, item) ? 'active' : ''} onClick={() => onPick(item)}>
                  {d.name}
                </button>
              );
            })}
        </div>
      ))}
      <div>
        <h4>端子台で代用</h4>
        {SUBSTITUTE_PRESETS.map(({ name, device, preset }) => {
          const item: PlaceItem = { kind: 'device', device, preset };
          return (
            <button
              key={name}
              type="button"
              title="試験で端子台で代用する器具（図 2 の端子だけ）。縦に並べて置くと 1 つの端子台になる。回路チェックでは代用している器具として調べる"
              className={same(tool, item) ? 'active' : ''}
              onClick={() => onPick(item)}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
