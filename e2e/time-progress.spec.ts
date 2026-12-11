import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { closePhoneMenu, revealPhoneMenu } from "./support/phone-menu";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

// #493: In progress cards and rows fill from the left with elapsed active work / timeout threshold.
// History calibrates 30 min per issue, so the threshold with the default 25 % overrun is 37.5 min.
const minute = 60000, day = 86400000;
const base = Date.parse("2026-10-15T10:00:00Z");
const iso = (at: number) => new Date(at).toISOString();
const owner = { login: "sample" };
const repo = { id: 493, name: "time-fill", full_name: "sample/time-fill", private: true, html_url: "https://github.com/sample/time-fill", owner };
const fresh = { id: 494, name: "no-history", full_name: "sample/no-history", private: true, html_url: "https://github.com/sample/no-history", owner };
const longTitle = "Halfway through a fairly long title that has to truncate cleanly over the time progress fill";
type Fixture = { number: number; title: string; labels: string[]; closed?: boolean; events?: [string, string, number][] };
const issuesOf = (target: typeof repo, list: Fixture[]) => list.map(({ number, title, labels, closed }) => ({
  id: target.id * 100 + number, number, title, body: "", comments: 0, state: closed ? "closed" : "open",
  labels: [...labels, "sp 1"].map(name => ({ name, color: "c5def5" })), assignees: [],
  created_at: iso(base - 35 * day), updated_at: iso(base - day),
  startedAt: closed ? iso(base - number * day - 30 * minute) : undefined,
  closed_at: closed ? iso(base - number * day) : null, html_url: `${target.html_url}/issues/${number}` }));
const progress = ["in-progress"];
const fixtures: Record<string, Fixture[]> = {
  [repo.full_name]: [
    ...[1, 2, 3].map(number => ({ number, title: `History ${number}`, labels: [], closed: true })),
    { number: 4, title: "Waiting in backlog", labels: [] },
    { number: 5, title: "Just started", labels: progress, events: [["labeled", "in-progress", 12000]] },
    { number: 6, title: longTitle, labels: progress, events: [["labeled", "in-progress", 19 * minute]] },
    { number: 7, title: "Timed out work", labels: progress, events: [["labeled", "in-progress", 45 * minute]] },
    { number: 8, title: "Unknown start", labels: progress },
    { number: 9, title: "Waiting for integration", labels: ["integration-ready"], events: [["labeled", "in-progress", 30 * minute],
      ["unlabeled", "in-progress", 10 * minute], ["labeled", "integration-ready", 10 * minute]] },
  ],
  [fresh.full_name]: [{ number: 1, title: "No estimate yet", labels: progress, events: [["labeled", "in-progress", 10 * minute]] }],
};

async function open(page: Page, theme = "light") {
  await page.addInitScript(value => localStorage.setItem("issueflow-theme", value), theme);
  await page.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    const target = [repo, fresh].find(item => url.pathname.startsWith(`/repos/${item.full_name}/`));
    const list = target ? fixtures[target.full_name]! : [];
    const event = url.pathname.match(/\/issues\/(\d+)\/events$/);
    const found = event ? list.find(item => item.number === Number(event[1])) : undefined;
    await route.fulfill({ json: url.pathname === "/user" ? { login: "time-fill-fixture", avatar_url: "" }
      : url.pathname === "/user/repos" ? [repo, fresh]
      : event ? (found?.events ?? []).map(([kind, label, ago], index) => ({ id: index + 1, event: kind, label: { name: label }, created_at: iso(base - ago) }))
      : target && url.pathname.endsWith("/issues") ? issuesOf(target, list).filter(issue => url.searchParams.get("state") === "all" || issue.state === url.searchParams.get("state"))
      : [] });
  });
  await page.clock.install({ time: base - minute });
  await page.clock.pauseAt(base);
  await page.goto("/");
  await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill("fictional-time-fill-token");
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  for (const item of [repo, fresh]) await page.getByRole("checkbox", { name: item.full_name }).check();
  await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
}

const fill = (item: Locator) => item.evaluate(element => {
  const style = getComputedStyle(element);
  return { progress: style.getPropertyValue("--time-progress").trim(), image: style.backgroundImage, filled: element.classList.contains("time-progress") };
});
async function expectFill(item: Locator, value: number | null, tolerance = 0.015) {
  await expect(item).toBeVisible();
  const result = await fill(item);
  if (value === null) {
    expect(result.filled).toBe(false);
    expect(result.image).toBe("none");
    return;
  }
  expect(result.filled).toBe(true);
  expect(result.image).toContain("linear-gradient");
  expect(Math.abs(Number(result.progress) - value)).toBeLessThanOrEqual(tolerance);
}

/**
 * Text contrast over the fill: every text element whose nearest painted background is the filled
 * card or row itself, blending the fill over that colour where the text sits under it. Returns
 * texts that pass without the fill but drop below 4.5:1 with it (pre-existing drift is excluded).
 */
const contrastLosses = (item: Locator) => item.evaluate(root => {
  const parse = (value: string): number[] | null => {
    const srgb = value.match(/color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/);
    if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])];
    const rgb = value.match(/rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:,? \/? ?([\d.]+))?\)/);
    return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])] : null;
  };
  const blend = (top: number[], bottom: number[]) => [0, 1, 2].map(i => top[i]! * top[3]! + bottom[i]! * (1 - top[3]!)).concat(1);
  const luminance = (color: number[]) => {
    const [r, g, b] = color.slice(0, 3).map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: number[], b: number[]) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
  const page = parse(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1];
  const rootStyle = getComputedStyle(root);
  const surface = blend(parse(rootStyle.backgroundColor) ?? [0, 0, 0, 0], page[3] ? page : [255, 255, 255, 1]);
  const fill = parse(rootStyle.backgroundImage.replace(/^linear-gradient\(to right, /, ""));
  const box = root.getBoundingClientRect();
  const edge = box.left + box.width * Number(rootStyle.getPropertyValue("--time-progress"));
  const losses: string[] = [];
  for (const element of [root, ...root.querySelectorAll("*")] as HTMLElement[]) {
    if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) continue;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || getComputedStyle(element).visibility === "hidden") continue;
    let painted: HTMLElement | null = element;
    while (painted && painted !== root && !(parse(getComputedStyle(painted).backgroundColor)?.[3])) painted = painted.parentElement;
    if (painted !== root) continue;
    const color = parse(getComputedStyle(element).color);
    if (!color || !fill) continue;
    const before = ratio(blend(color, surface), surface);
    const under = blend(fill, surface);
    const after = rect.left < edge ? ratio(blend(color, under), under) : before;
    if (before >= 4.5 && after < 4.5) losses.push(`${element.className || element.tagName} ${after.toFixed(2)} (${before.toFixed(2)} without fill)`);
  }
  return losses;
});

test("time progress fills In progress cards and rows towards the timeout", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await open(page);
  const mode = page.getByRole("group", { name: "Visningsläge för boarden", exact: true });
  for (const [selector, view] of [[".issue-card", "Kort"], [".issue-row", "Lista"]] as const) {
    await mode.getByRole("button", { name: view, exact: true }).click();
    const item = (title: string) => page.locator(selector).filter({ hasText: title }).first();
    await expectFill(item("Just started"), 0);
    await expectFill(item("Halfway through"), 0.5);
    await expectFill(item("Timed out work"), 1, 0);
    await expect(item("Timed out work")).toHaveClass(/issue-timeout/);
    for (const title of ["Waiting in backlog", "Unknown start", "Waiting for integration", "No estimate yet"]) await expectFill(item(title), null);
    // The timeout keeps its border and text next to the full dark fill.
    if (selector === ".issue-card") await expect(item("Timed out work").locator(".timeout-warning")).toBeVisible();
    else await expect(item("Timed out work").locator(".row-timeout")).toBeVisible();
  }
});

test("time progress follows the board clock", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await open(page);
  const mode = page.getByRole("group", { name: "Visningsläge för boarden", exact: true });
  await expectFill(page.locator(".issue-card").filter({ hasText: "Halfway through" }), 0.5);
  // 29 of 37.5 minutes. The per-card wake (at most once a minute) is unit-tested; under the paused
  // test clock offscreen-observer timing is unreliable, so the views are re-rendered at the new time.
  await page.clock.fastForward(10 * minute);
  await mode.getByRole("button", { name: "Lista", exact: true }).click();
  await expectFill(page.locator(".issue-row").filter({ hasText: "Halfway through" }), 0.77);
  await expectFill(page.locator(".issue-row").filter({ hasText: "Just started" }), 0.27);
  await mode.getByRole("button", { name: "Kort", exact: true }).click();
  const half = page.locator(".issue-card").filter({ hasText: "Halfway through" });
  await expectFill(half, 0.77);
  // 29 of 30 estimated minutes (95 %): turning amber, not red yet (#495).
  const tone = (name: string) => half.evaluate((element, name) => element.style.getPropertyValue(name), name);
  expect(await tone("--time-progress-caution")).toBe("75%");
  expect(await tone("--time-progress-heat")).toBe("0%");
  // Halfway through the estimate, a card has no caution at all.
  const early = page.locator(".issue-card").filter({ hasText: "Just started" });
  expect(await early.evaluate(element => element.style.getPropertyValue("--time-progress-caution"))).toBe("0%");
  // A timed-out card is fully dark red.
  const late = page.locator(".issue-card").filter({ hasText: "Timed out work" });
  expect(await late.evaluate(element => element.style.getPropertyValue("--time-progress-depth"))).toBe("100%");
});

// AI.md UI matrix: Cards and List, both themes, desktop and touch contexts.
const viewports = [
  { name: "1600x1000", width: 1600, height: 1000 },
  { name: "1000x900", width: 1000, height: 900 },
  { name: "390x844", width: 390, height: 844, phone: true },
  { name: "844x390", width: 844, height: 390, phone: true },
  { name: "320x568", width: 320, height: 568, phone: true },
];
async function matrix(browser: Browser, theme: string, outputPath: (name: string) => string) {
  const evidence = process.env.TIME_PROGRESS_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });
  for (const viewport of viewports) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: "sv-SE",
      reducedMotion: "reduce", ...(viewport.phone ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage();
    await open(page, theme);
    for (const view of ["Kort", "Lista"]) {
      const selector = view === "Kort" ? ".issue-card" : ".issue-row";
      const button = page.getByRole("group", { name: "Visningsläge för boarden", exact: true }).getByRole("button", { name: view, exact: true });
      if (await button.isVisible()) await button.click();
      else {
        // Phones may keep the view toggle in the collapsed menu.
        await revealPhoneMenu(page);
        await button.click();
        await closePhoneMenu(page);
      }
      const half = page.locator(selector).filter({ hasText: "Halfway through" }).first();
      await half.scrollIntoViewIfNeeded();
      await expectFill(half, 0.5);
      for (const title of ["Halfway through", "Timed out work"]) {
        const item = page.locator(selector).filter({ hasText: title }).first();
        await item.scrollIntoViewIfNeeded();
        expect(await contrastLosses(item), `${title} ${theme} ${view} ${viewport.name}`).toEqual([]);
      }
      await half.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const name = `time-progress-${theme}-${view === "Kort" ? "cards" : "list"}-${viewport.name}.png`;
      await page.screenshot({ path: outputPath(name) });
      if (evidence) await copyFile(outputPath(name), join(evidence, name));
    }
    await context.close();
  }
}
for (const theme of ["light", "dark"]) {
  test(`time progress screenshot matrix (${theme})`, async ({ browser }, testInfo) => {
    test.setTimeout(240000);
    await matrix(browser, theme, name => testInfo.outputPath(name));
  });
}
