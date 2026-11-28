import { z } from 'zod';
import { decodeCurrent, decodeProfile, ticketSchema } from '../protocol/decode';
import type { MatchOperation } from '../state/journal';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}
const errorSchema = z.object({
  error: z.string().optional(),
  code: z.string().optional(),
});
async function request(
  path: string,
  signal: AbortSignal,
  init?: RequestInit,
): Promise<{ response: Response; body: unknown }> {
  const response = await fetch(path, {
    ...init,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const raw = await response.text();
  let body: unknown = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      if (response.ok) throw new Error('Invalid JSON response');
    }
  }
  return { response, body };
}
function failure(response: Response, body: unknown): HttpError {
  const error = errorSchema.safeParse(body);
  return new HttpError(
    response.status,
    error.success
      ? (error.data.error ?? error.data.code ?? `HTTP ${response.status}`)
      : `HTTP ${response.status}`,
  );
}
export async function getMe(signal: AbortSignal) {
  const { response, body } = await request('/api/me', signal);
  if (!response.ok) throw failure(response, body);
  return decodeProfile(body);
}
export async function getCurrentMatch(signal: AbortSignal) {
  const { response, body } = await request('/api/matchmaking/me', signal);
  if (!response.ok) throw failure(response, body);
  return decodeCurrent(body);
}
export async function executeMatchOperation(
  op: MatchOperation,
  signal: AbortSignal,
) {
  const base = `/api/matchmaking/tickets/${encodeURIComponent(op.ticketId)}`;
  const path =
    base +
    (op.kind === 'heartbeat' || op.kind === 'ready' ? `/${op.kind}` : '');
  const body =
    op.kind === 'join'
      ? { pool: op.pool }
      : op.kind === 'heartbeat'
        ? { sequence: op.sequence }
        : undefined;
  const result = await request(path, signal, {
    method:
      op.kind === 'join' ? 'PUT' : op.kind === 'cancel' ? 'DELETE' : 'POST',
    ...(body
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (result.response.ok || result.response.status === 409) {
    const ticket = ticketSchema.safeParse(result.body);
    if (ticket.success) return ticket.data;
  }
  throw failure(result.response, result.body);
}
export async function logout(signal: AbortSignal) {
  const { response, body } = await request('/auth/logout', signal, {
    method: 'POST',
  });
  if (!response.ok) throw failure(response, body);
}
