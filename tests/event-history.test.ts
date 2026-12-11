import { describe, expect, it } from "vitest";
import { emptyEventHistory, EVENT_HISTORY_LIMIT, reconcileEventHistory, restoreEventHistory, seeEvents, appendEvents, unseenSeverity, classifyEvent, eventIssue, eventFiltersActive, filterEvents, noEventFilters, type EventFilters, type EventSignal } from "../src/lib/event-history";
const failure: EventSignal = { source: "repository:sample/alpha", repository: "sample/alpha", severity: "error", message: "Temporary failure", recovery: "Sync recovered" };
describe("diagnostic event history", () => {
  it("deduplicates failed polls even after restore; records one recovery and a later failure", () => {
    let state = reconcileEventHistory(emptyEventHistory(), [failure], 1);
    state = reconcileEventHistory(restoreEventHistory(JSON.parse(JSON.stringify(state))), [failure], 2);
    expect(state.entries).toHaveLength(1);
    state = reconcileEventHistory(state, [], 3, new Set([failure.source]));
    expect(state.entries.map(item => [item.severity, item.message])).toEqual([["error", "Temporary failure"], ["info", "Sync recovered"]]);
    state = reconcileEventHistory(state, [], 4);
    expect(state.entries).toHaveLength(2);
    state = reconcileEventHistory(state, [failure], 5);
    expect(state.entries).toHaveLength(3);
    expect(reconcileEventHistory(state, [], 6, new Set()).entries).toHaveLength(3); // Deselection is not a recovery.
  });
  it("keeps fingerprints for all active sources independently of the retained timeline", () => {
    const signals = Array.from({ length: 110 }, (_, i) => ({ ...failure, source: `repository:sample/${i}` }));
    let state = reconcileEventHistory(emptyEventHistory(), signals, 1);
    state = seeEvents(state, state.entries.map(item => item.id));
    const ids = state.entries.map(item => item.id);
    state = reconcileEventHistory(restoreEventHistory(JSON.parse(JSON.stringify(state))), signals, 2);
    expect(state.entries.map(item => item.id)).toEqual(ids);
    expect(state.entries.every(item => item.seen)).toBe(true);
  });
  it("only acknowledges a displayed snapshot; bounds the history and validates saved content", () => {
    let state = reconcileEventHistory(emptyEventHistory(), [failure], 1);
    const displayed = state.entries.map(item => item.id);
    for (let i = 0; i < 110; i++) state = reconcileEventHistory(state, [{ ...failure, message: `Failure ${i}` }], i + 2);
    state = seeEvents(state, displayed);
    expect(state.entries).toHaveLength(EVENT_HISTORY_LIMIT);
    expect(state.entries.every(item => !item.seen)).toBe(true);
    expect(restoreEventHistory({ entries: [{ severity: "error" }], active: [null] })).toEqual(emptyEventHistory());
    expect(seeEvents(state, [state.entries[0]!.id]).entries.filter(item => item.seen)).toHaveLength(1);
    expect(emptyEventHistory().entries).toEqual([]); // A fresh account has no shared mutable state.
  });
});

it("records foreground info as seen, preserving background info and severity precedence", () => {
  const info: EventSignal = { source: "movement", severity: "info", message: "Moved" };
  let state = appendEvents(emptyEventHistory(), [info], 1, true);
  expect(state.entries).toHaveLength(1); expect(state.entries[0]!.seen).toBe(true); expect(unseenSeverity(state.entries)).toBeNull();
  state = appendEvents(state, [info], 2, false);
  expect(unseenSeverity(state.entries)).toBe("info");
  state = appendEvents(state, [{ ...info, severity: "warning" }], 3, true);
  expect(unseenSeverity(state.entries)).toBe("warning");
  state = appendEvents(state, [failure], 4, true);
  expect(unseenSeverity(state.entries)).toBe("error");
  state = seeEvents(state, [state.entries.at(-1)!.id]); expect(unseenSeverity(state.entries)).toBe("warning");
  expect(state.entries[1]!.seen).toBe(false); // Returning to foreground never clears earlier background info.
  state = reconcileEventHistory(reconcileEventHistory(emptyEventHistory(), [failure], 5), [], 6, undefined, true);
  expect(state.entries.at(-1)!.seen).toBe(true); // Foreground recovery is information too.
});

it("combines several projects recovering in one pass into one info event; one project keeps its text (#434)", () => {
  const failures = ["sample/alpha", "sample/beta", "sample/gamma"].map(repository => ({ ...failure, source: `repository:${repository}`, repository }));
  const combine = (items: EventSignal[]): EventSignal => ({ source: "recovery", severity: "info", repository: items.map(item => item.repository).join(", "), message: `Sync recovered for ${items.length} projects` });
  const scope = new Set(failures.map(item => item.source));
  let state = reconcileEventHistory(emptyEventHistory(), failures, 1, scope, false, combine);
  state = reconcileEventHistory(state, [], 2, scope, false, combine);
  const recoveries = state.entries.filter(item => item.severity === "info");
  expect(recoveries).toEqual([expect.objectContaining({ source: "recovery", message: "Sync recovered for 3 projects", repository: "sample/alpha, sample/beta, sample/gamma", timestamp: 2 })]);
  expect(state.active).toEqual([]);
  state = reconcileEventHistory(state, [failures[0]!], 3, scope, false, combine);
  state = reconcileEventHistory(state, [], 4, scope, false, combine);
  expect(state.entries.at(-1)).toMatchObject({ source: failures[0]!.source, repository: "sample/alpha", message: "Sync recovered" });
  // Partial recovery: only the cleared sources are combined, the remaining failure stays active.
  state = reconcileEventHistory(state, failures, 5, scope, false, combine);
  state = reconcileEventHistory(state, [failures[2]!], 6, scope, false, combine);
  expect(state.entries.at(-1)).toMatchObject({ message: "Sync recovered for 2 projects", repository: "sample/alpha, sample/beta" });
  expect(state.active.map(item => item.source)).toEqual([failures[2]!.source]);
});

describe("event classification and filters (#490)", () => {
  const base = { severity: "info" as const, message: "x", id: 1, timestamp: 1, seen: true };
  it("derives status subtypes from structured from/to", () => {
    const kind = (from: any, to: any) => classifyEvent({ ...base, source: "issue:sample/alpha:1", from, to }).kind;
    expect(kind("backlog", "progress")).toBe("started");
    expect(kind("progress", "integration")).toBe("integration");
    expect(kind("integration", "closed")).toBe("closed");
    expect(kind("closed", "backlog")).toBe("reopened");
    expect(kind("progress", "backlog")).toBe("returned");
  });
  it("classifies old saved events without structured fields, in both languages, and unknown sources", () => {
    const old = restoreEventHistory({ active: [], entries: [
      { source: "issue:sample/alpha:9", severity: "info", repository: "sample/alpha", message: "#12: Fix · A · B · Backlog → Pågående", id: 1, timestamp: 1, seen: true },
      { source: "issue:sample/alpha:9", severity: "info", repository: "sample/alpha", message: "#12: Fix · In progress → Awaiting integration", id: 2, timestamp: 1, seen: true },
      { source: "issue:sample/alpha:9", severity: "info", repository: "sample/alpha", message: "Unparseable", id: 3, timestamp: 1, seen: true, issue: -4, from: "bogus" },
      { source: "mystery", severity: "warning", message: "?", id: 4, timestamp: 1, seen: true },
      { source: "repository:sample/alpha", severity: "error", message: "Down", id: 5, timestamp: 1, seen: true },
      { source: "repository:sample/alpha", severity: "info", message: "Back", id: 6, timestamp: 1, seen: true },
      { source: "timer:sample/alpha", severity: "warning", message: "t", id: 7, timestamp: 1, seen: true },
    ] }).entries;
    expect(old.map(item => classifyEvent(item).kind)).toEqual(["started", "integration", "changed", "other", "sync", "recovery", "timer"]);
    expect(eventIssue(old[0]!)).toEqual({ repository: "sample/alpha", number: 12 });
    expect(old[2]).not.toHaveProperty("issue"); expect(old[2]).not.toHaveProperty("from");
    expect(eventIssue({ source: "update", severity: "error", message: "#3: x", repository: "a/b" })).toBeNull();
  });
  it("round-trips structured fields and keeps the history bounded", () => {
    const state = appendEvents(emptyEventHistory(), [{ source: "issue:a/b:1", severity: "info", repository: "a/b", message: "#7: t", issue: 7, from: "backlog", to: "closed" }], 1, true);
    expect(restoreEventHistory(JSON.parse(JSON.stringify(state))).entries[0]).toMatchObject({ issue: 7, from: "backlog", to: "closed" });
    const many = Array.from({ length: EVENT_HISTORY_LIMIT + 20 }, (_, i) => ({ source: "app", severity: "error" as const, message: "m" + i }));
    expect(restoreEventHistory(appendEvents(emptyEventHistory(), many, 1, false)).entries).toHaveLength(EVENT_HISTORY_LIMIT);
  });
  it("filters by severity, category, project (also combined) and text, and reports activity", () => {
    const events = [
      { ...base, id: 1, source: "issue:a/b:1", repository: "a/b", message: "#1: Alpha · Backlog → Closed" },
      { ...base, id: 2, source: "repository:a/c", severity: "error" as const, repository: "a/c", message: "Rate limited" },
      { ...base, id: 3, source: "recovery", repository: "a/b, a/c", message: "Back for 2 projects" },
    ];
    const f = (patch: Partial<EventFilters>) => filterEvents(events, { ...noEventFilters(), ...patch }).map(item => item.id);
    expect(f({})).toEqual([1, 2, 3]);
    expect(f({ severity: "error" })).toEqual([2]);
    expect(f({ category: "recovery" })).toEqual([3]);
    expect(f({ category: "status", repository: "a/b" })).toEqual([1]);
    expect(f({ repository: "a/c" })).toEqual([2, 3]);
    expect(f({ text: "  RATE " })).toEqual([2]);
    expect(f({ text: "nothing" })).toEqual([]);
    expect(eventFiltersActive(noEventFilters())).toBe(false);
    expect(eventFiltersActive({ ...noEventFilters(), text: " " })).toBe(false);
    expect(eventFiltersActive({ ...noEventFilters(), severity: "info" })).toBe(true);
  });
});
