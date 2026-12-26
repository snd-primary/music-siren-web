import { describe, expect, it } from 'vitest';
import { RIVER_HALF_WIDTH, TOWN, groundHeight, planTown, riverZ } from './plan';

describe('街並みの配置', () => {
  const plan = planTown();
  it('同じ種なら同じ街になる', () => {
    expect(planTown().houses).toEqual(plan.houses);
    expect(plan.houses.length).toBeGreaterThan(700);
  });
  it('家は、川・城の丘・サイレンのある建物に重ならない', () => {
    for (const h of plan.houses) {
      expect(Math.abs(h.z - riverZ(h.x))).toBeGreaterThan(RIVER_HALF_WIDTH + h.d / 2 - 2);
      expect(Math.hypot(h.x - TOWN.castle.x, h.z - TOWN.castle.z)).toBeGreaterThan(TOWN.castle.r);
      expect(Math.abs(h.x) > TOWN.hallX / 2 + h.w / 2 || Math.abs(h.z) > TOWN.hallZ / 2 + h.d / 2).toBe(true);
    }
  });
  it('家の建つ所は平らで、大通りは空いている', () => {
    for (const h of plan.houses) {
      expect(groundHeight(h.x, h.z)).toBe(0);
      expect(Math.abs(h.x) - Math.max(h.w, h.d) / 2).toBeGreaterThan(1.5);
    }
  });
});
