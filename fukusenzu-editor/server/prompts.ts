// AI に渡すプロンプト。複線図のルールは、../電気回路.md と令和 8 年度上期の公式解答で確かめた内容だけを書く。

import { CATEGORIES, DEVICE_DEFS, LIGHT_FIXTURE_NAMES, hasPoles } from '../src/model/devices.ts';
import type { CheckReport } from '../src/model/check.ts';
import type { AiDoc, IdMap } from '../src/model/aiFormat.ts';

function deviceCatalog(): string {
  const lines: string[] = [];
  for (const cat of CATEGORIES) {
    lines.push(`## ${cat}`);
    for (const def of Object.values(DEVICE_DEFS)) {
      if (def.category !== cat) continue;
      const terms =
        def.kind === 'block'
          ? '（terminals で指定。右は端子名、左は「端子名（左）」）'
          : def.kind === 'outlet'
            ? '（rating で決まる。125V：W, L／250V：X, Y。earth が none 以外なら E も。防雨形（傍記 WP）は waterproof: true）'
            : hasPoles(def.kind)
            ? '（poles で決まる。2P1E：N_in, L_in, N_out, L_out／2P2E：L1_in, L2_in, L1_out, L2_out／3P2E：L1_in, N_in, L2_in, L1_out, N_out, L2_out／3P3E：R_in, S_in, T_in, R_out, S_out, T_out）'
            : def.terminals.map((t) => t.id).join(', ');
      lines.push(`- ${def.kind}（${def.name}）端子 [${terms}]：${def.desc}`);
      if (def.kind === 'light') {
        const kinds = Object.entries(LIGHT_FIXTURE_NAMES).map(([k, name]) => `${k}＝${name}`);
        lines.push(`  - fixture：${kinds.join('、')}（書かなければ fluorescent）`);
      }
    }
  }
  return lines.join('\n');
}

const RULES = `# 複線図のルール
1. 接地側（白）：電源から、ランプ類とコンセントへ直接つなぐ。スイッチには通さない。
2. 非接地側（黒）：電源から、スイッチ、コンセント、自動点滅器・タイムスイッチの電源端子へつなぐ。ランプ類へ直接は行かない。
3. 帰り線：スイッチから、そのスイッチで操作するランプ類へつなぐ。単線図の同じ記号（イ、ロ、ハ…）どうしが対応する。
4. 電線どうしの接続は、すべてジョイントボックス（VVF 用、丸）、アウトレットボックス（四角）、プルボックス（四角に ×、kind: pull）の中で行う。1 つの接続点に接続材を 1 個使う。
   同じ電位の線は、1 つのボックスの中では 1 つの接続点にまとめる。
5. 白をつなぐ端子：ランプレセプタクルの受金ねじ部、引掛シーリングの接地側、コンセントの W 側、自動点滅器の 2、タイムスイッチの S2、配線用遮断器・漏電遮断器の N。
6. 同じスイッチボックスに入るスイッチ・コンセントの間の渡り線は黒（非接地側）。
7. ケーブルの心線の色：2C は黒・白、3C は黒・白・赤（EM-EEF、VVR も同じ）。施工条件で決まらない線（スイッチへの帰り線、3C の黒と赤の使い分けなど）は、公式解答でも「色別は問わない」とされる。
8. 接地線（E 端子、接地極）は緑。
9. 3路スイッチは 0 が共通で、1 か 3 に切り替わる。3路どうしは 1 と 1、3 と 3 を結ぶ。4路スイッチは「1-2 と 3-4」と「1-4 と 2-3」が切り替わり、2 個の 3路スイッチの間に入れる。
10. パイロットランプ：常時点灯は L と N の間、同時点滅は負荷と並列、異時点滅はスイッチと並列。
11. 位置表示灯内蔵スイッチ（H）は片切スイッチと同じ 2 端子の結線。確認表示灯内蔵スイッチ（L）は 0、1、3 の 3 端子で、3 に接地側をつなぐ。
12. リングスリーブ：1.6mm を 2、2.0mm を 3.5、2.6mm を 5.5 として足し、8 以下は小、14 以下は中、それより上は大（1.6mm × 7 本だけは大）。
    刻印は 1.6mm × 2 本のときだけ「○」、ほかはスリーブと同じ文字（小、中、大）。差込形コネクタは、線の本数と同じ穴の数のものを使う。
13. 単線図の線種が書かれていない電線は VVF1.6（2C）。EM-EEF2.0-2C のように太さが書かれた区間はその太さ。`;

const FORMAT = `# 複線図の JSON
- devices：器具。id は d1, d2…。kind は下の一覧から選ぶ。label は単線図の記号（イ、ロ…）。スイッチの傍記（H、3、4、L など）は kind で表し、label にはイ・ロなどだけを書く。
  パイロットランプやリモコンリレーの label も、対応するスイッチ・ランプ類と同じ記号にする。電源・接地極・単線図に記号のない器具の label は空にする。
  x, y は器具の中心（幅 1200 × 高さ 800 の範囲、10 刻み）。rotation（0/90/180/270）で端子の向きが変わる。
  同じスイッチボックス（取付枠）に入るスイッチ・コンセント・パイロットランプは、group に同じ名前（例：S1）を付ける。
  単線図でスイッチと縦に並べて描かれたパイロットランプ（確認表示灯）は、そのスイッチと同じ取付枠に入る（R8 上期 No.2 のスイッチイと確認表示灯）。
- boxes：ボックス。id は b1, b2…。kind は joint（ジョイントボックス）か outlet（アウトレットボックス）。label は A、B など（単線図になければ空でよい）。
  method は施工条件の接続方法（sleeve＝リングスリーブ、connector＝差込形コネクタ）。
  同じボックスの中で接続方法を分ける施工条件のときは mixed を付け、method には「その他の接続箇所」の方法を入れる。
  「4 本の接続箇所は差込形コネクタ、その他はリングスリーブ」なら method: sleeve、mixed: count、mixedCount: 4。
  「電源側電線（電源からの電線）との接続箇所はリングスリーブ、その他は差込形コネクタ」なら method: connector、mixed: source。
  それ以外の分け方なら mixed: free にして、接続点ごとに method を入れる。
- joints：接続点。id は j1, j2…。box はボックスの id。purpose に役割（例：接地側、非接地側、イの帰り線）。method は接続材（省くとボックスの施工条件で決める）。リングスリーブなら sleeve と mark も入れる。
- wires：電線 1 本ずつ（渡り線も 1 本ずつ）。from と to は「器具id.端子」（例：d3.W）か接続点の id（例：j2）。
  color は black / white / red / green / any（any＝色別を問わない）。size は 1.6 / 2.0 / 2.6。
- cables：単線図のケーブル（区間ごと）。a と b はボックスの id、器具の id、または "g:グループ名"。spec は VVF1.6-2C、VVF1.6-3C、EM-EEF2.0-2C、VVR1.6-2C、IV1.6×3(E19)（電線管に IV 線 3 本）、E1.6（接地線）など。count は同じ区間の本数（「×2」なら 2）。
- regions：施工省略の破線の枠（任意）。x, y は左上。

# 配置の目安（エディタで見やすくするため）
- 単線図と同じ並びにする。器具どうし、器具とボックスは 120 以上離す。ボックスは半径 65 の円（四角は幅 110）として描かれる。接続点の位置はエディタが自動で並べる。
- ランプ類は、rotation 0 で端子が下を向く。ボックスより下にあるときは rotation 180 にする。
- スイッチ・パイロットランプ・埋込コンセントは左右に端子がある。埋込コンセントは左が W（250V は X）、右が L（250V は Y）。1 口の接地極付（earth が E、ports が 1）は、左に上から L・W（250V は Y・X）、右に E。接地端子付（ET・EET）と、2 口以上の接地付きは、左が W、右が L で、E は下。
- 同じスイッチボックス（取付枠）のスイッチ・パイロットランプ・コンセントは、同じ x で y を 40 ずつずらして縦に並べる。
- 露出形コンセントは、rotation 0 で端子が下を向く（左下が W、右下が L）。
- 電源、自動点滅器、タイムスイッチ、リモコンリレー（主回路側）、端子台は、rotation 0 で端子が右を向く（90 で下、180 で左、270 で上）。
- 問題が「端子台で代用」としている器具（遮断器、接地端子、タイムスイッチ、自動点滅器、リモコンリレー、電動機）は、その器具の部品に substitute: true を付ける。公式解答の複線図と同じく端子台の 1 区画として描かれ、図 2 の端子だけを持つ。1 つの端子台に並ぶ器具は、同じ x で縦に隙間なく並べる（例：R8 上期 No.4 は breaker（2P1E）と elcb（3P3E）、No.5 は breaker（2P1E）、elcb（2P2E）、ground、No.8 は remoteRelay 3 つ）。代用の遮断器の端子は負荷側の極の名前（2P1E：N、L／2P2E：L1、L2／3P3E：T、S、R）で、電源側は施工省略なので電源（source100 など）は置かない。代用のリモコンリレーの端子は a、b、代用の接地端子は E。実物が支給される器具（No.10 の配線用遮断器など）には付けない。
- 単線図の B（配線用遮断器）・BE（漏電遮断器）は breaker・elcb で表し、poles を選ぶ（100V は 2P1E、単相 200V は 2P2E、単相 3 線 100/200V（単線図の「3P」、住宅の主幹など）は 3P2E、三相 200V は 3P3E）。電源（source100 など）から遮断器の電源側（_in）へつなぎ、負荷側（_out）から回路へ配線する。（遮断器が実物で支給されるとき。端子台で代用するときは substitute を付ける。）遮断器は電源の右に置き、rotation 0 で電源側が左、負荷側が右になる。`;

export function systemPrompt(): string {
  return `あなたは第二種電気工事士の技能試験の講師で、単線図から複線図を描くことと、複線図の添削が得意です。答えはすべて日本語で書きます。
確信が持てないことは、推測だと分かるように書きます。

${RULES}

${FORMAT}

# 器具の種類（kind）と端子
${deviceCatalog()}`;
}

export function convertPrompt(conditions: string): string {
  return `添付した問題（単線図。施工条件や材料表があればそれも）から、複線図を作ってください。

- 単線図の器具、ボックス、ケーブルをすべて入れる。施工省略の器具にも電線をつなぐ。
- 電線は 1 本ずつ wires に入れる。渡り線も入れる。
- 施工条件があれば従う（接続方法、電線の色、白をつなぐ端子）。なければ一般的な施工条件（上のルール）を使う。
- 器具の配置は単線図と同じ並びにする。
- cables に、単線図のケーブルを区間ごとに入れる。
- notes に、描いた手順（図記号 → 白 → 黒 → 帰り線）と、帰り線の色をどう選んだかを短く書く。

${conditions.trim() ? `# 施工条件（受験生のメモ）\n${conditions.trim()}` : '# 施工条件（受験生のメモ）\nなし'}`;
}

export function retryPrompt(conditions: string, previous: AiDoc, errors: string[]): string {
  return `${convertPrompt(conditions)}

# 前回の出力の確認結果
前回の出力をプログラムで回路チェックしたところ、次のエラーが出ました。エラーを直した複線図を、全体をもう一度出力してください。

${errors.map((e) => `- ${e}`).join('\n')}

# 前回の出力
\`\`\`json
${JSON.stringify(previous)}
\`\`\``;
}

export function formatReport(report: CheckReport, ids: IdMap): string {
  const short = (id: string) => ids.toShort.get(id) ?? id;
  const issueLines = report.issues.map(
    (i) => `- [${i.level}] ${i.message}${i.targets.length ? `（${i.targets.map(short).join(', ')}）` : ''}`,
  );
  const lines = ['## チェックで見つかったこと', issueLines.length ? issueLines.join('\n') : '- なし'];
  if (report.rows.length > 0) {
    lines.push('', '## スイッチの組み合わせと点灯（シミュレーション）');
    const head = [...report.switches.map((s) => `${s.label}(${short(s.id)})`), ...report.columns.map((c) => `${c.label}(${short(c.key.split('#')[0])})`)];
    lines.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`);
    for (const r of report.rows.slice(0, 32)) {
      const cells = [...r.states, ...report.columns.map((c) => (r.short ? '短絡' : r.values[c.key] ? '点灯/通電' : '－'))];
      lines.push(`| ${cells.join(' | ')} |`);
    }
    if (report.rows.length > 32) lines.push(`（ほか ${report.rows.length - 32} 行）`);
  }
  return lines.join('\n');
}

export function reviewPrompt(conditions: string, doc: AiDoc, reportText: string, hasAttachments: boolean): string {
  return `受験生が描いた複線図を添削してください。

${hasAttachments ? '- 添付は問題（単線図など）です。複線図がそれと合っているかを比べてください。' : '- 問題の単線図は添付されていません。複線図だけから判断できる範囲で添削してください。'}
- 下の「回路チェックの結果」は、プログラムが全部のスイッチの組み合わせを試した結果です。点灯・短絡・極性・スリーブの判定は信頼してよく、同じ指摘を繰り返す必要はありません。
  ただし、それが問題の意図（単線図の記号、施工条件）に合っているかは、あなたが判断してください。
- とくに見るところ：単線図との対応（器具、ボックス、区間ごとのケーブルと心線数）、施工条件の色と白をつなぐ端子、接続点の数と接続材、渡り線、帰り線、余分な接続や足りない接続。
- 欠陥の判断基準の番号が当てはまれば criterion に入れる：2-1 配置の誤り、2-3 電線の種類の誤り、2-4 接続方法の誤り、3 誤接続・誤結線、4 電線の色別・器具の極性の誤り、6-1 リングスリーブの選び方・刻印の誤り。
- findings の targets には、下の JSON の id（d1、w3、j2、b1 など）を入れる。title と detail には id を書かず、「ボックス A の白の接続点」「スイッチ ロの帰り線」のように受験生に分かる言葉で書く。
- 誤りがなければ verdict は pass にして、良い点を info で 1〜2 件書く。誤りがあれば fail。判断できなければ unsure。

${conditions.trim() ? `# 施工条件（受験生のメモ）\n${conditions.trim()}` : '# 施工条件（受験生のメモ）\nなし'}

# 複線図（JSON）
\`\`\`json
${JSON.stringify(doc)}
\`\`\`

# 回路チェックの結果
${reportText}`;
}
