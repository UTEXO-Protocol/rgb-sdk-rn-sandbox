/**
 * rn e2e orchestrator (MIGRATION-PLAN-v3 §6.0m).
 *
 * Two wallets for L1–L9, which share state: later scenarios need what the
 * earlier ones produce (L1's funded wallets, L2's asset). A scenario that fails
 * is recorded and the run continues, so one failure does not hide the others.
 *
 * Standalone scenarios (M1) need no regtest stack and run first, only when
 * `only` names them: M1 contacts the real mainnet servers.
 *
 * Everything observable leaves through `emit()` — the screen renders the same
 * markers the host runner scrapes, so what a human sees and what CI decides on
 * cannot disagree.
 */
import { emit, emitLog, flushMarkers, setMarkerSink, type Marker } from './marker';
import { makeStep, type E2EFixtures } from './harness';
import {
  bootRgbLibWallet,
  rgbLibUnlockParams,
  setBridge,
  type RgbLibScenarioContext,
} from './rgb-lib-harness';
import { scenarioL1 } from './scenarios/l1-rgb-lib-onchain';
import { scenarioL2 } from './scenarios/l2-rgb-lib-assets';
import { scenarioL3 } from './scenarios/l3-rgb-lib-bfa-burn';
import { scenarioL4 } from './scenarios/l4-rgb-lib-backup';
import { scenarioL5 } from './scenarios/l5-rgb-lib-begin-end';
import { scenarioL6 } from './scenarios/l6-rgb-lib-webrgb-v02';
import { scenarioL7 } from './scenarios/l7-rgb-lib-vss';
import { scenarioL8 } from './scenarios/l8-rgb-lib-vss-conflicts';
import { scenarioL9 } from './scenarios/l9-rgb-lib-backup-and-vss';
import { scenarioM1 } from './scenarios/m1-mainnet-init';

interface Scenario {
  id: string;
  title: string;
  run: (ctx: RgbLibScenarioContext) => Promise<void>;
}

const SCENARIOS: Scenario[] = [
  { id: 'L1', title: 'rgb-lib wallet, BTC & sendBtc', run: scenarioL1 },
  { id: 'L2', title: 'rgb-lib asset issue & sends', run: scenarioL2 },
  { id: 'L3', title: 'rgb-lib BFA burn path', run: scenarioL3 },
  { id: 'L4', title: 'rgb-lib backup & restore', run: scenarioL4 },
  { id: 'L5', title: 'rgb-lib prepare, approve, submit', run: scenarioL5 },
  { id: 'L6', title: 'rgb-lib WebRGB 0.2 & mainnet schemas', run: scenarioL6 },
  { id: 'L7', title: 'rgb-lib VSS backup & restore', run: scenarioL7 },
  { id: 'L8', title: 'rgb-lib VSS conflicts & failures', run: scenarioL8 },
  { id: 'L9', title: 'rgb-lib password backup with VSS', run: scenarioL9 },
];

/** Without the regtest wallets; run only when `only` names them. */
const STANDALONE: { id: string; title: string; run: (step: ReturnType<typeof makeStep>) => Promise<void> }[] = [
  { id: 'M1', title: 'mainnet wallet initializes (internet, opt-in)', run: scenarioM1 },
];

export const SCENARIO_IDS = [...SCENARIOS, ...STANDALONE].map((s) => s.id);

export interface RunOptions {
  fixtures: unknown;
  /** Subset of scenario ids to run, e.g. ['L1','L7']. Defaults to all. */
  only?: string[];
  /** Host marker sink (`http://10.0.2.2:<port>`); omit to run screen-only. */
  sink?: string | null;
  /** Mirror every marker into the on-screen log. */
  onMarker?: (marker: Marker) => void;
}

export interface RunSummary {
  ok: boolean;
  passed: number;
  failed: number;
  failures: string[];
  ms: number;
}

export async function runE2E(opts: RunOptions): Promise<RunSummary> {
  const started = Date.now();
  setMarkerSink(opts.sink ?? null);
  const selected = opts.only?.length
    ? SCENARIOS.filter((s) => opts.only!.includes(s.id))
    : SCENARIOS;
  const standalone = STANDALONE.filter((s) => opts.only?.includes(s.id));

  const send = (marker: Marker) => {
    emit(marker);
    opts.onMarker?.(marker);
  };

  send({
    t: 'run',
    startedAt: new Date().toISOString(),
    scenarios: [...standalone, ...selected].map((s) => s.id),
  });

  const failures: string[] = [];
  let passed = 0;
  let ctx: RgbLibScenarioContext;

  for (const scenario of standalone) {
    const scenarioStarted = Date.now();
    try {
      await scenario.run(makeStep(scenario.id));
      passed += 1;
      send({ t: 'scenario', scenario: scenario.id, ok: true, ms: Date.now() - scenarioStarted });
    } catch (e) {
      const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
      failures.push(`${scenario.id} (${scenario.title}): ${e instanceof Error ? e.message : String(e)}`);
      send({ t: 'scenario', scenario: scenario.id, ok: false, ms: Date.now() - scenarioStarted, error });
    }
  }

  if (selected.length === 0) {
    const summary: RunSummary = { ok: failures.length === 0, passed, failed: failures.length, failures, ms: Date.now() - started };
    send({ t: 'done', ok: summary.ok, passed, failed: summary.failed, ms: summary.ms, failures });
    await flushMarkers();
    return summary;
  }

  try {
    const fx = opts.fixtures as E2EFixtures;
    if (!fx || typeof fx !== 'object') throw new Error('e2e fixtures missing — pass ?fx=<uri-encoded json>');
    const unlockParams = rgbLibUnlockParams(fx);
    setBridge(fx);
    const sender = await bootRgbLibWallet(unlockParams, { label: 'sender' });
    const receiver = await bootRgbLibWallet(unlockParams, { label: 'receiver' }).catch(async (e) => {
      await sender.wallet.dispose().catch(() => undefined);
      throw e;
    });
    emitLog(`rgb-lib wallets booted — sender=${sender.storageDirPath} receiver=${receiver.storageDirPath}`);
    ctx = { fx, unlockParams, sender, receiver, state: {}, step: makeStep('boot') };
  } catch (e) {
    const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
    send({ t: 'scenario', scenario: 'boot', ok: false, ms: Date.now() - started, error });
    failures.push(`boot: ${error}`);
    const summary: RunSummary = {
      ok: false,
      passed,
      failed: failures.length,
      failures,
      ms: Date.now() - started,
    };
    send({ t: 'done', ok: false, passed, failed: summary.failed, ms: summary.ms, failures });
    await flushMarkers();
    return summary;
  }

  for (const scenario of selected) {
    const scenarioStarted = Date.now();
    try {
      // Same object, new step: L4 replaces `sender` and teardown must see it.
      ctx.step = makeStep(scenario.id);
      await scenario.run(ctx);
      passed += 1;
      send({
        t: 'scenario',
        scenario: scenario.id,
        ok: true,
        ms: Date.now() - scenarioStarted,
      });
    } catch (e) {
      const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
      failures.push(`${scenario.id} (${scenario.title}): ${e instanceof Error ? e.message : String(e)}`);
      send({
        t: 'scenario',
        scenario: scenario.id,
        ok: false,
        ms: Date.now() - scenarioStarted,
        error,
      });
    }
  }

  // Teardown is an assertion too: dispose must be observable (§7a.3 A).
  try {
    for (const { wallet } of [ctx.sender, ctx.receiver]) {
      if (!wallet.isDisposed()) await wallet.dispose();
      if (!wallet.isDisposed()) throw new Error('isDisposed() is false after dispose()');
    }
    send({ t: 'scenario', scenario: 'teardown', ok: true, ms: 0 });
  } catch (e) {
    const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
    failures.push(`teardown: ${error}`);
    send({ t: 'scenario', scenario: 'teardown', ok: false, ms: 0, error });
  }

  const summary: RunSummary = {
    ok: failures.length === 0,
    passed,
    failed: failures.length,
    failures,
    ms: Date.now() - started,
  };
  send({
    t: 'done',
    ok: summary.ok,
    passed: summary.passed,
    failed: summary.failed,
    ms: summary.ms,
    failures: summary.failures,
  });
  await flushMarkers();
  return summary;
}
