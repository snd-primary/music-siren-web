import { describe, expect, it } from 'vitest';
import { buildMachine } from '../mechanism/machine';
import { PRESETS } from '../presets';
import { CONDUIT, planConduits } from './conduit';
import { DIM, layoutMachine } from './layout';

describe('電線管の経路', () => {
  for (const spec of PRESETS) {
    const layout = layoutMachine(buildMachine(spec));
    const plan = planConduits(layout);
    const k = layout.centerLength / DIM.centerBase8;
    const half = layout.centerLength / 2;

    it(`${spec.name}：マグネットカバー 1 つに枝が 1 本ずつ入り、電動機とブレーキにも 1 本ずつ`, () => {
      const magnets = plan.routes.filter((r) => r.kind === 'magnet');
      expect(magnets).toHaveLength(layout.pairs.length);
      for (const pair of layout.pairs) {
        const r = magnets.find((m) => m.points[0]![0] === pair.x);
        expect(r, `対 ${pair.pairIndex}`).toBeDefined();
        // 幹線から出て、箱の裏の壁で終わる
        expect(r!.points[0]![2]).toBe(CONDUIT.trunkZ);
        expect(r!.points.at(-1)).toEqual([pair.x, DIM.baseHeight + CONDUIT.magnetEntry, DIM.magnetBox.zFar]);
      }
      expect(plan.routes.filter((r) => r.kind === 'motor')).toHaveLength(1);
      expect(plan.routes.filter((r) => r.kind === 'brake')).toHaveLength(1);
      expect(plan.routes.find((r) => r.kind === 'motor')!.points[0]![0]).toBe(DIM.center.motor * k);
      expect(plan.routes.find((r) => r.kind === 'brake')!.points.at(-1)![2]).toBe(DIM.brake.z / 2);
    });

    it(`${spec.name}：どの区間も軸に平行か垂直で、床より下へは feed しか行かない`, () => {
      for (const r of plan.routes) {
        for (let i = 0; i + 1 < r.points.length; i += 1) {
          const a = r.points[i]!;
          const b = r.points[i + 1]!;
          const moved = [0, 1, 2].filter((d) => a[d] !== b[d]);
          expect(moved, `${r.kind} の区間 ${i}`).toHaveLength(1);
        }
        const minY = Math.min(...r.points.map((p) => p[1]));
        if (r.kind === 'feed') expect(minY).toBe(0);
        else expect(minY).toBeGreaterThanOrEqual(r.radius);
      }
    });

    it(`${spec.name}：床を這う部分はベース（足を含む）の外を通る`, () => {
      // 足の座はベースの幅の半分 + 52 mm まで出ている（drivetrain.ts の addBase）
      for (const r of plan.routes) {
        for (let i = 0; i + 1 < r.points.length; i += 1) {
          const a = r.points[i]!;
          const b = r.points[i + 1]!;
          const low = Math.min(a[1], b[1]) < DIM.baseHeight;
          if (!low) continue;
          const x = a[0];
          const width = Math.abs(x) <= half ? DIM.centerBaseWidth : DIM.baseWidth;
          const zMin = Math.min(a[2], b[2]);
          expect(zMin - r.radius, `${r.kind} x=${x}`).toBeGreaterThan(width / 2 + 30);
        }
      }
    });

    it(`${spec.name}：幹線は対の端から端まで通り、プルボックスの所で切れる`, () => {
      const trunk = plan.routes.filter((r) => r.kind === 'trunk');
      const xs = layout.pairs.map((p) => p.x);
      expect(trunk[0]!.points[0]![0]).toBe(Math.min(...xs));
      expect(trunk[1]!.points[1]![0]).toBe(Math.max(...xs));
      expect(trunk[0]!.points[1]![0]).toBe(plan.pullBox[0] - CONDUIT.pullBox.sx / 2);
      expect(trunk[1]!.points[0]![0]).toBe(plan.pullBox[0] + CONDUIT.pullBox.sx / 2);
      // プルボックスは中央ベースの裏で、枝とぶつからない
      expect(Math.abs(plan.pullBox[0])).toBeLessThan(half);
      for (const t of plan.tees) expect(Math.abs(t - plan.pullBox[0])).toBeGreaterThan(CONDUIT.pullBox.sx / 2 + 20);
      for (const s of plan.saddles) expect(Math.abs(s - plan.pullBox[0])).toBeGreaterThan(CONDUIT.pullBox.sx / 2);
    });
  }
});
