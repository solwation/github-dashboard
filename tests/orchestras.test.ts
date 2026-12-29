import { describe, expect, it } from "vitest";
import type { Issue, Lane } from "../src/lib/model";
import { groupByOrchestra, isOrchestrasHash, issueOrchestras, listOrchestras, orchestraFromHash, orchestraName, orchestraRoute, progressOrchestras, usesOrchestras } from "../src/lib/orchestras";

const now = Date.parse("2026-12-26T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
let id = 0;
const issue = (labels: string[], extra: Partial<Issue> = {}): Issue => ({ id: ++id, number: id, title: "Fictional", html_url: `https://github.com/sample/x/issues/${id}`, state: "open",
  created_at: ago(600), updated_at: ago(5), closed_at: null, startedAt: ago(120), assignees: [], labels: labels.map(name => ({ name, color: "" })), ...extra });
const lane = (name: string, issues: Issue[], extra: Partial<Lane> = {}): Lane => ({ repo: { id: 1, name, full_name: `sample/${name}`, description: null, private: false, html_url: "", owner: { login: "sample" } }, issues, labels: [], ...extra });

describe("orchestra owner labels (#540)", () => {
  it("reads the name after the prefix and leaves the coordination label alone", () => {
    expect(orchestraName("orkester: vm-opus-5.5-20261104")).toBe("vm-opus-5.5-20261104");
    expect(orchestraName(" Orkester:labels-200 ")).toBe("labels-200");
    for (const label of ["orkester", "orkester:", "orkester:  ", "min orkester: a", "orkestern: a", "owner: a"]) expect(orchestraName(label)).toBeNull();
    expect(issueOrchestras(issue(["bug", "orkester: a", "Orkester: A", "orkester: b"]))).toEqual(["a", "b"]);
  });
});

describe("grouping In progress (#541)", () => {
  it("groups by name with unowned issues last and keeps the column order inside a group", () => {
    const list = [issue([]), issue(["orkester: b"]), issue(["orkester: a"]), issue(["orkester: B"]), issue(["orkester: a", "orkester: b"])];
    expect(groupByOrchestra(list, item => item).map(group => [group.name, group.entries.map(entry => list.indexOf(entry))])).toEqual([["a", [2, 4]], ["b", [1, 3]], [null, [0]]]);
  });
  it("counts only orchestras with issues in progress", () => {
    const issues = [issue(["in-progress", "orkester: b"]), issue(["integration-ready", "orkester: a"]), issue(["in-progress", "orkester: B"]), issue(["orkester: backlog"]),
      issue(["in-progress", "orkester: closed"], { state: "closed" }), issue(["in-progress", "orkester", "orkester: thread"]), issue(["in-progress"])];
    expect(progressOrchestras(issues)).toEqual(["a", "b"]);
    expect(progressOrchestras(issues, { progress: "building" })).toEqual(["a"]);
  });
});

describe("the Orchestras page (#542)", () => {
  it("derives each orchestra's state and sorts the most active first", () => {
    const lanes = [
      lane("one", [issue(["in-progress", "orkester: working"]), issue(["orkester: working"]), issue(["integration-ready", "orkester: handed-off"]), issue(["orkester: planned"])]),
      lane("two", [issue(["in-progress", "orkester: quiet"], { updated_at: ago(90) }), issue(["in-progress", "orkester: Working"], { updated_at: ago(1) }), issue(["orkester: done"], { state: "closed" })]),
      lane("loading", [issue(["in-progress", "orkester: unseen"])], { loading: true }),
    ];
    const result = listOrchestras(lanes, {}, now);
    expect(result.map(item => [item.name, item.state, item.entries.length])).toEqual([["working", "active", 3], ["quiet", "stalled", 1], ["handed-off", "waiting", 1], ["planned", "idle", 1]]);
    expect(result[0]!.entries.map(entry => [entry.lane.repo.name, entry.state])).toEqual([["one", "active"], ["two", "active"], ["one", "idle"]]);
    expect(result[0]!.updatedAt).toBe(now - 60_000);
    // Outdated data awaiting a check cannot show that work has stalled (#553).
    expect(listOrchestras(lanes, {}, now, new Set(["sample/two"])).map(item => item.state)).not.toContain("stalled");
  });
  it("round-trips an orchestra in the address", () => {
    for (const name of ["vm-opus-5.5-20261104", "namn med å/snedstreck"]) {
      expect(isOrchestrasHash(orchestraRoute(name))).toBe(true);
      expect(orchestraFromHash(orchestraRoute(name))).toBe(name);
    }
    expect(isOrchestrasHash("#orchestras")).toBe(true);
    expect(orchestraFromHash("#orchestras")).toBeNull();
    expect(orchestraFromHash("#orchestras/%E0%A4%A")).toBeNull();
    for (const hash of ["", "#overview", "#orchestras/a/b", "#orchestrasx"]) expect(isOrchestrasHash(hash)).toBe(false);
  });
});

describe("usesOrchestras (#546)", () => {
  const lane = (labels: string[], issueLabels: string[] = []) => ({ labels: labels.map(name => ({ name, color: "" })), issues: [{ labels: issueLabels.map(name => ({ name, color: "" })) }] }) as unknown as Parameters<typeof usesOrchestras>[0];
  it("follows the repository's orchestra labels, not other coordination labels", () => {
    expect(usesOrchestras(lane(["bug", "Orkester"]))).toBe(true);
    expect(usesOrchestras(lane(["orkester: a"]))).toBe(true);
    expect(usesOrchestras(lane([], ["orkester: a"]))).toBe(true);
    expect(usesOrchestras(lane(["agent-coordination", "orkestern", "bug"], ["in-progress"]))).toBe(false);
  });
});
