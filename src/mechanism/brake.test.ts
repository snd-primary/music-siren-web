import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAKE_GEOMETRY, DEFAULT_BRAKE_PARAMS, brakeLinkLength, brakePose, brakeReleaseAngle, stepBrakeShoe } from './brake';
import { buildMachine } from './machine';
import { DEFAULT_MACHINE_PARAMS, initialMachineState, snapToSteady, stepMachine, type MachineInput } from './simulation';
import { IGA_8 } from '../presets/iga-8';

const g = DEFAULT_BRAKE_GEOMETRY;

describe('電磁ブレーキのシュー', () => {
  it('通電するとゆるみ、電源断で当たる（一定の速さ、0〜1 で止まる）', () => {
    const p = DEFAULT_BRAKE_PARAMS;
    expect(stepBrakeShoe(1, true, p, p.releaseSec / 2)).toBeCloseTo(0.5, 12);
    expect(stepBrakeShoe(1, true, p, p.releaseSec * 2)).toBe(0);
    expect(stepBrakeShoe(0, false, p, p.applySec / 4)).toBeCloseTo(0.25, 12);
    expect(stepBrakeShoe(0.9, false, p, 1)).toBe(1);
    expect(stepBrakeShoe(1, false, p, 0.01)).toBe(1);
    expect(stepBrakeShoe(0, true, p, 0.01)).toBe(0);
  });

  it('当たっているときは腕がまっすぐで、隙間が無い', () => {
    const pose = brakePose(g, 1);
    expect(pose.armAngle).toBe(0);
    expect(pose.shoeGap).toBe(0);
    expect(pose.rodSpread).toBe(0);
    expect(pose.springLength).toBe(g.springLength);
    expect(pose.linkPin).toEqual({ y: g.linkPinHeight, z: 0 });
    expect(pose.armatureY).toBeCloseTo(g.linkPinHeight + g.linkRise, 9);
  });

  it('ゆるめきると、シューの隙間が shoeClearance になり、アマチュアが鉄心に着く', () => {
    const pose = brakePose(g, 0);
    expect(pose.armAngle).toBe(brakeReleaseAngle(g));
    expect(pose.shoeGap).toBeCloseTo(g.shoeClearance, 3);
    expect(pose.armatureGap).toBeCloseTo(g.seatGap, 12);
    // てこの比だけ、上端は大きく動く
    expect(pose.rodSpread).toBeCloseTo((g.shoeClearance * g.rodHeight) / g.shoeHeight, 3);
    expect(pose.springLength).toBeCloseTo(g.springLength - 2 * pose.rodSpread, 12);
  });

  it('ゆるむほど、アマチュアは下がり（隙間が狭まり）、スプリングは縮む。リンクの長さは変わらない', () => {
    let prev = brakePose(g, 1);
    for (const e of [0.75, 0.5, 0.25, 0]) {
      const pose = brakePose(g, e);
      expect(pose.armatureGap).toBeLessThan(prev.armatureGap);
      expect(pose.armatureY).toBeLessThan(prev.armatureY);
      expect(pose.springLength).toBeLessThan(prev.springLength);
      expect(pose.shoeGap).toBeGreaterThan(prev.shoeGap);
      // リンクの両端の距離
      const dz = g.linkReach + pose.linkPin.z;
      expect(Math.hypot(dz, pose.armatureY - pose.linkPin.y)).toBeCloseTo(brakeLinkLength(g), 9);
      expect(Math.sin(pose.linkAngle) * brakeLinkLength(g)).toBeCloseTo(dz, 9);
      prev = pose;
    }
    // アマチュアの行程は数 mm（小さな電磁石で引ける範囲）
    const stroke = brakePose(g, 1).armatureGap - brakePose(g, 0).armatureGap;
    expect(stroke).toBeGreaterThan(2);
    expect(stroke).toBeLessThan(8);
  });
});

describe('機械の状態の中のブレーキ', () => {
  const machine = buildMachine(IGA_8);
  const params = DEFAULT_MACHINE_PARAMS;
  const keys = machine.sirens.map(() => false);
  const run = (state: ReturnType<typeof initialMachineState>, input: MachineInput, sec: number) => {
    let s = state;
    for (let t = 0; t < sec; t += 0.002) s = stepMachine(machine, s, input, params, 0.002);
    return s;
  };

  it('止まっている間は当たっていて、START でゆるみ、STOP でまた当たる', () => {
    let s = initialMachineState(machine, params);
    expect(s.brakeShoe).toBe(1);
    s = run(s, { power: true, brake: false, keys }, 0.04);
    expect(s.brakeShoe).toBeGreaterThan(0);
    expect(s.brakeShoe).toBeLessThan(1);
    s = run(s, { power: true, brake: false, keys }, 0.2);
    expect(s.brakeShoe).toBe(0);
    s = run(s, { power: false, brake: true, keys }, 0.3);
    expect(s.brakeShoe).toBe(1);
  });

  it('ブレーキの動きは回転数を変えない（トルクは今までどおり MachineInput.brake で決まる）', () => {
    const input: MachineInput = { power: false, brake: true, keys };
    const a = run(snapToSteady(initialMachineState(machine, params), params), input, 1);
    const b = run({ ...snapToSteady(initialMachineState(machine, params), params), brakeShoe: 0 }, input, 1);
    expect(a.drive.rps).toBe(b.drive.rps);
  });
});
