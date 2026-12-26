import { describe, expect, it, vi } from "vitest";
import { OrchestraEvents, ORCHESTRA_EVENTS_FRESH_MS, ORCHESTRA_EVENTS_RETRY_MS, type OrchestraEventsClient } from "../src/lib/orchestra-events";
import type { OrchestraHistory } from "../src/lib/orchestra-closures";

const now = Date.UTC(2026, 5, 30), day = 86_400_000;
const event = (id: number, ageMs: number, type = "closed", issue: object = { id }) => ({ id, event: type, created_at: new Date(now - ageMs).toISOString(), issue });
function setup(pages: Record<string, unknown>, extra: Partial<OrchestraEventsClient> = {}) {
  const request = vi.fn(async (path: string) => {
    if (!(path in pages)) throw new Error("missing");
    return pages[path] as { data: never; next: string | null };
  });
  const histories = new Map<string, OrchestraHistory>();
  const events = new OrchestraEvents({ request, ...extra } as OrchestraEventsClient, (name, history) => histories.set(name, history));
  return { events, request, histories };
}
const first = (repo: string) => `/repos/${repo}/issues/events?per_page=100`;

describe("events for the closed counts (#544)", () => {
  it("reads pages until they are older than 30 days and leaves out pull requests", async () => {
    const { events, request, histories } = setup({
      [first("a/b")]: { data: [event(5, 1000), event(4, 2000, "closed", { id: 4, pull_request: {} }), event(3, day)], next: "p2" },
      p2: { data: [event(2, 29 * day), event(1, 31 * day)], next: "p3" }, p3: { data: [event(0, 32 * day)], next: "p4" },
    });
    await events.refresh(["a/b"], now);
    expect(request.mock.calls.map(call => call[0])).toEqual([first("a/b"), "p2", "p3"]);
    expect([...histories.get("a/b")!.closings.keys()].sort()).toEqual([2, 3, 5]);
    expect(histories.get("a/b")!.complete).toBe(true);
  });
  it("then fetches only newer events, at most every five minutes", async () => {
    const pages: Record<string, unknown> = { [first("a/b")]: { data: [event(3, day)], next: null } };
    const { events, request, histories } = setup(pages);
    await events.refresh(["a/b"], now);
    pages[first("a/b")] = { data: [event(9, 0), event(3, day)], next: "older" };
    await events.refresh(["a/b"], now + ORCHESTRA_EVENTS_FRESH_MS - 1);
    expect(request).toHaveBeenCalledTimes(1);
    await events.refresh(["a/b"], now + ORCHESTRA_EVENTS_FRESH_MS);
    expect(request).toHaveBeenCalledTimes(2);
    expect(histories.get("a/b")).toMatchObject({ complete: true });
    expect(histories.get("a/b")!.closings.size).toBe(2);
  });
  it("continues from events Statistics collected, and keeps that they were cut off", async () => {
    const { events, request, histories } = setup({ [first("a/b")]: { data: [event(9, 0), event(3, day)], next: "older" } });
    events.seed("a/b", [event(3, day)] as never, false, now - day);
    await events.refresh(["a/b"], now);
    expect(request).toHaveBeenCalledTimes(1);
    expect(histories.get("a/b")).toMatchObject({ complete: false });
    events.seed("a/b", [], true, now - 1);
    expect(histories.get("a/b")!.closings.size).toBe(2);
  });
  it("spares a low quota, waits after a failure and ignores results after dispose", async () => {
    const low = setup({}, { rateLimit: () => ({ remaining: 900, limit: 5000, resetAt: 0 }) });
    await low.events.refresh(["a/b"], now);
    expect(low.request).not.toHaveBeenCalled();
    const failing = setup({ [first("c/d")]: { data: [], next: null } });
    await failing.events.refresh(["a/b", "c/d"], now);
    expect([...failing.histories.keys()]).toEqual(["c/d"]);
    await failing.events.refresh(["a/b"], now + ORCHESTRA_EVENTS_RETRY_MS - 1);
    expect(failing.request).toHaveBeenCalledTimes(2);
    const gone = setup({ [first("a/b")]: { data: [], next: null } });
    const loading = gone.events.refresh(["a/b"], now); gone.events.dispose(); await loading;
    expect(gone.histories.size).toBe(0);
  });
});
