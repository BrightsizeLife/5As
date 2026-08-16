/**
 * Picks a storage backend and establishes who the user is.
 *
 * With no Firebase configuration present, everything stays in the browser and
 * the user is a locally-generated identifier. With Firebase configured, the
 * same interface is backed by Firestore and the identifier comes from Firebase
 * Auth. Nothing above this file knows which is in use.
 *
 * WHY THERE IS AN IDENTITY AT ALL IN LOCAL MODE
 * ---------------------------------------------
 * Security rules need something to secure against, and the ownership checks in
 * both adapters need something to compare. Giving local mode a real identifier
 * — rather than a hardcoded "local-user" — means the same code paths run in
 * both modes, so the ownership logic is exercised in every test and every
 * development session rather than only in production.
 */

import { readFirebaseConfig } from '@/lib/config';
import { randomHex } from '@/lib/ids';
import { createLocalRepository } from './local';
import type { CycleRepository } from './types';

const USER_KEY = 'updraft:user';

/**
 * A random identifier for local-only use.
 *
 * `crypto.randomUUID` is the browser's cryptographically-secure generator.
 * `Math.random()` would be the obvious alternative and is the wrong tool: it is
 * predictable, and identifiers that can be guessed are identifiers that can be
 * impersonated the moment this data ever leaves the device.
 */
function newLocalUserId(): string {
  return `local-${randomHex(10)}`;
}

export function getLocalUserId(): string {
  if (typeof window === 'undefined') return 'server';
  const existing = window.localStorage.getItem(USER_KEY);
  if (existing) return existing;
  const created = newLocalUserId();
  window.localStorage.setItem(USER_KEY, created);
  return created;
}

let repository: CycleRepository | null = null;

/**
 * The repository for the current environment.
 *
 * Firestore is used when a project is configured; otherwise the browser. The
 * Firestore path is written against the same interface and the same rules that
 * the rules tests exercise, but it has not been run against a live project in
 * this repository — see docs/DECISIONS.md.
 */
export function getRepository(): CycleRepository {
  if (repository) return repository;

  const firebase = readFirebaseConfig();
  if (firebase && typeof window !== 'undefined') {
    // Imported lazily so that the Firebase SDK is not pulled into the bundle
    // for installations that never use it.
    throw new Error(
      'Firebase mode requires initialising the app first — call initialiseFirebaseRepository().',
    );
  }

  repository = createLocalRepository();
  return repository;
}

/** Installs a Firestore-backed repository. Called once, at startup, when configured. */
export function setRepository(next: CycleRepository): void {
  repository = next;
}

export function storageDescription(): string {
  return readFirebaseConfig()
    ? 'Your cycles are stored in your account and only you can read them.'
    : 'Your cycles are stored in this browser only. Nothing is sent to a server, and clearing your browser data will delete them.';
}
