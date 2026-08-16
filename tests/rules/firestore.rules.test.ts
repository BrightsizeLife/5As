/**
 * ============================================================================
 * SECURITY RULES TESTS
 * ============================================================================
 *
 * These run against the real Firestore emulator, evaluating the real
 * firestore.rules file. That matters: a rules file that has only been read is a
 * rules file whose behaviour is a guess. Rules are subtle, they fail silently
 * (denying nothing rather than crashing), and the failure mode is "everyone can
 * read everything" — which is exactly the sort of bug that is invisible until
 * it is on the front page.
 *
 * Run with: npm run test:rules
 * (Requires the emulator; `npm run test:rules` starts it via firebase-tools.)
 *
 * The tests are organised around what an attacker would try, not around what
 * the app does. The app's own behaviour is already covered elsewhere; what
 * needs proving here is that everything else is refused.
 */

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let testEnv: RulesTestEnvironment;

const ALICE = 'alice-uid';
const MALLORY = 'mallory-uid';

function validCycle(ownerId: string, id = 'cycle-1') {
  return {
    id,
    ownerId,
    title: 'Does a wind-down routine improve sleep?',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    status: 'active',
    stage: 'ask',
    schemaVersion: 1,
  };
}

function validEvent(id = 'event-1') {
  return {
    id,
    at: '2026-01-01T10:00:00.000Z',
    type: 'cycle.started',
    title: 'Does a wind-down routine improve sleep?',
  };
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'updraft-rules-test',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

// ===========================================================================
// THE BASELINE: NOTHING IS OPEN
// ===========================================================================

describe('deny by default', () => {
  it('refuses an unauthenticated read of a cycle', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, `users/${ALICE}/cycles/cycle-1`)));
  });

  it('refuses an unauthenticated write', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(db, `users/${ALICE}/cycles/cycle-1`), validCycle(ALICE)));
  });

  it('refuses reads and writes to collections nobody defined', async () => {
    // The catch-all rule. A collection somebody adds next year is locked until
    // it is deliberately opened, rather than being open until noticed.
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(getDoc(doc(db, 'admin/settings')));
    await assertFails(setDoc(doc(db, 'admin/settings'), { anything: true }));
    await assertFails(setDoc(doc(db, 'analytics/event-1'), { anything: true }));
    await assertFails(getDoc(doc(db, `users/${ALICE}/secrets/api-key`)));
  });
});

// ===========================================================================
// OWNERSHIP
// ===========================================================================

describe('a user can work with their own cycles', () => {
  it('creates, reads, updates and deletes their own cycle', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    const ref = doc(db, `users/${ALICE}/cycles/cycle-1`);

    await assertSucceeds(setDoc(ref, validCycle(ALICE)));
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(
      setDoc(ref, {
        ...validCycle(ALICE),
        status: 'awaiting-outcomes',
        updatedAt: '2026-01-02T10:00:00.000Z',
      }),
    );
    await assertSucceeds(deleteDoc(ref));
  });

  it('lists only their own cycles', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertSucceeds(setDoc(doc(db, `users/${ALICE}/cycles/cycle-1`), validCycle(ALICE)));
    await assertSucceeds(getDocs(collection(db, `users/${ALICE}/cycles`)));
  });
});

describe('a user cannot touch anybody else', () => {
  beforeEach(async () => {
    // Seed one of Alice's cycles with the rules bypassed, so the tests below
    // are about access control rather than about whether the document exists.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `users/${ALICE}/cycles/cycle-1`), validCycle(ALICE));
      await setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-1`), validEvent());
    });
  });

  it('cannot read another user\'s cycle', async () => {
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(getDoc(doc(db, `users/${ALICE}/cycles/cycle-1`)));
  });

  it('cannot list another user\'s cycles', async () => {
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(getDocs(collection(db, `users/${ALICE}/cycles`)));
  });

  it('cannot read another user\'s event history', async () => {
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(getDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-1`)));
    await assertFails(getDocs(collection(db, `users/${ALICE}/cycles/cycle-1/events`)));
  });

  it('cannot write into another user\'s space', async () => {
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/cycle-2`), validCycle(MALLORY, 'cycle-2')),
    );
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-2`), validEvent('event-2')),
    );
  });

  it('cannot delete another user\'s cycle', async () => {
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(deleteDoc(doc(db, `users/${ALICE}/cycles/cycle-1`)));
  });

  it('cannot claim a document belongs to somebody else', async () => {
    // Writing into your own space, but stamping another user's id on the
    // payload. Any later code that trusted `ownerId` would then be reading a
    // value the attacker chose.
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(
      setDoc(doc(db, `users/${MALLORY}/cycles/cycle-9`), validCycle(ALICE, 'cycle-9')),
    );
  });

  it('cannot transfer a cycle to itself by updating the owner', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), `users/${MALLORY}/cycles/cycle-3`),
        validCycle(MALLORY, 'cycle-3'),
      );
    });
    const db = testEnv.authenticatedContext(MALLORY).firestore();
    await assertFails(
      setDoc(doc(db, `users/${MALLORY}/cycles/cycle-3`), {
        ...validCycle(MALLORY, 'cycle-3'),
        ownerId: ALICE,
      }),
    );
  });
});

// ===========================================================================
// THE APPEND-ONLY GUARANTEE
// ===========================================================================

describe('history cannot be rewritten', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `users/${ALICE}/cycles/cycle-1`), validCycle(ALICE));
      await setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-1`), validEvent());
    });
  });

  it('lets the owner append a new event', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-2`), {
        id: 'event-2',
        at: '2026-01-02T10:00:00.000Z',
        type: 'prior.committed',
      }),
    );
  });

  it('refuses to let even the owner edit an event that already exists', async () => {
    // The point of the whole design. If this rule were absent, a user could
    // move a threshold after seeing the results and the record would show it
    // had always been that way. The database refuses, so the timestamp on a
    // committed prior means something.
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-1`), {
        ...validEvent(),
        type: 'question.set',
      }),
    );
  });

  it('refuses an event whose id disagrees with its document id', async () => {
    // Otherwise the log could hold two records that disagree about which event
    // they are, and replay order would depend on which field you trusted.
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-7`), validEvent('event-99')),
    );
  });

  it('refuses an event missing its required fields', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-8`), { id: 'event-8' }),
    );
  });

  it('still allows the owner to erase their own data', async () => {
    // Permanence of the record must not become a trap. A user deleting their
    // own history is exercising a right, not rewriting the past.
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertSucceeds(deleteDoc(doc(db, `users/${ALICE}/cycles/cycle-1/events/event-1`)));
    await assertSucceeds(deleteDoc(doc(db, `users/${ALICE}/cycles/cycle-1`)));
  });
});

// ===========================================================================
// SHAPE VALIDATION
// ===========================================================================

describe('malformed documents are refused at the door', () => {
  it('refuses a cycle missing required fields', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/bad-1`), { id: 'bad-1', ownerId: ALICE }),
    );
  });

  it('refuses an unknown status', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/bad-2`), {
        ...validCycle(ALICE, 'bad-2'),
        status: 'definitely-finished-honest',
      }),
    );
  });

  it('refuses an unexpected schema version', async () => {
    // Stops a future or forged client writing a shape this code cannot read.
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/bad-3`), {
        ...validCycle(ALICE, 'bad-3'),
        schemaVersion: 99,
      }),
    );
  });

  it('refuses an absurdly long title', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(doc(db, `users/${ALICE}/cycles/bad-4`), {
        ...validCycle(ALICE, 'bad-4'),
        title: 'x'.repeat(201),
      }),
    );
  });

  it('refuses unexpected fields on the user profile', async () => {
    const db = testEnv.authenticatedContext(ALICE).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users/${ALICE}`), {
        preferences: { theme: 'light' },
        updatedAt: '2026-01-01T10:00:00.000Z',
        schemaVersion: 1,
      }),
    );
    // A profile is preferences and nothing else. Anything extra is refused, so
    // the document cannot quietly grow into a second copy of the user's identity.
    await assertFails(
      setDoc(doc(db, `users/${ALICE}`), {
        preferences: { theme: 'light' },
        updatedAt: '2026-01-01T10:00:00.000Z',
        schemaVersion: 1,
        role: 'admin',
      }),
    );
  });
});
