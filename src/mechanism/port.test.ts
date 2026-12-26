import { describe, expect, it } from 'vitest';
import { DEFAULT_SYNTH } from '../audio/synth';
import { DIM } from '../scene/layout';
import { coverRotation, portPitch } from './linkage';
import { ACOUSTIC_WINDOW_WIDTH, COVER_TRAVEL, WINDOW_WIDTH, windowOverlap } from './port';
import { DEFAULT_COVER_PARAMS } from './simulation';

describe('窓の寸法', () => {
  it('音も 3D も、窓の幅を機構モデルから読む', () => {
    expect(DEFAULT_SYNTH.windowWidth).toBe(ACOUSTIC_WINDOW_WIDTH);
    expect(DIM.windowWidthRatio).toBe(WINDOW_WIDTH);
  });

  it('閉じると窓は重ならず、θ = 1 で全幅が重なる', () => {
    expect(windowOverlap(0)).toBe(0);
    expect(windowOverlap(1)).toBe(WINDOW_WIDTH);
    // 閉じたとき、板が窓孔の両側にかぶさる余裕がある
    expect(COVER_TRAVEL).toBeGreaterThan(WINDOW_WIDTH);
  });

  it('停止位置で見えている窓の幅は、伊賀の映像（約 0.32）に近い', () => {
    expect(Math.abs(windowOverlap(DEFAULT_COVER_PARAMS.restAngle) - 0.32)).toBeLessThan(0.03);
  });

  it('3D の開閉カバーの回転は COVER_TRAVEL と同じ', () => {
    for (const ports of [8, 9, 10, 12, 15]) {
      expect(coverRotation(ports, 1)).toBeCloseTo(COVER_TRAVEL * portPitch(ports), 12);
    }
  });
});
