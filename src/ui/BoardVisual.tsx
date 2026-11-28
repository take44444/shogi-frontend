import { useEffect, useRef, useState } from 'react';
import { loadPack, type LoadedPack } from '../assets/loadPack';
import type { Position, Side } from '../protocol/decode';
import type {
  BoardScene,
  FrameInfo,
  RendererStatus,
} from '../scene/boardScene';

export type AssetStatus = {
  phase: 'loading' | 'ready' | 'error';
  message: string;
};
export function BoardVisual({
  position,
  orientation,
  packUrl,
  assetAttempt,
  rendererAttempt,
  onRendered,
  onRenderer,
  onAsset,
  onFrame,
}: {
  position: Position;
  orientation: Side;
  packUrl: string | null;
  assetAttempt: number;
  rendererAttempt: number;
  onRendered: (rendered: boolean) => void;
  onRenderer: (status: RendererStatus) => void;
  onAsset: (status: AssetStatus) => void;
  onFrame: (info: FrameInfo) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<BoardScene | null>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const abort = new AbortController();
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    element.append(canvas);
    let board: BoardScene | null = null;
    const observer = new ResizeObserver(() => {
      const rect = element.getBoundingClientRect();
      board?.resize(rect.width, rect.height, devicePixelRatio);
    });
    observer.observe(element);
    void import('../scene/boardScene')
      .then(async ({ createBoardScene }) => {
        if (abort.signal.aborted) return;
        board = await createBoardScene(canvas, {
          signal: abort.signal,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          onStatus(status) {
            if (!abort.signal.aborted) {
              onRenderer(status);
              if (status === 'initializing' || status === 'dom')
                onRendered(false);
            }
          },
          onFrame(info) {
            if (!abort.signal.aborted) {
              onFrame(info);
              onRendered(true);
            }
          },
        });
        if (abort.signal.aborted) {
          board.dispose();
          return;
        }
        const rect = element.getBoundingClientRect();
        board.resize(rect.width, rect.height, devicePixelRatio);
        setScene(board);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          onRenderer('dom');
          onRendered(false);
        }
      });
    return () => {
      abort.abort();
      observer.disconnect();
      board?.dispose();
      canvas.remove();
      setScene(null);
    };
  }, [rendererAttempt, onRendered, onRenderer, onFrame]);
  useEffect(() => {
    scene?.setView({ position, orientation });
  }, [scene, position, orientation]);
  useEffect(() => {
    if (!scene) return;
    const abort = new AbortController();
    let staged: LoadedPack | null = null;
    const phaseNames = {
      manifest: '盤の仕様を確認中',
      models: '盤の形を読み込み中',
      textures: '質感を読み込み中',
      ready: '盤を準備中',
    };
    void (async () => {
      try {
        if (packUrl)
          staged = await loadPack(packUrl, {
            signal: abort.signal,
            onProgress: (phase) => {
              if (!abort.signal.aborted)
                onAsset({ phase: 'loading', message: phaseNames[phase] });
            },
          });
        if (abort.signal.aborted) {
          staged?.release();
          return;
        }
        await scene.setPack(staged, abort.signal);
        staged = null;
        if (!abort.signal.aborted) {
          onAsset({
            phase: 'ready',
            message: packUrl ? '盤のアセットを読み込みました' : '平面表示',
          });
          if (!packUrl) onRendered(false);
        }
      } catch (error) {
        staged?.release();
        if (!abort.signal.aborted)
          onAsset({
            phase: 'error',
            message: `盤を読み込めませんでした。前の表示を保っています。${error instanceof Error ? error.message : ''}`,
          });
      }
    })();
    return () => abort.abort();
  }, [scene, packUrl, assetAttempt, onAsset, onRendered]);
  return <div className="board-visual" ref={host} aria-hidden="true" />;
}
