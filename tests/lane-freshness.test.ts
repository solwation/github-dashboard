import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLaneFreshness, LANE_FRESH_MS } from "../src/lib/lane-freshness";

function setup(tracked = ["sample/a", "sample/b"]) {
  let offline = false;
  const windowEvents = new EventTarget(), documentEvents = new EventTarget();
  const freshness = createLaneFreshness({ tracked: () => tracked, offline: () => offline, windowEvents, documentEvents });
  return { freshness, windowEvents, documentEvents, tracked, disconnect(value: boolean) { offline = value; windowEvents.dispatchEvent(new Event(value ? "offline" : "online")); },
    unchecked: () => [...freshness.unchecked.value] };
}
beforeEach(() => { vi.useFakeTimers({ now: 1_000_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

describe("lane freshness (#553)", () => {
  it("asks for a check once an answer is two minutes old, one repository at a time", () => {
    const { freshness, unchecked } = setup();
    freshness.checked([["sample/a", Date.now()], ["sample/b", Date.now() - 60_000]]);
    expect(unchecked()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(unchecked()).toEqual(["sample/b"]);
    vi.advanceTimersByTime(60_000);
    expect(unchecked()).toEqual(["sample/a", "sample/b"]);
    freshness.checked([["sample/b", Date.now()]]);
    expect(unchecked()).toEqual(["sample/a"]);
    freshness.stop();
  });
  it("keeps the same set while nothing changes, so a regular sync repaints nothing", () => {
    const { freshness } = setup();
    freshness.checked([["sample/a", Date.now()]]);
    const before = freshness.unchecked.value;
    for (let count = 0; count < 20; count++) { vi.advanceTimersByTime(15_000); freshness.checked([["sample/a", Date.now()]]); }
    expect(freshness.unchecked.value).toBe(before);
    freshness.stop();
  });
  it("notices on return that the device slept, before any timer has run", () => {
    for (const type of ["visibilitychange", "resume", "focus", "pageshow"]) {
      const { freshness, windowEvents, documentEvents, unchecked } = setup();
      freshness.checked([["sample/a", Date.now()]]);
      vi.setSystemTime(Date.now() + LANE_FRESH_MS);
      expect(unchecked()).toEqual([]);
      (type === "focus" || type === "pageshow" ? windowEvents : documentEvents).dispatchEvent(new Event(type));
      expect(unchecked()).toEqual(["sample/a"]);
      freshness.stop();
    }
  });
  it("ignores repositories without work in progress or without a known check, and follows the connection", () => {
    const page = setup(["sample/a"]);
    page.freshness.checked([["sample/other", 0]]);
    expect(page.unchecked()).toEqual([]);
    page.disconnect(true);
    expect(page.freshness.offline.value).toBe(true);
    page.disconnect(false);
    expect(page.freshness.offline.value).toBe(false);
    page.freshness.checked([["sample/a", Date.now() + 5000]]); // The device clock was set back.
    expect(page.unchecked()).toEqual(["sample/a"]);
    page.freshness.clear();
    expect(page.unchecked()).toEqual([]);
    page.freshness.stop();
  });
});
