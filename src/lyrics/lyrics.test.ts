import { describe, expect, it } from 'vitest';
import { SONGS, songLengthBeats } from '../songs';
import { LYRICS, layoutLine, lineAt, splitMoras, unitProgress } from './lyrics';

describe('歌詞の割り付け', () => {
  it('拗音は前の字と合わせて 1 モーラ、促音と撥音は 1 モーラ', () => {
    expect(splitMoras('きょうはゆっくりねん')).toEqual(['きょ', 'う', 'は', 'ゆ', 'っ', 'く', 'り', 'ね', 'ん']);
  });

  it('モーラ数と長さの数が違えば投げる', () => {
    expect(() => layoutLine({ start: 0, text: '山:やま', rhythm: '1' })).toThrow(RangeError);
    expect(() => layoutLine({ start: 0, text: '山:やま', rhythm: '1 1 1' })).toThrow(RangeError);
  });

  for (const lyrics of LYRICS) {
    const song = SONGS.find((s) => s.id === lyrics.songId);
    it(`${lyrics.songId}：曲があり、行は順に並び、曲の長さに収まる`, () => {
      expect(song).toBeDefined();
      const lines = lyrics.lines.map(layoutLine);
      lines.forEach((l, i) => expect(l.end).toBeLessThanOrEqual(lines[i + 1]?.start ?? songLengthBeats(song!)));
    });
    it(`${lyrics.songId}：どのモーラも、曲のどれかの音と同時に始まる`, () => {
      const onsets = song!.events.map((e) => e.start);
      for (const src of lyrics.lines.filter((l) => l.rhythm !== undefined)) {
        for (const unit of layoutLine(src).units) {
          for (const [from] of unit.moras) expect(onsets.some((o) => Math.abs(o - from) < 1e-9), `${src.text} ${from} 拍`).toBe(true);
        }
      }
    });
  }

  it('歌われた割合と、見せる行', () => {
    const line = layoutLine({ start: 4, text: '山:やま', rhythm: '1 1' });
    expect(unitProgress(line.units[0]!, 4)).toBe(0);
    expect(unitProgress(line.units[0]!, 5)).toBeCloseTo(0.5);
    expect(unitProgress(line.units[0]!, 9)).toBe(1);
    expect(lineAt([line], 0)).toBe(-1);
    expect(lineAt([line], 3.5)).toBe(0);
  });
});
