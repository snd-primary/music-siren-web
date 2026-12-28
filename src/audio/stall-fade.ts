// 機構の状態が届かなくなったときに、音をなめらかに消す（docs/adr/0040-keep-playing-in-background.md）。
// ページごと止められると、合成だけが最後の状態で鳴り続けるため。届き始めたら、なめらかに戻す。

/** 更新がこれだけ途切れたら消し始める [s]。読み込みや重い描画での一時的な詰まりより長くする。 */
export const STALL_WAIT_SEC = 1;
export const STALL_FADE_SEC = 0.5;
const RETURN_SEC = 0.1;

export class StallFade {
  private silentFor = 0;
  /** 0〜1 を時間に比例して動かし、掛けるときに端をなめらかにする。 */
  private level = 1;

  constructor(private readonly sampleRate: number) {}

  /** 機構の状態が届いたら呼ぶ。 */
  updated(): void {
    this.silentFor = 0;
  }

  process(left: Float32Array, right?: Float32Array): void {
    const stalled = this.silentFor >= STALL_WAIT_SEC;
    this.silentFor += left.length / this.sampleRate;
    if (!stalled && this.level === 1) return;
    const d = stalled ? -1 / (STALL_FADE_SEC * this.sampleRate) : 1 / (RETURN_SEC * this.sampleRate);
    for (let i = 0; i < left.length; i += 1) {
      this.level = Math.min(1, Math.max(0, this.level + d));
      const g = this.level * this.level * (3 - 2 * this.level);
      left[i]! *= g;
      if (right) right[i]! *= g;
    }
  }
}
