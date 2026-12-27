import { expect, test, type Browser, type Page } from "@playwright/test";
import { openViewOptions, setBoardGrouping, setBoardMode } from "./support/board-grouping";

// #540–#545: the owner label as a field, In progress grouped by orchestra, the Orchestras page with closed counts, and a simulated BoosterAI host.
const shots = process.env.SHOTS_DIR;
const longName = "solwation-w11-opus-5.5-20261216";
const repos = ["alpha", "beta-with-a-rather-long-repository-name", "gamma"].map((name, index) => ({ id: index + 1, name, full_name: `sample/${name}`,
  description: "Fictional orchestra fixture", private: index === 0, html_url: `https://github.com/sample/${name}`, owner: { login: "sample" } }));
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const plan: Record<string, { title: string; labels: string[]; state?: string; updated?: number }[]> = {
  alpha: [
    { title: "Alpha keyboard navigation with a deliberately long title that has to truncate before the metadata", labels: ["in-progress", `orkester: ${longName}`, "enhancement", "priority: high", "accessibility", "design system"] },
    { title: "Alpha unowned work", labels: ["in-progress", "documentation"] },
    { title: "Alpha second orchestra", labels: ["in-progress", "orkester: vm-codex-20261226"] },
    { title: "Alpha quiet work", labels: ["in-progress", "orkester: agy-20261121"], updated: 95 },
    { title: "Alpha claimed backlog", labels: ["orkester: planned-20261226"] },
    { title: "Alpha coordination thread", labels: ["orkester"] },
    { title: "Alpha finished", labels: [`orkester: ${longName}`], state: "closed" },
  ],
  "beta-with-a-rather-long-repository-name": [
    { title: "Beta shared orchestra", labels: ["in-progress", `orkester: ${longName}`, "bug"] },
    { title: "Beta handoff", labels: ["integration-ready", "orkester: vm-codex-20261226"] },
  ],
  gamma: [{ title: "Gamma backlog", labels: [] }],
};
interface Options { width: number; height: number; phone?: boolean; theme?: "light" | "dark"; host?: { orchestras?: number }; hash?: string;
  /** Titles closed since the first load, with the owner label removed at the same time. */ closed?: Set<string> }
/** Repository events: the owner label is removed right after each closing, as orchestras do. */
const history = (repo: { id: number }) => (repo.id === 1 ? [[901, longName], [902, longName], [903, "done-20261220"]] : repo.id === 2 ? [[904, longName]] : []).flatMap(([issue, name], index) =>
  ([["labeled", 600], ["closed", 500 - index * 60], ["unlabeled", 499 - index * 60]] as const).map(([event, minutes], step) => ({ id: repo.id * 1000 + index * 10 + step, event, created_at: ago(minutes),
    issue: { id: issue, number: issue, created_at: ago(3000), updated_at: ago(400), labels: [] }, ...(event === "closed" ? {} : { label: { name: `orkester: ${name}` } }) })));
async function open(browser: Browser, options: Options) {
  const context = await browser.newContext({ viewport: { width: options.width, height: options.height }, locale: "sv-SE", ...(options.phone ? { isMobile: true, hasTouch: true } : {}) });
  const requests: string[] = [];
  await context.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    if (url.pathname === "/user") return route.fulfill({ json: { login: "orchestra-fixture", avatar_url: "" } });
    if (url.pathname === "/user/repos") return route.fulfill({ json: repos });
    if (url.pathname === "/graphql") return route.fulfill({ json: { data: { repository: { issue: { parent: null, subIssuesSummary: null } } } } });
    const historical = repos.find(item => url.pathname === `/repos/${item.full_name}/issues/events`);
    if (historical) return route.fulfill({ json: history(historical) });
    if (url.pathname.endsWith("/events")) return route.fulfill({ json: [{ id: 1, event: "labeled", created_at: ago(130), label: { name: "in-progress" } }, { id: 2, event: "labeled", created_at: ago(130), label: { name: "integration-ready" } }] });
    const repo = repos.find(item => url.pathname === `/repos/${item.full_name}/issues`);
    if (!repo) return route.fulfill({ json: [] });
    const issues = plan[repo.name]!.map(item => options.closed?.has(item.title) ? { ...item, state: "closed", labels: [], updated: 0 } : item).map((item, index) => ({ id: repo.id * 100 + index, number: index + 1, title: item.title, body: "Fictional description", comments: index, state: item.state ?? "open",
      created_at: ago(3000 - index), updated_at: ago(item.updated ?? 3), closed_at: item.state ? ago(60) : null, html_url: `${repo.html_url}/issues/${index + 1}`, assignees: [], labels: item.labels.map(name => ({ name, color: "5319e7" })) }));
    const state = url.searchParams.get("state");
    return route.fulfill({ json: issues.filter(issue => state === "all" || issue.state === state) });
  });
  await context.addInitScript(({ theme, host }) => {
    localStorage.setItem("issueflow-theme", theme);
    if (!host) return;
    const posted: unknown[] = [];
    const channel = Object.assign(new EventTarget(), {
      postMessage(message: unknown) {
        posted.push(message);
        const reply = (data: unknown) => setTimeout(() => channel.dispatchEvent(new MessageEvent("message", { data })));
        if (message === "issueflow:ready:1") reply({ type: "boosterai:session:1", token: "synthetic_orchestra" });
        if (message === "issueflow:orchestras:1") reply({ type: "boosterai:orchestras:1", orchestras: [{ id: "VM-codex-20261226", state: "blocked", canOpen: true }, { id: "agy-20261121", state: "idle" }] });
      },
    });
    Object.assign(window, { BoosterAI: { version: 1, ...host }, hostMessages: posted, hostChannel: channel });
    Object.assign((window as any).chrome ??= {}, { webview: channel });
  }, { theme: options.theme ?? "light", host: options.host });
  const page = await context.newPage();
  await page.goto("/" + (options.hash ?? ""));
  if (!options.host) {
    await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
    await page.getByLabel("GitHub personal access token").fill("fictional-orchestra-token");
    await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  }
  for (const repo of repos) await page.getByRole("dialog").getByRole("checkbox", { name: repo.full_name }).check();
  await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
  return { page, context, requests };
}
const noOverflow = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
/** Also found while the phone menu that holds it is closed (#551). */
const grouping = (page: Page) => page.locator(".board-toolbar .orchestra-grouping");
/** What the page lists; in the menu on phones. */
async function setScope(page: Page, name: "Aktiva" | "Alla öppna" | "Avslutade") {
  await openViewOptions(page);
  await page.locator(".orchestras-scope").getByRole("button", { name, exact: true }).click();
}
const headings = (page: Page, column = page.locator("#board-combined-progress")) => column.locator(".orchestra-heading");
async function setMode(page: Page, mode: "Kort" | "Lista") {
  await setBoardMode(page, mode === "Lista" ? "list" : "cards");
}

const matrix: (Options & { name: string })[] = [
  { name: "1600x1000-light", width: 1600, height: 1000 },
  { name: "1000x900-dark", width: 1000, height: 900, theme: "dark" },
  { name: "390x844-light", width: 390, height: 844, phone: true },
  { name: "844x390-dark", width: 844, height: 390, phone: true, theme: "dark" },
  { name: "320x568-light", width: 320, height: 568, phone: true },
];
for (const vp of matrix) {
  test(`orchestra field and grouping (${vp.name})`, async ({ browser }) => {
    const { page, context } = await open(browser, vp);
    await setBoardGrouping(page, "none");
    const progress = page.locator("#board-combined-progress");
    // The summary has a card of its own that agrees with the page's Active choice and leads there (#546).
    const stat = page.locator('.stats [data-stat="orchestras"]');
    await expect(stat.locator("strong")).toHaveText(/^3\s*aktiva just nu$/);
    await expect(stat.locator(".overview-estimate")).toHaveText(/4 issues\s*1 möjligen avstannad/);
    await expect(stat.locator(".orchestra-names")).toHaveText(/\+2$/);
    await expect(stat.locator(".stat-cell")).toHaveText(["0 väntar", "1 ej påbörjade"]);
    expect(await page.locator(".stats .stat").evaluateAll(cards => cards.flatMap(card => [...card.querySelectorAll(".stat-label, strong, .overview-estimate, .stat-cells, .stat-cell")]
      .filter(item => item.scrollWidth > item.clientWidth + 1 && getComputedStyle(item).display !== "inline").map(item => item.textContent)))).toEqual([]);
    const inside = await page.locator(".repository-stat").evaluate(card => {
      const [trigger, label, action] = [".repository-activity-trigger", ".repository-activity-trigger > span", ".repository-stat-action"].map(selector => card.querySelector(selector)!.getBoundingClientRect());
      return label!.right <= trigger!.right && trigger!.right <= card.getBoundingClientRect().right - 8 && (trigger!.right <= action!.left + 1 || trigger!.top >= action!.bottom - 1);
    });
    expect(inside).toBe(true);
    await noOverflow(page); await page.evaluate(() => scrollTo(0, 0)); await shot(page, `summary-${vp.name}`);
    // The field replaces the chip; the coordination label and other labels are unaffected.
    const card = progress.locator(".issue-card").filter({ hasText: "Alpha keyboard" });
    await expect(card.locator(".issue-orchestra")).toHaveAttribute("title", `Orkester: ${longName}`);
    await expect(progress.locator('.label[title^="orkester:"]')).toHaveCount(0);
    await expect(progress.locator(".issue-card").filter({ hasText: "Alpha unowned" }).locator(".issue-orchestra")).toHaveCount(0);
    await noOverflow(page);
    // The extra navigation link keeps the phone header in one row.
    if (vp.phone) expect((await page.locator(".topbar").boundingBox())!.height).toBeLessThanOrEqual(60);
    await progress.scrollIntoViewIfNeeded(); await shot(page, `cards-${vp.name}`);
    await setMode(page, "Lista");
    if (!vp.phone) {
      const slots = await progress.locator(".row-slot-orchestra").evaluateAll(items => items.map(item => { const box = item.getBoundingClientRect(); return [box.left, box.width]; }));
      expect(slots).toHaveLength(6);
      for (const [left, width] of slots) { expect(Math.abs(left! - slots[0]![0]!)).toBeLessThanOrEqual(1); expect(Math.abs(width! - slots[0]![1]!)).toBeLessThanOrEqual(1); }
    }
    await noOverflow(page); await shot(page, `list-${vp.name}`);

    await openViewOptions(page);
    if (vp.phone) { const box = (await grouping(page).boundingBox())!; expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44); }
    await grouping(page).click();
    await expect(grouping(page)).toHaveAttribute("aria-pressed", "true");
    for (const mode of ["Lista", "Kort"] as const) {
      await setMode(page, mode);
      await expect(headings(page)).toHaveText([/agy-20261121\s*1/, new RegExp(`${longName}\\s*2`), /vm-codex-20261226\s*2/, /Utan orkester\s*1/]);
      await expect(progress.locator(".issue-orchestra")).toHaveCount(0);
      await expect(page.locator("#board-combined-backlog .orchestra-heading, #board-combined-closed .orchestra-heading")).toHaveCount(0);
      await noOverflow(page);
      await progress.scrollIntoViewIfNeeded(); await shot(page, `grouped-${mode}-${vp.name}`);
    }
    await context.close();
  });

  test(`Orchestras page (${vp.name})`, async ({ browser }) => {
    const { page, context, requests } = await open(browser, vp);
    await expect(page.locator(".issue-card").filter({ hasText: "Beta handoff" })).toBeAttached();
    await page.waitForTimeout(300);
    const before = requests.filter(path => path.endsWith("/issues")).length;
    const nav = page.locator(vp.phone ? ".mobile-navigation a" : ".workspace-navigation .nav-item");
    expect(await nav.evaluateAll(items => items.map(item => item.getAttribute("href")))).toEqual(["#overview", "#orchestras", "#statistics"]);
    await nav.nth(1).click();
    await expect(page).toHaveURL(/#orchestras$/);
    await expect(nav.nth(1)).toHaveAttribute("aria-current", "page");
    const panels = page.locator(".orchestra-panel");
    await expect(panels).toHaveCount(3);
    // Cards/List is the same choice as in Overview, where Cards is the default.
    const mode = page.locator(".orchestras-choices .board-mode-toggle button");
    await expect(mode.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(panels.locator(".issue-card")).toHaveCount(4);
    await expect(panels.locator(".issue-card .issue-orchestra, .issue-row")).toHaveCount(0);
    await noOverflow(page); await shot(page, `page-cards-${vp.name}`);
    await setBoardMode(page, "list");
    expect(await panels.evaluateAll(items => items.map(item => [item.getAttribute("aria-label"), item.getAttribute("data-state")])))
      .toEqual(expect.arrayContaining([[longName, "active"], ["vm-codex-20261226", "active"], ["agy-20261121", "stalled"]]));
    await expect(panels.filter({ hasText: longName }).locator(".issue-row")).toHaveCount(2);
    await expect(panels.locator(".row-repository-name").first()).toHaveText("alpha");
    const projects = page.getByRole("group", { name: "Orkestrar per projekt" }).getByRole("button");
    await expect(projects).toHaveText([/Alla projekt\s*3 orkestrar · 4 issues/, /alpha\s*3 orkestrar · 3 issues/, /beta.*\s*1 orkester · 1 issue$/]);
    await noOverflow(page); await shot(page, `page-${vp.name}`);
    await setScope(page, "Alla öppna");
    await expect(panels).toHaveCount(4);
    await expect(panels.last()).toHaveAttribute("data-state", "idle");
    await projects.nth(2).click();
    await expect(panels).toHaveCount(2);
    await noOverflow(page); await shot(page, `page-project-${vp.name}`);
    // The same popup as on the board, which names the orchestra in full.
    await panels.filter({ hasText: longName }).locator(".row-title").click();
    const popup = page.getByRole("dialog", { name: "Beta shared orchestra" });
    await expect(popup.locator(".issue-orchestra")).toHaveText(new RegExp(`Orkester:\\s*${longName}`));
    await shot(page, `popup-${vp.name}`);
    await page.keyboard.press("Escape");
    await nav.nth(0).click();
    await expect(page.locator(".board-toolbar .board-mode-toggle button").nth(1)).toHaveAttribute("aria-pressed", "true");
    expect(requests.filter(path => path.endsWith("/issues"))).toHaveLength(before);
    await context.close();
  });
}

for (const vp of [matrix[0]!, matrix[1]!, matrix[2]!, matrix[4]!]) test(`closed issues per orchestra (${vp.name})`, async ({ browser }) => {
  const closed = new Set<string>();
  const { page, context } = await open(browser, { ...vp, closed });
  await expect(page.locator(".issue-card").filter({ hasText: "Beta handoff" })).toBeAttached();
  await context.clock.install();
  await page.evaluate(() => { location.hash = "#orchestras"; });
  const panel = (name: string) => page.locator(".orchestra-panel", { hasText: name });
  await expect(panel(longName)).toBeVisible();
  // Opening the page loads the events of every project; the board itself does not.
  await expect(page.locator(".orchestra-closed")).toHaveCount(3);
  // Three from the events and one closed issue that kept its label.
  await expect(panel(longName).locator(".orchestra-closed")).toHaveText("4 stängda");
  await expect(panel(longName).locator(".orchestra-closed")).toHaveAttribute("title", /sedan den först syntes .*högst 30 dagar/);
  await expect(panel("vm-codex-20261226").locator(".orchestra-closed")).toHaveText("0 stängda");
  await noOverflow(page); await shot(page, `closed-${vp.name}`);
  const projects = page.getByRole("group", { name: "Orkestrar per projekt" }).getByRole("button");
  await projects.nth(2).click();
  await expect(panel(longName).locator(".orchestra-closed")).toHaveText("1 stängd");
  await projects.nth(0).click();
  await setScope(page, "Avslutade");
  await expect(page.locator(".orchestra-panel")).toHaveCount(1);
  await expect(panel("done-20261220").locator(".orchestra-closed")).toHaveText("1 stängd");
  await expect(projects).toHaveText([/Alla projekt\s*1 orkester · 1 stängd/, /alpha\s*1 orkester · 1 stängd/]);
  await noOverflow(page); await shot(page, `finished-${vp.name}`);
  // A closing the board sees itself counts at once, although the label is gone and the events are older.
  await setScope(page, "Alla öppna");
  closed.add("Alpha second orchestra");
  await expect.poll(async () => { await page.clock.runFor(15000); return panel("vm-codex-20261226").locator(".orchestra-closed").innerText(); }, { timeout: 30000 }).toBe("1 stängd");
  await context.close();
});

for (const vp of matrix) test(`the Orchestras page has Overview's full screen (${vp.name})`, async ({ browser }) => {
  const { page, context } = await open(browser, { ...vp, hash: "#orchestras" });
  const view = page.locator(".orchestras-view"), panels = view.locator(".orchestra-panel"), projects = page.getByRole("group", { name: "Orkestrar per projekt" });
  const enter = view.getByRole("button", { name: "Helskärm", exact: true }), exit = view.getByRole("button", { name: "Stäng helskärm", exact: true });
  await expect(panels).toHaveCount(3);
  await expect(view.locator(".orchestra-closed").first()).toBeVisible();
  const place = async (button: typeof enter) => {
    const box = (await button.boundingBox())!, others = await view.locator(".orchestras-heading button").evaluateAll(items => items.map(item => item.getBoundingClientRect()).filter(item => item.width).map(item => ({ right: item.right, top: item.top })));
    expect(box.x + box.width).toBeGreaterThanOrEqual(Math.max(...others.map(item => item.right)) - 0.5);
    expect(box.y).toBeLessThanOrEqual(Math.min(...others.map(item => item.top)) + 8);
    if (vp.phone) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    return box.x;
  };
  const before = await place(enter);
  const menuBefore = vp.phone ? (await page.getByRole("button", { name: "Visningsval", exact: true }).boundingBox())!.x : 0;
  // One row outside full screen as well (#551).
  if (vp.phone) expect((await view.locator(".orchestras-heading").boundingBox())!.height).toBeLessThanOrEqual(46);
  await noOverflow(page); await shot(page, `max-off-${vp.name}`);
  await enter.click();
  await expect(exit).toBeFocused();
  for (const hidden of [page.locator("header.topbar"), page.locator("aside.sidebar"), projects]) await expect(hidden).toBeHidden();
  await expect(panels).toHaveCount(3);
  if (vp.phone) expect(Math.abs(await place(exit) - before)).toBeLessThanOrEqual(1); else await place(exit);
  await page.mouse.move(0, 0); await page.waitForTimeout(250);
  await noOverflow(page); await shot(page, `max-on-${vp.name}`);
  // On phones the choices open from a menu, so the controls take one row on both pages (#549, #550).
  const menu = page.getByRole("button", { name: "Visningsval", exact: true }), scope = view.locator(".orchestras-scope");
  if (vp.phone) {
    const row = await Promise.all([view.locator(".board-fullscreen-handle"), view.locator("h1"), menu, exit].map(async item => (await item.boundingBox())!));
    for (const [index, item] of row.entries()) {
      expect(Math.abs(item.y + item.height / 2 - (row[0]!.y + row[0]!.height / 2))).toBeLessThanOrEqual(1);
      if (index) expect(item.x).toBeGreaterThanOrEqual(row[index - 1]!.x + row[index - 1]!.width);
    }
    expect((await view.locator(".orchestras-heading").boundingBox())!.height).toBeLessThanOrEqual(46);
    await expect(scope).toBeHidden();
    expect(Math.abs((await menu.boundingBox())!.x - menuBefore)).toBeLessThanOrEqual(1);
    await menu.tap();
    await expect(scope).toBeVisible();
    await expect(view.locator(".board-mode-toggle")).toBeVisible();
    const area = (await view.locator(".board-options").boundingBox())!, groups = await Promise.all([scope, view.locator(".board-mode-toggle")].map(async item => (await item.boundingBox())!));
    expect(groups[1]!.x).toBeCloseTo(groups[0]!.x, 0);
    expect(groups[1]!.width).toBeCloseTo(groups[0]!.width, 0);
    expect(area.x).toBeGreaterThanOrEqual(0);
    expect(area.x + area.width).toBeLessThanOrEqual(vp.width);
    expect(await view.locator(".board-options button").evaluateAll(items => items.every(item => {
      const at = item.getBoundingClientRect();
      return Math.min(at.width, at.height) >= 44 && item.scrollWidth <= item.clientWidth && item.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2));
    }))).toBe(true);
    await noOverflow(page); await shot(page, `max-menu-${vp.name}`);
    await scope.getByRole("button", { name: "Alla öppna", exact: true }).tap();
    await expect(panels).toHaveCount(4);
    await expect(scope).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.tap();
    await scope.getByRole("button", { name: "Aktiva", exact: true }).tap();
    await expect(panels).toHaveCount(3);
    await menu.tap();
    await page.keyboard.press("Escape");
    await expect(scope).toBeHidden();
    await expect(exit).toBeVisible();
  } else { await expect(menu).toBeHidden(); await expect(scope).toBeVisible(); }
  // The menu slides in from the handle, and the mode follows to Overview and back.
  const handle = page.getByRole("button", { name: "Öppna vänstermeny", exact: true });
  await expect(handle).toHaveCount(1);
  await handle.click();
  await page.locator("aside.sidebar").locator('a[href="#overview"]').first().click();
  await expect(page.locator(".board-toolbar")).toBeVisible();
  await expect(page.locator("header.topbar")).toBeHidden();
  await expect(page.locator(".board-fullscreen-handle")).toHaveCount(1);
  if (vp.phone) {
    await menu.tap();
    await expect(grouping(page)).toHaveText("Gruppera Pågående efter orkester", { useInnerText: true });
    await noOverflow(page); await shot(page, `max-overview-menu-${vp.name}`);
    await grouping(page).tap();
    await expect(grouping(page)).toBeHidden();
    await expect(page.locator(".orchestra-heading").first()).toBeAttached();
    await menu.tap();
    await grouping(page).tap();
    await expect(page.locator(".orchestra-heading")).toHaveCount(0);
  } else await expect(grouping(page)).toBeVisible();
  await page.evaluate(() => { location.hash = "#orchestras"; });
  await expect(exit).toBeVisible();
  // A project limit stays visible and can be removed; Escape then restores the page.
  await page.keyboard.press("Escape");
  await expect(page.locator("header.topbar")).toBeVisible();
  await projects.getByRole("button", { name: /alpha/ }).click();
  await enter.click();
  await expect(projects.getByRole("button")).toHaveCount(1);
  await noOverflow(page); await shot(page, `max-project-${vp.name}`);
  await projects.getByRole("button").click();
  await expect(projects).toBeHidden();
  await expect(exit).toBeFocused();
  await exit.click();
  await expect(projects).toBeVisible();
  await expect(enter).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem("board-fullscreen"))).toBeNull();
  await context.close();
});

test("the summary card needs a repository that works with orchestras, and then also shows zero", async ({ browser }) => {
  const saved = { ...plan };
  const stats = (page: Page) => page.locator(".stats .stat");
  try {
    for (const name of Object.keys(plan)) plan[name] = [{ title: `${name} work`, labels: ["in-progress"] }];
    const without = await open(browser, { width: 1600, height: 1000 });
    await expect(without.page.locator(".issue-card").first()).toBeVisible();
    await expect(stats(without.page)).toHaveCount(4);
    await without.context.close();
    plan.gamma = [{ title: "Coordination", labels: ["orkester"] }];
    const idle = await open(browser, { width: 1600, height: 1000 });
    await expect(stats(idle.page)).toHaveCount(5);
    await expect(idle.page.locator('[data-stat="orchestras"] strong')).toHaveText(/^0/);
    await idle.page.locator('[data-stat="orchestras"]').click();
    await expect(idle.page).toHaveURL(/#orchestras$/);
    await idle.context.close();
  } finally { Object.assign(plan, saved); }
});

test("orchestras per project in every board grouping, and the grouping choice survives a reload", async ({ browser }) => {
  const { page, context } = await open(browser, { width: 1600, height: 1000 });
  const counts = page.locator("main .orchestra-count:visible");
  await expect(counts).toHaveText([/3 orkestrar/, /2 orkestrar/]);
  await grouping(page).click();
  await expect(headings(page, page.locator("#board-1-progress"))).toHaveText([/agy/, new RegExp(longName), /vm-codex/, /Utan orkester/]);
  await shot(page, "split-1600x1000");
  await setBoardGrouping(page, "swimlanes");
  await expect(counts).toHaveCount(2);
  await shot(page, "swimlanes-cards-1600x1000");
  await setMode(page, "Lista");
  await expect(counts).toHaveCount(2);
  await expect(headings(page, page.locator("#board-1-progress"))).toHaveCount(4);
  await noOverflow(page); await shot(page, "swimlanes-list-1600x1000");
  await page.reload();
  await expect(grouping(page)).toHaveAttribute("aria-pressed", "true");
  // A heading leads to that orchestra on the page, and back returns to the board.
  await headings(page, page.locator("#board-1-progress")).getByRole("link", { name: longName }).click();
  await expect(page.locator(".orchestra-panel", { hasText: longName })).toBeFocused();
  await page.reload();
  await expect(page.locator(".orchestra-panel", { hasText: longName })).toBeVisible();
  await page.goBack();
  await expect(page.locator(".swimlane-board")).toBeVisible();
  await context.close();
});

test("BoosterAI adds the running state and opens the orchestra's tab", async ({ browser }) => {
  const { page, context } = await open(browser, { width: 1000, height: 900, host: { orchestras: 1 }, hash: "#orchestras/planned-20261226" });
  const messages = () => page.evaluate(() => (window as any).hostMessages.filter((item: any) => item === "issueflow:orchestras:1" || item?.type === "issueflow:orchestra:1"));
  // The address names a not started orchestra, which the Active choice would hide.
  await expect(page.locator(".orchestra-panel", { hasText: "planned-20261226" })).toBeFocused();
  const codex = page.locator(".orchestra-panel", { hasText: "vm-codex-20261226" });
  await expect(codex.locator(".orchestra-state.host")).toHaveText("BoosterAI: behöver dig");
  await expect(page.locator(".orchestra-open")).toHaveCount(1);
  await codex.getByRole("button", { name: "Öppna vm-codex-20261226 i BoosterAI" }).click();
  expect(await messages()).toEqual(["issueflow:orchestras:1", { type: "issueflow:orchestra:1", id: "VM-codex-20261226" }]);
  await shot(page, "host-1000x900");
  await page.evaluate(() => (window as any).hostChannel.dispatchEvent(new MessageEvent("message", { data: { type: "boosterai:orchestras:1", orchestras: [{ id: "vm-codex-20261226", state: "working" }] } })));
  await expect(page.locator(".orchestra-state.host")).toHaveText(["BoosterAI: arbetar"]);
  await expect(page.locator(".orchestra-open")).toHaveCount(0);
  await context.close();
});

test("a BoosterAI host without the capability gets no orchestra messages", async ({ browser }) => {
  const { page, context } = await open(browser, { width: 1000, height: 900, host: {}, hash: "#orchestras" });
  await expect(page.locator(".orchestra-panel")).toHaveCount(3);
  await expect(page.locator(".orchestra-state.host")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).hostMessages)).toEqual(["issueflow:ready:1"]);
  await context.close();
});
