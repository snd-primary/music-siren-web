// 入口。公開用のページ（stage/）と、検証用のページ（#playground）を振り分ける。
// 2 つは DOM も音も別に持つので、行き来するときは読み込み直す。

/**
 * 公開用のページを root で見せるか。準備中は false で、root を #playground へ送る（ADR 0027）。
 * 公開するときに true にする。準備中も #preview で公開用のページを開ける。
 */
const STAGE_IS_PUBLIC = false;

type Page = 'stage' | 'playground';

function route(): Page {
  if (location.hash === '#playground') return 'playground';
  if (STAGE_IS_PUBLIC || location.hash === '#preview') return 'stage';
  history.replaceState(null, '', '#playground');
  return 'playground';
}

const loaded = route();
window.addEventListener('hashchange', () => {
  if (route() !== loaded) location.reload();
});

if (loaded === 'playground') void import('./playground/playground');
else void import('./stage/stage');
