import { describe, expect, it } from 'vitest';
import { Pacer } from './pacer';

function setup() {
  const s = { hidden: false, total: 0, steps: 0 };
  const pacer = new Pacer((dt) => { s.total += dt; s.steps += 1; }, () => s.hidden, 0);
  return { s, pacer };
}

describe('機構の時間の進み方', () => {
  it('描画が動いているあいだは、音の合図では進めない', () => {
    const { s, pacer } = setup();
    for (let t = 16; t <= 1600; t += 16) {
      pacer.frame(t);
      pacer.audioTick(t + 5);
    }
    expect(s.steps).toBe(100);
    expect(s.total).toBeCloseTo(1.6, 9);
  });

  it('隠れて描画が止まっても、実時間どおりに進み、戻っても飛ばない', () => {
    const { s, pacer } = setup();
    pacer.frame(1000 / 60);
    s.hidden = true;
    for (let t = 20; t <= 30000; t += 10) pacer.audioTick(t);
    expect(s.total).toBeCloseTo(30, 6);
    s.hidden = false;
    // 戻った最初の描画の時刻が、最後の合図より少し前でも、二重に進めない
    pacer.frame(29996);
    pacer.frame(30012);
    expect(s.total).toBeCloseTo(30.012, 6);
  });

  it('隠れたことにならなくても、描画が途切れたら合図で進める', () => {
    const { s, pacer } = setup();
    for (let t = 10; t <= 5000; t += 10) pacer.audioTick(t);
    expect(s.total).toBeCloseTo(5, 6);
  });

  it('音も描画も止まっていた空白は、飛ばさない', () => {
    const { s, pacer } = setup();
    pacer.frame(60000);
    expect(s.total).toBe(0.5);
  });
});
