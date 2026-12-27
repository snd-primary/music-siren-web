// 歌詞のデータと、拍への割り付け。純粋関数。
//
// 載せてよいのは、日本で保護期間が切れたものだけ（保護期間は死後 70 年。ただし 2018-12-30 の延長の前に
// 切れていた 1967 年以前に没した作者のものは、復活しない）。
//   ふるさと  高野辰之（1947 年没）
//   家路      野上彰（1967 年没）。「遠き山に日は落ちて」の堀内敬三は 1983 年没なので使えない。
//   子守唄    ドイツ語の原詩（1 番は民謡詩集『少年の魔法の角笛』、2 番は G. シェーラー、1909 年没）。
//             日本語は、このサイトのための直訳。
//
// 行は「表記:よみ」を空白で区切って書く。よみを省くと表記がそのままよみになる。rhythm は 1 モーラ（かな 1 字。
// 「ゃゅょ」は前の字と合わせて 1）ごとの長さ [拍]。曲データの音の始まりと合うことをテストで確かめる。

export interface LyricLineSource {
  /** 行の始まり [拍]。 */
  readonly start: number;
  readonly text: string;
  /** モーラごとの長さ [拍]。省くと、行の中を語で等分する（言葉の割り付けがまだの曲）。 */
  readonly rhythm?: string;
  /** rhythm を省いたときの行の長さ [拍]。 */
  readonly beats?: number;
  /** 訳。 */
  readonly gloss?: string;
}

export interface SongLyrics {
  readonly songId: string;
  readonly credit: string;
  readonly lang: 'ja' | 'de';
  readonly lines: readonly LyricLineSource[];
}

export interface LyricUnit {
  readonly text: string;
  /** モーラごとの始まりと終わり [拍]。 */
  readonly moras: readonly (readonly [number, number])[];
}

export interface LyricLine {
  readonly start: number;
  readonly end: number;
  readonly units: readonly LyricUnit[];
  readonly gloss: string;
}

/** よみをモーラに分ける。 */
export function splitMoras(yomi: string): string[] {
  return yomi.match(/.[ゃゅょぁぃぅぇぉ]?/gu) ?? [];
}

export function layoutLine(src: LyricLineSource): LyricLine {
  const words = src.text.split(/\s+/).filter((w) => w.length > 0);
  const gloss = src.gloss ?? '';
  if (src.rhythm === undefined) {
    const beats = src.beats ?? 0;
    const step = beats / words.length;
    const units = words.map((w, i): LyricUnit => ({
      text: i + 1 < words.length ? `${w} ` : w,
      moras: [[src.start + i * step, src.start + (i + 1) * step]],
    }));
    return { start: src.start, end: src.start + beats, units, gloss };
  }
  const lengths = src.rhythm.split(/[\s|]+/).filter((s) => s.length > 0).map(Number);
  let t = src.start;
  let n = 0;
  const units = words.map((w): LyricUnit => {
    const [text = '', yomi = text] = w.split(':');
    const moras = splitMoras(yomi).map((): readonly [number, number] => {
      const from = t;
      t += lengths[n] ?? Number.NaN;
      n += 1;
      return [from, t];
    });
    return { text, moras };
  });
  if (n !== lengths.length || Number.isNaN(t)) throw new RangeError(`歌詞のモーラ数 ${n} と長さの数 ${lengths.length} が違う: ${src.text}`);
  return { start: src.start, end: t, units, gloss };
}

/** 語がどこまで歌われたか（0〜1）。 */
export function unitProgress(unit: LyricUnit, beat: number): number {
  let p = 0;
  for (const [a, b] of unit.moras) p += Math.min(1, Math.max(0, (beat - a) / Math.min(0.6, b - a)));
  return p / unit.moras.length;
}

/** その拍に見せる行の番号。次の行の lead 拍前に切り替える。始まる前は -1。 */
export function lineAt(lines: readonly LyricLine[], beat: number, lead = 0.6): number {
  let at = -1;
  for (let i = 0; i < lines.length; i += 1) if (beat >= (lines[i] as LyricLine).start - lead) at = i;
  return at;
}

const IEJI_A1 = '1.5 .5 2 | 1.5 .5 2 | 1.5 .5 1.5 .5 | 4';
const IEJI_A2 = '1.5 .5 2 | 1.5 .5 2 | 1 1 1.5 .5 | 4';
const IEJI_B = '1.5 .5 2 | 1 1 2 | 1 1 1 1 | 4';
const FURUSATO_PHRASE = '1 1 1 | 1.5 .5 1 | 1 1 1 | 2';

const IEJI_OPENING: readonly LyricLineSource[] = [
  { start: 0, text: '響:ひび き わ た る 鐘:かね の 音:ね に', rhythm: IEJI_A1 },
  { start: 16, text: '小屋:こや に 帰:かえ る 羊:ひつじ た ち', rhythm: IEJI_A2 },
];

export const LYRICS: readonly SongLyrics[] = [
  {
    // 伊賀機の形は 8 小節なので、1 番の初めの 2 行だけになる（ADR 0029）。
    songId: 'ieji-iga',
    credit: '作詞 野上彰',
    lang: 'ja',
    lines: IEJI_OPENING,
  },
  {
    songId: 'ieji',
    credit: '作詞 野上彰',
    lang: 'ja',
    // 1 番。最後の句の繰り返し「過ぎし日よ」は、曲データに結びの音が無い（ADR 0026）ので載せない。
    lines: [
      ...IEJI_OPENING,
      { start: 32, text: '夕日:ゆうひ 落:お ち た ふ る さ と の', rhythm: IEJI_B },
      { start: 48, text: '道:みち に 立:た て ば な つ か し く', rhythm: IEJI_B },
      { start: 64, text: 'ひ と つ ひ と つ 思:おも い 出:で の', rhythm: IEJI_A1 },
      { start: 80, text: '草:くさ よ 花:はな よ 過:す ぎ し 日:ひ よ', rhythm: IEJI_A2 },
    ],
  },
  {
    songId: 'furusato',
    credit: '作詞 高野辰之',
    lang: 'ja',
    lines: [
      { start: 0, text: '兎:うさぎ 追:お い し か の 山:やま', rhythm: FURUSATO_PHRASE },
      { start: 12, text: '小鮒:こぶな 釣:つ り し か の 川:かわ', rhythm: FURUSATO_PHRASE },
      { start: 24, text: '夢:ゆめ は 今:いま も め ぐ り て', rhythm: '1 1 1 | 1 1 1 | 1 1.5 .5 | 2' },
      { start: 36, text: '忘:わす れ が た き 故郷:ふるさと', rhythm: FURUSATO_PHRASE },
    ],
  },
  {
    songId: 'brahms-lullaby',
    credit: '詩 ドイツ民謡詩集『少年の魔法の角笛』より',
    lang: 'de',
    lines: [
      { start: 1, beats: 7, text: 'Guten Abend, gut’ Nacht,', gloss: 'こんばんは、おやすみ' },
      { start: 9, beats: 7, text: 'Mit Rosen bedacht,', gloss: 'ばらの花におおわれて' },
      { start: 17, beats: 7, text: 'Mit Näglein besteckt', gloss: 'なでしこの花にかざられて' },
      { start: 25, beats: 8, text: 'Schlupf’ unter die Deck’.', gloss: 'ふとんの中へおはいり' },
      { start: 35, beats: 12, text: 'Morgen früh, wenn Gott will,', gloss: 'あしたの朝、神さまの思し召しなら' },
      { start: 48, beats: 13, text: 'Wirst du wieder geweckt.', gloss: 'また目をさますでしょう' },
    ],
  },
];
