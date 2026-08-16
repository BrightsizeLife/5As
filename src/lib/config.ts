/**
 * ============================================================================
 * CONFIGURATION — and the one prefix that decides what is secret
 * ============================================================================
 *
 * In Next.js, an environment variable named `NEXT_PUBLIC_ANYTHING` is compiled
 * into the JavaScript sent to every browser. A variable without that prefix
 * stays on the server.
 *
 * That is the entire security boundary, and it is eleven characters long. There
 * is no warning when you get it wrong: the app works perfectly, and the secret
 * is simply now in the page source of every visitor. So this file is the only
 * place that reads `process.env`, and it is organised into two clearly labelled
 * halves so that adding a variable to the wrong one looks wrong.
 *
 * WHY THE FIREBASE CONFIG IS NOT A SECRET
 * ---------------------------------------
 * The Firebase keys below are public on purpose. They identify the project;
 * they do not authorise anything. Every Firebase web app ships them, and they
 * are visible in the browser by design. What protects the data is the security
 * rules plus the signed-in user's identity — which is why firestore.rules is
 * where the real work happens, and why "the API key leaked" is not the Firebase
 * threat model.
 *
 * The Anthropic key is the opposite. It authorises spending money, so it lives
 * on the server, is read only in server code, and is never sent to a browser.
 */

// ---------------------------------------------------------------------------
// PUBLIC — compiled into the browser bundle. Nothing secret may go here.
// ---------------------------------------------------------------------------

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

/**
 * Reads the Firebase configuration, or returns null when it is absent.
 *
 * Returning null rather than throwing is deliberate: Updraft is designed to run
 * with no Firebase project at all, storing everything locally. A missing
 * configuration is a supported way to run the app, not a misconfiguration.
 */
export function readFirebaseConfig(): FirebaseConfig | null {
  const config = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };

  const missing = Object.entries(config)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length > 0) return null;
  return config as FirebaseConfig;
}

export const storageMode = (): 'local' | 'firebase' =>
  readFirebaseConfig() ? 'firebase' : 'local';

// ---------------------------------------------------------------------------
// SERVER ONLY — must never be imported into a client component.
// ---------------------------------------------------------------------------

export class ServerConfigError extends Error {
  override name = 'ServerConfigError';
}

/**
 * Reads the Anthropic API key.
 *
 * The guard below is not paranoia. Next.js will happily let a client component
 * import this module; `process.env.ANTHROPIC_API_KEY` would then be undefined
 * in the browser and the failure would look like a mysterious API error rather
 * than what it is. Throwing here turns a confusing runtime symptom into a
 * message that says exactly what went wrong.
 */
export function readAnthropicKey(): string | null {
  if (typeof window !== 'undefined') {
    throw new ServerConfigError(
      'The AI key was read from browser code. It is a server-side secret and must only be ' +
        'used inside an API route. Call /api/assist instead of the provider directly.',
    );
  }
  return process.env.ANTHROPIC_API_KEY ?? null;
}

/**
 * Which model the assistant uses.
 *
 * The default is the most capable current model. That is a deliberate choice
 * rather than a default-shaped accident: the assistant's jobs here are
 * judgement-heavy — reading a methods section for risk of bias, noticing that a
 * question has no comparison group — and those are exactly the jobs where a
 * weaker model produces confident, plausible, wrong answers. Since every output
 * is human-confirmed anyway, the cost of a wrong draft is the user's attention,
 * which is the most expensive thing in the system.
 */
export function readAssistantModel(): string {
  return process.env.UPDRAFT_ASSISTANT_MODEL ?? 'claude-opus-5';
}

/** True when the assistant is available. When false, the app uses its fallbacks. */
export function isAssistantConfigured(): boolean {
  if (typeof window !== 'undefined') return false;
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

// ---------------------------------------------------------------------------
// Branding
// ---------------------------------------------------------------------------

/**
 * The product name lives in one constant so that renaming it is a one-line
 * change rather than an archaeology exercise. "Updraft" was a working title
 * (updating + lift) and is carried forward as the name; see docs/DECISIONS.md.
 */
export const BRAND = {
  name: 'Updraft',
  tagline: 'Think clearly about whether it worked.',
  description:
    'A guided way through the evidence-based practice cycle: ask a sharper question, gather ' +
    'evidence, weigh how good it is, form an honest belief, act, and check what actually happened.',
} as const;
