/**
 * Identifiers and timestamps.
 *
 * Both are here rather than inline so that the engine and the domain reducer
 * can stay pure: nothing in `src/engine` or `src/domain/events.ts` reads a
 * clock or generates randomness, which is what makes them testable by
 * replaying a fixed list of events and getting the same answer every time.
 * Impurity is allowed, but it has to live somewhere you can see it.
 */

/**
 * A random identifier, from the browser's cryptographic generator.
 *
 * Event ids end up as Firestore document paths, and the security rules key
 * off them. `Math.random()` is predictable enough that a determined party
 * could guess ids; `crypto.randomUUID` is not. The cost of using the secure
 * one is nothing, so there is no reason to reach for the other.
 */
export function newId(prefix = 'e'): string {
  return `${prefix}-${randomHex(10)}`;
}

/** Cryptographically random hex, with a fallback for older browsers. */
export function randomHex(bytes: number): string {
  const source = globalThis.crypto;
  if (source && typeof source.randomUUID === 'function') {
    return source.randomUUID().replace(/-/g, '').slice(0, bytes * 2);
  }
  const buffer = new Uint8Array(bytes);
  source.getRandomValues(buffer);
  return Array.from(buffer, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function now(): string {
  return new Date().toISOString();
}

/** A short human-readable date, for timelines. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Days from now, as an ISO timestamp. Used for check-in scheduling. */
export function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export function daysUntil(iso: string): number {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return 0;
  return Math.ceil((target - Date.now()) / 86_400_000);
}
