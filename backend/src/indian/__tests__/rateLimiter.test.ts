/**
 * Yahoo Rate Limiter — Unit Tests
 *
 * Tests the global 429 cooldown singleton that coordinates all concurrent
 * Yahoo Finance fetches to prevent thundering-herd re-bursts.
 *
 * These tests use Vitest fake timers — no real network calls or wall-clock delays occur.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { yahooRateLimiter } from "../../../../lib/indian/yahooRateLimiter";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T06:00:00.000Z"));
  yahooRateLimiter.resetForTest();
});

afterEach(() => {
  yahooRateLimiter.resetForTest();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Suite 1: recordRateLimit() cooldown scheduling", () => {
  it("first 429 sets a 30-second cooldown", () => {
    yahooRateLimiter.recordRateLimit();
    expect(yahooRateLimiter.isCoolingDown()).toBe(true);
    const rem = yahooRateLimiter.getRemainingCooldownMs();
    expect(rem).toBeGreaterThanOrEqual(29_000);
    expect(rem).toBeLessThanOrEqual(31_000);
  });

  it("second consecutive 429 doubles the cooldown to ~60 seconds", () => {
    yahooRateLimiter.recordRateLimit(); // hit 1 -> 30s
    yahooRateLimiter.recordRateLimit(); // hit 2 -> 60s
    const rem = yahooRateLimiter.getRemainingCooldownMs();
    expect(rem).toBeGreaterThanOrEqual(59_000);
    expect(rem).toBeLessThanOrEqual(61_000);
  });

  it("third consecutive 429 produces ~120 seconds", () => {
    yahooRateLimiter.recordRateLimit();
    yahooRateLimiter.recordRateLimit();
    yahooRateLimiter.recordRateLimit();
    const rem = yahooRateLimiter.getRemainingCooldownMs();
    expect(rem).toBeGreaterThanOrEqual(119_000);
    expect(rem).toBeLessThanOrEqual(121_000);
  });

  it("cooldown never exceeds 5 minutes (MAX_COOLDOWN_MS)", () => {
    for (let i = 0; i < 10; i++) yahooRateLimiter.recordRateLimit();
    expect(yahooRateLimiter.getRemainingCooldownMs()).toBeLessThanOrEqual(300_000);
  });

  it("isCoolingDown() returns false before any 429 is recorded", () => {
    expect(yahooRateLimiter.isCoolingDown()).toBe(false);
    expect(yahooRateLimiter.getRemainingCooldownMs()).toBe(0);
  });
});

describe("Suite 2: recordSuccess() reset behavior", () => {
  it("clears cooldown and consecutive 429 counter on recordSuccess()", () => {
    yahooRateLimiter.recordRateLimit();
    yahooRateLimiter.recordRateLimit();
    expect(yahooRateLimiter.isCoolingDown()).toBe(true);

    yahooRateLimiter.recordSuccess();
    expect(yahooRateLimiter.isCoolingDown()).toBe(false);
    expect(yahooRateLimiter.getRemainingCooldownMs()).toBe(0);
  });

  it("next recordRateLimit() after recordSuccess() starts a fresh 30-second cooldown", () => {
    yahooRateLimiter.recordRateLimit();
    yahooRateLimiter.recordRateLimit();
    yahooRateLimiter.recordSuccess();

    yahooRateLimiter.recordRateLimit();
    const rem = yahooRateLimiter.getRemainingCooldownMs();
    expect(rem).toBeGreaterThanOrEqual(29_000);
    expect(rem).toBeLessThanOrEqual(31_000);
  });
});

describe("Suite 3: waitIfCoolingDown() blocking and fast-fail behaviour", () => {
  it("resolves true immediately when not in cooldown", async () => {
    await expect(yahooRateLimiter.waitIfCoolingDown()).resolves.toBe(true);
  });

  it("fails fast (returns false) when remaining cooldown exceeds maxWaitMs", async () => {
    yahooRateLimiter.recordRateLimit(); // 30s
    await expect(yahooRateLimiter.waitIfCoolingDown(5_000)).resolves.toBe(false);
  });

  it("fails fast (returns false) when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(yahooRateLimiter.waitIfCoolingDown(undefined, controller.signal)).resolves.toBe(false);
  });

  it("resolves true after cooldown expires under fake timers", async () => {
    yahooRateLimiter.recordRateLimit(); // 30s
    const waitPromise = yahooRateLimiter.waitIfCoolingDown();
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(waitPromise).resolves.toBe(true);
  });
});

describe("Suite 4: resetForTest() state isolation", () => {
  it("clears active cooldown and remaining time after resetForTest()", () => {
    yahooRateLimiter.recordRateLimit();
    yahooRateLimiter.recordRateLimit();
    expect(yahooRateLimiter.isCoolingDown()).toBe(true);

    yahooRateLimiter.resetForTest();
    expect(yahooRateLimiter.isCoolingDown()).toBe(false);
    expect(yahooRateLimiter.getRemainingCooldownMs()).toBe(0);
  });
});
