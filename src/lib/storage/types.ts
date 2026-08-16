/**
 * ============================================================================
 * STORAGE — one interface, two implementations
 * ============================================================================
 *
 * The app talks to this interface and never to a database directly. That gives
 * us three things:
 *
 * 1. Updraft runs with no Firebase project at all. The local adapter keeps
 *    everything in the browser, which means the app can be tried, developed and
 *    tested without credentials — and means a user who wants nothing on a
 *    server can have exactly that.
 *
 * 2. The security rules are not the only defence. Every method here also checks
 *    ownership in code (see `assertOwner` in each adapter). Firestore rules are
 *    the outer wall; these checks are the inner one. Defence in depth means
 *    assuming each layer will eventually fail and making sure that is survivable.
 *
 * 3. The append-only guarantee is expressed in the type signature. There is an
 *    `appendEvents` and there is no `updateEvent`. A method that does not exist
 *    cannot be called by mistake.
 */

import type { CycleEvent } from '@/domain/events';
import type { CycleMeta } from '@/domain/schema';
import type { DataExport } from '@/domain/privacy';

export class StorageError extends Error {
  override name = 'StorageError';
  constructor(
    message: string,
    readonly code: 'not-found' | 'denied' | 'conflict' | 'unavailable' | 'invalid',
  ) {
    super(message);
  }
}

export interface CycleRepository {
  listCycles(userId: string): Promise<CycleMeta[]>;

  getCycle(userId: string, cycleId: string): Promise<{ meta: CycleMeta; events: CycleEvent[] }>;

  createCycle(userId: string, meta: CycleMeta, firstEvent: CycleEvent): Promise<void>;

  /**
   * Adds events to a cycle's history. There is deliberately no way to change or
   * remove one: a correction is a new event that supersedes the old, and both
   * stay in the record. See domain/events.ts for why that matters.
   */
  appendEvents(userId: string, cycleId: string, events: readonly CycleEvent[]): Promise<void>;

  /** Updates the small derived summary used for listings. Never the history. */
  updateMeta(userId: string, meta: CycleMeta): Promise<void>;

  /**
   * Everything held about this user, in readable JSON.
   *
   * Shipped in the first version rather than added later, because an export
   * feature bolted on afterwards is always incomplete — it only knows about the
   * data that existed when somebody remembered to write it.
   */
  exportAll(userId: string): Promise<DataExport>;

  /**
   * Permanently removes everything belonging to this user.
   *
   * Actually removes it. Not a `deleted: true` flag, not a thirty-day holding
   * area — the documents are gone. Anything less would make "delete my data" a
   * word the app uses rather than a thing it does.
   */
  deleteAll(userId: string): Promise<void>;
}
