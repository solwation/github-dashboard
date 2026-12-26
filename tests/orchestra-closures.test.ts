import { describe, expect, it } from "vitest";
import type { Issue, Lane, RepositoryIssueEvent } from "../src/lib/model";
import { carriedOwners, orchestraClosures, orchestraHistory } from "../src/lib/orchestra-closures";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
let next = 1;
const event = (id: number, minute: number, type: string, label?: string) =>
  ({ id: next++, event: type, created_at: at(minute), issue: { id }, ...(label ? { label: { name: label } } : {}) }) as unknown as RepositoryIssueEvent;
const issue = (id: number, fields: Partial<Issue> = {}) => ({ id, number: id, title: "", html_url: "", state: "closed", created_at: at(0), updated_at: at(0), closed_at: at(10), labels: [], assignees: [], ...fields }) as Issue;
const label = (name: string) => ({ name, color: "" });
const lane = (name: string, issues: Issue[]) => ({ repo: { full_name: name }, issues, labels: [] }) as unknown as Lane;
const counts = (lanes: Lane[], histories: Map<string, ReturnType<typeof orchestraHistory>>) =>
  Object.fromEntries([...orchestraClosures(lanes, histories)].map(([key, item]) => [key, Object.fromEntries(item.repositories)]));

describe("closed issues per orchestra (#544)", () => {
  it("credits the owner at closing although its label is removed around it", () => {
    const history = orchestraHistory([
      event(1, 1, "labeled", "orkester: Alpha"), event(1, 10, "closed"), event(1, 11, "unlabeled", "orkester: Alpha"),
      event(2, 1, "labeled", "orkester: alpha"), event(2, 9, "unlabeled", "orkester: alpha"), event(2, 10, "closed"),
      // Released well before someone else closed it, taken over, or never owned.
      event(3, 1, "labeled", "orkester: alpha"), event(3, 2, "unlabeled", "orkester: alpha"), event(3, 63, "closed"),
      event(4, 1, "labeled", "orkester: alpha"), event(4, 2, "unlabeled", "orkester: alpha"), event(4, 3, "labeled", "orkester: beta"), event(4, 10, "closed"),
      event(5, 10, "closed"), event(6, 1, "labeled", "orkester"), event(6, 10, "closed"),
    ].reverse());
    expect(counts([lane("a/b", [])], new Map([["a/b", history]]))).toEqual({ alpha: { "a/b": 2 }, beta: { "a/b": 1 } });
    expect(history.started.get("alpha")).toEqual({ name: "Alpha", at: Date.parse(at(1)) });
  });
  it("drops reopened issues and counts an issue closed twice once", () => {
    const history = orchestraHistory([
      event(1, 1, "labeled", "orkester: a"), event(1, 2, "closed"), event(1, 3, "reopened"),
      event(2, 1, "labeled", "orkester: a"), event(2, 2, "closed"), event(2, 3, "reopened"), event(2, 4, "closed"),
      event(3, 1, "labeled", "orkester: a"), event(3, 2, "closed"),
    ]);
    // Issue 3 was reopened after the events were collected.
    expect(counts([lane("a/b", [issue(3, { state: "open", closed_at: null })])], new Map([["a/b", history]]))).toEqual({ a: { "a/b": 1 } });
  });
  it("adds closings the board saw after the events, without counting one twice", () => {
    const history = orchestraHistory([event(1, 1, "labeled", "orkester: a"), event(1, 10, "closed")]);
    const board = lane("a/b", [issue(1, { closedOwners: ["a"] }), issue(2, { closedOwners: ["a"] }), issue(3, { labels: [label("orkester: b")] }), issue(4, { closedOwners: ["a"], labels: [label("orkester")] })]);
    expect(counts([board, lane("c/d", [issue(9, { closedOwners: ["a"] })])], new Map([["a/b", history]]))).toEqual({ a: { "a/b": 2 }, b: { "a/b": 1 } });
  });
  it("carries the owners the board last saw through closing and label removal", () => {
    const open = issue(1, { state: "open", closed_at: null, labels: [label("orkester: a")] });
    expect(carriedOwners(issue(1), open)).toEqual(["a"]);
    expect(carriedOwners(issue(1), issue(1, { closedOwners: ["a"] }))).toEqual(["a"]);
    expect(carriedOwners(issue(1, { closed_at: at(20) }), issue(1, { closedOwners: ["a"] }))).toBeUndefined();
    expect(carriedOwners(open, undefined)).toBeUndefined();
    expect(carriedOwners(issue(1), undefined)).toBeUndefined();
  });
});
