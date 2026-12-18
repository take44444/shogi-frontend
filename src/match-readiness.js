import { isTicketId } from './matchmaking-ticket.js';

const readinessWindow = 60_000;
const requestAttempts = 4;
const requestTimeout = 5000;
const pollInterval = 750;
const waitForNextPoll = () => new Promise(resolve => setTimeout(resolve, pollInterval));

async function matchmakingJson(path, method, onAccessDenied, attempts = requestAttempts) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const startedAt = performance.now();
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(requestTimeout),
    }).catch(() => null);
    if (response && response.status < 500 && ![408, 429].includes(response.status)) {
      if (response.status === 401 || response.status === 403) onAccessDenied();
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      const ticket = data?.ticket ?? data;
      if (ticket?.state === 'matched' && Number.isFinite(ticket.ready_deadline)) {
        const serverDate = Date.parse(response.headers.get('Date'));
        const remaining = ticket.ready_deadline - (Number.isFinite(serverDate) ? serverDate + 1000 : Date.now());
        ticket.introDeadline = startedAt + Math.min(readinessWindow, remaining);
      }
      return data;
    }
    if (attempt < attempts) await waitForNextPoll();
  }
  return null;
}

export async function waitForMatchStart(ticketId, waitForIntro, showTicket, onAccessDenied) {
  if (!isTicketId(ticketId)) return null;

  const readyPath = `/matchmaking/tickets/${ticketId}/ready`;
  async function confirm() {
    const response = await matchmakingJson(readyPath, 'POST', onAccessDenied);
    return response ?? await current();
  }
  async function current(attempts) {
    const result = await matchmakingJson('/matchmaking/me', 'GET', onAccessDenied, attempts);
    return result?.state === result?.ticket?.state && result?.ticket?.ticket_id === ticketId
      ? result.ticket : null;
  }

  let ticket = await current(1);
  if (ticket?.ticket_id === ticketId && ticket.state === 'matched' && !ticket.ready) {
    showTicket(ticket);
    await waitForIntro(ticket.introDeadline);
    ticket = await confirm();
  } else if (!ticket) {
    showTicket(null);
    await waitForIntro();
    ticket = await confirm();
  }
  if (ticket?.ticket_id === ticketId) showTicket(ticket);

  while (ticket?.ticket_id === ticketId) {
    if (ticket.state === 'playing' || ticket.state === 'finished') {
      return typeof ticket.game_id === 'string' && ticket.game_id && ['black', 'white'].includes(ticket.side)
        ? ticket : null;
    }
    if (ticket.state !== 'matched' || ticket.ready !== true) break;

    await waitForNextPoll();
    ticket = await current() ?? await confirm();
  }
  return null;
}
