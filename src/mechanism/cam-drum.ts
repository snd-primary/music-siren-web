// 音曲カム装置のカムドラム。純粋関数。
//
// 確定していること（説明書・第3図）：カムドラムはワーレン・モーター（同期モーター）で回り、1 回転で 1 曲。
// 音曲カムはサイレン 1 台に 1 枚で、ブラッシがカムの山に乗っている間、そのサイレンのマグネットに通電する。
// 端にオートストッパー用のカムとブラッシがあり、1 回転したところで運転を止める。
// 仮定（docs/adr/0021-cam-device-3d.md）：1 回転の中身は「起動待ち → 曲 → 止まるまでの間」で、起動待ちは
// カムの山が無い部分にあたる。カムの並びは、オートストッパー用の隣から低い音の順。
//
// ここでは、曲を当てはめた通電区間（cam.ts の CamProgram）と自動運転の時間（autoplay.ts の AutoParams）から、
// カムの山の位置（回転の割合 0〜1）と、今のドラムの回転位置を導く。3D はこれを読む。

import type { AutoParams, AutoState } from './autoplay';
import { degreeRatio } from './degree';
import type { CamProgram } from './cam';
import type { Machine } from './machine';
import { ratioToNumber } from './ratio';

export interface CamDisc {
  readonly sirenIndex: number;
  /** カムの山。[始まり, 終わり] を回転の割合（0〜1）で。昇順で重ならない。 */
  readonly lobes: readonly (readonly [number, number])[];
}

export interface CamDrum {
  /** 1 回転の時間 [s]。 */
  readonly periodSec: number;
  /** 音曲カム。オートストッパー用のカムの隣から、低い音の順。 */
  readonly discs: readonly CamDisc[];
  /** オートストッパー用のカムの切欠きの位置（回転の割合）。ここでブラッシが落ちて止まる。 */
  readonly stopAt: number;
}

/** 曲の通電区間を、カムドラム 1 回転の上の山に直す。曲に出てこないサイレンのカムは山が無い。 */
export function camDrum(program: CamProgram, machine: Machine, auto: AutoParams): CamDrum {
  const periodSec = auto.leadInSec + program.durationSec + auto.tailSec;
  const order = [...machine.sirens].sort((a, b) => ratioToNumber(degreeRatio(a.degree)) - ratioToNumber(degreeRatio(b.degree)));
  const discs = order.map((siren) => {
    const track = program.tracks.find((t) => t.sirenIndex === siren.index);
    const lobes = (track?.segments ?? []).map(([on, off]) => [(auto.leadInSec + on) / periodSec, (auto.leadInSec + off) / periodSec] as const);
    return { sirenIndex: siren.index, lobes };
  });
  return { periodSec, discs, stopAt: (auto.leadInSec + program.durationSec + auto.tailSec) / periodSec };
}

/**
 * 今のドラムの回転位置（0〜1）。AUT の起動待ちと演奏の間だけ回り、止まっているときは始めの位置（0）。
 * HAND ではカムは回らない。
 */
export function camDrumTurns(state: AutoState, drum: CamDrum, auto: AutoParams): number {
  const t = state.phase === 'starting' ? state.t : state.phase === 'playing' ? auto.leadInSec + state.t : 0;
  return Math.min(1, Math.max(0, t / drum.periodSec));
}

/** ドラムがこの回転位置にあるとき、ブラッシが山に乗っているカム（discs と同じ順）。 */
export function camContactsAt(drum: CamDrum, turns: number): boolean[] {
  return drum.discs.map((d) => d.lobes.some(([a, b]) => turns >= a && turns < b));
}
