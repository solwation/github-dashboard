import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { setBoardMode } from "./support/board-grouping";

// #556: iOS blurs the top of an installed page unless a sticky bar of one solid colour lies against the edge.
// The blur itself exists only on the device, so this checks the bar that turns it off.
const installed = "(display-mode: standalone) and (pointer: coarse)";
const shots = process.env.SHOTS_DIR;

/** The browser cannot be put in this mode, so its rules are made to hold always (as Foundry's check does). */
const asInstalledApp = (page: Page) => page.route(/style\.css|\.css(\?|$)/, async route => {
  const response = await route.fetch(), body = await response.text();
  await route.fulfill({ response, body: body.replaceAll("(display-mode: standalone)", "(min-width: 0)").replaceAll("(display-mode:standalone)", "(min-width:0)") });
});
const open = async (page: Page, theme: string) => {
  await page.addInitScript(value => localStorage.setItem("issueflow-theme", value), theme);
  await page.goto("/");
  await page.getByRole("button", { name: "Utforska en demo" }).click();
  await setBoardMode(page, "list");
};
const top = (page: Page, selector: string) => page.locator(selector).first().evaluate(element => element.getBoundingClientRect().top);

/** What lies against the edge: it must be sticky, reach both sides and have one of the theme's solid colours. */
async function expectSolidEdge(page: Page, color: "surface" | "bg" | "card", name: string) {
  const edge = await page.evaluate(token => {
    const element = document.elementFromPoint(innerWidth / 2, 1)!.closest<HTMLElement>(".topbar, .safe-area-top");
    const probe = document.createElement("i"); probe.style.color = `var(--${token})`; document.body.append(probe);
    const expected = getComputedStyle(probe).color; probe.remove();
    if (!element) return { missing: document.elementFromPoint(innerWidth / 2, 1)!.className };
    const style = getComputedStyle(element), box = element.getBoundingClientRect();
    return { position: style.position, solid: style.backgroundColor === expected, top: box.top, tall: box.height >= 4, full: box.left <= 0 && box.right >= innerWidth };
  }, color);
  expect(edge, name).toEqual({ position: "sticky", solid: true, top: 0, tall: true, full: true });
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); }
}

for (const [width, height] of [[390, 844], [320, 568], [844, 390]] as const) for (const theme of ["light", "dark"]) {
  test(`installed app has a solid top edge at ${width}x${height} in ${theme}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, locale: "sv-SE", reducedMotion: "reduce", serviceWorkers: "block", deviceScaleFactor: shots ? 2 : 1 });
    const page = await context.newPage(), name = `${width}-${theme}`;
    await asInstalledApp(page);
    await open(page, theme);
    await page.evaluate(() => scrollTo(0, 0));
    await expectSolidEdge(page, "surface", `${name}-overview`);
    await page.locator(".issue-row .row-title").first().click();
    await expectSolidEdge(page, "card", `${name}-issue-from-overview`);
    await page.locator(".row-popup-close").click();
    await expect(page.locator(".row-popup")).toHaveCount(0);
    await page.getByRole("button", { name: "Helskärm", exact: true }).click();
    await page.evaluate(() => scrollTo(0, 0));
    await expectSolidEdge(page, "bg", `${name}-fullscreen`);
    // The bar lies in the empty space above the controls and covers none of them.
    const barBottom = await page.locator(".safe-area-top").evaluate(element => element.getBoundingClientRect().bottom);
    for (const control of await page.locator(".board-toolbar button:visible, .board-toolbar .search, .board-fullscreen-handle").all())
      expect((await control.boundingBox())!.y).toBeGreaterThanOrEqual(barBottom);
    await page.evaluate(() => scrollTo(0, 300));
    await expectSolidEdge(page, "bg", `${name}-fullscreen-scrolled`);
    await page.locator(".issue-row .row-title").nth(3).click();
    await expect(page.locator(".row-popup")).toBeVisible();
    await expectSolidEdge(page, "card", `${name}-issue`);
    await page.locator(".row-popup-close").click({ position: { x: 22, y: 1 } });
    await expect(page.locator(".row-popup")).toHaveCount(0);
    await expectSolidEdge(page, "bg", `${name}-closed`);
    await context.close();
  });
}

test("a browser tab is unchanged, and an inset moves the page clear of the bar", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "sv-SE", serviceWorkers: "block" });
  const page = await context.newPage();
  await open(page, "dark");
  await page.evaluate(() => scrollTo(0, 0));
  expect(await page.evaluate(query => matchMedia(query).matches, installed)).toBe(false);
  const barHeight = () => page.locator(".safe-area-top").evaluate(element => element.getBoundingClientRect().height);
  expect(await barHeight()).toBe(0);
  const before = { topbar: await top(page, ".topbar"), main: await top(page, "main") };
  expect(before.topbar).toBe(0);
  await (await context.newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { top: 59 } } as never);
  await expect.poll(barHeight).toBe(59);
  expect({ topbar: await top(page, ".topbar"), main: await top(page, "main") }).toEqual({ topbar: 59, main: before.main + 59 });
  await page.getByRole("button", { name: "Helskärm", exact: true }).click();
  await page.evaluate(() => scrollTo(0, 0));
  expect(await top(page, ".board-toolbar")).toBeGreaterThanOrEqual(59);
  await context.close();
});
