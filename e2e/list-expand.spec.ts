import { expect, test, type Page } from "@playwright/test";
import { boardSplit, setBoardMode } from "./support/board-grouping";

const repos = ["alpha", "beta"].map((name, index) => ({ id: index + 1, name, full_name: `sample/${name}`, description: "Fictional expand fixture", private: true, html_url: `https://github.com/sample/${name}`, owner: { login: "sample" } }));
const stamp = new Date(Date.now() - 86_400_000).toISOString();
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

test("cards and list rows always open full issue details in a centered popup on desktop, tablet and phone", async ({ page, context }) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const relationRequests: number[] = [];
  await context.route("https://github.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>GitHub stub</title>" }));
  await page.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    const repo = repos.find(repo => url.pathname.includes(`/${repo.name}/`));
    if (url.pathname === "/user") return route.fulfill({ json: { login: "expand-fixture", avatar_url: "" } });
    if (url.pathname === "/user/repos") return route.fulfill({ json: repos });
    if (url.pathname === "/graphql") {
      const { variables } = route.request().postDataJSON();
      relationRequests.push(variables.number);
      return route.fulfill({ json: { data: { repository: { issue: {
        parent: variables.number === 2 ? { number: 1, title: "Parent plan", url: "https://github.com/sample/alpha/issues/1" } : null,
        subIssuesSummary: { total: 0, completed: 0 } } } } } });
    }
    if (repo && url.pathname.endsWith("/issues")) {
      const issues = [1, 2].map(number => ({ id: number, number, title: `${repo.name} task ${number}`, body: number === 1 ? `Description of ${repo.name} task ${number}\n\n${Array.from({ length: 50 }, (_, index) => `Long paragraph ${index + 1} keeps scrolling content below the dialog header.`).join("\n\n")}` : repo.name === "beta" ? "" : `Description of ${repo.name} task ${number}`, comments: 0,
        state: "open", created_at: stamp, updated_at: stamp, closed_at: null, html_url: `${repo.html_url}/issues/${number}`, assignees: [],
        labels: [{ name: "enhancement", color: "a2eeef" }] }));
      return route.fulfill({ json: url.searchParams.get("state") === "closed" ? [] : issues });
    }
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/"); await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill("fictional-expand-token");
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  for (const repo of repos) await page.getByRole("dialog").getByRole("checkbox", { name: repo.full_name }).check();
  await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
  for (const [width, height] of [[1600, 1000], [1000, 900], [390, 844], [844, 390], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const mode of ["Kort", "Lista"] as const) {
      await setBoardMode(page, mode);
      expect(await noPageScroll(page)).toBe(true);
      if (mode === "Lista") await expect(page.locator(".issue-row")).toHaveCount(4);
      else await expect(page.locator(".issue-card")).toHaveCount(4);
      await page.screenshot({ path: test.info().outputPath(`${mode}-${width}x${height}.png`) });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await setBoardMode(page, "list");
  const alpha = page.locator("#repo-1");
  await expect(alpha.locator(".issue-row")).toHaveCount(2);
  const popups: string[] = []; context.on("page", popup => popups.push(popup.url()));
  // Rows load no card data until opened (card view had loaded relations before the switch).
  relationRequests.length = 0;
  await page.waitForTimeout(300);
  expect(relationRequests).toEqual([]);

  const toggle = alpha.getByRole("button", { name: "alpha task 2", exact: true });
  const row2 = alpha.locator(".issue-row").filter({ has: page.getByRole("button", { name: "alpha task 2", exact: true }) });
  const row2HeightBefore = (await row2.boundingBox())!.height;
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  // #488: desktop list rows open a centered modal popup instead of expanding inline.
  await expect(row2.locator(".row-card")).toHaveCount(0);
  expect(Math.abs((await row2.boundingBox())!.height - row2HeightBefore)).toBeLessThanOrEqual(1);
  const panel = page.locator("#" + await toggle.getAttribute("aria-controls"));
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("role", "dialog");
  await expect(panel).toHaveAttribute("aria-modal", "true");
  await expect(panel).toHaveAttribute("aria-label", "alpha task 2");
  // #199: the type label is shown as the row icon instead of a chip.
  await expect(row2.locator(".row-meta .label")).toHaveCount(0);
  await expect(row2.locator(".type-circle")).toHaveAttribute("title", /^Typ: /);
  await expect(row2.locator(".row-time")).toBeVisible();
  const popupCardDesktop = panel.locator(".issue-card");
  await expect(popupCardDesktop).toBeVisible();
  await expect(popupCardDesktop.locator(".card-open")).toHaveCount(0);
  // The parent opens inside the dashboard (parent navigation), so it is a button rather than a GitHub link.
  await expect(popupCardDesktop.getByRole("button", { name: /Parent plan/ })).toBeVisible();
  await expect(popupCardDesktop.getByText("Description of alpha task 2")).toBeVisible();
  await expect(popupCardDesktop.locator(".comment-count")).toBeVisible();
  const desktopCloseBtn = panel.locator(".row-popup-close");
  await expect(desktopCloseBtn).toBeFocused();
  await desktopCloseBtn.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toHaveCount(0);
  await expect(toggle).toBeFocused();

  // Tapping a row's non-interactive area opens its popup too.
  const first = alpha.getByRole("button", { name: "alpha task 1", exact: true });
  await alpha.locator(".issue-row").filter({ has: page.getByRole("button", { name: "alpha task 1", exact: true }) }).locator(".row-time").click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("dialog", { name: "alpha task 1", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(first).toBeFocused();

  // Keyboard: Space opens the popup, Escape closes it and restores focus.
  await toggle.focus(); await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("dialog", { name: "alpha task 2", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  expect(popups).toEqual([]);

  // The separate GitHub link opens a new tab and does not open the popup.
  const link = alpha.getByRole("link", { name: "Öppna #2 på GitHub", exact: true });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("href", "https://github.com/sample/alpha/issues/2");
  await toggle.focus(); await page.keyboard.press("Shift+Tab");
  await expect(link).toBeFocused();
  const popup = context.waitForEvent("page");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await popup).url()).toBe("https://github.com/sample/alpha/issues/2");
  await (await popup).close();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Cards view on desktop opens the same centered modal popup while keeping the board card compact.
  await setBoardMode(page, "cards");
  const alphaCard1 = alpha.locator(".issue-card").filter({ has: page.locator(".issue-title").filter({ hasText: "alpha task 1" }) });
  const cardHeightBefore = (await alphaCard1.boundingBox())!.height;
  await alphaCard1.locator(".issue-title").click();
  const cardDialog = page.getByRole("dialog", { name: "alpha task 1", exact: true });
  await expect(cardDialog).toBeVisible();
  await expect(alphaCard1.locator(".details-panel")).toHaveCount(0);
  expect(Math.abs((await alphaCard1.boundingBox())!.height - cardHeightBefore)).toBeLessThanOrEqual(1);
  await expect(cardDialog.locator(".issue-card .card-open")).toHaveCount(0);
  await expect(cardDialog.locator(".issue-markdown")).toContainText("Description of alpha task 1");
  const cardDialogBox = (await cardDialog.boundingBox())!;
  expect(cardDialogBox.width).toBeLessThanOrEqual(681);
  expect(Math.abs(cardDialogBox.x - (1280 - cardDialogBox.x - cardDialogBox.width))).toBeLessThanOrEqual(2);
  await page.keyboard.press("Escape");
  await expect(cardDialog).toHaveCount(0);
  await expect(alphaCard1.locator(".card-open")).toBeFocused();

  // Combined board across desktop, tablet and phone viewports in light and dark themes.
  await setBoardMode(page, "list");
  await boardSplit(page).uncheck();
  const board = page.locator(".combined-board");
  await expect(board.locator(".issue-row")).toHaveCount(4);
  // By class: an open popup hides the board, and with it its buttons' roles, on phones (#552).
  const beta = board.locator("button.row-title").filter({ hasText: "beta task 1" });
  const betaRow = board.locator(".issue-row").filter({ hasText: "beta task 1" });

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    for (const [width, height] of [[1440, 900], [1000, 900], [768, 900], [320, 568], [390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      if (width === 390) await page.evaluate(() => window.scrollTo(0, 400));
      const listScrollY = await page.evaluate(() => window.scrollY);
      await beta.click();
      await expect(beta).toHaveAttribute("aria-expanded", "true");
      await expect(betaRow.locator(".row-card")).toHaveCount(0);
      const dialog = page.getByRole("dialog", { name: "beta task 1", exact: true });
      await expect(dialog).toBeVisible();
      const popupCard = dialog.locator(".issue-card");
      await expect(popupCard).toBeVisible();
      await expect(popupCard.locator(".card-open")).toHaveCount(0);
      await expect(popupCard.locator(".card-repository")).toHaveAttribute("title", "sample/beta");
      await expect(popupCard.getByRole("link", { name: "Öppna #1 på GitHub", exact: true })).toHaveAttribute("href", "https://github.com/sample/beta/issues/1");
      // #197: the enhancement label is shown by the type icon instead of a chip.
      await expect(popupCard.locator(".type-circle.type-feature")).toBeVisible();
      await expect(popupCard.locator(".label")).toHaveCount(0);
      // Opening a list row is an explicit request for details: Markdown is rendered immediately.
      await expect(popupCard.locator(".issue-markdown")).toContainText("Description of beta task 1");
      await expect(popupCard.locator(".issue-markdown")).toContainText("Long paragraph 50 keeps scrolling content below the dialog header.");
      expect(await noPageScroll(page)).toBe(true);

      // Sticky X button in the top-right corner, 44x44px, never overlaps header metadata.
      await expect(dialog.locator(".row-close")).toHaveCount(0);
      const closeBtn = dialog.locator(".row-popup-close");
      await expect(closeBtn).toBeVisible();
      await expect(closeBtn).toHaveAttribute("aria-label", "Stäng");
      await expect(closeBtn).toHaveAttribute("title", "Stäng");
      const [closeBox, cardBox, repoBox] = await Promise.all([
        closeBtn.boundingBox(),
        popupCard.boundingBox(),
        popupCard.locator(".card-repository").boundingBox(),
      ]);
      expect(closeBox!.width).toBeGreaterThanOrEqual(44);
      expect(closeBox!.height).toBeGreaterThanOrEqual(44);
      expect(closeBox!.x + closeBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);
      expect(closeBox!.y).toBeGreaterThanOrEqual(cardBox!.y);
      expect(repoBox!.x + repoBox!.width).toBeLessThanOrEqual(closeBox!.x + 1);
      // On phones the popup replaces the page and scrolls with it (#552); elsewhere it scrolls in itself.
      const phone = width <= 650 || height <= 500;
      if (phone) {
        const shown = (await dialog.boundingBox())!;
        expect([shown.x, shown.y, shown.width]).toEqual([0, 0, width]);
        expect(shown.height).toBeGreaterThanOrEqual(height);
        await expect(page.locator(".topbar")).toBeHidden();
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
      } else {
        await dialog.evaluate(element => { element.scrollTop = element.scrollHeight; });
        expect(await dialog.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      }
      await expect(closeBtn).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: test.info().outputPath(`popup-${scheme}-${width}x${height}.png`) });
      if (width === 390 || width === 1440) {
        expect(await page.locator("#app").evaluate(element => (element as HTMLElement).inert)).toBe(true);
        expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe(phone ? "static" : "fixed");
        const lockedScrollY = await page.evaluate(() => window.scrollY);
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        if (!phone) expect(await page.evaluate(() => window.scrollY)).toBe(lockedScrollY);
        if (width === 390) {
          await page.setViewportSize({ width: 844, height: 390 });
          await expect(dialog).toBeVisible();
          await expect(closeBtn).toBeInViewport();
          await page.setViewportSize({ width, height });
        }
        await closeBtn.focus(); await page.keyboard.press("Shift+Tab");
        expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
        await closeBtn.focus(); await page.keyboard.press("Tab");
        expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
      }

      if (width === 320 || width === 1440) {
        await page.keyboard.press("Escape");
      } else if (width === 1000) {
        await page.locator(".row-popup-backdrop").click({ position: { x: 4, y: 4 } });
      } else {
        await dialog.getByRole("button", { name: "Stäng", exact: true }).click();
      }
      await expect(dialog).toHaveCount(0);
      await expect(beta).toHaveAttribute("aria-expanded", "false");
      await expect(beta).toBeFocused();
      if (width === 390) expect(await page.evaluate(() => window.scrollY)).toBe(listScrollY);
    }
  }

  // Empty descriptions still expose the empty state and the surrounding details only after the row is opened.
  const emptyTitle = page.getByRole("button", { name: "beta task 2", exact: true });
  await emptyTitle.click();
  const emptyDialog = page.getByRole("dialog", { name: "beta task 2", exact: true });
  await expect(emptyDialog.getByText("Ingen beskrivning har lagts till.", { exact: true })).toBeVisible();
  await emptyDialog.locator(".row-popup-close").click();
  await expect(emptyDialog).toHaveCount(0);
  const shortTitle = page.getByRole("button", { name: "alpha task 2", exact: true });
  await shortTitle.click();
  const shortDialog = page.getByRole("dialog", { name: "alpha task 2", exact: true });
  await expect(shortDialog.locator(".issue-markdown")).toHaveText("Description of alpha task 2");
  await shortDialog.locator(".row-popup-close").click();
  await expect(shortDialog).toHaveCount(0);

  // Expanded state is in-memory only.
  await page.setViewportSize({ width: 390, height: 844 });
  await beta.click();
  await expect(page.getByRole("dialog", { name: "beta task 1", exact: true })).toBeVisible();
  await page.reload();
  await expect(board.locator(".issue-row")).toHaveCount(4);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).not.toBe("fixed");
  expect(popups).toHaveLength(1);
  expect(errors).toEqual([]);
});
