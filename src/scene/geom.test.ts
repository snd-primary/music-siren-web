import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Builder, boxAt, cylX, xf } from './geom';

function attributes(group: THREE.Group): { part: THREE.BufferAttribute; half: THREE.BufferAttribute; rise: THREE.BufferAttribute; pos: THREE.BufferAttribute } {
  const g = (group.children[0] as THREE.Mesh).geometry;
  return {
    part: g.getAttribute('aPart') as THREE.BufferAttribute,
    half: g.getAttribute('aHalf') as THREE.BufferAttribute,
    rise: g.getAttribute('aRise') as THREE.BufferAttribute,
    pos: g.getAttribute('position') as THREE.BufferAttribute,
  };
}

describe('錆・汚れ用の頂点属性', () => {
  const mat = new THREE.MeshStandardMaterial();

  it('箱：外接直方体の中での位置（−1〜1）、半分の大きさ、下端からの高さ', () => {
    const { part, half, rise, pos } = attributes(new Builder().add(mat, boxAt(100, 300, 50, 90, -10, 10)).build());
    expect(part.count).toBe(pos.count);
    for (let i = 0; i < pos.count; i += 1) {
      expect(part.getX(i)).toBeCloseTo((pos.getX(i) - 200) / 100, 5);
      expect(part.getY(i)).toBeCloseTo((pos.getY(i) - 70) / 20, 5);
      expect(part.getZ(i)).toBeCloseTo(pos.getZ(i) / 10, 5);
      expect([half.getX(i), half.getY(i), half.getZ(i)]).toEqual([100, 20, 10]);
      expect(rise.getX(i)).toBeCloseTo(pos.getY(i) - 50, 4);
    }
  });

  it('置く向きを変えても、縁は部品の形で決まり、高さは置いたあとで決まる', () => {
    // x 方向の棒を、z 軸まわりに 90° 回して立てる
    const { part, half, rise, pos } = attributes(new Builder().add(mat, cylX(10, 0, 200), xf(0, 30, 0, 0, 0, Math.PI / 2)).build());
    let maxRise = 0;
    for (let i = 0; i < pos.count; i += 1) {
      expect(half.getX(i)).toBeCloseTo(100, 4); // 置く前の長手は x
      expect(Math.abs(part.getX(i))).toBeLessThanOrEqual(1 + 1e-5);
      expect(rise.getX(i)).toBeCloseTo(pos.getY(i) - 30, 3); // 置いたあとは y が長手
      maxRise = Math.max(maxRise, rise.getX(i));
    }
    expect(maxRise).toBeCloseTo(200, 3);
  });

  it('部品をまとめても属性が残り、部品ごとに別々の値になる', () => {
    const { half, pos } = attributes(new Builder().add(mat, boxAt(0, 10, 0, 10, 0, 10)).add(mat, boxAt(0, 60, 0, 10, 0, 10)).build());
    const xs = new Set<number>();
    for (let i = 0; i < pos.count; i += 1) xs.add(half.getX(i));
    expect([...xs].sort((a, b) => a - b)).toEqual([5, 30]);
  });
});
