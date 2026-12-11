import { describe, expect, it } from "vitest";
import { timeProgressColor, timeProgressFraction, timeProgressStep, timeProgressThresholdMs, timeProgressWakeMs } from "../src/lib/time-progress";

const hour = 3600000;

describe("time progress (#493)", () => {
  it("measures elapsed work against estimate plus overrun", () => {
    expect(timeProgressThresholdMs(hour, 25)).toBe(1.25 * hour);
    expect(timeProgressFraction(0, hour, 25)).toBe(0);
    expect(timeProgressFraction(0.625 * hour, hour, 25)).toBeCloseTo(0.5);
    expect(timeProgressFraction(1.25 * hour, hour, 25)).toBe(1);
    expect(timeProgressFraction(5 * hour, hour, 25)).toBe(1);
    expect(timeProgressFraction(hour, hour, 0)).toBe(1);
  });

  it("falls back to the default overrun and rejects unusable estimates", () => {
    expect(timeProgressThresholdMs(hour, undefined)).toBe(1.25 * hour);
    expect(timeProgressThresholdMs(hour, -5)).toBe(1.25 * hour);
    expect(timeProgressFraction(hour, 0, 25)).toBeNull();
    expect(timeProgressFraction(NaN, hour, 25)).toBeNull();
  });

  it("reaches a full step only once the threshold is passed", () => {
    expect(timeProgressStep(0.999, 0.01)).toBe(0.99);
    expect(timeProgressStep(0.5, 0.01)).toBeCloseTo(0.5);
    expect(timeProgressStep(1, 0.05)).toBe(1);
  });

  it("goes from calm through red to dark red in 5 % steps", () => {
    expect(timeProgressColor(0)).toEqual({ red: 0, deep: 0 });
    expect(timeProgressColor(0.39)).toEqual({ red: 0.467, deep: 0 });
    expect(timeProgressColor(0.75)).toEqual({ red: 1, deep: 0 });
    expect(timeProgressColor(0.9)).toEqual({ red: 1, deep: 0.6 });
    expect(timeProgressColor(1)).toEqual({ red: 1, deep: 1 });
  });

  it("wakes at most once a minute and stops once full", () => {
    // 1 % of a 1.25 h threshold is 45 s, so it waits a full minute.
    expect(timeProgressWakeMs(0, 1.25 * hour)).toBe(60000);
    // 1 % of a 25 h threshold is 15 min: wake at the next step.
    expect(timeProgressWakeMs(60000, 25 * hour)).toBe(15 * 60000 - 60000);
    expect(timeProgressWakeMs(1.25 * hour, 1.25 * hour)).toBe(Infinity);
  });
});
