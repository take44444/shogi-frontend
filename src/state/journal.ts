import { z } from 'zod';
import { commandSchema, integer, poolSchema } from '../protocol/decode';

export const matchOperationSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('join'), ticketId: z.uuid(), pool: poolSchema })
    .strict(),
  z
    .object({
      kind: z.literal('heartbeat'),
      ticketId: z.uuid(),
      sequence: integer.min(1),
    })
    .strict(),
  z.object({ kind: z.literal('ready'), ticketId: z.uuid() }).strict(),
  z.object({ kind: z.literal('cancel'), ticketId: z.uuid() }).strict(),
]);
export type MatchOperation = z.infer<typeof matchOperationSchema>;
const pendingSchema = z
  .object({
    version: z.literal(1),
    userId: z.string().min(1),
    gameId: z.string().min(1),
    command: commandSchema,
  })
  .strict();
export type Pending = z.infer<typeof pendingSchema>;
const journalSchema = z
  .object({
    version: z.literal(1),
    match: matchOperationSchema.nullable(),
    pending: pendingSchema.nullable(),
  })
  .strict();
export type Journal = z.infer<typeof journalSchema>;
export const emptyJournal = (): Journal => ({
  version: 1,
  match: null,
  pending: null,
});
export type JournalStore = {
  read(userId: string): Journal;
  write(userId: string, journal: Journal): void;
};
export function createJournal(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
): JournalStore {
  const key = (userId: string) =>
    `moonlit:journal:v1:${encodeURIComponent(userId)}`;
  return {
    read(userId) {
      const raw = storage.getItem(key(userId));
      if (!raw) return emptyJournal();
      const journal = journalSchema.parse(JSON.parse(raw));
      if (journal.pending && journal.pending.userId !== userId)
        throw new Error('Saved command belongs to another account');
      return journal;
    },
    write(userId, journal) {
      storage.setItem(
        key(userId),
        JSON.stringify(journalSchema.parse(journal)),
      );
    },
  };
}
