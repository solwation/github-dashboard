import { expect, test, type Page } from "@playwright/test";
import { homedir } from "node:os";
import { join } from "node:path";

// #513: on phones the board's first status heading starts in the first screen, with a compact
// summary and the Menu button inside the single top-bar row. Desktop keeps the large summary.
const evidence = process.env.E2E_EVIDENCE_DIR || "";
const shot = (name: string) => evidence ? join(evidence.replace(/^~/, homedir()), name) : test.info().outputPath(name);

const scenarios = [
  { name: "portrait-390x844", width: 390, height: 844, phone: true },
  { name: "landscape-844x390", width: 844, height: 390, phone: true },
  { name: "narrow-320x568", width: 320, height: 568, phone: true },
  { name: "desktop-1000x900", width: 1000, height: 900, phone: false },
  { name: "desktop-1600x1000", width: 1600, height: 1000, phone: false },
] as const;

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element | null) => element ? element.getBoundingClientRect() : null;
    const backlog = [...document.querySelectorAll(".repo-lane .column-header")][0];
    const topbar = box(document.querySelector(".topbar"))!;
    const menu = box(document.querySelector(".mobile-menu-button"));
    const cards = [...document.querySelectorAll(".stats .stat")].map(card => {
      const rect = card.getBoundingClientRect();
      const part = (selector: string) => card.querySelector(selector)!.getBoundingClientRect();
      return {
        height: rect.height, icon: part(".stat-icon"), label: part(".stat-label"), figure: part("strong"),
        estimate: part(".overview-estimate"), cells: part(".stat-cells"),
        figureFont: getComputedStyle(card.querySelector("strong")!).fontSize,
        fits: card.scrollWidth <= card.clientWidth && part(".stat-cells").bottom <= rect.bottom + .5,
      };
    });
    return {
      backlogTop: box(backlog)!.top, backlogBottom: box(backlog)!.bottom, backlogText: backlog?.textContent || "",
      topbarHeight: topbar.height, topbarBottom: topbar.bottom,
      menu: menu && menu.width ? { top: menu.top, bottom: menu.bottom, right: menu.right, width: menu.width, height: menu.height } : null,
      cards, overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
}

for (const scenario of scenarios) {
  test(`board starts in the first screen with a compact phone summary (${scenario.name})`, async ({ browser }, info) => {
    const context = await browser.newContext({
      viewport: { width: scenario.width, height: scenario.height }, isMobile: scenario.phone, hasTouch: scenario.phone, reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("button", { name: "Utforska en demo", exact: true }).click();
    await expect(page.locator(".repo-lane")).toHaveCount(3);
    await expect(page.locator(".stats .stat")).toHaveCount(4);
    await expect(page.locator(".demo-notice")).toBeVisible();
    await page.evaluate(() => scrollTo(0, 0));
    const m = await measure(page);
    await info.attach("geometry", { body: JSON.stringify(m, null, 1), contentType: "application/json" });
    expect(m.backlogText).toContain("Backlog");
    expect(m.overflow).toBeLessThanOrEqual(0);
    for (const card of m.cards) expect(card.fits).toBe(true);

    if (scenario.phone) {
      // One top-bar row: Menu shares the row with the navigation and keeps a 44px target.
      expect(m.topbarHeight).toBeLessThanOrEqual(60);
      expect(m.menu).not.toBeNull();
      expect(m.menu!.bottom).toBeLessThanOrEqual(m.topbarBottom);
      expect(m.menu!.width).toBeGreaterThanOrEqual(44);
      expect(m.menu!.height).toBeGreaterThanOrEqual(44);
      expect(m.menu!.right).toBeLessThanOrEqual(scenario.width);
      await expect(page.getByRole("button", { name: "Meny", exact: true })).toBeVisible();
      // Compact summary: icon, figure and label share one row; sub-values follow below.
      for (const card of m.cards) {
        const rowCentre = card.figure.top + card.figure.height / 2;
        expect(Math.abs(card.label.top + card.label.height / 2 - rowCentre)).toBeLessThanOrEqual(8);
        if (card.icon.width) expect(Math.abs(card.icon.top + card.icon.height / 2 - rowCentre)).toBeLessThanOrEqual(2);
        expect(card.estimate.top).toBeGreaterThanOrEqual(card.figure.bottom - 1);
        expect(card.cells.top).toBeGreaterThanOrEqual(card.estimate.bottom - 1);
        expect(card.height).toBeLessThanOrEqual(110);
      }
      // The first repository's Backlog heading is fully visible in the first 390x844 screen; on the
      // shorter landscape and 320x568 screens it starts within one and a half screen heights.
      if (scenario.width === 390) expect(m.backlogBottom).toBeLessThanOrEqual(scenario.height);
      else expect(m.backlogTop).toBeLessThan(scenario.height * 1.5);
    } else {
      // Desktop keeps the large summary cards with their figure above the estimate.
      expect(m.menu).toBeNull();
      for (const card of m.cards) {
        expect(card.figureFont).toBe("27px");
        expect(card.label.bottom).toBeLessThanOrEqual(card.figure.top + 1);
      }
    }

    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(value => document.documentElement.setAttribute("data-theme", value), theme);
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: shot(`513-${scenario.name}-${theme}.png`) });
    }
    await context.close();
  });
}
