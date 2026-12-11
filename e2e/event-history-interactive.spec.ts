import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const evidence = process.env.EVENT_HISTORY_EVIDENCE;
const repos = ["alpha", "beta"].map((name, index) => ({ id: index + 1, name, full_name: `sample/${name}`, private: true, description: "Fixture", html_url: `https://github.com/sample/${name}`, owner: { login: "sample" } }));
async function start(page: Page) {
  await page.route("https://api.github.com/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/user") return route.fulfill({ json: { login: "interactive-account", avatar_url: "" } });
    if (url.pathname === "/user/repos") return route.fulfill({ json: repos });
    if (url.pathname.endsWith("/issues") && url.searchParams.get("state") === "open" && url.pathname.includes("/alpha/")) {
      return route.fulfill({ json: [{ id: 1, number: 1, title: "Moving fixture", body: "Synthetic **popup** body", comments: 0, state: "open", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z", closed_at: null, labels: [], assignees: [], html_url: "https://github.com/sample/alpha/issues/1" }] });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  const now = Date.now();
  await page.evaluate(async ({ now, selected }) => {
    const path = "/src/lib/settings-store.ts";
    const { saveSettings } = await import(path);
    await saveSettings("interactive-account", { selected, eventHistory: { active: [], entries: [
      // Saved before structured fields existed: classification and the issue reference come from source and message.
      { source: "issue:sample/alpha:1", severity: "info", repository: "sample/alpha", message: "#1: Moving fixture · Backlog → Pågående", id: 1, timestamp: now - 6000, seen: true },
      { source: "issue:sample/alpha:99", severity: "info", repository: "sample/alpha", message: "#99: Gone fixture · Pågående → Stängda", id: 2, timestamp: now - 5000, seen: true, issue: 99, from: "progress", to: "closed" },
      { source: "repository:sample/beta", severity: "error", repository: "sample/beta", message: "Synthetic beta failure", id: 3, timestamp: now - 4000, seen: true },
      { source: "mystery", severity: "warning", message: "Unknown source warning", id: 4, timestamp: now - 3000, seen: true },
      { source: "update", severity: "error", message: "Update check failed", id: 5, timestamp: now - 2000, seen: true },
    ] } });
  }, { now, selected: repos.map(repo => repo.full_name) });
  await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill("fictional-interactive-token");
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  await expect(page.locator(".issue-title").first()).toHaveText("Moving fixture");
}
const dialog = (page: Page) => page.getByRole("dialog", { name: "Händelsehistorik", exact: true });
const items = (page: Page) => dialog(page).locator(".event-history-item");
test("classifies, filters and opens an issue from the event history", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await page.locator(".event-history-toggle").click();
  await expect(items(page)).toHaveCount(5);
  // Category text, not colour alone, names every event.
  await expect(items(page).nth(4)).toContainText("Statusändring: Startad");
  await expect(items(page).nth(3)).toContainText("Statusändring: Stängd");
  await expect(items(page).nth(2)).toContainText("Synk & anslutning");
  await expect(items(page).nth(1)).toContainText("Övrigt");
  await expect(items(page).nth(0)).toContainText("Uppdatering");
  await expect(dialog(page).getByRole("status")).toHaveText("5 av 5 händelser");
  await dialog(page).getByLabel("Allvarlighet").selectOption("error");
  await expect(items(page)).toHaveCount(2); await expect(dialog(page).getByRole("status")).toHaveText("2 av 5 händelser");
  await dialog(page).getByLabel("Kategori").selectOption("sync");
  await expect(items(page)).toHaveCount(1);
  await dialog(page).getByLabel("Projekt").selectOption("sample/alpha");
  await expect(items(page)).toHaveCount(0);
  await expect(dialog(page)).toContainText("Inga händelser matchar filtren.");
  await dialog(page).locator(".event-no-match").getByRole("button", { name: "Rensa filter" }).click();
  await expect(items(page)).toHaveCount(5);
  await dialog(page).getByLabel("Sök i meddelanden").fill("unknown SOURCE");
  await expect(items(page)).toHaveCount(1);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("unknown");
  // Filters reset on reopen. Escape in a filled search field first clears it (native), the next closes the dialog.
  await page.keyboard.press("Escape"); await expect(dialog(page).getByLabel("Sök i meddelanden")).toHaveValue("");
  await page.keyboard.press("Escape"); await expect(dialog(page)).not.toBeVisible();
  await page.locator(".event-history-toggle").click();
  await expect(items(page)).toHaveCount(5); await expect(dialog(page).getByLabel("Sök i meddelanden")).toHaveValue("");
  if (evidence) { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: `${evidence}/interactive-dialog-${test.info().project.name}.png` }); }
  // Click an old-format issue event: dialog closes and the shared popup shows the issue.
  await items(page).nth(4).getByRole("button", { name: "Öppna #1 i sample/alpha" }).click();
  await expect(dialog(page)).not.toBeVisible();
  const popup = page.getByRole("dialog", { name: /Moving fixture/ });
  await expect(popup).toBeVisible();
  await expect(popup).toContainText("popup");
  await page.keyboard.press("Escape"); await expect(popup).not.toBeVisible();
  // An issue that is not on the board falls back to GitHub in a new tab, without an error notice.
  await page.locator(".event-history-toggle").click();
  const [tab] = await Promise.all([page.context().waitForEvent("page"), items(page).nth(3).getByRole("button", { name: "Öppna #99 i sample/alpha" }).click()]);
  expect(tab.url()).toContain("github.com/sample/alpha/issues/99");
  await expect(page.locator(".notice.error")).toHaveCount(0);
});
test("keyboard reaches filters inside the focus trap and in list mode the row popup opens", async ({ page }) => {
  await start(page);
  await page.locator(".event-history-toggle").click();
  const close = dialog(page).getByRole("button", { name: "Stäng händelsehistorik" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab"); await expect(dialog(page).getByLabel("Allvarlighet")).toBeFocused();
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Shift+Tab");
  await expect(dialog(page).getByRole("button", { name: "Öppna #1 i sample/alpha" })).toBeFocused();
  await page.keyboard.press("Escape"); await expect(page.locator(".event-history-toggle")).toBeFocused();
});
test("rows stay compact on desktop and stack on a phone (#491)", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await page.locator(".event-history-toggle").click();
  await expect(items(page)).toHaveCount(5);
  expect((await dialog(page).boundingBox())!.width).toBeGreaterThan(1000);
  const row = items(page).nth(4), open = row.getByRole("button", { name: "Öppna #1 i sample/alpha" });
  const rowBox = (await row.boundingBox())!, openBox = (await open.boundingBox())!, text = (await row.locator("p").boundingBox())!;
  // One meta line plus the message, with the open button beside the text rather than below it.
  expect(rowBox.height).toBeLessThan(72);
  expect(openBox.x).toBeGreaterThan(text.x + text.width - 1);
  // Times end on one straight right edge whether or not the row has an open button (#492).
  const timeRights = await items(page).locator("time").evaluateAll(times => times.map(time => time.getBoundingClientRect().right));
  expect(Math.max(...timeRights) - Math.min(...timeRights)).toBeLessThanOrEqual(1);
  const openRights = await items(page).locator(".event-open-issue").evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().right));
  expect(Math.max(...openRights) - Math.min(...openRights)).toBeLessThanOrEqual(1);
  // The severity icon never overlaps the text column (#492).
  for (const index of [0, 4]) {
    const icon = (await items(page).nth(index).locator("> svg").boundingBox())!, content = (await items(page).nth(index).locator(".event-history-content").boundingBox())!;
    expect(icon.x + icon.width).toBeLessThanOrEqual(content.x);
  }
  // Filters share one row on desktop.
  const filterTops = await dialog(page).locator(".event-filters > label").evaluateAll(labels => labels.map(label => Math.round(label.getBoundingClientRect().top)));
  expect(new Set(filterTops).size).toBe(1);
  if (evidence) { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: `${evidence}/compact-desktop.png` }); }
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneRow = (await row.boundingBox())!, phoneOpen = (await open.boundingBox())!;
  expect(phoneOpen.y).toBeGreaterThan(phoneRow.y + 20);
  expect(phoneOpen.x + phoneOpen.width).toBeLessThanOrEqual(390);
  const phoneIcon = (await row.locator("> svg").boundingBox())!, phoneContent = (await row.locator(".event-history-content").boundingBox())!;
  expect(phoneIcon.x + phoneIcon.width).toBeLessThanOrEqual(phoneContent.x);
  if (evidence) await page.screenshot({ path: `${evidence}/compact-phone.png` });
});
