/**
 * rn e2e harness — fixtures, assertions and step markers the scenarios share.
 * Wallets are created in rgb-lib-harness.ts.
 */
import { Platform } from 'react-native';

import { emit } from './marker';

// ── Fixtures ─────────────────────────────────────────────────────────────────

/**
 * The rn half of `e2e-fixtures.json` (§6.0k), handed to the app as a deep-link
 * parameter — the app cannot read the host filesystem, and env vars are baked
 * into the bundle at build time, which would make a re-provisioned stack
 * require a rebuild.
 */
export interface E2EFixtures {
  platform: 'rn';
  generatedAt: string;
  BRIDGE_URL: string;
  INDEXER_URL: string;
  PROXY_ENDPOINT: string;
  /** Present only when the stack was started with VSS=1. */
  VSS_URL?: string;
}

/**
 * Fixture URLs are written as `127.0.0.1` (they describe the host). From the
 * Android emulator the host is `10.0.2.2`.
 */
export function hostUrl(url: string): string {
  if (Platform.OS !== 'android') return url;
  return url.replace('127.0.0.1', '10.0.2.2').replace('localhost', '10.0.2.2');
}

// ── Assertions ───────────────────────────────────────────────────────────────

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`assertion failed: ${message}`);
}

/** JSON that keeps bigint amounts exact, as decimal strings. */
export function jsonText(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? v.toString() : v));
}

export function assertEq<T>(actual: T, expected: T, what: string): void {
  if (actual !== expected) {
    const show = (v: unknown) => (typeof v === 'bigint' ? `${v}n` : jsonText(v));
    throw new Error(`${what}: expected ${show(expected)}, got ${show(actual)}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Poll until `fn` returns a truthy value.
 *
 * Regtest is asynchronous (block indexing, transfer settlement), and a fixed
 * sleep is either flaky or slow. The label is carried into the timeout message,
 * so a failure names what never happened.
 */
export async function waitFor<T>(
  label: string,
  fn: () => Promise<T | null | undefined | false>,
  opts: { attempts?: number; delayMs?: number; onAttempt?: (i: number) => Promise<void> } = {}
): Promise<T> {
  const { attempts = 60, delayMs = 2000, onAttempt } = opts;
  let lastError = '';
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const value = await fn();
      if (value) return value as T;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    if (onAttempt) await onAttempt(i).catch(() => undefined);
    await sleep(delayMs);
  }
  throw new Error(
    `timed out waiting for ${label} after ${attempts} attempts` +
      (lastError ? ` (last error: ${lastError})` : '')
  );
}

// ── Scenario plumbing ────────────────────────────────────────────────────────

export function makeStep(scenario: string) {
  return async function step<T>(
    name: string,
    fn: () => Promise<T>,
    evidence?: (value: T) => unknown
  ): Promise<T> {
    const started = Date.now();
    try {
      const value = await fn();
      emit({
        t: 'step',
        scenario,
        step: name,
        ok: true,
        ms: Date.now() - started,
        value: evidence ? evidence(value) : undefined,
      });
      return value;
    } catch (e) {
      emit({
        t: 'step',
        scenario,
        step: name,
        ok: false,
        ms: Date.now() - started,
        error: e instanceof Error ? (e.stack ?? e.message) : String(e),
      });
      throw e;
    }
  };
}
