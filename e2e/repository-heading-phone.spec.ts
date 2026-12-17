import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * #514: on phones the split-view repository heading keeps the description, sync time and search on
 * one row under the name instead of leaving an almost empty row; long names and descriptions
 * truncate with their full text in title. Fictional data only.
 * EVIDENCE_DIR=<dir> also writes header screenshots there.
 */
const phones = [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }];
const longName = "a-very-long-repository-name-that-cannot-fit-on-a-phone";
const longDescription = "A fictional repository description that is far too long to fit beside the sync time and search on a phone, even when the phone is turned to landscape";
const repo = { id: 5140, name: longName, full_name: `sample/${longName}`, private: true, description: longDescription, html_url: `https://github.com/sample/${longName}`, owner: { login: "sample" } };

async function geometry(header: Locator) {
  return header.evaluate(element => {
    const box = (selector: string) => { const e = element.querySelector(selector); if (!e) return null; const b = e.getBoundingClientRect(); return b.width && b.height ? { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom } : null; };
    const clipped = (selector: string) => { const e = element.querySelector<HTMLElement>(selector); return !!e && e.scrollWidth > e.clientWidth + 1; };
    const h = element.getBoundingClientRect();
    return {
      header: { x: h.x, y: h.y, w: h.width, h: h.height, r: h.right, b: h.bottom },
      toggle: box(".collapse-project"), icon: box(".project-icon"), name: box("h2"), description: box(".repo-owner"), summary: box(".lane-summary"),
      sync: box(".lane-sync"), filter: box(".repository-filter-toggle"), settings: box(".lane-actions > .icon-button"),
      nameClipped: clipped(".repository-name-text"), descriptionClipped: clipped(".repo-owner"),
      overflow: element.scrollWidth > element.clientWidth + 1, pageOverflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
}
type Box = { x: number; y: number; w: number; h: number; r: number; b: number } | null;
const overlaps = (a: Box, b: Box) => !!a && !!b && a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
const sharesRow = (a: Box, b: Box) => !!a && !!b && a.y < b.b && b.y < a.b;

function expectCompact(g: Awaited<ReturnType<typeof geometry>>, label: string, maxHeight: number) {
  expect(g.overflow, `${label} header overflow`).toBe(false);
  expect(g.pageOverflow, `${label} page overflow`).toBe(false);
  expect(g.header.h, `${label} header height`).toBeLessThanOrEqual(maxHeight);
  const parts = { toggle: g.toggle, icon: g.icon, name: g.name, description: g.description, summary: g.summary, sync: g.sync, filter: g.filter, settings: g.settings };
  const entries = Object.entries(parts).filter(([, b]) => b);
  for (const [i, [a, boxA]] of entries.entries()) {
    expect(boxA!.x, `${label} ${a} left inside`).toBeGreaterThanOrEqual(g.header.x - 0.5);
    expect(boxA!.r, `${label} ${a} right inside`).toBeLessThanOrEqual(g.header.r + 0.5);
    for (const [b, boxB] of entries.slice(i + 1)) expect(overlaps(boxA, boxB), `${label} ${a} overlaps ${b}`).toBe(false);
  }
  for (const target of ["toggle", "filter", "settings"] as const) if (g[target]) {
    expect(g[target]!.w, `${label} ${target} width`).toBeGreaterThanOrEqual(44);
    expect(g[target]!.h, `${label} ${target} height`).toBeGreaterThanOrEqual(44);
  }
}

async function shot(page: Page, header: Locator, name: string) {
  if (!process.env.EVIDENCE_DIR) return;
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await header.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png` });
}

for (const viewport of phones) {
  test(`demo repository heading is compact on a ${viewport.width}×${viewport.height} phone`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, locale: "sv-SE" });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("button", { name: "Utforska en demo", exact: true }).click();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      for (const lane of await page.locator(".repo-lane:not(.statistics-repository)").all()) {
        const header = lane.locator(".lane-header");
        await header.scrollIntoViewIfNeeded();
        const g = await geometry(header);
        expectCompact(g, `${viewport.width} ${theme}`, viewport.width === 844 ? 90 : 120);
        // Sync time and search sit on the description row, right of the description.
        expect(sharesRow(g.description, g.filter)).toBe(true);
        expect(sharesRow(g.description, g.sync)).toBe(true);
        expect(g.filter!.x).toBeGreaterThanOrEqual(g.description!.r);
        expect(g.description!.y).toBeGreaterThanOrEqual(g.name!.b - 0.5);
      }
      await shot(page, page.locator("#repo-1 .lane-header"), `demo-${viewport.width}-${theme}`);
    }
    // An open filter takes its own row and still fits.
    const lane = page.locator("#repo-1");
    await lane.getByRole("button", { name: "Filtrera issues i demo/design-system", exact: true }).click();
    const input = lane.getByRole("textbox", { name: "Filtrera issues i demo/design-system", exact: true });
    await input.fill("bug");
    const open = await geometry(lane.locator(".lane-header"));
    expect(open.overflow).toBe(false);
    expect(open.pageOverflow).toBe(false);
    expect(overlaps(open.description, await input.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; }))).toBe(false);
    await shot(page, lane.locator(".lane-header"), `demo-${viewport.width}-filter-open`);
    await context.close();
  });

  test(`long repository heading truncates with titles on a ${viewport.width}×${viewport.height} phone`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, locale: "sv-SE" });
    const page = await context.newPage();
    await page.route("https://api.github.com/**", async route => {
      const url = new URL(route.request().url());
      await route.fulfill({ json: url.pathname === "/user" ? { login: "heading-test", avatar_url: "" }
        : url.pathname === "/user/repos" ? [repo] : url.pathname === `/repos/${repo.full_name}` ? repo : [] });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
    await page.getByLabel("GitHub personal access token").fill("fictional-heading-token");
    await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
    await page.getByRole("checkbox", { name: repo.full_name }).check();
    await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
    const header = page.locator(".repo-lane .lane-header");
    await expect(header.getByRole("button", { name: `Repositoryegenskaper för ${repo.name}` })).toBeVisible();
    await expect(header.locator(".lane-sync")).toBeVisible();
    await expect(header.getByRole("link", { name: repo.full_name })).toHaveAttribute("title", repo.full_name);
    await expect(header.locator(".repo-owner")).toHaveAttribute("title", longDescription);
    const g = await geometry(header);
    expectCompact(g, `${viewport.width} long`, viewport.width === 844 ? 90 : 120);
    if (viewport.width < 600) expect(g.nameClipped).toBe(true);
    expect(g.descriptionClipped).toBe(true);
    // Sync, search and settings stay together; beside the description unless the phone is too narrow.
    expect(sharesRow(g.sync, g.filter) && sharesRow(g.filter, g.settings)).toBe(true);
    if (viewport.width >= 390) expect(sharesRow(g.description, g.filter)).toBe(true);
    await shot(page, header, `long-${viewport.width}`);
    await header.getByRole("button", { name: `Kollapsa ${repo.name}` }).click();
    const collapsed = await geometry(header);
    expectCompact(collapsed, `${viewport.width} collapsed`, 120);
    expect(sharesRow(collapsed.summary, collapsed.settings)).toBe(true);
    await shot(page, header, `long-${viewport.width}-collapsed`);
    await context.close();
  });
}
