import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Controller } from '../state/controller';
import type { Pool, Side } from '../protocol/decode';
import { clockAt } from '../game/selectors';
import { demoPositions } from '../demo/fixture';
import { GameBoard } from './GameBoard';
import { ChoiceDialog } from './ChoiceDialog';
import { BoardVisual, type AssetStatus } from './BoardVisual';
import type { FrameInfo, RendererStatus } from '../scene/boardScene';

const connectionNames = {
  connecting: '局面に接続中',
  live: '接続済み',
  refreshing: '局面を更新中',
  retrying: '再接続中',
  'auth-required': 'ログインが必要',
  unavailable: 'サービスに接続できません',
};
const ticketNames = {
  waiting: '対局相手を探しています',
  matched: '対局が成立しました',
  playing: '対局中',
  finished: '対局が終了しました',
  voided: '準備期限が過ぎました',
  cancelled: '待機を取り消しました',
  expired: '待機期限が過ぎました',
  refused: '参加を受理できませんでした',
};
const formatTime = (ms: number) =>
  `${Math.floor(Math.ceil(ms / 1000) / 60)
    .toString()
    .padStart(
      2,
      '0',
    )}:${(Math.ceil(ms / 1000) % 60).toString().padStart(2, '0')}`;
export function App({ controller }: { controller: Controller | null }) {
  const state = useSyncExternalStore(
    controller?.subscribe ?? (() => () => {}),
    controller?.getSnapshot ?? (() => null),
  );
  const demo = controller === null;
  const [demoStep, setDemoStep] = useState(0);
  const [pool, setPool] = useState<Pool>('ten_minute_30');
  const [resigning, setResigning] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [appearance, setAppearance] = useState(
    '/assets/packs/development-v1/manifest.json',
  );
  const [rendered, setRendered] = useState(false);
  const [renderer, setRenderer] = useState<RendererStatus>('initializing');
  const [asset, setAsset] = useState<AssetStatus>({
    phase: 'loading',
    message: '盤を準備中',
  });
  const [frame, setFrame] = useState<FrameInfo | null>(null);
  const [assetAttempt, setAssetAttempt] = useState(0);
  const [rendererAttempt, setRendererAttempt] = useState(0);
  const [now, setNow] = useState(performance.now());
  const [wallTime, setWallTime] = useState(Date.now());
  const position = demo
    ? (demoPositions[demoStep] ?? demoPositions[0])
    : state?.position;
  const ownSide: Side =
    position?.players.white === state?.profile?.id ? 'white' : 'black';
  const orientation: Side =
    (ownSide === 'white') !== flipped ? 'white' : 'black';
  const mutable = Boolean(
    state?.session === 'ready' &&
    !state.storageError &&
    !state.pending &&
    !state.matchOperation,
  );
  const canPlay = Boolean(
    mutable &&
    position &&
    !position.result &&
    state?.connection === 'live' &&
    position.players[position.turn] === state.profile?.id,
  );
  const canResign = Boolean(
    mutable &&
    position &&
    !position.result &&
    state?.connection === 'live' &&
    Object.values(position.players).includes(state.profile?.id ?? ''),
  );
  const active =
    state?.ticket &&
    ['waiting', 'matched', 'playing'].includes(state.ticket.state) &&
    !position?.result;
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(performance.now());
      setWallTime(Date.now());
    }, 250);
    const refresh = () => {
      if (document.visibilityState === 'visible') controller?.refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [controller]);
  function player(side: Side) {
    if (!position) return null;
    const display = clockAt(position, state?.sample ?? 0, now)[side];
    const mine = state?.profile?.id === position.players[side];
    return (
      <div
        className={`player ${position.turn === side && !position.result ? 'active' : ''}`}
        data-side={side}
      >
        <span className="side-marker" aria-hidden="true">
          {side === 'black' ? '▲' : '△'}
        </span>
        <div className="player-name">
          <strong>
            {demo
              ? side === 'black'
                ? '先手の配置'
                : '後手の配置'
              : mine
                ? state?.profile?.display_name
                : '対局相手'}
          </strong>
          <small>
            {side === 'black' ? '先手' : '後手'}
            {!demo && !mine
              ? ` · ${position.players[side].slice(0, 12)}`
              : mine
                ? ' · あなた'
                : ''}
          </small>
        </div>
        <div className="clock">
          <span>{formatTime(display.mainMs)}</span>
          <small>
            秒読み {Math.ceil(display.byoyomiMs / 1000)}秒
            {demo ? ' · 停止中' : ''}
          </small>
        </div>
      </div>
    );
  }
  const result = position?.result;
  const turnText = result
    ? `${result.winner === 'black' ? '先手' : '後手'}の勝ち · ${{ checkmate: '詰み', resignation: '投了', timeout: '時間切れ' }[result.reason]}`
    : position
      ? `${position.turn === 'black' ? '先手' : '後手'}の手番${position.inCheck ? ' · 王手' : ''}`
      : '';
  return (
    <div className="app">
      <div className="moon" aria-hidden="true" />
      <div className="orbit" aria-hidden="true" />
      <header className="header">
        <a className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            ☾
          </span>
          <span>
            月下道場<small>MOONLIT DOJO</small>
          </span>
        </a>
        <div className="header-note">一手一手を、深く。</div>
        <div className="header-actions">
          {demo ? (
            <a href="/">オンライン対局へ</a>
          ) : (
            <>
              <a href="/demo">盤のプレビュー</a>
              {state?.profile && state.session === 'ready' && (
                <button onClick={() => controller?.logout()}>ログアウト</button>
              )}
            </>
          )}
        </div>
      </header>
      <main className="stage">
        <aside className="title-rail">
          <span>MOONLIT DOJO</span>
          <h1 aria-label="月下道場">
            {[...'月下道場'].map((letter) => (
              <span key={letter} aria-hidden="true">
                {letter}
              </span>
            ))}
          </h1>
          <i>月</i>
        </aside>
        <section className="arena" aria-label="対局">
          <div className="arena-caption">
            <span>静かな一局を、ここから。</span>
            <span className="mode-tag">
              {demo
                ? 'オフラインプレビュー'
                : active
                  ? 'オンライン対局'
                  : '平手・オンライン'}
            </span>
          </div>
          {position ? (
            <>
              {player(orientation === 'black' ? 'white' : 'black')}
              <GameBoard
                position={position}
                viewer={ownSide}
                orientation={orientation}
                enabled={canPlay}
                onMove={(usi) => controller?.move(usi)}
                rendered={rendered}
                visual={
                  <BoardVisual
                    position={position}
                    orientation={orientation}
                    packUrl={appearance === 'flat' ? null : appearance}
                    assetAttempt={assetAttempt}
                    rendererAttempt={rendererAttempt}
                    onRendered={setRendered}
                    onRenderer={setRenderer}
                    onAsset={setAsset}
                    onFrame={setFrame}
                  />
                }
              />
              {player(orientation)}
              <div className="board-controls">
                <button
                  onClick={() => setFlipped(!flipped)}
                  aria-pressed={flipped}
                >
                  盤の向きを変える
                </button>
                {demo ? (
                  <button
                    data-testid="demo-step"
                    onClick={() =>
                      setDemoStep((demoStep + 1) % demoPositions.length)
                    }
                  >
                    配置例を切り替え
                  </button>
                ) : (
                  <button
                    data-testid="resign"
                    disabled={!canResign}
                    onClick={() => setResigning(true)}
                  >
                    投了
                  </button>
                )}
                <span
                  className="renderer-status"
                  data-testid="renderer"
                  data-renderer={renderer}
                  data-pack={rendered ? (frame?.pack ?? 'none') : 'none'}
                  data-geometries={rendered ? (frame?.geometries ?? 0) : 0}
                  data-textures={rendered ? (frame?.textures ?? 0) : 0}
                >
                  {rendered ? '立体表示' : '平面表示'}
                </span>
              </div>
            </>
          ) : (
            <div className="board-welcome">
              <div className="empty-board" aria-hidden="true" />
              <div>
                <span className="eyebrow">A QUIET PLACE TO PLAY</span>
                <h2>
                  盤を挟んで、
                  <br />
                  ひとつの時間を。
                </h2>
                <p>
                  {state?.session === 'loading'
                    ? 'セッションを確認しています。'
                    : 'ログインして対局相手を探しましょう。'}
                </p>
                <a href="/demo">盤とアセットのプレビューを見る →</a>
              </div>
            </div>
          )}
        </section>
        <aside className="sidebar">
          <section className="status-panel">
            <div className="panel-heading">
              <h2>{demo ? '盤のプレビュー' : '対局の状況'}</h2>
              <span className="status-dot" />
            </div>
            {demo ? (
              <>
                <p className="emphasis">オフラインプレビュー</p>
                <p>
                  保存された配置を表示しています。着手、時計、対局相手との通信はありません。
                </p>
                <p>オンラインの対局データには影響しません。</p>
              </>
            ) : (
              <>
                <p className="emphasis" data-testid="connection">
                  {state?.position
                    ? connectionNames[state.connection]
                    : state?.session === 'ready'
                      ? 'ログイン済み'
                      : state?.session === 'loading'
                        ? 'セッションを確認中'
                        : state?.session === 'auth-required'
                          ? 'ログインして対局'
                          : 'サービスに接続できません'}
                </p>
                {state?.profile && (
                  <p className="account-name">{state.profile.display_name}</p>
                )}
                {state?.ticket && (
                  <p data-testid="match-state" data-state={state.ticket.state}>
                    {ticketNames[state.ticket.state]}
                  </p>
                )}
                {state?.ticket?.state === 'matched' && (
                  <>
                    <p>両者が準備を完了すると開始します。</p>
                    <p>
                      サーバーの準備期限まで約{' '}
                      {Math.max(
                        0,
                        Math.ceil(
                          ((state.ticket.ready_deadline ?? 0) - wallTime) /
                            1000,
                        ),
                      )}
                      秒
                    </p>
                    <p className="fine-print">
                      成立から15秒。再試行しても期限は延長されません。
                    </p>
                  </>
                )}
                {state?.pending && (
                  <p data-testid="pending">
                    操作結果を確認中。保存した操作は、再接続後も同じ内容で回復します。
                  </p>
                )}
                {state?.matchOperation && (
                  <p>
                    保存した {state.matchOperation.kind} の結果を確認中です。
                  </p>
                )}
                {state?.attempt ? <p>再試行 {state.attempt} 回目</p> : null}
                {state?.error && (
                  <p className="notice" role="status">
                    {state.error}
                  </p>
                )}
                {state?.storageError && (
                  <p className="notice" role="alert">
                    {state.storageError}
                  </p>
                )}
              </>
            )}
            <div className="turn-status" aria-live="polite">
              {demo
                ? '配置は参照専用です'
                : state?.pending
                  ? '操作結果を確認しています'
                  : turnText || '対局を始める準備を。'}
            </div>
          </section>
          {!demo && (
            <section className="match-actions">
              {state?.session === 'auth-required' ? (
                <a
                  href="/auth/google/start"
                  className="primary"
                  data-testid="login"
                >
                  Google でログイン <span>→</span>
                </a>
              ) : state?.session === 'unavailable' ? (
                <button className="primary" onClick={() => controller?.retry()}>
                  接続を再試行
                </button>
              ) : (
                <>
                  {!active && (
                    <>
                      <label htmlFor="pool">持ち時間</label>
                      <select
                        id="pool"
                        value={pool}
                        disabled={!mutable}
                        onChange={(event) =>
                          setPool(
                            event.target.value === 'byoyomi_30'
                              ? 'byoyomi_30'
                              : 'ten_minute_30',
                          )
                        }
                      >
                        <option value="ten_minute_30">
                          10分 ＋ 秒読み30秒
                        </option>
                        <option value="byoyomi_30">秒読み30秒</option>
                      </select>
                      <button
                        data-testid="join"
                        className="primary"
                        disabled={!mutable}
                        onClick={() => controller?.join(pool)}
                      >
                        対局相手を探す <span>→</span>
                      </button>
                    </>
                  )}
                  {state?.ticket?.state === 'waiting' && (
                    <button
                      data-testid="cancel"
                      disabled={!mutable}
                      onClick={() => controller?.cancel()}
                    >
                      待機を取り消す
                    </button>
                  )}
                  {state?.ticket?.state === 'matched' && (
                    <button
                      data-testid="ready"
                      className="primary"
                      disabled={!mutable || state.ticket.ready === true}
                      onClick={() => controller?.ready()}
                    >
                      {state.ticket.ready
                        ? '相手の準備を待っています'
                        : '準備完了'}
                    </button>
                  )}
                </>
              )}
              {(state?.error || state?.storageError || state?.pending) && (
                <button data-testid="retry" onClick={() => controller?.retry()}>
                  保存した状態から再試行
                </button>
              )}
              <p className="fine-print">
                同じアカウントの操作は、一つのタブで行ってください。
              </p>
            </section>
          )}
          <section className="appearance-panel">
            <label htmlFor="appearance">
              盤のしつらえ <small>APPEARANCE</small>
            </label>
            <select
              id="appearance"
              data-testid="appearance"
              disabled={!position}
              value={appearance}
              onChange={(event) => setAppearance(event.target.value)}
            >
              <option value="/assets/packs/development-v1/manifest.json">
                木地
              </option>
              <option value="/assets/packs/jade-v1/manifest.json">青磁</option>
              <option value="flat">平面表示</option>
            </select>
            <p
              className="fine-print"
              data-testid="asset-status"
              data-phase={asset.phase}
            >
              {asset.message}
            </p>
            {asset.phase === 'error' && (
              <button
                className="asset-retry"
                onClick={() => setAssetAttempt(assetAttempt + 1)}
              >
                アセットを再読み込み
              </button>
            )}
            {renderer === 'dom' && (
              <>
                <p className="fine-print">
                  この環境では平面表示を使っています。対局の操作はそのまま利用できます。
                </p>
                <button
                  className="asset-retry"
                  onClick={() => {
                    setRendered(false);
                    setRenderer('initializing');
                    setAsset({ phase: 'loading', message: '盤を準備中' });
                    setRendererAttempt(rendererAttempt + 1);
                  }}
                >
                  立体表示を再試行
                </button>
              </>
            )}
          </section>
          <p className="side-note">静かな時間も、対局の一部。</p>
        </aside>
      </main>
      <footer>
        <span>MOONLIT DOJO</span>
        <span>一局の時間を、いつも丁寧に。</span>
        <span>月下道場</span>
      </footer>
      {resigning && (
        <ChoiceDialog
          title="この対局を投了しますか"
          onClose={() => setResigning(false)}
        >
          <p>投了すると対局が終了します。</p>
          <div className="dialog-actions">
            <button
              className="primary"
              onClick={() => {
                setResigning(false);
                controller?.resign();
              }}
            >
              投了する
            </button>
            <button onClick={() => setResigning(false)}>対局に戻る</button>
          </div>
        </ChoiceDialog>
      )}
    </div>
  );
}
