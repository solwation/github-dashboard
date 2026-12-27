import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { setBoardMode } from "./support/board-grouping";

const shots = process.env.SHOTS_DIR;

// On phones an issue's popup replaces the page (#552), so it is in view wherever on the page the issue was.
for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }]) for (const theme of ["light", "dark"] as const) {
  test(`an issue far down the page opens as a page of its own (${size.width}x${size.height}, ${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: size, isMobile: true, hasTouch: true, locale: "sv-SE", colorScheme: theme });
    const page = await context.newPage();
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto("/"); await page.getByRole("button", { name: "Utforska en demo" }).click();
    const root = page.locator("html");
    for (const [mode, full] of [["cards", false], ["list", false], ["list", true]] as const) {
      await page.evaluate(() => scrollTo(0, 0));
      await setBoardMode(page, mode);
      if (full) await page.getByRole("button", { name: "Helskärm", exact: true }).first().tap();
      const opener = page.locator(mode === "cards" ? ".issue-card button.card-open" : ".issue-row button.row-title").last();
      const title = page.locator(mode === "cards" ? ".issue-card .issue-title" : ".issue-row .row-title-text").last();
      await title.scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => scrollY), place = (await title.boundingBox())!;
      expect(before).toBeGreaterThan(size.height);
      // No tap highlight is left lying over the popup.
      expect(await title.evaluate(node => getComputedStyle(node).getPropertyValue("-webkit-tap-highlight-color"))).toBe("rgba(0, 0, 0, 0)");
      await title.tap();
      const popup = page.locator(".row-popup"), close = popup.getByRole("button", { name: "Stäng", exact: true });
      await expect(popup).toBeVisible();
      await expect(root).toHaveClass(/issue-popup-open/);
      // The whole visible area, from the popup's start, with nothing of the board left.
      const box = (await popup.boundingBox())!;
      expect([box.x, box.y, box.width]).toEqual([0, 0, size.width]);
      expect(box.height).toBeGreaterThanOrEqual(size.height);
      expect(await popup.locator(".issue-title").evaluate(node => { const title = node.getBoundingClientRect(); return title.top >= 0 && title.bottom <= innerHeight; })).toBe(true);
      expect(await page.locator("#app").evaluate(app => [...app.querySelectorAll("*")].filter(node => getComputedStyle(node).visibility === "visible").length)).toBe(0);
      expect(await page.evaluate(([w, h]) => [[1, 1], [w! - 2, 1], [1, h! - 2], [w! - 2, h! - 2], [w! / 2, h! / 2]]
        .every(([x, y]) => document.elementFromPoint(x!, y!)?.closest(".row-popup-backdrop")), [size.width, size.height])).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const target = (await close.boundingBox())!;
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
      if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/popup-${mode}${full ? "-full" : ""}-${size.width}x${size.height}-${theme}.png` }); }
      // Closing returns to the same place, on the same issue.
      await close.tap();
      await expect(popup).toHaveCount(0);
      await expect(root).not.toHaveClass(/issue-popup-open/);
      expect(await page.evaluate(() => scrollY)).toBe(before);
      expect(Math.abs((await title.boundingBox())!.y - place.y)).toBeLessThanOrEqual(1);
      await expect(opener).toBeFocused();
    }
    expect(errors).toEqual([]);
    await context.close();
  });
}
