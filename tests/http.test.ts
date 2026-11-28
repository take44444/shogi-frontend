import { afterEach, expect, it, vi } from 'vitest';
import { executeMatchOperation, getMe, HttpError } from '../src/network/http';

afterEach(() => vi.unstubAllGlobals());
it('treats a 409 already-matched ticket as a definite cancel result', async () => {
  const ticket={ticket_id:'c3514a9d-42ef-4c9b-a603-79aa0936b508',state:'matched',pool:'ten_minute_30',game_id:'game',side:'black',ready:false,ready_deadline:2000000015000,code:'already_matched'};
  const fetcher=vi.fn(async () => new Response(JSON.stringify(ticket),{status:409}));
  vi.stubGlobal('fetch',fetcher);
  expect(await executeMatchOperation({kind:'cancel',ticketId:ticket.ticket_id},new AbortController().signal)).toEqual(ticket);
});
it('reads user error and matchmaking code bodies without accepting malformed success', async () => {
  vi.stubGlobal('fetch',vi.fn(async () => new Response('{"error":"authentication_required"}',{status:401})));
  await expect(getMe(new AbortController().signal)).rejects.toEqual(new HttpError(401,'authentication_required'));
  vi.stubGlobal('fetch',vi.fn(async () => new Response('{"code":"pool_conflict"}',{status:409})));
  await expect(executeMatchOperation({kind:'join',ticketId:'c3514a9d-42ef-4c9b-a603-79aa0936b508',pool:'ten_minute_30'},new AbortController().signal)).rejects.toEqual(new HttpError(409,'pool_conflict'));
  vi.stubGlobal('fetch',vi.fn(async () => new Response('{"id":42}',{status:200})));
  await expect(getMe(new AbortController().signal)).rejects.toThrow();
});
