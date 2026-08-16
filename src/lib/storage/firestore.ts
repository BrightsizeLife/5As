/**
 * ============================================================================
 * FIRESTORE ADAPTER — the same interface, backed by a server
 * ============================================================================
 *
 * Every method here does its own ownership check before touching the database,
 * duplicating what firestore.rules already enforces. That duplication is the
 * point.
 *
 * DEFENCE IN DEPTH, CONCRETELY
 * ----------------------------
 * The rules are the control that matters — they run on Google's servers and
 * apply to anyone talking to the database, including someone bypassing this
 * code entirely. So why check again here?
 *
 * Because the two layers fail in different ways. Rules protect against a
 * malicious client but cannot see the app's intent: to Firestore, "the user
 * asked for their own cycle" and "a bug passed the wrong user id into a loop"
 * look identical if both carry a valid token. The check in this file catches
 * the second, loudly, at the point the mistake was made, instead of letting it
 * become a confusing permission error three layers away.
 *
 * The general principle: a single check is a single point of failure, and the
 * cheapest checks are the ones nearest the mistake.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';

import { cycleEventSchema, sortEvents, type CycleEvent } from '@/domain/events';
import { cycleMetaSchema, type CycleMeta } from '@/domain/schema';
import { EXPORT_NOTE, type DataExport } from '@/domain/privacy';
import { StorageError, type CycleRepository } from './types';

/** Firestore caps a batch at 500 operations, so deletes are chunked. */
const BATCH_LIMIT = 450;

export function createFirestoreRepository(db: Firestore): CycleRepository {
  const cyclesPath = (userId: string) => `users/${userId}/cycles`;
  const eventsPath = (userId: string, cycleId: string) => `${cyclesPath(userId)}/${cycleId}/events`;

  function assertOwner(userId: string, meta: { ownerId: string }): void {
    if (meta.ownerId !== userId) {
      throw new StorageError('That cycle belongs to somebody else.', 'denied');
    }
  }

  return {
    async listCycles(userId) {
      const snapshot = await getDocs(query(collection(db, cyclesPath(userId))));
      return snapshot.docs
        .map((d) => cycleMetaSchema.parse(d.data()))
        .filter((meta) => meta.ownerId === userId)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    },

    async getCycle(userId, cycleId) {
      const metaSnap = await getDoc(doc(db, cyclesPath(userId), cycleId));
      if (!metaSnap.exists()) {
        throw new StorageError(`No cycle with id ${cycleId}.`, 'not-found');
      }
      const meta = cycleMetaSchema.parse(metaSnap.data());
      assertOwner(userId, meta);

      const eventsSnap = await getDocs(collection(db, eventsPath(userId, cycleId)));
      const events = eventsSnap.docs.map((d) => cycleEventSchema.parse(d.data()));
      return { meta, events: sortEvents(events) };
    },

    async createCycle(userId, meta, firstEvent) {
      assertOwner(userId, meta);
      const parsedMeta = cycleMetaSchema.parse(meta);
      const parsedEvent = cycleEventSchema.parse(firstEvent);

      const batch = writeBatch(db);
      batch.set(doc(db, cyclesPath(userId), parsedMeta.id), parsedMeta);
      batch.set(doc(db, eventsPath(userId, parsedMeta.id), parsedEvent.id), parsedEvent);
      await batch.commit();
    },

    async appendEvents(userId, cycleId, events) {
      if (events.length === 0) return;

      const metaSnap = await getDoc(doc(db, cyclesPath(userId), cycleId));
      if (!metaSnap.exists()) throw new StorageError(`No cycle with id ${cycleId}.`, 'not-found');
      assertOwner(userId, cycleMetaSchema.parse(metaSnap.data()));

      const batch = writeBatch(db);
      for (const event of events) {
        const parsed = cycleEventSchema.parse(event);
        // `set` on a path the rules allow only to be created: if the event id
        // already exists, the rules reject the write rather than overwriting
        // history. The append-only guarantee is enforced by the server, not by
        // this loop remembering to check.
        batch.set(doc(db, eventsPath(userId, cycleId), parsed.id), parsed);
      }
      await batch.commit();
    },

    async updateMeta(userId, meta) {
      assertOwner(userId, meta);
      const ref = doc(db, cyclesPath(userId), meta.id);
      const existing = await getDoc(ref);
      if (!existing.exists()) throw new StorageError(`No cycle with id ${meta.id}.`, 'not-found');
      const current = cycleMetaSchema.parse(existing.data());

      // Pinned to their original values, matching the security rules. Sending
      // them unchanged means an accidental overwrite fails here rather than
      // being silently rejected by the server later.
      await setDoc(ref, {
        ...cycleMetaSchema.parse(meta),
        ownerId: current.ownerId,
        createdAt: current.createdAt,
      });
    },

    async exportAll(userId) {
      const metas = await getDocs(query(collection(db, cyclesPath(userId))));
      const cycles: DataExport['cycles'] = [];

      for (const metaDoc of metas.docs) {
        const meta = cycleMetaSchema.parse(metaDoc.data());
        if (meta.ownerId !== userId) continue;
        const eventsSnap = await getDocs(collection(db, eventsPath(userId, meta.id)));
        cycles.push({
          meta,
          events: sortEvents(eventsSnap.docs.map((d) => cycleEventSchema.parse(d.data()))),
        });
      }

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
      const metas = await getDocs(query(collection(db, cyclesPath(userId))));

      for (const metaDoc of metas.docs) {
        const meta = cycleMetaSchema.parse(metaDoc.data());
        if (meta.ownerId !== userId) continue;

        // Events first, then the parent. Firestore does not cascade: deleting a
        // document leaves its subcollections in place, orphaned and invisible in
        // the console but still stored. "Delete my data" that quietly left the
        // entire history behind would be the worst kind of privacy bug — one
        // that looks like it worked.
        const eventsSnap = await getDocs(collection(db, eventsPath(userId, meta.id)));
        let batch = writeBatch(db);
        let count = 0;
        for (const eventDoc of eventsSnap.docs) {
          batch.delete(eventDoc.ref);
          count += 1;
          if (count >= BATCH_LIMIT) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
          }
        }
        if (count > 0) await batch.commit();
        await deleteDoc(metaDoc.ref);
      }
    },
  };
}
