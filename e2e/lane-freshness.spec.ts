import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { setBoardGrouping, setBoardMode } from "./support/board-grouping";
import { repositoryNotification } from "./support/repository-properties";

// #553: after an absence, In progress issues wait for GitHub's answer before their timeout is judged.
// History calibrates 30 min per issue, so the default 25 % overrun times out after 37.5 min.
const minute = 60000, day = 86400000, base = Date.parse("2026-10-15T10:00:00Z");
const iso = (at: number) => new Date(at).toISOString();
const makeRepo = (id: number, name: string) => ({ id, name, full_name: `sample/${name}`, private: true, html_url: `https://github.com/sample/${name}`, owner: { login: "sample" } });
const alpha = makeRepo(553, "alpha"), beta = makeRepo(554, "beta");
type Work = { number: number; title: string; started?: number; closed?: number };
const work: Record<string, Work[]> = {
  [alpha.full_name]: [{ number: 5, title: "Finished while away", started: 20 }, { number: 6, title: "Still over its time", started: 25 }, { number: 7, title: "Still within its time", started: 1 }],
  [beta.full_name]: [{ number: 5, title: "Beta over its time", started: 30 }],
};

async function open(page: Page, theme = "light") {
  const issues = structuredClone(work);
  const state = { now: base, holding: new Set<string>(), failing: false, waiting: new Map<string, (() => void)[]>(), issues };
  await page.addInitScript(value => {
    localStorage.setItem("issueflow-theme", value);
    const notices: string[] = [];
    class FixtureNotification {
      static permission = "granted";
      static requestPermission = async () => "granted";
      constructor(title: string, options: { body: string }) { notices.push(`${title}: ${options.body}`); }
      close() {}
    }
    Object.assign(window, { Notification: FixtureNotification, notices });
  }, theme);
  await page.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    const repo = [alpha, beta].find(item => url.pathname.startsWith(`/repos/${item.full_name}/`));
    if (repo && state.holding.has(repo.full_name)) await new Promise<void>(resolve => state.waiting.set(repo.full_name, [...state.waiting.get(repo.full_name) ?? [], resolve]));
    if (repo && state.failing) return route.fulfill({ status: 500, json: { message: "Fictional outage" } });
    const list = repo ? issues[repo.full_name]! : [];
    const event = url.pathname.match(/\/issues\/(\d+)\/events$/);
    const found = event ? list.find(item => item.number === Number(event[1])) : undefined;
    const wanted = url.searchParams.get("state");
    const json = (item: Work) => ({ id: repo!.id * 100 + item.number, number: item.number, title: item.title, body: "", comments: 0, state: item.closed ? "closed" : "open",
      labels: [...(item.started && !item.closed ? ["in-progress"] : []), "sp 1"].map(name => ({ name, color: "c5def5" })), assignees: [],
      created_at: iso(base - 35 * day), updated_at: iso(item.closed ?? base - minute), closed_at: item.closed ? iso(item.closed) : null, html_url: `${repo!.html_url}/issues/${item.number}`,
      startedAt: item.closed && !item.started ? iso(item.closed - 30 * minute) : undefined });
    const history = [1, 2, 3].map(number => ({ number, title: `History ${number}`, closed: base - number * day }));
    await route.fulfill({ json: url.pathname === "/user" ? { login: "freshness-fixture", avatar_url: "" }
      : url.pathname === "/user/repos" ? [alpha, beta]
      : event ? found?.started ? [{ id: 1, event: "labeled", label: { name: "in-progress" }, created_at: iso(base - found.started * minute) }] : []
      : repo && url.pathname.endsWith("/issues") ? [...history, ...list].map(json).filter(item => wanted === "all" || item.state === wanted)
      : [] });
  });
  await page.clock.install({ time: base - minute });
  await page.clock.pauseAt(base);
  await page.goto("/");
  await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill("fictional-freshness-token");
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  for (const repo of [alpha, beta]) await page.getByRole("checkbox", { name: repo.full_name }).check();
  await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
  await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false");
  return {
    state,
    hold: () => { for (const repo of [alpha, beta]) state.holding.add(repo.full_name); },
    release(name: string) { state.holding.delete(name); for (const go of state.waiting.get(name) ?? []) go(); state.waiting.delete(name); },
    /** The device slept: due timers fire once, then the page is told it is visible again. */
    async away(ms: number) {
      await page.clock.fastForward(ms);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    },
  };
}
/** Timeout notifications only; the finished issue has its own. */
const notices = async (page: Page) => (await page.evaluate(() => (window as unknown as { notices: string[] }).notices)).filter(text => text.includes("överskridits"));
const item = (page: Page, title: string) => page.locator(".issue-card:not(.in-popup), .issue-row").filter({ hasText: title });
const height = async (page: Page, title: string) => (await item(page, title).boundingBox())!.height;

for (const mode of ["Kort", "Lista"]) {
  test(`${mode}: each repository is judged when it has been checked, not before`, async ({ page }) => {
    const board = await open(page);
    for (const repo of [alpha, beta]) await repositoryNotification(page, repo.name, toggle => toggle.click());
    await setBoardGrouping(page, "none");
    await setBoardMode(page, mode);
    await expect(page.locator(".issue-unchecked, .issue-timeout")).toHaveCount(0);
    const before = await height(page, "Still within its time");

    board.hold();
    await board.away(30 * minute);
    for (const title of ["Finished while away", "Still over its time", "Still within its time", "Beta over its time"]) {
      await expect(item(page, title)).toHaveClass(/issue-unchecked/);
      await expect(item(page, title)).not.toHaveClass(/issue-timeout|time-progress/);
      await expect(item(page, title).locator(".check-status")).toHaveText("Kontrolleras");
      await item(page, title).scrollIntoViewIfNeeded(); // The animation runs only on screen.
      await expect(item(page, title).locator(".check-sweep")).toHaveCount(1);
    }
    expect(await height(page, "Still within its time")).toBeCloseTo(before, 1);
    expect(await notices(page)).toEqual([]);
    // Still a working issue: it opens, with the same status in its popup.
    await item(page, "Still within its time").click();
    await expect(page.locator(".issue-card.in-popup .check-status")).toHaveText("Kontrolleras");
    await page.keyboard.press("Escape");

    board.release(beta.full_name);
    await expect(item(page, "Beta over its time")).toHaveClass(/issue-timeout/);
    await expect(item(page, "Beta over its time")).not.toHaveClass(/issue-unchecked/);
    await expect(item(page, "Still over its time")).toHaveClass(/issue-unchecked/);
    await expect.poll(() => notices(page)).toHaveLength(1);

    board.state.issues[alpha.full_name]![0]!.closed = base + 5 * minute;
    board.release(alpha.full_name);
    await expect(page.locator(".issue-unchecked")).toHaveCount(0);
    await expect(item(page, "Finished while away")).toHaveClass(/closed/);
    await expect(item(page, "Still over its time")).toHaveClass(/issue-timeout/);
    await expect(item(page, "Still within its time")).toHaveClass(/time-progress/);
    await expect(item(page, "Still within its time")).not.toHaveClass(/issue-timeout/);
    expect(await height(page, "Still within its time")).toBeCloseTo(before, 1);
    // Only the real timeouts are notified, once each.
    await expect.poll(() => notices(page)).toHaveLength(2);
    expect((await notices(page)).join("\n")).not.toContain("Finished while away");
  });
}

test("a short absence and a board that keeps syncing change nothing", async ({ page }) => {
  const board = await open(page);
  board.hold();
  await board.away(1.5 * minute);
  await expect(page.locator(".time-progress").first()).toBeVisible();
  await expect(page.locator(".issue-unchecked")).toHaveCount(0);
  for (const repo of [alpha, beta]) board.release(repo.full_name);
  await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false");
  await page.evaluate(() => {
    const seen = window as unknown as { unchecked: number };
    seen.unchecked = 0;
    new MutationObserver(() => { seen.unchecked += document.querySelectorAll(".issue-unchecked").length; }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  // Ten seconds at a time, so each sync gets its answer as it would in real time.
  for (let step = 0; step < 30; step++) { await page.clock.runFor(10000); await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false"); }
  expect(await page.evaluate(() => (window as unknown as { unchecked: number }).unchecked)).toBe(0);
  await expect(item(page, "Beta over its time")).not.toHaveClass(/issue-timeout/); // 36.5 of 37.5 min.
});

async function expectStopped(page: Page) {
  await expect(item(page, "Still over its time").locator(".check-status")).toHaveText("Ej kontrollerad");
  await expect(page.locator(".check-sweep")).toHaveCount(0);
  await expect(page.locator(".issue-timeout")).toHaveCount(0);
}
test("without a connection or an answer the animation rests and nothing turns red", async ({ page, context }: { page: Page; context: BrowserContext }) => {
  const board = await open(page);
  await context.setOffline(true);
  await board.away(30 * minute);
  await expectStopped(page);
  board.state.failing = true;
  await context.setOffline(false);
  await expectStopped(page);
  board.state.failing = false;
  await page.clock.runFor(60000);
  await expect(item(page, "Still over its time")).toHaveClass(/issue-timeout/);
  await expect(page.locator(".issue-unchecked")).toHaveCount(0);
});

test("a start from the saved board also waits for the check", async ({ page }) => {
  const board = await open(page);
  await page.clock.runFor(2000);
  board.hold();
  await page.clock.setFixedTime(base + 30 * minute);
  await page.reload();
  await expect(item(page, "Still over its time")).toHaveClass(/issue-unchecked/);
  await expect(page.locator(".issue-timeout")).toHaveCount(0);
  for (const repo of [alpha, beta]) board.release(repo.full_name);
  await expect(item(page, "Still over its time")).toHaveClass(/issue-timeout/);
  await expect(page.locator(".issue-unchecked")).toHaveCount(0);
});

for (const [name, width, height_] of [["desktop", 1440, 900], ["narrow", 900, 900], ["phone", 390, 844], ["landscape", 844, 390], ["small-phone", 320, 568]] as const) {
  for (const theme of ["light", "dark"]) {
    test(`fits ${name} in ${theme}, also with reduced motion`, async ({ page }) => {
      await page.setViewportSize({ width, height: height_ });
      const board = await open(page, theme);
      board.hold();
      await board.away(30 * minute);
      for (const mode of ["Kort", "Lista"]) {
        await setBoardMode(page, mode);
        if (await page.locator(".board-options.is-open").count()) await page.keyboard.press("Escape");
        const target = item(page, "Still over its time");
        await expect(target).toHaveClass(/issue-unchecked/);
        await target.scrollIntoViewIfNeeded();
        const text = target.locator(".check-status-text");
        expect(await text.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
        const slot = await target.locator(".check-status").evaluate(element => { const own = element.getBoundingClientRect(), outer = element.parentElement!.getBoundingClientRect(); return own.right - outer.right; });
        expect(slot).toBeLessThanOrEqual(0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.SHOTS_DIR) {
          await mkdir(process.env.SHOTS_DIR, { recursive: true });
          await page.screenshot({ path: join(process.env.SHOTS_DIR, `${name}-${theme}-${mode === "Kort" ? "cards" : "list"}.png`) });
        }
      }
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(item(page, "Still over its time").locator(".check-sweep")).toBeHidden();
    });
  }
}
