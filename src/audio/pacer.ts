// 機構の時間を進める係（docs/adr/0040-keep-playing-in-background.md）。
// ふだんは画面の描画（requestAnimationFrame）ごとに進める。タブが隠れると描画は止まるので、
// そのあいだは音の処理（AudioWorklet）から届く合図で進める。DOM には依存しない。

/** 1 回で進める時間の上限 [s]。描画も合図も来なかった長い空白は、飛ばさずに止まっていたことにする。 */
const MAX_STEP_SEC = 0.5;
/** 描画がこれだけ途切れたら、隠れていなくても合図で進める [ms]。 */
const STALL_MS = 100;

export class Pacer {
  private last: number;
  private lastFrame: number;

  constructor(
    private readonly step: (dt: number) => void,
    private readonly isHidden: () => boolean,
    now: number,
  ) {
    this.last = this.lastFrame = now;
  }

  /** 描画のたびに呼ぶ。進めた時間 [s] を返す。 */
  frame(now: number): number {
    this.lastFrame = Math.max(this.lastFrame, now);
    return this.advance(now);
  }

  /** 音の処理からの合図のたびに呼ぶ。描画が動いているあいだは何もしない。 */
  audioTick(now: number): void {
    if (this.isHidden() || now - this.lastFrame > STALL_MS) this.advance(now);
  }

  private advance(now: number): number {
    const dt = Math.min(MAX_STEP_SEC, Math.max(0, (now - this.last) / 1000));
    // 描画の時刻は合図の時刻より少し前のことがある。時計は戻さない
    this.last = Math.max(this.last, now);
    this.step(dt);
    return dt;
  }
}
