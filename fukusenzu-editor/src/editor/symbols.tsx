// 器具の図記号（複線図用に簡略化したもの）。JIS の図記号そのものではない。
// 端子の位置は model/devices.ts の定義に合わせて描く。

import type { ReactNode } from 'react';
import type { Device, Rotation, WireColor } from '../model/types.ts';
import { METER_SYSTEMS, breakerPoles, deviceSize, is250V, lightFixture, outletNote, terminalDefs } from '../model/devices.ts';
import { isSubstitute, substituteTerminals, substituteTitle } from '../model/substitute.ts';
import { textWidth } from '../model/circuitLayout.ts';

const STROKE = '#222';
const FONT = "'Noto Sans JP', 'Hiragino Sans', 'Yu Gothic', sans-serif";

/** 回転しても文字が立ったままになるテキスト */
/** fit：この幅に縮めて収める（長い文字のときだけ渡す） */
function T(props: { x: number; y: number; rot: Rotation; size?: number; anchor?: 'start' | 'middle' | 'end'; weight?: number; children: ReactNode; fill?: string; fit?: number }) {
  const { x, y, rot, size = 11, anchor = 'middle', weight = 400, fill = STROKE, fit } = props;
  return (
    <text
      x={x}
      y={y}
      textLength={fit}
      lengthAdjust={fit ? 'spacingAndGlyphs' : undefined}
      fontSize={size}
      fontFamily={FONT}
      fontWeight={weight}
      textAnchor={anchor}
      dominantBaseline="central"
      fill={fill}
      transform={rot ? `rotate(${-rot} ${x} ${y})` : undefined}
    >
      {props.children}
    </text>
  );
}

const line = (x1: number, y1: number, x2: number, y2: number, key?: string) => (
  <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={STROKE} strokeWidth={1.4} />
);

/** 円の本体から、真下（または真上）の端子までの引き出し線 */
const circleLeads = (r: number, terms: { x: number; y: number }[]) =>
  terms.map((t, i) => {
    const edge = Math.sqrt(Math.max(0, r * r - t.x * t.x)) * Math.sign(t.y);
    return line(t.x, edge, t.x, t.y, `l${i}`);
  });

/** 端子台で代用した器具：端子台の 1 区画。左に代用している器具、右に端子の記号（ねじはキャンバスが端子として描く） */
function substituteBody(device: Device): ReactNode {
  const rot = device.rotation;
  const terms = terminalDefs(device);
  const texts = substituteTerminals(device, terminalDefs({ ...device, substitute: false }));
  const { w, h } = deviceSize(device);
  const one = terms.length === 1;
  // 題名と「端子台で代用」の 2 行は、ひとまとまりで立てる（1 行ずつ立てると、90° 回したとき横に並んで重なる）。
  // 縦にした 1 端子の区画（幅 20）には立てた文字が入らないので、そのときは区画と一緒に回す
  const side = rot === 90 || rot === 270;
  const upright = !side || h >= 40;
  const label = upright && rot ? `translate(-12 0) rotate(${-rot})` : 'translate(-12 0)';
  const inner = substituteInner(device, terms, w / 2 - 24);
  // 題名（「BE 1φ3W 100/200V」など）が区画の左の幅に入らないときは縮める。立てて 90° 回したときは、区画の高さが幅になる
  const title = substituteTitle(device);
  const room = (side && upright ? h : w - 24) - 6;
  const fit = textWidth(title, 8) > room ? room : undefined;
  return (
    <>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#fafafa" stroke={STROKE} strokeWidth={1.4} />
      {line(w / 2 - 24, -h / 2, w / 2 - 24, h / 2, 'div')}
      {inner ? (
        <>
          {/* 内部回路を描くときは、題名と「端子台で代用」を上の 1 行にする。180° では立て直し、90°・270° は区画と一緒に回す */}
          <g transform={`translate(-12 ${-h / 2 + 5}) rotate(${rot === 180 ? 180 : 0})`}>
            <text x={0} y={0} textAnchor="middle" dominantBaseline="central" fontFamily={FONT} fill={STROKE}>
              <tspan fontSize={7} fontWeight={700}>
                {substituteTitle(device)}
              </tspan>
              <tspan dx={3} fontSize={5} fill="#666">
                端子台で代用
              </tspan>
            </text>
          </g>
          {inner}
        </>
      ) : (
        <g transform={label}>
          <T x={0} y={one ? -3 : -4} rot={0} size={8} weight={700} fit={fit}>
            {title}
          </T>
          <T x={0} y={one ? 6 : 7} rot={0} size={one ? 5 : 6} fill="#666">
            端子台で代用
          </T>
        </g>
      )}
      {terms.map((t, i) =>
        texts[i]?.text ? (
          <T key={t.id} x={w / 2 - 14} y={t.y} rot={rot} size={8} weight={700}>
            {texts[i].text}
          </T>
        ) : null,
      )}
    </>
  );
}

/**
 * 端子台で代用した器具の内部回路（小さく）。どの端子に何をつなぐかを、実物の内部結線（R8 上期の図 2）で見られるようにする。
 * ex は端子の区画との境の x。区画の中の文字（端子の記号）はそのまま。内部回路を描かない器具は undefined
 */
function substituteInner(device: Device, terms: { y: number }[], ex: number): ReactNode | undefined {
  const rot = device.rotation;
  const thin = (x1: number, y1: number, x2: number, y2: number, key: string, dash = false) => (
    <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={STROKE} strokeWidth={dash ? 0.8 : 1} strokeDasharray={dash ? '1.5 1.5' : undefined} />
  );
  // 文字は、180° では立て直し、90°・270° は区画と一緒に回す（縦の区画に横書きは入らない）
  const flip = rot === 180 ? 180 : 0;
  if ((device.kind === 'timeSwitch' || device.kind === 'autoBlink') && terms.length === 3) {
    // 上から S1（1）・S2（2）・L1（3）。S1 から M（CdS 回路）を通って S2、S1 と L1 の間が接点
    const [y1, y2, y3] = terms.map((t) => t.y);
    const bx = -34;
    const cx = -10;
    const auto = device.kind === 'autoBlink';
    const half = auto ? 7 : 5.5;
    const hh = auto ? 4 : 5.5;
    return (
      <>
        {thin(bx, y1, ex, y1, 'r1')}
        {thin(bx, y1, bx, y3, 'bus')}
        <circle cx={bx} cy={y2} r={1.4} fill={STROKE} />
        {thin(bx, y2, cx - half, y2, 'r2a')}
        {auto ? (
          <>
            <rect x={cx - half} y={y2 - hh} width={half * 2} height={hh * 2} fill="#fff" stroke={STROKE} strokeWidth={1} />
            <text x={cx} y={y2} textAnchor="middle" dominantBaseline="central" fontSize={4.6} fontFamily={FONT} fill={STROKE} transform={flip ? `rotate(180 ${cx} ${y2})` : undefined}>
              CdS
            </text>
          </>
        ) : (
          <>
            <circle cx={cx} cy={y2} r={half} fill="#fff" stroke={STROKE} strokeWidth={1} />
            <T x={cx} y={y2} rot={rot} size={6.5} weight={700}>
              M
            </T>
          </>
        )}
        {thin(cx + half, y2, ex, y2, 'r2b')}
        {thin(bx, y3, -16, y3, 'r3a')}
        {thin(-16, y3, -3, y3 - 6, 'blade')}
        {thin(-2, y3, ex, y3, 'r3b')}
        {thin(cx, y2 + hh, cx, y3 - 4, 'link', true)}
      </>
    );
  }
  if (device.kind === 'remoteRelay' && terms.length === 2) {
    // 上から a・b（主回路側の接点）。操作側のコイルは試験では施工省略なので、端子なしで左に小さく描く
    const [ya, yb] = terms.map((t) => t.y);
    const kx = 4;
    return (
      <>
        {thin(kx, ya, ex, ya, 'a1')}
        {thin(kx, ya, kx, ya + 5, 'a2')}
        {thin(kx, yb, ex, yb, 'b1')}
        {thin(kx, yb, kx, yb - 6, 'b2')}
        {thin(kx, yb - 6, kx - 6, ya + 6, 'blade')}
        <rect x={-30} y={-5} width={8} height={10} fill="#fff" stroke={STROKE} strokeWidth={1} />
        {thin(-26, -5, -26, -8, 'k1')}
        {thin(-26, 5, -26, 8, 'k2')}
        {thin(-22, 0, kx - 3, 0, 'link', true)}
      </>
    );
  }
  return undefined;
}

/**
 * 照明器具の記号（JIS C 0303 の形を簡単にしたもの）。確かめた資料：
 * - 蛍光灯（横長の四角の中央に丸）、白熱灯（丸）、壁付（左半分が黒い丸）：Panasonic「配線図記号の読み方：電灯」
 *   （官庁営繕部の標準図から抜粋）。蛍光灯は令和 8 年度候補問題 No.1・5 の施工省略の器具も同じ形
 * - ペンダント（丸に横線）、CL・CH・DL（丸に文字）：令和 8 年度上期の筆記 問 35・40 と配線図（../電気回路.md「図記号の追加」）
 * - 屋外灯（二重の丸を斜めの 4 本でつなぐ）：令和 8 年度上期の技能試験 No.13 の配線図（「屋外灯」と書いてある）
 * - 蛍光灯の壁付（丸の壁側を塗る）：Panasonic の同じページと JIS C 0303:2000（kikakurui.com の画像）
 * - 換気扇（丸の中に小さい丸 2 つ）と天井付（四角の中に小さい丸 2 つ）：JIS C 0303:2000（kikakurui.com の画像）。
 *   令和 8 年度下期の筆記の配線図の便所（丸）と浴室（四角）。浴室の四角が天井付換気扇なのは、同じ間取りの令和元年度上期 問 45 の公式解答
 */
function lightBody(device: Device, terms: { x: number; y: number }[], w: number): ReactNode {
  const rot = device.rotation;
  const fill = '#fff';
  const fixture = lightFixture(device);
  if (fixture === 'fluorescent' || fixture === 'fluorescentWall') {
    // 壁付は、丸の壁の側（端子と反対の上）の半分を黒くする（Panasonic の図は横長の四角の上側が黒い）
    return (
      <>
        {circleLeads(12, terms)}
        <rect x={-w / 2} y={-5} width={w} height={10} fill={fill} stroke={STROKE} strokeWidth={1.4} />
        <circle r={12} fill={fill} stroke={STROKE} strokeWidth={1.4} />
        {fixture === 'fluorescentWall' && <path d="M -12 0 A 12 12 0 0 1 12 0 Z" fill={STROKE} />}
      </>
    );
  }
  const r = 16;
  const text = { ceiling: 'CL', chandelier: 'CH', downlight: 'DL' }[fixture as string];
  // 斜め 45° の向き
  const k = Math.SQRT1_2;
  const square = fixture === 'fanCeiling';
  return (
    <>
      {square ? terms.map((t, i) => line(t.x, r, t.x, t.y, `l${i}`)) : circleLeads(r, terms)}
      {square ? (
        <rect x={-r} y={-r} width={r * 2} height={r * 2} fill={fill} stroke={STROKE} strokeWidth={1.6} />
      ) : (
        <circle r={r} fill={fill} stroke={STROKE} strokeWidth={1.6} />
      )}
      {fixture === 'wall' && <path d={`M 0 ${-r} A ${r} ${r} 0 0 0 0 ${r} Z`} fill={STROKE} />}
      {fixture === 'pendant' && line(-r, 0, r, 0)}
      {fixture === 'outdoor' && (
        <>
          <circle r={9} fill="none" stroke={STROKE} strokeWidth={1.4} />
          {[
            [1, 1],
            [-1, 1],
            [-1, -1],
            [1, -1],
          ].map(([c, s]) => line(9 * k * c, 9 * k * s, r * k * c, r * k * s, `s${c}${s}`))}
        </>
      )}
      {text && (
        <T x={0} y={0} rot={rot} size={11} weight={700}>
          {text}
        </T>
      )}
      {(fixture === 'fan' || fixture === 'fanCeiling') && (
        <>
          <circle cx={-r / 2} cy={0} r={r / 2} fill="none" stroke={STROKE} strokeWidth={1.4} />
          <circle cx={r / 2} cy={0} r={r / 2} fill="none" stroke={STROKE} strokeWidth={1.4} />
        </>
      )}
    </>
  );
}

function bodyFor(device: Device): ReactNode {
  if (isSubstitute(device)) return substituteBody(device);
  const rot = device.rotation;
  const terms = terminalDefs(device);
  const { w, h } = deviceSize(device);
  const fill = '#fff';
  switch (device.kind) {
    case 'source100':
    case 'source200':
    case 'source3p':
    case 'source1p3w': {
      // 単相 3 線は「1φ3W」と「100/200V」の 2 行に分ける（1 行だと枠からはみ出す）
      const volts = { source100: ['1φ2W 100V'], source200: ['1φ2W 200V'], source3p: ['3φ3W 200V'], source1p3w: ['1φ3W', '100/200V'] }[device.kind];
      const top = volts.length > 1 ? -14 : -8;
      return (
        <>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#fafafa" stroke={STROKE} strokeWidth={1.4} />
          {/* 「電源」と電圧の行は、ひとまとまりで立てる（1 行ずつ立てると、90° 回したとき横に並んで重なる） */}
          <g transform={rot ? `translate(-14 0) rotate(${-rot})` : 'translate(-14 0)'}>
            <T x={0} y={top} rot={0} size={12} weight={700}>
              電源
            </T>
            {volts.map((v, i) => (
              <T key={v} x={0} y={top + 17 + i * 10} rot={0} size={8}>
                {v}
              </T>
            ))}
          </g>
          {terms.map((t) => (
            <T key={t.id} x={t.x - 11} y={t.y} rot={rot} size={10} weight={700}>
              {t.id}
            </T>
          ))}
        </>
      );
    }
    case 'breaker':
    case 'elcb':
    case 'meter': {
      // 遮断器・電力量計：左が電源側、右が負荷側。極（線）ごとに中でつながっている
      const poles = breakerPoles(device);
      const ys = terms.filter((t) => t.id.endsWith('_in')).map((t) => t.y);
      return (
        <>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#fafafa" stroke={STROKE} strokeWidth={1.4} />
          <T x={0} y={-h / 2 + 9} rot={rot} size={11} weight={700}>
            {device.kind === 'breaker' ? 'B' : device.kind === 'elcb' ? 'BE' : 'Wh'}
          </T>
          {poles.map((p, i) => (
            <g key={p}>
              {line(-14, ys[i], 14, ys[i])}
              <T x={-23} y={ys[i]} rot={rot} size={9} weight={700}>
                {p}
              </T>
              <T x={23} y={ys[i]} rot={rot} size={9} weight={700}>
                {p}
              </T>
            </g>
          ))}
          <T x={-22} y={h / 2 - 8} rot={rot} size={7} fill="#555">
            電源
          </T>
          <T x={0} y={h / 2 - 8} rot={rot} size={7} fill="#555">
            {device.kind === 'meter' ? METER_SYSTEMS[device.poles ?? '2P1E'] : (device.poles ?? '2P1E')}
          </T>
          <T x={22} y={h / 2 - 8} rot={rot} size={7} fill="#555">
            負荷
          </T>
        </>
      );
    }
    case 'receptacle':
      return (
        <>
          {circleLeads(18, terms)}
          <circle r={18} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <T x={0} y={0} rot={rot} size={17} weight={700}>
            R
          </T>
        </>
      );
    case 'ceilingRd':
      return (
        <>
          {circleLeads(18, terms)}
          <circle r={18} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <T x={0} y={0} rot={rot} size={14} weight={700}>
            ( )
          </T>
        </>
      );
    case 'ceilingSq':
      return (
        <>
          {terms.map((t, i) => line(t.x, h / 2, t.x, t.y, `l${i}`))}
          <rect x={-w / 2} y={-h / 2} width={w} height={h} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <T x={0} y={0} rot={rot} size={14} weight={700}>
            ( )
          </T>
        </>
      );
    case 'light':
      return lightBody(device, terms, w);
    case 'pilot':
      // スイッチと同じ形の枠（取付枠の 1 個分）に、ランプの丸と PL
      return (
        <>
          {terms.map((t, i) => line(Math.sign(t.x) * (w / 2), t.y, t.x, t.y, `l${i}`))}
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <circle r={9} fill={fill} stroke={STROKE} strokeWidth={1.2} />
          <T x={0} y={0} rot={rot} size={7} weight={700}>
            PL
          </T>
        </>
      );
    case 'switch':
    case 'switchH':
    case 'switchL':
    case 'switch3':
    case 'switch4':
    case 'switchP': {
      const suffix = { switch: '', switchH: 'H', switchL: 'L', switch3: '3', switch4: '4', switchP: 'P' }[device.kind];
      return (
        <>
          {terms.map((t, i) => line(Math.sign(t.x) * (w / 2), t.y, t.x, t.y, `l${i}`))}
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <circle cx={suffix ? -4 : 0} cy={0} r={5} fill={STROKE} />
          {suffix && (
            <T x={6} y={0} rot={rot} size={11} weight={700}>
              {suffix}
            </T>
          )}
          {device.kind !== 'switch' && device.kind !== 'switchH' && device.kind !== 'switchP'
            ? terms.map((t) => (
                // 傍記（右寄り）と同じ高さの右の端子名は、傍記とくっつかないよう少し上に書く（3路の 0）
                <T key={`n${t.id}`} x={t.x - Math.sign(t.x) * 13} y={t.x > 0 && t.y === 0 ? -9 : t.y} rot={rot} size={7} fill="#555">
                  {t.id}
                </T>
              ))
            : null}
        </>
      );
    }
    case 'outlet': {
      const note = outletNote(device);
      const hv = is250V(device);
      return (
        <>
          {terms.map((t, i) =>
            t.x === 0 ? null : line(Math.sign(t.x) * Math.sqrt(16 * 16 - t.y * t.y), t.y, t.x, t.y, `l${i}`),
          )}
          {/* E が下のとき。接地端子付（ET・EET）は実物の下半分が接地端子なので、円の下に接地端子の箱を描き、その下に E を出す */}
          {terms.some((t) => t.x === 0) &&
            (device.earth === 'ET' || device.earth === 'EET' ? (
              <>
                {line(0, 16, 0, 19, 'e1')}
                <rect x={-8} y={19} width={16} height={6} rx={1.5} fill={fill} stroke={STROKE} strokeWidth={1.2} />
                {line(0, 25, 0, 30, 'e2')}
              </>
            ) : (
              line(0, 16, 0, 30, 'e1')
            ))}
          <circle r={16} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          {hv ? (
            <>
              {line(-9, 0, -3, 0, 'b1')}
              {line(3, 0, 9, 0, 'b2')}
            </>
          ) : (
            // 刃受：接地側（W、左）の穴が長い（実物は 9 mm と 7 mm）
            <>
              {line(-5, -8, -5, 8, 'b1')}
              {line(5, -6, 5, 6, 'b2')}
            </>
          )}
          {note && (
            <T x={0} y={-23} rot={rot} size={8} weight={700}>
              {note}
            </T>
          )}
        </>
      );
    }
    case 'outletExposed':
      return (
        <>
          {terms.map((t, i) => line(t.x, h / 2, t.x, t.y, `l${i}`))}
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={6} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <circle r={12} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          {line(-4, -6, -4, 6, 'b1')}
          {line(4, -4.5, 4, 4.5, 'b2')}
        </>
      );
    case 'autoBlink':
    case 'timeSwitch': {
      // 実物の内部結線（R8 上期 No.13・No.3 の図 2）：1（S1）から CdS 回路（モーター）を通って 2（S2）、1（S1）と 3（L1）の間が接点
      const thin = (x1: number, y1: number, x2: number, y2: number, key: string) => (
        <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={STROKE} strokeWidth={1.1} />
      );
      const auto = device.kind === 'autoBlink';
      return (
        <>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#fafafa" stroke={STROKE} strokeWidth={1.4} />
          <T x={-22} y={-h / 2 + 8} rot={rot} size={9} weight={700}>
            {auto ? 'A' : 'TS'}
          </T>
          {thin(-18, -20, 22, -20, 'l1')}
          {thin(-18, -20, -18, 20, 'bus')}
          {thin(-18, 0, -12, 0, 'e1')}
          {thin(2, 0, 22, 0, 'e2')}
          {auto ? (
            <>
              <rect x={-12} y={-5} width={14} height={10} fill="#fff" stroke={STROKE} strokeWidth={1.1} />
              <T x={-5} y={-11} rot={rot} size={6}>
                CdS
              </T>
            </>
          ) : (
            <>
              <circle cx={-5} cy={0} r={7} fill="#fff" stroke={STROKE} strokeWidth={1.1} />
              <T x={-5} y={0} rot={rot} size={8} weight={700}>
                M
              </T>
            </>
          )}
          {thin(-18, 20, -6, 20, 'c1')}
          {thin(-6, 20, 6, 12, 'blade')}
          {thin(8, 20, 22, 20, 'c2')}
          <line x1={-3} y1={6} x2={-1} y2={16} stroke={STROKE} strokeWidth={1} strokeDasharray="2 2" />
          {terms.map((t) => (
            <T key={t.id} x={t.x - 7} y={t.y - 6} rot={rot} size={7} weight={700}>
              {t.id}
            </T>
          ))}
        </>
      );
    }
    case 'remoteRelay': {
      // 実物のリモコンリレー（R8 上期 No.8 の図 2）：左が操作側（コイル）、右が主回路側（接点）
      const thin = (x1: number, y1: number, x2: number, y2: number, key: string) => (
        <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={STROKE} strokeWidth={1.1} />
      );
      return (
        <>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#fafafa" stroke={STROKE} strokeWidth={1.4} />
          <T x={0} y={-h / 2 + 7} rot={rot} size={8} weight={700}>
            RY
          </T>
          <T x={-22} y={-h / 2 + 7} rot={rot} size={6} fill="#555">
            操作
          </T>
          <T x={22} y={-h / 2 + 7} rot={rot} size={6} fill="#555">
            主回路
          </T>
          {thin(-35, -10, -22, -10, 'k1')}
          {thin(-35, 10, -22, 10, 'k2')}
          {thin(-22, -10, -22, -6, 'k3')}
          {thin(-22, 6, -22, 10, 'k4')}
          <rect x={-26} y={-6} width={8} height={12} fill="#fff" stroke={STROKE} strokeWidth={1.1} />
          {thin(35, -10, 18, -10, 'a1')}
          {thin(18, -10, 18, -5, 'a2')}
          {thin(35, 10, 18, 10, 'b1')}
          {thin(18, 10, 18, 6, 'b2')}
          {thin(18, 6, 11, -4, 'blade')}
          <line x1={-18} y1={0} x2={13} y2={0} stroke={STROKE} strokeWidth={1} strokeDasharray="2 2" />
        </>
      );
    }
    case 'remoteSwitch':
      // 単線図の記号（黒丸に R）を、変圧器側とリレー側の端子付きで描く
      return (
        <>
          {line(-28, 0, -20, 0, 'l1')}
          {line(20, 0, 28, 0, 'l2')}
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <circle cx={-6} cy={1} r={5} fill={STROKE} />
          <T x={7} y={1} rot={rot} size={11} weight={700}>
            R
          </T>
          <T x={-16} y={-h / 2 - 6} rot={rot} size={6} fill="#555">
            変圧器
          </T>
          <T x={16} y={-h / 2 - 6} rot={rot} size={6} fill="#555">
            リレー
          </T>
        </>
      );
    case 'remoteTrans':
    case 'bellTrans':
      // 単線図の記号（丸に T。傍記 R＝リモコン変圧器、B＝ベル変圧器。JIS C 0303 の小形変圧器）を、一次側と二次側の端子付きで描く
      return (
        <>
          {line(-30, -8, -12, -8, 'p1')}
          {line(-30, 8, -12, 8, 'p2')}
          {line(12, -8, 30, -8, 's1')}
          {line(12, 8, 30, 8, 's2')}
          <circle r={15} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <T x={-2} y={-1} rot={rot} size={14} weight={700}>
            T
          </T>
          <T x={7} y={7} rot={rot} size={8} weight={700}>
            {device.kind === 'remoteTrans' ? 'R' : 'B'}
          </T>
          <T x={-22} y={-17} rot={rot} size={6} fill="#555">
            一次
          </T>
          <T x={22} y={-17} rot={rot} size={6} fill="#555">
            二次
          </T>
        </>
      );
    case 'pushButton':
      // 押しボタン：四角に黒丸（JIS C 0303。壁付は壁側を塗るが、ここでは描き分けない）
      return (
        <>
          {line(-26, 0, -10, 0, 'l1')}
          {line(10, 0, 26, 0, 'l2')}
          <rect x={-10} y={-10} width={20} height={20} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <circle r={4.5} fill={STROKE} />
        </>
      );
    case 'chime':
      // チャイム：四角に四分音符（JIS C 0303）。音符は回しても立てる
      return (
        <>
          {terms.map((t, i) => line(t.x, 14, t.x, t.y, `l${i}`))}
          <rect x={-14} y={-14} width={28} height={28} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <g transform={rot ? `rotate(${-rot})` : undefined}>
            <ellipse cx={-2.5} cy={5} rx={4.2} ry={3} transform="rotate(-25 -2.5 5)" fill={STROKE} />
            {line(1.3, 3.6, 1.3, -9, 'stem')}
          </g>
        </>
      );
    case 'block': {
      // 端子ごとに 1 段。左右の端（ねじ）に電線をつなぎ、段の真ん中に端子名を書く
      const rows = terms.filter((t) => t.x > 0);
      // 「端子台」は上の余白（高さ 10）に書く。縦にすると余白の幅が 10 になり立てた文字が入らず端子名と重なるので、端子台と一緒に回す
      const side = rot === 90 || rot === 270;
      return (
        <>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#fafafa" stroke={STROKE} strokeWidth={1.4} />
          <T x={0} y={-h / 2 + 7} rot={side ? 0 : rot} size={7} weight={700}>
            端子台
          </T>
          {rows.slice(1).map((t, i) => (
            <line key={`s${i}`} x1={-w / 2} y1={t.y - 10} x2={w / 2} y2={t.y - 10} stroke="#cbd5e1" strokeWidth={1} />
          ))}
          {rows.map((t) => (
            <T key={t.id} x={0} y={t.y} rot={rot} size={8} weight={700}>
              {t.id}
            </T>
          ))}
        </>
      );
    }
    case 'motor':
      return (
        <>
          {circleLeads(18, terms)}
          <circle r={18} fill={fill} stroke={STROKE} strokeWidth={1.6} />
          <T x={0} y={0} rot={rot} size={16} weight={700}>
            M
          </T>
        </>
      );
    case 'ground':
      return (
        <>
          {line(0, -18, 0, -2, 'v')}
          {line(-11, -2, 11, -2, 'g1')}
          {line(-7, 3, 7, 3, 'g2')}
          {line(-3, 8, 3, 8, 'g3')}
        </>
      );
  }
}

export function DeviceBody({ device }: { device: Device }) {
  return <g transform={`translate(${device.x} ${device.y}) rotate(${device.rotation})`}>{bodyFor(device)}</g>;
}

/** 器具の外形（回転後）。選択枠と記号の位置に使う */
export function deviceBounds(device: Device): { x: number; y: number; w: number; h: number } {
  const { w, h } = deviceSize(device);
  const terms = terminalDefs(device);
  let minX = -w / 2;
  let maxX = w / 2;
  let minY = -h / 2;
  let maxY = h / 2;
  for (const t of terms) {
    minX = Math.min(minX, t.x);
    maxX = Math.max(maxX, t.x);
    minY = Math.min(minY, t.y);
    maxY = Math.max(maxY, t.y);
  }
  const corners = [
    { x: minX, y: minY },
    { x: maxX, y: maxY },
  ].map((p) => {
    switch (device.rotation) {
      case 90:
        return { x: -p.y, y: p.x };
      case 180:
        return { x: -p.x, y: -p.y };
      case 270:
        return { x: p.y, y: -p.x };
      default:
        return p;
    }
  });
  const x0 = Math.min(corners[0].x, corners[1].x);
  const x1 = Math.max(corners[0].x, corners[1].x);
  const y0 = Math.min(corners[0].y, corners[1].y);
  const y1 = Math.max(corners[0].y, corners[1].y);
  return { x: device.x + x0, y: device.y + y0, w: x1 - x0, h: y1 - y0 };
}

export const WIRE_STYLE: Record<WireColor, { stroke: string; outline?: string }> = {
  black: { stroke: '#1a1a1a' },
  white: { stroke: '#ffffff', outline: '#8a8a8a' },
  red: { stroke: '#d4252f' },
  green: { stroke: '#1d8a3c' },
  any: { stroke: '#19b4d8' },
};

export { FONT };
