// 入口。公開用のページ（stage/）と、検証用のページ（#playground）を振り分ける。
// 2 つは DOM も音も別に持つので、行き来するときは読み込み直す。

/**
 * 公開用のページをデプロイ先でも見せるか。準備中は false で、デプロイ先ではどの URL も #playground へ送る（ADR 0027）。
 * 公開するときに true にする。開発時（pnpm dev）は、false でも root で公開用のページを開ける。
 */
const STAGE_IS_PUBLIC = false;
const STAGE_IS_OPEN = STAGE_IS_PUBLIC || import.meta.env.DEV;

type Page = 'stage' | 'playground';

function route(): Page {
  if (location.hash === '#playground') return 'playground';
  if (STAGE_IS_OPEN) return 'stage';
  history.replaceState(null, '', '#playground');
  return 'playground';
}

const loaded = route();
window.addEventListener('hashchange', () => {
  if (route() !== loaded) location.reload();
});

// 準備中のビルドには、公開用のページのコードを含めない（STAGE_IS_OPEN が定数 false になり、import ごと落ちる）。
if (STAGE_IS_OPEN && loaded === 'stage') void import('./stage/stage');
else void import('./playground/playground');
