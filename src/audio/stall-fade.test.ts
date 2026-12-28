import { describe, expect, it } from 'vitest';
import { STALL_FADE_SEC, STALL_WAIT_SEC, StallFade } from './stall-fade';

const SR = 48000;
/** 1 を入れ続けたときの出力（= 掛かった利得）。every 秒ごとに更新が届く。 */
function gains(fade: StallFade, sec: number, every = Infinity): Float32Array {
  const out = new Float32Array(Math.round((sec * SR) / 128) * 128).fill(1);
  let next = every;
  for (let i = 0; i < out.length; i += 128) {
    if (i / SR >= next) {
      fade.updated();
      next += every;
    }
    fade.process(out.subarray(i, i + 128));
  }
  return out;
}

describe('更新が途切れたときのフェード', () => {
  it('更新が届いているあいだは、何も変えない', () => {
    expect(gains(new StallFade(SR), 5, 0.5).every((v) => v === 1)).toBe(true);
  });

  it('途切れると段差なく消え、届くと段差なく戻る', () => {
    const fade = new StallFade(SR);
    fade.updated();
    const off = gains(fade, 3);
    expect(off[Math.floor((STALL_WAIT_SEC - 0.01) * SR)]).toBe(1);
    expect(off[Math.ceil((STALL_WAIT_SEC + STALL_FADE_SEC + 0.01) * SR)]).toBe(0);
    fade.updated();
    const on = gains(fade, 0.5, 0.02);
    expect(on.at(-1)).toBe(1);
    const all = [...off, ...on];
    expect(all.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - all[i - 1]!)) : 0), 0)).toBeLessThan(0.001);
  });
});
