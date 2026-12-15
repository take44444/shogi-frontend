const ticketIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const requestAttempts = 4;
const requestTimeout = 4000;
const pollInterval = 750;
const waitForNextPoll = () => new Promise(resolve => setTimeout(resolve, pollInterval));

async function matchmakingJson(path, method) {
  for (let attempt = 1; attempt <= requestAttempts; attempt++) {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(requestTimeout),
    }).catch(() => null);
    if (response && response.status < 500 && ![408, 429].includes(response.status)) {
      if (!response.ok) return null;
      const body = await response.text().catch(() => null);
      if (body !== null) return JSON.parse(body);
    }
    if (attempt < requestAttempts) await waitForNextPoll();
  }
  return null;
}

export async function waitForMatchStart(ticketId) {
  if (!ticketIdPattern.test(ticketId)) return false;

  try {
    let ticket = await matchmakingJson(`/matchmaking/tickets/${ticketId}/ready`, 'POST');
    while (ticket?.ticket_id === ticketId) {
      if (ticket.state === 'playing') return true;
      if (ticket.state !== 'matched' || ticket.ready !== true) return false;

      await waitForNextPoll();
      const current = await matchmakingJson('/matchmaking/me', 'GET');
      if (current?.state !== current?.ticket?.state) return false;
      ticket = current?.ticket;
    }
  } catch {
    return false;
  }
  return false;
}
