import type { GameCommand } from '../protocol/decode';

export type SocketHandlers = { message(raw: string): void; closed(): void };
export type GameSocket = { send(command: GameCommand): void; close(): void };
export function openGameSocket(
  gameId: string,
  handlers: SocketHandlers,
): GameSocket {
  const url = new URL(`/ws/games/${encodeURIComponent(gameId)}`, location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url, 'shogi.realtime.v1');
  socket.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data === 'string') handlers.message(event.data);
    else socket.close(1003, 'Expected JSON text');
  });
  socket.addEventListener('close', () => handlers.closed());
  return {
    send(command) {
      socket.send(JSON.stringify(command));
    },
    close() {
      socket.close();
    },
  };
}
