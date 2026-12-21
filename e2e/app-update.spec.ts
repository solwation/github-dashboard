import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, extname, join } from "node:path";
import { openSettings } from "./support/phone-menu";

let server: Server, base: string, directory: string;
let version = 0;
let failCleanup = false;
let failInstall = false;
let notesFixture: string | null = null;
const commits = ["1".repeat(40), "2".repeat(40)];
// Build two actual apps: a worker-only marker cannot prove new JavaScript loaded.
test.beforeAll(async () => {
  test.setTimeout(120_000);
  directory = await mkdtemp(join(tmpdir(), "issueflow-update-"));
  for (const [index, commit] of commits.entries()) {
    execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", join(directory, String(index))], {
      env: { ...process.env, GITHUB_ACTIONS: "true", GITHUB_SHA: commit },
      stdio: "pipe",
    });
  }
  server = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://localhost").pathname.replace(/^\/github-dashboard\//, "/");
    const deployment = join(directory, String(version));
    const file = resolve(deployment, "." + (path === "/" ? "/index.html" : path));
    if (!file.startsWith(deployment + "/")) {
      response.writeHead(404).end();
      return;
    }
    try {
      if (failInstall && /\/assets\/.*\.js$/.test(path)) {
        response.writeHead(503).end("temporary deployment failure");
        return;
      }
      if (path === "/release-notes.json" && notesFixture) {
        response.writeHead(200, { "Content-Type": "application/json" }).end(notesFixture);
        return;
      }
      let data = await readFile(file);
      if (extname(file) === ".css")
        data = Buffer.concat([data, Buffer.from(`\n:root { --update-test-version: ${version}; }\n`)]);
      if (path === "/sw.js" && failCleanup)
        data = Buffer.concat([Buffer.from('caches.delete = async () => { throw new Error("fixture cleanup failure"); };\n'), data]);
      const types: Record<string, string> = {
        ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
        ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml",
      };
      // GitHub Pages permits ten minutes of fresh HTTP cache, including HTML.
      response.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "public, max-age=600" }).end(data);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/github-dashboard/`;
});
test.afterAll(async () => {
  if (server) await new Promise<void>((done) => server.close(() => done()));
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function expectBuild(page: Page, commit: string) {
  await expect(page.getByRole("region", { name: "Version", exact: true }).locator("code")).toHaveAttribute("title", commit);
}
/** Playwright pages are always visible; emulate a background tab for the automatic install. */
async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
async function discover(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration!.update();
    window.dispatchEvent(new Event("focus"));
  });
}

test("visible tabs count down, Not now defers across reloads and checks, and the badge installs", async ({ page, context }) => {
  test.setTimeout(120_000);
  version = 0;
  failCleanup = false;
  failInstall = false;
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expectBuild(page, commits[0]!);
  await page.evaluate(() => localStorage.setItem("update-regression-setting", "preserved"));
  const otherTab = await context.newPage();
  await otherTab.goto(base);
  await expectBuild(otherTab, commits[0]!);
  version = 1;
  await discover(page);
  const prompt = page.locator(".version-update");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("En ny version av Issueflow finns tillgänglig.");
  await expect(prompt.locator(".primary")).toHaveText(/^Uppdatera nu \(\d+\)$/);
  await expectBuild(page, commits[0]!);

  await prompt.getByRole("button", { name: "Inte nu", exact: true }).click();
  await expect(prompt).toHaveCount(0);
  const badge = page.getByRole("button", { name: "Ny uppdatering tillgänglig", exact: true });
  await expect(badge).toBeFocused();
  // An online reload already fetches the published shell, but the new worker still waits:
  // the update stays available (badge) without prompting again today.
  await page.reload();
  await expectBuild(page, commits[1]!);
  await expect(badge).toBeVisible();
  await discover(page);
  await page.waitForTimeout(1_000);
  await expect(prompt).toHaveCount(0);
  await expect(otherTab.locator(".version-update")).toHaveCount(0);

  // The next calendar day (simulated by an elapsed deferral) prompts again.
  await page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem("issueflow-update-deferred")!);
    localStorage.setItem("issueflow-update-deferred", JSON.stringify({ ...record, until: Date.now() - 1 }));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Inte nu", exact: true }).click();
  await expect(prompt).toHaveCount(0);

  // The badge (also on phones) and Settings open the same update dialog, returning focus.
  const dialog = page.getByRole("dialog", { name: "Automatiska uppdateringar", exact: true });
  // Phones show the topbar badge; the sidebar keeps its own badge inside the (closed) drawer (#384).
  const phoneBadge = page.getByRole("banner").getByRole("button", { name: "Ny uppdatering tillgänglig", exact: true });
  for (const viewport of [{ width: 375, height: 812 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await expect(phoneBadge).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Phones show the badge beside the menu, with a full touch target inside the topbar (#270).
    const [badgeBox, topbarBox] = [(await phoneBadge.boundingBox())!, (await page.locator(".topbar").boundingBox())!];
    expect(badgeBox.width).toBeGreaterThanOrEqual(44);
    expect(badgeBox.height).toBeGreaterThanOrEqual(44);
    expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(viewport.width);
    expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(topbarBox.y + topbarBox.height);
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/update-badge-${viewport.width}.png`, clip: { x: 0, y: 0, width: viewport.width, height: 120 } });
  }
  await phoneBadge.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(phoneBadge).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 720 });
  await badge.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Stäng", exact: true })).toBeFocused();
  await expect(dialog).toContainText("Ny uppdatering tillgänglig");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(badge).toBeFocused();
  await openSettings(page);
  await page.getByRole("button", { name: "Automatiska uppdateringar", exact: true }).click();
  await expect(dialog).toContainText("Ny uppdatering tillgänglig");
  await dialog.getByRole("button", { name: "Installera uppdateringen", exact: true }).click();
  await expectBuild(page, commits[1]!);
  await expect(badge).toHaveCount(0);
  await expect(prompt).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("issueflow-update-deferred"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("update-regression-setting"))).toBe("preserved");

  // Installing forgets the deferral, so the old tab prompts and installs after its countdown.
  const otherPrompt = otherTab.locator(".version-update");
  await expect(otherPrompt).toBeVisible();
  await hide(otherTab);
  await expect(otherPrompt.locator(".primary")).toHaveText(/^Uppdatera nu \(\d+\)$/);
  const countdownStarted = Date.now();
  await expect(otherPrompt).toHaveCount(0, { timeout: 25000 });
  expect(Date.now() - countdownStarted).toBeGreaterThanOrEqual(9000);
  await expectBuild(otherTab, commits[1]!);
  await otherTab.close();

  // Returning to a previous build is another real publication and exercises the button.
  version = 0;
  await discover(page);
  await expect(prompt).toBeVisible();
  await page.getByRole("button", { name: /^Uppdatera nu(?: \(\d+\))?$/ }).click();
  await expect(prompt).toHaveCount(0);
  await expectBuild(page, commits[0]!);
  await context.setOffline(true);
  await page.reload();
  await expectBuild(page, commits[0]!);
  await context.setOffline(false);
  version = 1;
  await page.goto(base);
  // Normal revisit must bypass fresh HTTP-cached HTML too.
  await expectBuild(page, commits[1]!);
});

function versionStatus(page: Page) {
  return page.getByRole("region", { name: "Version", exact: true }).getByRole("status");
}
test("automatic updates still load new JavaScript and CSS after a previous hard reload", async ({ page }) => {
  test.setTimeout(90_000);
  version = 0;
  failCleanup = false;
  failInstall = false;
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.reload", { ignoreCache: true });
  await expectBuild(page, commits[0]!);
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(false);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--update-test-version").trim())).toBe("0");
  await page.evaluate(() => localStorage.setItem("update-regression-setting", "preserved"));
  version = 1;
  await discover(page);
  await expect(page.locator(".version-update")).toBeVisible();
  // No update button, normal reload or cache clearing: the countdown must complete.
  await expectBuild(page, commits[1]!);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--update-test-version").trim())).toBe("1");
  expect(await page.evaluate(() => localStorage.getItem("update-regression-setting"))).toBe("preserved");
  await expect(versionStatus(page)).toHaveText("Senaste versionen");
});
test("the sidebar confirms the latest version on first visit, hard reload and after updating", async ({ page }) => {
  test.setTimeout(90_000);
  version = 0;
  failCleanup = false;
  failInstall = false;
  // First visit: checked before and after the installing worker claims this tab.
  await page.goto(base);
  await expect(versionStatus(page)).toHaveText("Senaste versionen");
  await expect(versionStatus(page).locator("svg[aria-hidden=true]")).toHaveCount(1);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect(versionStatus(page)).toHaveText("Senaste versionen");
  // A hard reload bypasses the worker, so this page never gets a controller.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.reload", { ignoreCache: true });
  await expectBuild(page, commits[0]!);
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(false);
  await expect(versionStatus(page)).toHaveText("Senaste versionen");
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  version = 1;
  await discover(page);
  await expect(versionStatus(page)).toHaveText("Uppdatering tillgänglig");
  await page.getByRole("button", { name: /^Uppdatera nu(?: \(\d+\))?$/ }).click();
  await expectBuild(page, commits[1]!);
  await expect(versionStatus(page)).toHaveText("Senaste versionen");
});

test("real worker takeover survives cleanup failure across existing tabs and retains saved settings", async ({ page, context }) => {
  test.setTimeout(90_000);
  version = 0;
  failCleanup = false;
  failInstall = false;
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expectBuild(page, commits[0]!);
  await page.evaluate(() => localStorage.setItem("update-regression-setting", "preserved"));
  const other = await context.newPage();
  await other.goto(base);
  await expectBuild(other, commits[0]!);
  version = 1;
  failCleanup = true;
  await discover(page);
  await expect(page.locator(".version-update")).toBeVisible();
  await page.getByRole("button", { name: /^Uppdatera nu(?: \(\d+\))?$/ }).click();
  await expect(page.locator(".version-update")).toHaveCount(0, { timeout: 25000 });
  await expectBuild(page, commits[1]!);
  await expect(other.locator(".version-update")).toBeVisible();
  // This tab applies an already-activated worker; it must not wait for another activation.
  await other.getByRole("button", { name: /^Uppdatera nu(?: \(\d+\))?$/ }).click();
  await expect(other.locator(".version-update")).toHaveCount(0, { timeout: 25000 });
  await expectBuild(other, commits[1]!);
  expect(await other.evaluate(() => localStorage.getItem("update-regression-setting"))).toBe("preserved");
  await other.close();
  failCleanup = false;
});

test("failed shell installation keeps the old app working and can be retried after network recovery", async ({ page }) => {
  test.setTimeout(90_000);
  version = 0;
  failCleanup = false;
  failInstall = false;
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expectBuild(page, commits[0]!);
  version = 1;
  failInstall = true;
  await page.evaluate(async () => {
    const registration = (await navigator.serviceWorker.getRegistration())!;
    const failed = new Promise<void>(resolve => registration.addEventListener("updatefound", () => {
      const worker = registration.installing!;
      worker.addEventListener("statechange", () => { if (worker.state === "redundant") resolve(); });
    }, { once: true }));
    await registration.update();
    await failed;
  });
  await expectBuild(page, commits[0]!);
  await expect(page.locator(".version-update")).toHaveCount(0);
  failInstall = false;
  await discover(page);
  await expect(page.locator(".version-update")).toBeVisible();
  await page.getByRole("button", { name: /^Uppdatera nu(?: \(\d+\))?$/ }).click();
  await expect(page.locator(".version-update")).toHaveCount(0, { timeout: 25000 });
  await expectBuild(page, commits[1]!);
});

test("the prompt summarizes notes published with the new version and Read more opens them", async ({ page }) => {
  test.setTimeout(120_000);
  version = 0;
  failCleanup = false;
  failInstall = false;
  // A future day keeps the fixture newer than the installed build on any test date.
  notesFixture = JSON.stringify({
    build: { builtAt: new Date().toISOString(), commit: commits[1] },
    delta: { baseCommit: commits[0], summary: { sv: "Fixturens sammanfattning.", en: "Fixture summary." }, issues: [1] },
    days: [{ date: "2999-01-01", summary: { sv: "Hela dagens äldre ändringar ska inte visas i popupen.", en: "Older daily changes must not appear in the popup." },
      sections: [{ text: { sv: "Fixturens förbättring.", en: "Fixture improvement." }, issues: [1] }] }],
  });
  try {
    await page.goto(base);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    version = 1;
    await discover(page);
    const prompt = page.locator(".version-update");
    await expect(prompt).toContainText("Fixturens sammanfattning.");
    await expect(prompt).not.toContainText("Hela dagens äldre ändringar");
    await expect(prompt).toContainText(commits[1]!.slice(0, 7));
    const readMore = prompt.getByRole("button", { name: "Läs mer", exact: true });
    await readMore.click();
    const notes = page.getByRole("dialog", { name: "Versionsnyheter", exact: true });
    await expect(notes).toContainText("Fixturens förbättring.");
    await expect(notes.getByRole("link", { name: "Issue #1 på GitHub" })).toBeVisible();
    await page.waitForTimeout(11_000);
    await expectBuild(page, commits[0]!);
    await expect(notes).toBeVisible();
    await expect(prompt.locator(".primary")).toHaveText("Uppdatera nu");
    await page.keyboard.press("Escape");
    await expect(notes).toBeHidden();
    await expect(readMore).toBeFocused();
    await expect(prompt.locator(".primary")).toHaveText(/^Uppdatera nu \(\d+\)$/);
    await prompt.getByRole("button", { name: "Inte nu", exact: true }).click();
    await expect(prompt).toHaveCount(0);
  } finally {
    notesFixture = null;
  }
});

test("a cancelled update reload lets the user retry without clearing the cache (#529)", async ({ page }) => {
  version = 0;
  failCleanup = failInstall = false;
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expectBuild(page, commits[0]!);
  version = 1;
  await discover(page);
  const prompt = page.locator(".version-update");
  await expect(prompt).toBeVisible();

  // Cancel the first reload in Chromium, keeping the old document and the new worker.
  await page.evaluate(() => {
    const { navigation } = window as Window & { navigation: EventTarget };
    navigation.addEventListener("navigate", event => {
      if ("navigationType" in event && event.navigationType === "reload") event.preventDefault();
    }, { once: true });
  });
  await prompt.locator(".primary").click();
  await expect(prompt.locator(".primary")).toBeDisabled();
  await expect(prompt).toContainText("Det gick inte att ladda om sidan. Försök igen.");
  await expect(prompt.locator(".primary")).toBeEnabled();
  await expect(prompt.getByRole("button", { name: "Inte nu" })).toBeEnabled();
  await expectBuild(page, commits[0]!);
  await prompt.locator(".primary").click();
  await expectBuild(page, commits[1]!);
  await expect(prompt).toHaveCount(0);
});
