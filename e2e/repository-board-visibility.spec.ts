import { expect, test, type Page } from "@playwright/test";
import { readSettings } from "./support/settings";
import { closePhoneMenu, openSettings } from "./support/phone-menu";
import { boardSplit, setBoardGrouping } from "./support/board-grouping";

// Fictional fixtures: an active public and private repository, an inactive one and another person's public project.
const repo = (full_name: string, id: number, extra: Record<string, unknown> = {}) => ({
  id, name: full_name.split("/")[1], full_name, private: false, description: "Fictional fixture",
  html_url: `https://github.com/${full_name}`, owner: { login: full_name.split("/")[0] }, ...extra,
});
const own = [repo("sample/alpha", 1), repo("sample/beta", 2, { private: true }), repo("sample/quiet", 3)];
const external = repo("octo/hello", 11);
const evidence = process.env.ISSUE_367_EVIDENCE;

async function mock(page: Page, login: string) {
  await page.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    const date = new Date(Date.now() - 3_600_000).toISOString();
    if (url.pathname === "/user") return route.fulfill({ json: { login, avatar_url: "" } });
    if (url.pathname === "/user/repos") return route.fulfill({ json: own });
    if (url.pathname === "/repos/octo/hello") return route.fulfill({ json: external });
    const issues = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues$/);
    if (issues) {
      const name = issues[1]!, closed = url.searchParams.get("state") === "closed", number = name === "sample/quiet" ? 3 : name.length;
      if (closed !== (name === "sample/quiet")) return route.fulfill({ json: [] });
      const title = `${name.split("/")[1]} ${closed ? "finished" : "open"} task with a fairly long title for wrapping`;
      return route.fulfill({ json: [{ id: number * 100 + name.charCodeAt(0), number, title, body: "", state: closed ? "closed" : "open", closed_at: closed ? date : null,
        labels: [{ name: "enhancement", color: "a2eeef" }], assignees: [], comments: 0, created_at: date, updated_at: date, html_url: `https://github.com/${name}/issues/${number}` }] });
    }
    return route.fulfill({ json: [] });
  });
}

async function connect(page: Page, login: string) {
  await mock(page, login);
  await page.goto("/");
  await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill(`fictional-${login}-token`);
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Välj repositories" });
  for (const entry of own) await picker.getByRole("checkbox", { name: new RegExp(entry.full_name) }).check();
  await picker.getByLabel("Lägg till någon annans publika repository").fill("octo/hello");
  await picker.getByRole("button", { name: "Lägg till repository", exact: true }).click();
  await expect(picker.getByRole("checkbox", { name: /octo\/hello/ })).toBeChecked();
  await picker.getByRole("button", { name: "Visa översikt", exact: true }).click();
  await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false");
}

const stat = (page: Page, key: string) => page.locator(`.stats [data-stat="${key}"] strong`);
const row = (page: Page, name: string) => page.locator(`.sidebar-repository-row[data-repository="${name}"]`);
const boardRepositories = (page: Page) => page.evaluate(() => {
  const items = [...document.querySelectorAll<HTMLElement>(".combined-board [data-repository], .repo-lane [data-repository]")].map(item => item.dataset.repository!);
  return { lanes: document.querySelectorAll(".repo-lane").length, items: [...new Set(items)].sort() };
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1600, height: 1000 } });
  test("hides projects from the board while the left menu keeps them greyed, in split and combined views (#367)", async ({ page }) => {
    await connect(page, "board-visibility");
    // Hide inactive repositories is off by default; turned on, quiet stays in the menu, greyed and off the board.
    await expect(page.locator("#repo-3")).toBeVisible();
    await expect(stat(page, "open")).toHaveText(/^3/);
    await expect(stat(page, "closed")).toHaveText(/^1/);
    await page.getByRole("checkbox", { name: "Dölj inaktiva repositories" }).check();
    await expect(row(page, "sample/quiet")).toHaveClass(/repository-hidden/);
    await expect(page.locator("#repo-3")).toHaveCount(0);
    // Overview totals follow the board (#371); the Repositories card still counts every selected project.
    await expect(stat(page, "closed")).toHaveText(/^0/);
    await expect(stat(page, "repositories")).toHaveText("4");
    await expect(page.locator("#repo-1, #repo-2, #repo-11")).toHaveCount(3);

    // Hover/focus reveals the context action cue; the menu retains visibility actions.
    const alphaHide = row(page, "sample/alpha").getByRole("menuitem", { name: "Dölj i innehållsvyn, sample/alpha" });
    await page.mouse.move(1500, 900);
    await expect(row(page, "sample/alpha").locator(".repository-actions-trigger")).toHaveCSS("opacity", "0");
    await row(page, "sample/alpha").hover();
    await expect(row(page, "sample/alpha").locator(".repository-actions-trigger")).toHaveCSS("opacity", "1");
    await row(page, "sample/alpha").locator(".repository-actions-trigger").click();
    if (evidence) await page.locator(".sidebar-projects").screenshot({ path: `${evidence}/sidebar-hover-hide.png` });
    await alphaHide.click();
    await expect(row(page, "sample/alpha")).toHaveClass(/repository-hidden/);
    await expect(page.locator("#repo-1")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "alpha dold i innehållsvyn" })).toHaveCount(1);
    await expect(stat(page, "open")).toHaveText(/^2/);
    await expect(page.locator(".stats .stat-delta")).toHaveCount(0);

    // Keyboard: context actions follow the row link, open with Enter and restore opener focus.
    await row(page, "octo/hello").locator(".sidebar-repository").focus();
    await page.keyboard.press("Tab");
    const helloTrigger = row(page, "octo/hello").locator(".repository-actions-trigger");
    await expect(helloTrigger).toBeFocused(); await page.keyboard.press("Enter");
    const helloAction = row(page, "octo/hello").locator(".repo-board-toggle");
    await helloAction.click(); await expect(helloTrigger).toBeFocused();
    await helloTrigger.click(); await expect(helloAction).toHaveAccessibleName("Visa i innehållsvyn, octo/hello"); await page.keyboard.press("Escape");
    await expect(page.locator("#repo-11")).toHaveCount(0);
    // Hidden rows always show their Show action and carry the state in their accessible text.
    await page.mouse.move(1500, 900);
    await expect(helloAction).toBeHidden();
    await expect(row(page, "octo/hello").locator(".sidebar-repository")).toContainText("Dold i innehållsvyn");

    // Private project via the same action; the board is left with nothing to show.
    await row(page, "sample/beta").hover();
    await row(page, "sample/beta").locator(".repository-actions-trigger").click();
    await row(page, "sample/beta").getByRole("menuitem", { name: "Dölj i innehållsvyn, sample/beta" }).click();
    await expect(page.locator(".repo-lane")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Alla repositories är dolda" })).toBeVisible();

    // Combined view: no empty sections, and only shown projects contribute cards.
    await boardSplit(page).uncheck();
    await expect(page.locator(".combined-board")).toHaveCount(0);
    await row(page, "sample/beta").locator(".repository-actions-trigger").click();
    await row(page, "sample/beta").getByRole("menuitem", { name: "Visa i innehållsvyn, sample/beta" }).click();
    await expect(page.locator(".combined-board")).toBeVisible();
    expect((await boardRepositories(page)).items).toEqual(["sample/beta"]);

    // Clicking an automatically hidden inactive project shows and selects it while the setting stays on.
    await row(page, "sample/quiet").locator(".sidebar-repository").click();
    await expect(row(page, "sample/quiet")).not.toHaveClass(/repository-hidden/);
    await expect(row(page, "sample/quiet").locator(".sidebar-repository")).toHaveClass(/repository-selected/);
    await expect(page.getByRole("checkbox", { name: "Dölj inaktiva repositories" })).toBeChecked();
    await expect.poll(async () => (await boardRepositories(page)).items).toEqual(["sample/beta", "sample/quiet"]);
    if (evidence) await page.screenshot({ path: `${evidence}/combined-desktop-1600.png` });
    // #467: the click reveal lasts until the next sidebar activation, on the same or another project.
    await row(page, "sample/quiet").locator(".sidebar-repository").click();
    await expect(row(page, "sample/quiet")).toHaveClass(/repository-hidden/);
    await expect.poll(async () => (await boardRepositories(page)).items).toEqual(["sample/beta"]);
    await row(page, "sample/quiet").locator(".sidebar-repository").click();
    await expect(row(page, "sample/quiet")).not.toHaveClass(/repository-hidden/);
    await expect.poll(async () => (await boardRepositories(page)).items).toEqual(["sample/beta", "sample/quiet"]);
    await row(page, "sample/beta").locator(".sidebar-repository").click();
    await expect(row(page, "sample/quiet")).toHaveClass(/repository-hidden/);
    await expect(row(page, "sample/beta").locator(".sidebar-repository")).toHaveClass(/repository-selected/);
    await expect.poll(async () => (await boardRepositories(page)).items).toEqual(["sample/beta"]);

    // Manual choices are encrypted per account; reveals last for the session only.
    await expect.poll(() => readSettings(page, "board-visibility").then(saved => saved?.hiddenRepos)).toEqual(["sample/alpha", "octo/hello"]);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("octo/hello"))).toBe(false);
    await page.reload();
    await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false");
    await expect(row(page, "sample/alpha")).toHaveClass(/repository-hidden/);
    await expect(row(page, "octo/hello")).toHaveClass(/repository-hidden/);
    await expect(row(page, "sample/quiet")).toHaveClass(/repository-hidden/);
    await expect(row(page, "sample/beta")).not.toHaveClass(/repository-hidden/);
    expect((await boardRepositories(page)).items).toEqual(["sample/beta"]);

    // Turning automatic hiding off keeps manual choices; turning it on again hides quiet again.
    const hideInactive = page.getByRole("checkbox", { name: "Dölj inaktiva repositories" });
    await hideInactive.uncheck();
    await expect.poll(async () => (await boardRepositories(page)).items).toEqual(["sample/beta", "sample/quiet"]);
    await expect(row(page, "sample/alpha")).toHaveClass(/repository-hidden/);
    await hideInactive.check();
    await expect.poll(async () => (await boardRepositories(page)).items).toEqual(["sample/beta"]);

    // Split view: clicking a manually hidden project shows it again, expanded.
    await boardSplit(page).check();
    await page.getByRole("button", { name: "Kollapsa beta" }).click();
    await row(page, "sample/alpha").locator(".sidebar-repository").click();
    await expect(page.locator("#repo-1")).toBeVisible();
    await expect(page.locator("#repo-1 .swimlane")).toBeVisible();
    await expect(row(page, "sample/alpha")).not.toHaveClass(/repository-hidden/);
    await expect.poll(() => readSettings(page, "board-visibility").then(saved => saved?.hiddenRepos)).toEqual(["octo/hello"]);
    // Collapsing stays separate from hiding: beta remains a collapsed section on the board.
    await expect(page.locator("#repo-2")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (evidence) await page.screenshot({ path: `${evidence}/split-desktop-1600.png` });
  });
});

/** Theme and drawer transitions finish before an evidence screenshot. */
const settled = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))).then(() => Promise.allSettled(document.getAnimations().filter(item => item.effect?.getTiming().iterations !== Infinity).map(item => item.finished))));
const soloItem = (page: Page, name: string) => row(page, name).locator(".repo-solo-toggle");
async function chooseSolo(page: Page, name: string, label: "Visa endast" | "Visa alla") {
  await row(page, name).locator(".repository-actions-trigger").click();
  await expect(soloItem(page, name)).toHaveText(label);
  await expect(soloItem(page, name)).toHaveAccessibleName(`${label}, ${name}`);
  await soloItem(page, name).click();
  await expect(row(page, name).getByRole("menu")).toBeHidden();
  await expect(row(page, name).locator(".repository-actions-trigger")).toBeFocused();
}
const visibleRepositories = (page: Page) => expect.poll(async () => (await boardRepositories(page)).items);

test.describe("one repository alone", () => {
  test.use({ viewport: { width: 1600, height: 1000 } });
  test("shows only the chosen project and restores the earlier view from the same menu item (#533)", async ({ page }) => {
    await connect(page, "board-solo");
    await page.getByRole("checkbox", { name: "Dölj inaktiva repositories" }).check();
    await row(page, "octo/hello").locator(".repository-actions-trigger").click();
    await row(page, "octo/hello").locator(".repo-board-toggle").click();
    await expect(page.locator(".repo-lane")).toHaveCount(2);

    // Split: a collapsed project opens, the others leave the board and stay greyed in the menu.
    await page.getByRole("button", { name: "Kollapsa alpha" }).click();
    await chooseSolo(page, "sample/alpha", "Visa endast");
    await expect(page.locator(".repo-lane")).toHaveCount(1);
    await expect(page.locator("#repo-1 .swimlane")).toBeVisible();
    for (const name of ["sample/beta", "sample/quiet", "octo/hello"]) await expect(row(page, name)).toHaveClass(/repository-hidden/);
    await expect(row(page, "sample/alpha")).not.toHaveClass(/repository-hidden/);
    await expect(row(page, "sample/alpha").locator(".sidebar-repository")).toHaveAccessibleDescription(/Visas ensam i innehållsvyn/);
    await expect(stat(page, "open")).toHaveText(/^1/);
    await expect(page.getByRole("status").filter({ hasText: "Visar endast alpha i innehållsvyn" })).toHaveCount(1);
    await row(page, "sample/alpha").locator(".repository-actions-trigger").click();
    await expect(row(page, "sample/alpha").locator(".repo-board-toggle")).toHaveCount(0);
    if (evidence) for (const theme of ["dark", "light"]) {
      await page.evaluate(async theme => { const path = "/src/lib/theme.ts"; (await import(path)).setTheme(theme); }, theme);
      await settled(page);
      await page.screenshot({ path: `${evidence}/solo-split-${theme}.png` });
    }
    await page.keyboard.press("Escape");

    // Joined and swimlanes, in Cards and List, follow the same choice.
    for (const mode of ["Lista", "Kort"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      await setBoardGrouping(page, "none");
      await visibleRepositories(page).toEqual(["sample/alpha"]);
      await setBoardGrouping(page, "swimlanes");
      await expect(page.locator("#repo-1")).toBeVisible();
      await expect(page.locator("#repo-2, #repo-3, #repo-11")).toHaveCount(0);
      await expect(page.locator(".swimlane-board")).not.toContainText("beta open task");
      await expect(page.locator(".swimlane-board")).toContainText("alpha open task");
    }
    await setBoardGrouping(page, "none");

    // The choice is encrypted with the account's settings and survives a reload.
    await expect.poll(() => readSettings(page, "board-solo").then(saved => saved?.soloRepository)).toBe("sample/alpha");
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("sample/alpha"))).toBe(false);
    await page.reload();
    await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false");
    await visibleRepositories(page).toEqual(["sample/alpha"]);

    // A manually hidden or inactive project can be alone; a click on a greyed row moves the choice there.
    await chooseSolo(page, "octo/hello", "Visa endast");
    await visibleRepositories(page).toEqual(["octo/hello"]);
    await row(page, "sample/quiet").locator(".sidebar-repository").click();
    await visibleRepositories(page).toEqual(["sample/quiet"]);

    // Show all brings back the earlier view, hidden and inactive choices included.
    await chooseSolo(page, "sample/quiet", "Visa alla");
    await visibleRepositories(page).toEqual(["sample/alpha", "sample/beta"]);
    for (const name of ["sample/quiet", "octo/hello"]) await expect(row(page, name)).toHaveClass(/repository-hidden/);
    await expect.poll(() => readSettings(page, "board-solo").then(saved => [saved?.soloRepository, saved?.hiddenRepos])).toEqual([null, ["octo/hello"]]);

    // Leaving the selection ends the choice instead of hiding everything else.
    await chooseSolo(page, "sample/beta", "Visa endast");
    await visibleRepositories(page).toEqual(["sample/beta"]);
    await page.locator(".sidebar-add").click();
    const picker = page.getByRole("dialog", { name: "Välj repositories" });
    await picker.getByRole("checkbox", { name: /sample\/beta/ }).uncheck();
    await picker.getByRole("button", { name: "Visa översikt", exact: true }).click();
    await visibleRepositories(page).toEqual(["sample/alpha"]);
    await expect.poll(() => readSettings(page, "board-solo").then(saved => saved?.soloRepository)).toBe(null);
  });
});

test.describe("touch tablet", () => {
  test.use({ viewport: { width: 1000, height: 900 }, isMobile: true, hasTouch: true });
  test("hides from Settings and shows again by tapping the greyed row, without hover (#367)", async ({ page }) => {
    await connect(page, "board-visibility-touch");
    // No third 44px target fits beside a touch row's name; the sidebar keeps names readable.
    await expect(row(page, "sample/alpha").locator(".repo-board-toggle")).toBeHidden();
    await openSettings(page, "Inställningar", true);
    await page.getByRole("button", { name: "Ordna repositories", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Ordna repositories" });
    const hide = dialog.getByRole("button", { name: "Dölj sample/alpha i innehållsvyn" });
    const box = (await hide.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await hide.tap();
    await dialog.getByRole("button", { name: "Klart" }).tap();
    await page.keyboard.press("Escape");
    await expect(page.locator("#repo-1")).toHaveCount(0);
    await expect(row(page, "sample/alpha")).toHaveClass(/repository-hidden/);
    if (evidence) await page.screenshot({ path: `${evidence}/touch-tablet-1000.png` });
    await row(page, "sample/alpha").locator(".sidebar-repository").tap();
    await expect(page.locator("#repo-1")).toBeVisible();
    await expect(row(page, "sample/alpha")).not.toHaveClass(/repository-hidden/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("hides and shows projects from Settings where the left menu is not shown (#367)", async ({ page }) => {
    await connect(page, "board-visibility-phone");
    await expect(page.locator(".sidebar-projects")).toBeHidden();
    await openSettings(page, "Inställningar", true);
    await page.getByRole("button", { name: "Ordna repositories", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Ordna repositories" });
    await expect(dialog.getByRole("checkbox", { name: "Dölj inaktiva repositories" })).not.toBeChecked();
    await expect(dialog.locator("li[data-repository='sample/quiet']")).not.toContainText("Dold i innehållsvyn");
    await dialog.getByRole("checkbox", { name: "Dölj inaktiva repositories" }).tap();
    await expect(dialog.locator("li[data-repository='sample/quiet']")).toContainText("Dold i innehållsvyn");
    const hide = dialog.getByRole("button", { name: "Dölj octo/hello i innehållsvyn" });
    expect((await hide.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await hide.tap();
    await dialog.getByRole("button", { name: "Visa sample/quiet i innehållsvyn" }).tap();
    if (evidence) await dialog.screenshot({ path: `${evidence}/phone-order-dialog-390.png` });
    await dialog.getByRole("button", { name: "Klart" }).tap();
    await page.keyboard.press("Escape");
    await closePhoneMenu(page);
    await expect(page.locator("#repo-11")).toHaveCount(0);
    await expect(page.locator("#repo-3")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (evidence) await page.screenshot({ path: `${evidence}/phone-split-390.png` });
  });

  test("shows one project alone from the left-menu drawer and leaves it from Settings (#533)", async ({ page }) => {
    await connect(page, "board-solo-phone");
    await page.locator("[aria-controls=app-sidebar]").tap();
    await row(page, "sample/beta").locator(".repository-actions-trigger").tap();
    const item = soloItem(page, "sample/beta");
    await expect(item).toHaveText("Visa endast");
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (evidence) await page.screenshot({ path: `${evidence}/solo-phone-menu.png` });
    await item.tap();
    await expect(row(page, "sample/alpha")).toHaveClass(/repository-hidden/);
    await page.keyboard.press("Escape");
    await expect(page.locator(".repo-lane")).toHaveCount(1);
    await expect(page.locator("#repo-2")).toBeVisible();
    if (evidence) { await settled(page); await page.screenshot({ path: `${evidence}/solo-phone-board.png` }); }
    await openSettings(page, "Inställningar", true);
    await page.getByRole("button", { name: "Ordna repositories", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Ordna repositories" });
    await dialog.getByRole("button", { name: "Visa sample/alpha i innehållsvyn" }).tap();
    await dialog.getByRole("button", { name: "Klart" }).tap();
    await page.keyboard.press("Escape");
    await expect(page.locator(".repo-lane")).toHaveCount(4);
  });
});
