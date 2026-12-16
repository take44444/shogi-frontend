const protocol = 'shogi.realtime.v1';
const requestIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const dropPattern = /^([PLNSGBR])\*([1-9][a-i])$/;
const movePattern = /^([1-9][a-i])([1-9][a-i])(\+)?$/;
const responseTimeout = 6000;
const loadingMessage = '対局に接続しています';
const reconnectMessage = '対局に再接続しています';
const commandErrors = {
  invalid_input: '操作の内容が無効です',
  not_participant: '対局者のみ操作できます',
  rejected: '操作が受け付けられませんでした',
  request_conflict: '操作を送信できませんでした',
};
const dropKinds = {
  P: 'pawn', L: 'lance', N: 'knight', S: 'silver', G: 'gold', B: 'bishop', R: 'rook',
};
const promotions = {
  pawn: 'promoted_pawn', lance: 'promoted_lance', knight: 'promoted_knight',
  silver: 'promoted_silver', bishop: 'horse', rook: 'dragon',
};

function readSquare(square) {
  return { file: Number(square[0]), rank: square.charCodeAt(1) - 96 };
}

function pieceAt(board, { file, rank }) {
  return board.find(piece => piece.file === file && piece.rank === rank);
}

function adjustHand(hands, player, piece, delta) {
  const index = hands.findIndex(hand => hand.player === player && hand.piece === piece);
  const count = (hands[index]?.count ?? 0) + delta;
  if (count < 0) return false;
  if (index === -1) hands.push({ player, piece, count });
  else if (count === 0) hands.splice(index, 1);
  else hands[index] = { player, piece, count };
  return true;
}

function applyMove(snapshot, usi) {
  const { board, turn: owner } = snapshot;
  const hands = [...snapshot.hands];
  const drop = dropPattern.exec(usi);
  const move = movePattern.exec(usi);
  if (!drop && !move) return null;

  const to = readSquare((drop ?? move)[2]);
  const captured = pieceAt(board, to);
  let moving;
  let kind;
  if (drop) {
    kind = dropKinds[drop[1]];
    if (captured || !adjustHand(hands, owner, kind, -1)) return null;
  } else {
    moving = pieceAt(board, readSquare(move[1]));
    if (moving?.owner !== owner) return null;
    kind = move[3] ? promotions[moving.kind] : moving.kind;
    if (!kind) return null;
    if (captured) {
      if (captured.owner === owner || captured.kind === 'king') return null;
      const base = captured.kind === 'horse' ? 'bishop'
        : captured.kind === 'dragon' ? 'rook' : captured.kind.replace(/^promoted_/, '');
      adjustHand(hands, owner, base, 1);
    }
  }
  return {
    board: [...board.filter(piece => piece !== moving && piece !== captured), { ...to, owner, kind }],
    hands,
    turn: owner === 'black' ? 'white' : 'black',
    last_move: usi,
  };
}

function applyEvent(snapshot, event) {
  const update = { seq: event.seq, clock: event.clock, result: event.result };
  if (event.kind === 'game_finished' && event.result) {
    return { ...snapshot, ...update, legal_moves: [] };
  }
  if (event.kind !== 'move_committed' || !Array.isArray(event.legal_moves)) return null;
  const position = applyMove(snapshot, event.usi);
  if (!position) return null;
  return { ...snapshot, ...position, ...update, in_check: event.in_check, legal_moves: event.legal_moves };
}

function parseSequence(seq) {
  return typeof seq === 'string' && /^(0|[1-9][0-9]*)$/.test(seq) ? BigInt(seq) : null;
}

function readCommand(key) {
  if (!key) return;
  try {
    const command = JSON.parse(sessionStorage.getItem(key));
    if (!requestIdPattern.test(command?.request_id) || parseSequence(command.expected_seq) === null) return;
    if (command.type === 'resign' || (command.type === 'move' && typeof command.usi === 'string'
      && (movePattern.test(command.usi) || dropPattern.test(command.usi)))) return command;
  } catch {}
}

export function connectRankedGame(gameId, onUpdate, localSide) {
  const storageKey = ['black', 'white'].includes(localSide)
    ? `shogi.ranked.pending:${encodeURIComponent(gameId)}:${localSide}`
    : null;
  const saved = readCommand(storageKey);
  const endpoint = new URL(`/ws/games/${encodeURIComponent(gameId)}`, location.href);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';

  let socket;
  let snapshot = null;
  let synced = false;
  let pending = saved && { command: saved, acceptedSeq: null };
  let stopped = false;
  let attempts = 0;
  let retryTimer;
  let responseTimer;

  function update(phase, message = '') {
    onUpdate({ snapshot, phase, message });
  }

  function disconnect() {
    clearTimeout(responseTimer);
    const previous = socket;
    socket = null;
    synced = false;
    previous?.close();
  }

  function close() {
    stopped = true;
    clearTimeout(retryTimer);
    disconnect();
  }

  function reconnect(message = reconnectMessage) {
    disconnect();
    const delay = Math.min(8000, 400 * 2 ** attempts++) * (0.5 + Math.random() * 0.5);
    retryTimer = setTimeout(open, delay);
    update(attempts >= 3 ? 'error' : 'connecting', message);
  }

  function awaitResponse() {
    clearTimeout(responseTimer);
    responseTimer = setTimeout(reconnect, responseTimeout);
  }

  function forgetCommand() {
    if (!storageKey || !pending) return;
    if (readCommand(storageKey)?.request_id !== pending.command.request_id) return;
    try {
      sessionStorage.removeItem(storageKey);
    } catch {}
  }

  function settle(message = '') {
    if (snapshot.result) {
      forgetCommand();
      pending = undefined;
      close();
      update('finished');
      return;
    }
    if (pending && pending.acceptedSeq !== null && BigInt(snapshot.seq) >= pending.acceptedSeq) {
      pending = undefined;
    }
    if (pending) {
      update('pending', '操作を確認しています');
    } else {
      clearTimeout(responseTimer);
      attempts = 0;
      update('active', message);
    }
  }

  function sendPending() {
    awaitResponse();
    try {
      socket.send(JSON.stringify(pending.command));
    } catch {
      reconnect();
    }
  }

  function receive(frame) {
    let data;
    try {
      data = JSON.parse(frame.data);
    } catch {
      reconnect();
      return;
    }
    const seq = parseSequence(data?.seq);
    if (data?.type === 'resync_required') {
      reconnect();
      return;
    }
    if (!synced) {
      if (data?.type !== 'snapshot' || data.game_id !== gameId || seq === null
          || !Number.isFinite(data.server_now_ms) || !Array.isArray(data.board)
          || !Array.isArray(data.hands) || !Array.isArray(data.legal_moves)) {
        reconnect();
        return;
      }
      const offset = data.server_now_ms - performance.now();
      snapshot = { ...data, serverNow: () => offset + performance.now() };
      synced = true;
      if (!snapshot.result && pending?.acceptedSeq === null) sendPending();
      if (synced) settle();
      return;
    }

    if (data?.type === 'event') {
      const current = BigInt(snapshot.seq);
      if (data.game_id !== gameId || seq === null || seq > current + 1n) {
        reconnect();
      } else if (seq > current) {
        const next = applyEvent(snapshot, data);
        if (!next) {
          reconnect();
          return;
        }
        snapshot = next;
        settle();
      }
    } else if (pending && data?.type === 'accepted' && data.request_id === pending.command.request_id) {
      if (seq !== BigInt(pending.command.expected_seq) + 1n) {
        reconnect();
        return;
      }
      forgetCommand();
      pending.acceptedSeq = seq;
      settle();
    } else if (pending && data?.type === 'error'
        && (data.request_id === pending.command.request_id
          || (data.request_id === undefined && data.code === 'invalid_input'))) {
      if (data.code === 'outcome_unknown' || data.code === 'busy') {
        reconnect();
        return;
      }
      forgetCommand();
      pending = undefined;
      if (data.code === 'stale_seq' || data.code === 'rejected') {
        reconnect(data.code === 'rejected' ? commandErrors.rejected : '局面を更新しています');
      } else {
        settle(commandErrors[data.code] ?? '操作を送信できませんでした');
      }
    }
  }

  function open() {
    if (stopped) return;
    let current;
    try {
      current = new WebSocket(endpoint, protocol);
    } catch {
      reconnect();
      return;
    }
    socket = current;
    awaitResponse();
    current.addEventListener('message', frame => {
      if (socket === current) receive(frame);
    });
    current.addEventListener('close', () => {
      if (socket === current) reconnect();
    });
  }

  function command(type, fields) {
    if (stopped || !synced || pending || socket.readyState !== WebSocket.OPEN) return false;
    pending = {
      command: { type, request_id: crypto.randomUUID(), expected_seq: snapshot.seq, ...fields },
      acceptedSeq: null,
    };
    if (storageKey) {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(pending.command));
      } catch {}
    }
    update('pending', '操作を確認しています');
    if (!stopped) sendPending();
    return true;
  }

  update('connecting', loadingMessage);
  open();
  return {
    move: usi => Boolean(snapshot?.legal_moves.includes(usi) && command('move', { usi })),
    resign: () => command('resign'),
    close,
  };
}
