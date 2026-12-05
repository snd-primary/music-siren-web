import { describe, expect, it } from 'vitest';
import { AUTO_IDLE, DEFAULT_AUTO_PARAMS, startAuto, stepAutoplay, type AutoState } from './autoplay';
import { camKeysAt, compileSong } from './cam';
import { camContactsAt, camDrum, camDrumTurns } from './cam-drum';
import { degreeRatio } from './degree';
import { buildMachine } from './machine';
import { ratioToNumber } from './ratio';
import { PRESETS } from '../presets';
import { IEJI } from '../songs/ieji';

const iga = buildMachine(PRESETS[0]!);
const program = compileSong(IEJI, iga);
const auto = DEFAULT_AUTO_PARAMS;
const drum = camDrum(program, iga, auto);

describe('カムドラム', () => {
  it('1 回転 = 起動待ち + 曲 + 止まるまでの間', () => {
    expect(drum.periodSec).toBeCloseTo(auto.leadInSec + program.durationSec + auto.tailSec, 12);
    expect(drum.stopAt).toBe(1);
  });

  it('音曲カムはサイレン 1 台に 1 枚で、低い音の順に並ぶ', () => {
    expect(drum.discs).toHaveLength(iga.sirens.length);
    const pitches = drum.discs.map((d) => ratioToNumber(degreeRatio(iga.sirens[d.sirenIndex]!.degree)));
    expect(pitches).toEqual([...pitches].sort((a, b) => a - b));
    expect(new Set(drum.discs.map((d) => d.sirenIndex)).size).toBe(iga.sirens.length);
  });

  it('起動待ちの間は山が無く、山はどれも 0〜1 の中で昇順', () => {
    const lead = auto.leadInSec / drum.periodSec;
    for (const d of drum.discs) {
      let prev = lead;
      for (const [a, b] of d.lobes) {
        expect(a).toBeGreaterThanOrEqual(prev);
        expect(b).toBeGreaterThan(a);
        expect(b).toBeLessThanOrEqual(1);
        prev = b;
      }
    }
    expect(camContactsAt(drum, lead / 2).some(Boolean)).toBe(false);
  });

  it('止まっているときは始めの位置、起動待ちと演奏の間だけ回る', () => {
    expect(camDrumTurns(AUTO_IDLE, drum, auto)).toBe(0);
    expect(camDrumTurns({ phase: 'stopping', t: 3 }, drum, auto)).toBe(0);
    expect(camDrumTurns({ phase: 'starting', t: auto.leadInSec / 2 }, drum, auto)).toBeCloseTo(auto.leadInSec / 2 / drum.periodSec, 12);
    expect(camDrumTurns({ phase: 'playing', t: 0 }, drum, auto)).toBeCloseTo(auto.leadInSec / drum.periodSec, 12);
    expect(camDrumTurns({ phase: 'playing', t: program.durationSec + auto.tailSec }, drum, auto)).toBeCloseTo(1, 12);
  });

  it('自動運転を通して、ブラッシが山に乗っているカムと、通電しているサイレンが一致する', () => {
    let state: AutoState = startAuto();
    let checked = 0;
    let sounded = 0;
    for (let i = 0; i < 100000 && state.phase !== 'stopping'; i += 1) {
      const step = stepAutoplay(state, program, iga.sirens.length, auto, 0.01, false);
      state = step.state;
      if (state.phase === 'stopping') break;
      const contacts = camContactsAt(drum, camDrumTurns(state, drum, auto));
      const keys = state.phase === 'playing' ? camKeysAt(program, iga.sirens.length, state.t) : iga.sirens.map(() => false);
      // 山の境目ちょうどは、割り算の丸めで 1 刻みずれることがあるので、境目の近くは飛ばす
      const t = state.phase === 'playing' ? state.t : -1;
      const nearEdge = program.tracks.some((tr) => tr.segments.some(([on, off]) => Math.abs(t - on) < 1e-6 || Math.abs(t - off) < 1e-6));
      if (nearEdge) continue;
      drum.discs.forEach((d, k) => expect(contacts[k], `t=${t} siren=${d.sirenIndex}`).toBe(keys[d.sirenIndex]));
      checked += 1;
      if (keys.some(Boolean)) sounded += 1;
    }
    expect(checked).toBeGreaterThan(1000);
    expect(sounded).toBeGreaterThan(500);
  });
});
