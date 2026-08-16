/**
 * ============================================================================
 * LOCAL STORAGE ADAPTER — the app with no server at all
 * ============================================================================
 *
 * Keeps everything in the browser. Nothing leaves the device.
 *
 * This exists for three reasons, in ascending order of importance:
 *
 * 1. Updraft runs with no Firebase project, so it can be developed, tested and
 *    tried without credentials.
 * 2. The whole test suite can exercise real storage behaviour without an
 *    emulator, which keeps the everyday feedback loop fast.
 * 3. Some people should not put this data on somebody else's computer, and they
 *    are right. Local-only is a legitimate way to run the app, not a degraded
 *    mode — so it implements the same interface, including export and delete.
 *
 * A note on what "local" does and does not buy you: browser storage is not
 * encrypted, and anyone with access to the device profile can read it. It is
 * private from the network, not from the machine. The README says so plainly
 * rather than letting "stored locally" imply more than it means.
 */

import { cycleEventSchema, sortEvents, type CycleEvent } from '@/domain/events';
import { cycleMetaSchema, type CycleMeta } from '@/domain/schema';
import { EXPORT_NOTE, type DataExport } from '@/domain/privacy';
import { StorageError, type CycleRepository } from './types';

const STORAGE_KEY = 'updraft:v1';

interface StoredShape {
  cycles: Record<string, { meta: CycleMeta; events: CycleEvent[] }>;
}

/** The small slice of the browser Storage API we actually use. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** An in-memory store, used by tests and by server-side rendering. */
export function createMemoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

export function createLocalRepository(store?: KeyValueStore): CycleRepository {
  const backing =
    store ??
    (typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis.localStorage as KeyValueStore)
      : createMemoryStore());

  function read(): StoredShape {
    const raw = backing.getItem(STORAGE_KEY);
    if (!raw) return { cycles: {} };
    try {
      const parsed = JSON.parse(raw) as StoredShape;
      if (!parsed || typeof parsed !== 'object' || !parsed.cycles) return { cycles: {} };
      return parsed;
    } catch {
      // Corrupted local data must not brick the app. Starting empty is
      // recoverable; throwing on every page load is not.
      return { cycles: {} };
    }
  }

  function write(data: StoredShape): void {
    backing.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  /**
   * The same ownership check the security rules make, enforced again here.
   *
   * In the local adapter there is only ever one user, so this can never
   * realistically fail — which is exactly why it is worth writing. The check
   * belongs to the interface, not to any one implementation, and an adapter
   * that skipped it would be a template for the next adapter to skip it too.
   */
  function assertOwner(userId: string, meta: CycleMeta): void {
    if (meta.ownerId !== userId) {
      throw new StorageError('That cycle belongs to somebody else.', 'denied');
    }
  }

  function requireCycle(userId: string, cycleId: string, data: StoredShape) {
    const entry = data.cycles[cycleId];
    if (!entry) throw new StorageError(`No cycle with id ${cycleId}.`, 'not-found');
    assertOwner(userId, entry.meta);
    return entry;
  }

  return {
    async listCycles(userId) {
      const data = read();
      return Object.values(data.cycles)
        .filter((c) => c.meta.ownerId === userId)
        .map((c) => c.meta)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    },

    async getCycle(userId, cycleId) {
      const data = read();
      const entry = requireCycle(userId, cycleId, data);
      // Parsed on the way out, not trusted. Local storage is user-writable —
      // the browser devtools are right there — so it is an untrusted boundary
      // like any other.
      return {
        meta: cycleMetaSchema.parse(entry.meta),
        events: sortEvents(entry.events.map((e) => cycleEventSchema.parse(e))),
      };
    },

    async createCycle(userId, meta, firstEvent) {
      assertOwner(userId, meta);
      const data = read();
      if (data.cycles[meta.id]) {
        throw new StorageError(`A cycle with id ${meta.id} already exists.`, 'conflict');
      }
      data.cycles[meta.id] = {
        meta: cycleMetaSchema.parse(meta),
        events: [cycleEventSchema.parse(firstEvent)],
      };
      write(data);
    },

    async appendEvents(userId, cycleId, events) {
      const data = read();
      const entry = requireCycle(userId, cycleId, data);
      const existing = new Set(entry.events.map((e) => e.id));

      for (const event of events) {
        const parsed = cycleEventSchema.parse(event);
        // Appending an id that already exists would silently duplicate history.
        // Refusing makes the caller's mistake visible.
        if (existing.has(parsed.id)) {
          throw new StorageError(`Event ${parsed.id} is already in this cycle.`, 'conflict');
        }
        existing.add(parsed.id);
        entry.events.push(parsed);
      }
      write(data);
    },

    async updateMeta(userId, meta) {
      const data = read();
      const entry = requireCycle(userId, meta.id, data);
      // Ownership and creation time are pinned, mirroring the security rules.
      entry.meta = cycleMetaSchema.parse({
        ...meta,
        ownerId: entry.meta.ownerId,
        createdAt: entry.meta.createdAt,
      });
      write(data);
    },

    async exportAll(userId) {
      const data = read();
      const cycles = Object.values(data.cycles)
        .filter((c) => c.meta.ownerId === userId)
        .map((c) => ({ meta: c.meta, events: sortEvents(c.events) as unknown[] }));

      return {
        exportedAt: new Date().toISOString(),
        schemaVersion: 1,
        application: 'updraft',
        userId,
        cycles,
        note: EXPORT_NOTE,
      } satisfies DataExport;
    },

    async deleteAll(userId) {
      const data = read();
      for (const [id, entry] of Object.entries(data.cycles)) {
        if (entry.meta.ownerId === userId) delete data.cycles[id];
      }
      // If nothing is left at all, remove the key entirely rather than leaving
      // an empty husk behind. "Delete everything" should leave nothing.
      if (Object.keys(data.cycles).length === 0) backing.removeItem(STORAGE_KEY);
      else write(data);
    },
  };
}
