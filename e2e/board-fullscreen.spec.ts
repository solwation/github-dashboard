import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { setBoardGrouping, setBoardMode, type BoardGrouping } from "./support/board-grouping";

// #468: a board full-screen mode that leaves only the toolbar and the board.
const shotsDir = process.env.SHOTS_DIR;
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function openDemo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Utforska en demo" }).click();
  await expect(page.locator(".board-toolbar")).toBeVisible();
}
const toolbar = (page: Page) => page.locator(".board-toolbar");
const enterButton = (page: Page) => toolbar(page).getByRole("button", { name: "Helskärm", exact: true });
const exitButton = (page: Page) => toolbar(page).getByRole("button", { name: "Stäng helskärm", exact: true });
/** On phones the view choices open from one button (#549, #551). */
const options = (page: Page) => toolbar(page).getByRole("button", { name: "Visningsval", exact: true });
const handle = (page: Page) => toolbar(page).locator(".board-fullscreen-handle");

async function expectFullscreen(page: Page, on: boolean) {
  const state = on ? "toBeHidden" : "toBeVisible";
  await expect(page.locator("header.topbar"))[state]();
  await expect(page.locator(".page-heading"))[state]();
  await expect(page.getByRole("region", { name: "Sammanfattning" }))[state]();
  await expect(handle(page)).toHaveCount(on ? 1 : 0);
  await expect(on ? exitButton(page) : enterButton(page)).toBeVisible();
}

test("desktop: enter, open and close the sidebar handle, exit with X and Escape, keyboard focus kept", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDemo(page);
  // The button sits directly to the right of the Cards | List switch.
  const modeBox = (await toolbar(page).locator(".board-mode-toggle").boundingBox())!, enterBox = (await enterButton(page).boundingBox())!;
  expect(enterBox.x - (modeBox.x + modeBox.width)).toBeGreaterThanOrEqual(0);
  expect(enterBox.x - (modeBox.x + modeBox.width)).toBeLessThanOrEqual(12);
  await expect(enterButton(page)).toHaveAttribute("title", "Helskärm");
  await toolbar(page).getByRole("button", { name: "Lista", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(enterButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expectFullscreen(page, true);
  await expect(page.locator("aside.sidebar")).toBeHidden();
  await expect(exitButton(page)).toBeFocused();
  await expect(exitButton(page)).toHaveAttribute("title", "Stäng helskärm");
  // The exit X is the toolbar's top-right control.
  const exitBox = (await exitButton(page).boundingBox())!, searchBox = (await page.locator("#issue-search").boundingBox())!;
  expect(exitBox.x + exitBox.width).toBeGreaterThan(1280 - 40);
  expect(Math.abs(exitBox.y + exitBox.height / 2 - (searchBox.y + searchBox.height / 2))).toBeLessThanOrEqual(2);
  expect(await noPageScroll(page)).toBe(true);

  // The edge handle is reachable with the keyboard before the search field.
  await page.locator("#issue-search input").focus();
  await page.keyboard.press("Shift+Tab");
  const opener = page.getByRole("button", { name: "Öppna vänstermeny", exact: true });
  await expect(opener).toBeFocused();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await expect(opener).toHaveAttribute("aria-controls", "app-sidebar");
  expect((await opener.boundingBox())!.x).toBeLessThanOrEqual(1);
  await page.keyboard.press("Enter");
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar).toBeVisible();
  await expect(page.locator(".sidebar-backdrop")).toBeVisible();
  const hide = page.getByRole("button", { name: "Dölj vänstermeny", exact: true });
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => page.evaluate(() => document.querySelector("aside.sidebar")!.contains(document.activeElement))).toBe(true);
  // The handle follows the overlay's right edge so it can hide it again.
  await page.waitForTimeout(350);
  const sidebarBox = (await sidebar.boundingBox())!;
  expect(Math.abs((await hide.boundingBox())!.x - (sidebarBox.x + sidebarBox.width))).toBeLessThanOrEqual(1);
  // Escape closes only the overlay and returns focus to the handle.
  await page.keyboard.press("Escape");
  await expect(sidebar).toBeHidden();
  await expect(opener).toBeFocused();
  await expectFullscreen(page, true);
  // Pointer: the handle toggles, and the backdrop closes the overlay too.
  await opener.click();
  await expect(sidebar).toBeVisible();
  await hide.click();
  await expect(sidebar).toBeHidden();
  await opener.click();
  await page.locator(".sidebar-backdrop").click({ position: { x: 1000, y: 400 } });
  await expect(sidebar).toBeHidden();

  // Escape leaves full screen when no dialog is open; focus stays on the toolbar button.
  await exitButton(page).focus();
  await page.keyboard.press("Escape");
  await expectFullscreen(page, false);
  await expect(page.locator("aside.sidebar")).toBeVisible();
  await expect(enterButton(page)).toBeFocused();
  // The X exits too.
  await enterButton(page).click();
  await expectFullscreen(page, true);
  await exitButton(page).click();
  await expectFullscreen(page, false);
  await expect(enterButton(page)).toBeFocused();
  // Leaving full screen keeps the toolbar visible below the returning sticky top bar.
  const topbarBottom = (await page.locator("header.topbar").boundingBox())!;
  expect((await page.locator("#issue-search").boundingBox())!.y).toBeGreaterThanOrEqual(topbarBottom.y + topbarBottom.height);
});

test("Escape inside an open dialog does not leave full screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDemo(page);
  await enterButton(page).click();
  await page.locator(".issue-card a, .issue-card button").first().focus();
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.id = "probe-dialog";
    dialog.innerHTML = "<button>probe</button>";
    document.body.append(dialog);
    dialog.showModal();
  });
  await page.keyboard.press("Escape");
  await expect(page.locator("#probe-dialog")).toBeHidden();
  await expectFullscreen(page, true);
});

for (const list of [false, true]) {
  test(`full screen works in ${list ? "List" : "Cards"} for Joined, Split and Swimlanes at 1000x900`, async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 });
    await openDemo(page);
    await toolbar(page).getByRole("button", { name: list ? "Lista" : "Kort", exact: true }).click();
    await enterButton(page).click();
    for (const grouping of ["none", "split", "swimlanes"] as BoardGrouping[]) {
      await setBoardGrouping(page, grouping);
      await expectFullscreen(page, true);
      await expect(page.locator(list ? ".issue-row" : ".issue-card").first()).toBeVisible();
      expect(await noPageScroll(page), grouping).toBe(true);
      // The handle stays inside main's side padding, left of the content edge the search shares with the board.
      const handleBox = (await handle(page).boundingBox())!;
      const content = (await page.locator("#issue-search").boundingBox())!;
      expect(handleBox.x + handleBox.width, grouping).toBeLessThanOrEqual(content.x + 1);
    }
  });
}

for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`phone ${size.width}x${size.height}: handle and exit X share the search row, drawer opens and closes`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: size, isMobile: true, hasTouch: true, locale: "sv-SE" });
    const page = await context.newPage();
    await openDemo(page);
    // Normal phone layout: the full-screen button ends the search row instead of wrapping alone.
    const normalSearch = (await page.locator("#issue-search").boundingBox())!, enterBox = (await enterButton(page).boundingBox())!;
    expect(Math.abs(enterBox.y + enterBox.height / 2 - (normalSearch.y + normalSearch.height / 2))).toBeLessThanOrEqual(4);
    expect(enterBox.x + enterBox.width).toBeLessThanOrEqual(size.width);
    await enterButton(page).tap();
    await expectFullscreen(page, true);
    const search = (await page.locator("#issue-search").boundingBox())!;
    const handleBox = (await handle(page).boundingBox())!, exitBox = (await exitButton(page).boundingBox())!;
    for (const box of [handleBox, exitBox]) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(Math.abs(box.y + box.height / 2 - (search.y + search.height / 2))).toBeLessThanOrEqual(4);
    }
    expect(handleBox.x).toBeLessThan(search.x);
    expect(exitBox.x).toBeGreaterThan(search.x + search.width);
    expect(exitBox.x + exitBox.width).toBeLessThanOrEqual(size.width);
    expect(await noPageScroll(page)).toBe(true);
    await options(page).tap();
    await toolbar(page).getByRole("button", { name: "Lista", exact: true }).tap();
    expect(await noPageScroll(page)).toBe(true);

    await handle(page).tap();
    const drawer = page.locator("aside.sidebar.sidebar-mobile-open");
    await expect(drawer).toBeVisible();
    await page.locator(".sidebar-mobile-close").tap();
    await expect(page.locator("aside.sidebar")).toBeHidden();
    await expect(handle(page)).toHaveAttribute("aria-expanded", "false");
    await exitButton(page).tap();
    await expectFullscreen(page, false);
    await context.close();
  });
}

for (const [width, height] of [[390, 844], [320, 568], [844, 390]] as const) {
  test(`phone ${width}x${height}: one toolbar row with the view choices in a menu, also in full screen (#549, #551)`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, locale: "sv-SE" });
    const page = await context.newPage();
    await openDemo(page);
    await setBoardGrouping(page, "none");
    const box = async (item: ReturnType<typeof exitButton>) => (await item.boundingBox())!;
    const search = page.locator("#issue-search"), status = toolbar(page).locator(".combined-sync"), panel = toolbar(page).locator(".board-options");
    const grouping = toolbar(page).locator(".board-grouping-toggle"), modes = toolbar(page).locator(".board-mode-toggle");
    const shoot = async (name: string) => {
      if (!shotsDir) return;
      mkdirSync(shotsDir, { recursive: true });
      for (const theme of ["light", "dark"]) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${shotsDir}/${name}-${width}x${height}-${theme}.png` });
      }
    };
    // Outside full screen (#551): search, menu and the full-screen button on one row, with the same menu.
    const normal = await Promise.all([search, options(page), enterButton(page)].map(box)), enterBox = normal[2]!;
    for (const [index, item] of normal.entries()) {
      expect(Math.abs(item.y + item.height / 2 - (normal[0]!.y + normal[0]!.height / 2))).toBeLessThanOrEqual(1);
      if (index) expect(item.x).toBeGreaterThanOrEqual(normal[index - 1]!.x + normal[index - 1]!.width + 7);
    }
    expect((await box(toolbar(page))).height).toBeLessThanOrEqual(46);
    for (const hidden of [grouping, modes, status]) await expect(hidden).toBeHidden();
    // Its icon differs from the top bar's menu button beside it.
    expect(await options(page).locator("svg").getAttribute("class")).not.toBe(await page.locator(".mobile-menu-button svg").getAttribute("class"));
    await shoot("normal-closed");
    await options(page).tap();
    for (const shown of [grouping, modes, status]) await expect(shown).toBeVisible();
    await shoot("normal-open");
    // Scrolled under the sticky top bar, the menu does not cover it.
    await page.evaluate(() => { const panel = document.querySelector(".board-toolbar .board-options")!; scrollBy(0, panel.getBoundingClientRect().top - 20); });
    const bar = await box(page.locator("header.topbar")), covered = await box(panel);
    expect(covered.y).toBeLessThan(bar.y + bar.height);
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest("header.topbar"), [covered.x + covered.width / 2, bar.y + bar.height - 4])).toBe(true);
    await page.keyboard.press("Escape");
    await expect(modes).toBeHidden();
    await page.evaluate(() => scrollTo(0, 0));
    await enterButton(page).tap();
    await expectFullscreen(page, true);

    const row = await Promise.all([handle(page), search, options(page), exitButton(page)].map(box));
    for (const [index, item] of row.entries()) {
      expect(Math.abs(item.y + item.height / 2 - (row[0]!.y + row[0]!.height / 2))).toBeLessThanOrEqual(1);
      if (index) expect(item.x).toBeGreaterThanOrEqual(row[index - 1]!.x + row[index - 1]!.width + 7);
      if (index !== 1) expect(Math.min(item.width, item.height)).toBeGreaterThanOrEqual(44);
    }
    expect(row[1]!.width).toBeGreaterThanOrEqual(120);
    expect(Math.abs(row[3]!.x - enterBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(row[2]!.x - normal[1]!.x)).toBeLessThanOrEqual(1);
    expect((await box(toolbar(page))).height).toBeLessThanOrEqual(46);
    for (const hidden of [grouping, modes, status]) await expect(hidden).toBeHidden();
    await shoot("menu-closed");

    await options(page).tap();
    await expect(options(page)).toHaveAttribute("aria-expanded", "true");
    for (const shown of [grouping, modes, status]) await expect(shown).toBeVisible();
    await expect(status).toHaveText(/^\s*Senast uppdaterad\s*\d\d:\d\d\s*$/);
    const area = await box(panel);
    expect(area.x).toBeGreaterThanOrEqual(0);
    expect(area.x + area.width).toBeLessThanOrEqual(width);
    expect(area.y + area.height).toBeLessThanOrEqual(height);
    for (const button of await panel.locator("button").all()) {
      const target = await box(button);
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
      expect(target.x + target.width).toBeLessThanOrEqual(area.x + area.width);
      expect(await button.evaluate(item => item.scrollWidth <= item.clientWidth)).toBe(true);
      // Nothing on the board covers the menu.
      expect(await button.evaluate(item => { const at = item.getBoundingClientRect(); return item.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)); })).toBe(true);
    }
    expect(await noPageScroll(page)).toBe(true);
    await shoot("menu-open");

    // Escape closes only the menu; a choice and a tap outside close it too.
    await page.keyboard.press("Escape");
    await expect(grouping).toBeHidden();
    await expectFullscreen(page, true);
    await expect(options(page)).toBeFocused();
    await options(page).tap();
    await modes.getByRole("button", { name: "Lista", exact: true }).tap();
    await expect(modes).toBeHidden();
    await expect(page.locator(".issue-row").first()).toBeVisible();
    await expect(options(page)).toBeFocused();
    await options(page).tap();
    await expect(modes).toBeVisible();
    await search.tap();
    await expect(modes).toBeHidden();
    await expectFullscreen(page, true);
    await page.keyboard.press("Escape");
    await expectFullscreen(page, false);
    await expect(options(page)).toBeVisible();
    await context.close();
  });
}

// Screenshot matrix for review (#468): SHOTS_DIR=... npx playwright test e2e/board-fullscreen.spec.ts -g matrix
const matrix = [
  { name: "1600x1000", viewport: { width: 1600, height: 1000 }, mobile: false },
  { name: "1000x900", viewport: { width: 1000, height: 900 }, mobile: false },
  { name: "390x844", viewport: { width: 390, height: 844 }, mobile: true },
  { name: "844x390", viewport: { width: 844, height: 390 }, mobile: true },
];
for (const scenario of matrix) {
  test(`matrix screenshots ${scenario.name}`, async ({ browser }) => {
    test.skip(!shotsDir, "SHOTS_DIR not set");
    mkdirSync(shotsDir!, { recursive: true });
    const context = await browser.newContext({ viewport: scenario.viewport, isMobile: scenario.mobile, hasTouch: scenario.mobile, locale: "sv-SE" });
    const page = await context.newPage();
    await openDemo(page);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      for (const mode of ["Kort", "Lista"]) {
        await setBoardMode(page, mode === "Lista" ? "list" : "cards");
        const view = mode === "Kort" ? "cards" : "list";
        await page.screenshot({ path: `${shotsDir}/${scenario.name}-${view}-${theme}-normal.png` });
        await enterButton(page).click();
        await page.waitForTimeout(300);
        expect(await noPageScroll(page)).toBe(true);
        await page.screenshot({ path: `${shotsDir}/${scenario.name}-${view}-${theme}-fullscreen.png` });
        if (mode === "Kort") {
          await handle(page).click();
          await page.waitForTimeout(400);
          await page.screenshot({ path: `${shotsDir}/${scenario.name}-${view}-${theme}-fullscreen-sidebar.png` });
          await page.keyboard.press("Escape");
          if (await handle(page).getAttribute("aria-expanded") === "true") await handle(page).click({ force: true });
        }
        await exitButton(page).click();
      }
    }
    await context.close();
  });
}

// #477: iOS often reloads the app after an app switch; the chosen full screen must survive.
test("full screen survives a reload, clears on exit and when Statistics opens", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await openDemo(page);
  await enterButton(page).click();
  await expectFullscreen(page, true);
  await page.reload();
  await page.getByRole("button", { name: "Utforska en demo" }).click();
  await expectFullscreen(page, true);
  await expect(page.locator("aside.sidebar")).toBeHidden();

  // It also survives a reload on the Orchestras page (#548).
  await page.evaluate(() => { location.hash = "#orchestras"; });
  const orchestrasExit = page.locator(".orchestras-view").getByRole("button", { name: "Stäng helskärm", exact: true });
  await expect(orchestrasExit).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Utforska en demo" }).click();
  await expect(orchestrasExit).toBeVisible();
  await expect(page.locator("header.topbar")).toBeHidden();
  await page.evaluate(() => { location.hash = "#overview"; });
  await expectFullscreen(page, true);

  // Exiting with X forgets the choice.
  await exitButton(page).click();
  await expectFullscreen(page, false);
  await page.reload();
  await page.getByRole("button", { name: "Utforska en demo" }).click();
  await expectFullscreen(page, false);

  // Statistics ends full screen and the choice is not restored afterwards.
  await enterButton(page).click();
  await expectFullscreen(page, true);
  await page.evaluate(() => { location.hash = "#statistics"; });
  await expect(page.locator("header.topbar")).toBeVisible();
  await page.evaluate(() => { location.hash = ""; });
  await expectFullscreen(page, false);
  expect(await page.evaluate(() => localStorage.getItem("board-fullscreen"))).toBeNull();
});
