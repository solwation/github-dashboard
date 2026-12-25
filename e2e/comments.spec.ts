import { expect, test, type Page, type Route, type Locator } from "@playwright/test";

const repo = { id: 89, name: "comment-project", full_name: "sample/comment-project", description: "Comments fixture", private: true, html_url: "https://github.com/sample/comment-project", owner: { login: "sample" } };
const timestamp = "2026-10-15T12:00:00Z";
function comment(id: number, body: string) {
  return { id, body, html_url: `https://github.com/sample/comment-project/issues/1#issuecomment-${id}`, created_at: timestamp, user: { login: "fictional-author" } };
}
async function connect(page: Page, onComments: (route: Route, url: URL) => Promise<void>, issueBody?: string, otherIssueBody?: string) {
  await page.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/comments")) return onComments(route, url);
    let result: unknown = [];
    if (url.pathname === "/user") result = { login: "sample", avatar_url: "https://github.com/identicons/sample.png" };
    else if (url.pathname === "/user/repos") result = [repo];
    else if (url.pathname.endsWith("/issues") && ["open", "all"].includes(url.searchParams.get("state") || "")) result = [{ id: 891, number: 1, title: "Commented task", body: issueBody, comments: 102, html_url: "https://github.com/sample/comment-project/issues/1", state: "open", created_at: timestamp, updated_at: timestamp, closed_at: null, labels: [], assignees: [] }];
    if (otherIssueBody && Array.isArray(result) && result.some(item => item.id === 891)) result.push({ ...result[0], id: 892, number: 2, title: "Other fixture issue", body: otherIssueBody, comments: 0 });
    await route.fulfill({ json: result });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill("fictional-comments-token");
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  await page.getByLabel("sample/comment-project").check();
  await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
  await expect(page.getByRole("button", { name: "102 kommentarer" })).toBeVisible();
}

test("loads comments only on click, retries errors, paginates and renders safe Markdown on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await connect(page, async (route, url) => {
    requests++;
    expect(route.request().headers().authorization).toBe("Bearer fictional-comments-token");
    if (requests === 1) {
      await pending;
      await route.fulfill({ status: 403, json: {} });
    } else if (url.searchParams.get("page") === "2") {
      await route.fulfill({ json: [comment(102, "Last paginated comment")] });
    } else {
      await route.fulfill({ json: [comment(1, ['## Comment plan', '**Readable** [link](https://github.com)', '```ts', `const long = '${"a".repeat(600)}';`, '```', '<img src=x onerror="window.commentsUnsafe=true">', '<script>window.commentsUnsafe=true</script>', '[unsafe](javascript:alert(1))'].join('\n\n'))], headers: { Link: '<https://api.github.com/repos/sample/comment-project/issues/1/comments?per_page=100&page=2>; rel="next"', 'Access-Control-Expose-Headers': 'Link' } });
    }
  });
  expect(requests).toBe(0);
  const trigger = page.getByRole("button", { name: "102 kommentarer" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1" });
  await expect(dialog.getByText("Hämtar kommentarer…")).toBeVisible();
  release();
  await expect(dialog.getByRole("alert")).toContainText("Kommentarerna kunde inte hämtas");
  await dialog.getByRole("button", { name: "Försök igen" }).click();
  await expect(dialog.getByRole("heading", { name: "Comment plan" })).toBeVisible();
  await expect(dialog.getByText("Last paginated comment")).toBeVisible();
  expect(requests).toBe(3);
  await expect(dialog.getByText("fictional-author", { exact: true })).toHaveCount(2);
  await expect(dialog.locator("time").first()).toHaveAttribute("datetime", timestamp);
  await expect(dialog.getByRole("link", { name: "Visa på GitHub" }).first()).toHaveAttribute("href", /#issuecomment-1$/);
  await expect(dialog.locator("script, img, a[href^='javascript:']")).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { commentsUnsafe?: boolean }).commentsUnsafe)).toBeUndefined();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await dialog.locator("pre").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Last paginated comment");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test("closing discards in-flight comments and a later open loads fresh results, including empty state", async ({ page }) => {
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await connect(page, async route => {
    requests++;
    if (requests === 1) {
      await pending;
      await route.fulfill({ json: [comment(1, "Stale private comment")] });
    } else await route.fulfill({ json: [] });
  });
  const trigger = page.getByRole("button", { name: "102 kommentarer" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Hämtar kommentarer…")).toBeVisible();
  await expect.poll(() => requests).toBe(1);
  await dialog.getByRole("button", { name: "Stäng kommentarer" }).click();
  await trigger.click();
  await expect(dialog.getByText("Inga kommentarer ännu.")).toBeVisible();
  const staleResponse = page.waitForResponse(response => response.url().includes("/comments"));
  release();
  await (await staleResponse).finished();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(dialog.getByText("Stale private comment")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Stäng kommentarer" }).click();
  await expect(page.getByText("Stale private comment")).toHaveCount(0);
});

test("demo explains comments in English without making GitHub requests", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("issueflow-language", "en"));
  let requests = 0;
  await page.route("https://api.github.com/**", async route => { requests++; await route.fulfill({ json: [] }); });
  await page.goto("/");
  await page.getByRole("button", { name: /demo/i }).click();
  await page.getByRole("button", { name: /\d+ comments$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Comments are not shown in the demo. Connect GitHub to read your issue discussions.");
  await dialog.getByRole("button", { name: "Close comments" }).click();
  expect(requests).toBe(0);
});

test("a pending private comment response cannot appear after logout and switching to demo", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  await connect(page, async route => {
    requested = true;
    await pending;
    await route.fulfill({ json: [comment(1, "Previous account private comment")] });
  });
  await page.getByRole("button", { name: "102 kommentarer" }).click();
  await expect.poll(() => requested).toBe(true);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Logga ut", exact: true }).click();
  await page.getByRole("button", { name: "Logga ut och ta bort token", exact: true }).click();
  await page.getByRole("button", { name: /Utforska en demo/ }).click();
  await page.getByRole("button", { name: /\d+ kommentarer$/ }).first().click();
  const response = page.waitForResponse(result => result.url().includes("/comments"));
  release();
  await (await response).finished();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page.getByRole("dialog")).toContainText("Kommentarer visas inte i demon.");
  await expect(page.getByText("Previous account private comment")).toHaveCount(0);
});

test("an open discussion survives background synchronization of the same issue", async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  await connect(page, async route => {
    requests++;
    await route.fulfill({ json: [comment(1, "Keep reading this discussion")] });
  });
  await page.getByRole("button", { name: "102 kommentarer" }).click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1" });
  await expect(dialog.getByText("Keep reading this discussion")).toBeVisible();
  const original = await dialog.locator(".issue-comment").elementHandle();
  const synced = page.waitForResponse(response => response.url().includes("/issues?") && response.url().includes("state=all"));
  await page.clock.fastForward(301000);
  await synced;
  await expect(page.locator(".board-toolbar")).toHaveAttribute("data-busy", "false");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Keep reading this discussion")).toBeVisible();
  expect(await original!.evaluate(element => element.isConnected)).toBe(true);
  expect(requests).toBe(1);
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 640 }]) {
  test(`many comments scroll inside the rounded dialog at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route('https://example.test/wide.png', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="300"><rect width="2400" height="300" fill="blue"/></svg>',
    }));
    await connect(page, async route => {
      const body = [
        'Long discussion text '.repeat(12),
        '```ts\nconst long = "' + 'code'.repeat(200) + '";\n```',
        '![Wide fixture](https://example.test/wide.png)',
        '[Long link](https://example.test/' + 'long'.repeat(100) + ')',
        'https://example.test/' + 'unbroken'.repeat(100),
      ].join('\n\n');
      await route.fulfill({ json: Array.from({ length: 30 }, (_, index) => comment(index + 1, index === 29 ? 'Final discussion comment' : body)) });
    });
    const trigger = page.getByRole('button', { name: '102 kommentarer' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Kommentarer för #1' });
    const body = dialog.locator('.comments-body');
    const close = dialog.getByRole('button', { name: 'Stäng kommentarer' });
    await expect(dialog.locator('.issue-comment')).toHaveCount(30);
    await expect.poll(() => dialog.locator('img').first().evaluate(element => (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth === 2400)).toBe(true);
    await expect(close).toBeVisible();
    await expect(close).toBeFocused();
    expect(await dialog.evaluate(element => ({
      width: element.scrollWidth <= element.clientWidth,
      height: element.scrollHeight <= element.clientHeight,
      overflow: getComputedStyle(element).overflow,
    }))).toEqual({ width: true, height: true, overflow: 'hidden' });
    expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    expect(await body.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const dialogBox = (await dialog.boundingBox())!;
    const bodyBox = (await body.boundingBox())!;
    expect(dialogBox.y).toBeGreaterThanOrEqual(0);
    expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(viewport.height);
    expect(bodyBox.x).toBeGreaterThan(dialogBox.x);
    expect(bodyBox.x + bodyBox.width).toBeLessThan(dialogBox.x + dialogBox.width);
    expect(bodyBox.y + bodyBox.height).toBeLessThan(dialogBox.y + dialogBox.height);
    const initialCloseBox = await close.boundingBox();
    await body.focus();
    await page.keyboard.press('Control+End');
    await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(dialog.getByText('Final discussion comment')).toBeInViewport();
    // Lazy thumbnails loading above must not leave End short of the true end of the list.
    await expect.poll(() => body.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1);
    await expect(close).toBeInViewport();
    expect(await close.boundingBox()).toEqual(initialCloseBox);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
  });
}

test("comment times update relatively without refetching or moving the discussion, with exact timestamps retained", async ({ page }) => {
  const now = Date.parse("2026-10-16T12:00:00Z");
  await page.clock.install({ time: new Date(now) });
  let requests = 0;
  const recent = new Date(now - 70000).toISOString();
  const old = new Date(now - 8 * 86400000).toISOString();
  await connect(page, async route => {
    requests++;
    await route.fulfill({ json: Array.from({ length: 12 }, (_, index) => ({
      ...comment(index + 1, "A comment with enough discussion to scroll.\n\n".repeat(6)),
      created_at: index === 11 ? old : recent,
    })) });
  });
  await page.getByRole("button", { name: "102 kommentarer" }).click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1" });
  const time = dialog.locator("time").first();
  await expect(time).toContainText("1 min");
  await expect(time).toHaveAttribute("datetime", recent);
  const exact = await page.evaluate(value => new Date(value).toLocaleString("sv-SE"), recent);
  await expect(time).toHaveAttribute("title", exact);
  await expect(time).toHaveAttribute("aria-label", exact);
  await expect(dialog.locator("time").last()).toHaveText(await page.evaluate(value => new Date(value).toLocaleString("sv-SE"), old));
  const scroll = dialog.locator(".comments-body");
  const before = await scroll.evaluate(element => { element.scrollTop = 150; return element.scrollTop; });
  await page.clock.fastForward(60000);
  await expect(time).toContainText("2 min");
  expect(await scroll.evaluate(element => element.scrollTop)).toBe(before);
  expect(requests).toBe(1);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Stäng kommentarer" }).click();
  await page.getByRole("button", { name: "Inställningar", exact: true }).click();
  await page.getByLabel("Språk", { exact: true }).selectOption("en");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "102 comments", exact: true }).click();
  await expect(page.locator(".comments-dialog time").first()).toHaveText(/^2\s+min\.? ago$/);
  expect(requests).toBe(2);
});

test("newest comments lead across API pages with stable ties and invalid timestamps last", async ({ page }) => {
  const dated = (id: number, created_at: string) => ({ ...comment(id, `Message ${id}`), created_at });
  await connect(page, async (route, url) => {
    if (url.searchParams.get("page") === "2") return route.fulfill({ json: [
      dated(4, "2026-10-16T12:00:00Z"), dated(5, "2026-10-16T12:00:00Z"), dated(6, "invalid"),
    ] });
    await route.fulfill({ json: [dated(1, "2026-10-14T12:00:00Z"), dated(2, "2026-10-15T12:00:00Z"), dated(3, "invalid")],
      headers: { Link: '<https://api.github.com/repos/sample/comment-project/issues/1/comments?per_page=100&page=2>; rel="next"', 'Access-Control-Expose-Headers': 'Link' } });
  });
  await page.getByRole("button", { name: "102 kommentarer" }).click();
  const discussion = page.locator(".comments-dialog");
  await expect(discussion.locator(".comment-markdown")).toHaveText(["Message 4", "Message 5", "Message 2", "Message 1", "Message 3", "Message 6"]);
  await expect(discussion.locator(".comments-body")).toHaveJSProperty("scrollTop", 0);
  await expect(discussion.locator("time").first()).toHaveAttribute("datetime", "2026-10-16T12:00:00Z");
});

for (const scenario of [
  { name: "wide", width: 1600, height: 1000, mobile: false },
  { name: "narrow", width: 1000, height: 900, mobile: false },
  { name: "phone", width: 390, height: 844, mobile: true },
  { name: "landscape", width: 844, height: 390, mobile: true },
  { name: "small-phone", width: 320, height: 568, mobile: true },
]) for (const mode of ["Kort", "Lista"]) {
  test(`comment image viewer ${scenario.name} ${mode}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: scenario, isMobile: scenario.mobile, hasTouch: scenario.mobile, locale: "sv-SE" });
    const page = await context.newPage();
    const rasters = await page.evaluate(() => {
      function image(width: number, height: number) {
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#287f83"; ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#edbf58"; ctx.fillRect(width / 4, height / 4, width / 2, height / 2);
        return canvas.toDataURL("image/png").split(",")[1]!;
      }
      return { small: image(160, 100), tall: image(240, 1600), large: image(1800, 1200) };
    });
    await page.route("https://images.example/**", route => route.request().url().includes("broken")
      ? route.fulfill({ status: 404, body: "missing" })
      : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200"><rect width="1800" height="1200" fill="#287f83"/><circle cx="900" cy="600" r="400" fill="#edbf58"/><text x="700" y="600" font-size="90">Preview</text></svg>' }));
    await page.route("https://images.example/embedded.png", route => route.fulfill({ contentType: "image/png", body: Buffer.from(rasters.large, "base64") }));
    await page.route("https://images.example/named.webp", route => route.fulfill({ contentType: "image/png", body: Buffer.from(rasters.small, "base64") }));
    await page.route("https://images.example/tall.png", route => route.fulfill({ contentType: "image/png", body: Buffer.from(rasters.tall, "base64") }));
    await page.route("https://github.com/user-attachments/assets/fictional-image", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>' }));
    await page.route("https://github.com/sample/comment-project/blob/main/diagram.png*", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>' }));
    await connect(page, route => route.fulfill({ json: [comment(1, [
      "![Diagram](https://images.example/embedded.png)",
      "https://images.example/direct.jpg?size=large&v=2",
      "[Named image](https://images.example/named.webp)",
      "![Tall image](https://images.example/tall.png)",
      "[Broken image](https://images.example/broken.png)",
      "https://github.com/user-attachments/assets/fictional-image",
      "https://github.com/sample/comment-project/blob/main/diagram.png",
      "`https://images.example/code.png`",
      "[Ordinary link](https://example.com/page)",
      "[![Linked diagram](https://images.example/linked.png)](https://example.com/original)",
    ].join("\n\n"))] }));
    await page.getByRole("group", { name: "Visningsläge för boarden", exact: true }).getByRole("button", { name: mode, exact: true }).click();
    if (mode === "Lista") {
      const row = page.locator(".issue-row").first();
      if (!await row.locator(".row-comments").isVisible()) await row.locator(".row-title").click();
    }
    await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
    const commentsDialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });
    const thumbnail = commentsDialog.getByRole("button", { name: "Öppna bild: Diagram", exact: true });
    await expect(thumbnail).toBeVisible();
    await expect(commentsDialog.locator("img.comment-thumbnail")).toHaveCount(8);
    await expect(commentsDialog.locator(".preview-failed")).toHaveCount(1);
    await expect(commentsDialog.locator('img[src*="/blob/"]')).toHaveAttribute("src", /raw=true/);
    await expect(commentsDialog.getByRole("link", { name: "Broken image", exact: true })).toBeVisible();
    const bounds = await thumbnail.boundingBox();
    expect(bounds!.width).toBeLessThanOrEqual(240);
    expect(bounds!.height).toBeLessThanOrEqual(160);
    await thumbnail.focus(); await page.keyboard.press("Enter");
    const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
    await expect(viewer).toBeVisible();
    await expect(viewer.locator("img")).toHaveJSProperty("naturalWidth", 1800);
    // Every control shares one row, with the close icon at the top-right edge (#274).
    const controls = await viewer.locator(".image-toolbar > *").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
    const toolbar = (await viewer.locator(".image-toolbar").boundingBox())!;
    for (const control of controls) {
      expect(Math.abs(control.top + control.height / 2 - (controls[0]!.top + controls[0]!.height / 2))).toBeLessThan(4);
      expect(control.right).toBeLessThanOrEqual(toolbar.x + toolbar.width + 0.5);
    }
    const closeImage = (await viewer.getByRole("button", { name: "Stäng bild", exact: true }).boundingBox())!;
    expect(closeImage.width).toBeGreaterThanOrEqual(44);
    expect(toolbar.x + toolbar.width - closeImage.x - closeImage.width).toBeLessThan(1);
    await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
    await expect(viewer.locator("img")).toHaveCSS("width", "1800px");
    await viewer.getByRole("button", { name: "Zooma in", exact: true }).click();
    expect((await viewer.locator("img").boundingBox())!.width).toBeGreaterThan(1800);
    await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
    await assertImageFits(viewer, 1800, 1200);
    if (scenario.mobile) {
      const client = await context.newCDPSession(page);
      const area = (await viewer.locator(".image-viewport").boundingBox())!;
      const x = area.x + area.width / 2, y = area.y + area.height / 2;
      const touches = (distance: number) => [{ x: x - distance, y, id: 1 }, { x: x + distance, y, id: 2 }];
      const before = (await viewer.locator("img").boundingBox())!.width;
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touches(25) });
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touches(65) });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect.poll(async () => (await viewer.locator("img").boundingBox())!.width).toBeGreaterThan(before);
      await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
    }
    await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
    const area = (await viewer.locator(".image-viewport").boundingBox())!;
    await page.mouse.move(area.x + 120, area.y + 80);
    await page.mouse.down(); await page.mouse.move(area.x + 40, area.y + 40, { steps: 5 }); await page.mouse.up();
    expect(await viewer.locator(".image-viewport").evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
    await assertImageFits(viewer, 1800, 1200);
    await page.screenshot({ path: testInfo.outputPath("viewer.png") });
    expect(await viewer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(viewer).not.toBeVisible();
    await expect(commentsDialog).toBeVisible();
    await expect(thumbnail).toBeFocused();
    await commentsDialog.getByRole("link", { name: "Named image", exact: true }).click();
    await expect(viewer.locator("img")).toHaveAttribute("src", "https://images.example/named.webp");
    await expect(viewer.locator("img")).toHaveJSProperty("naturalWidth", 160);
    await assertImageFits(viewer, 160, 100);
    await page.screenshot({ path: testInfo.outputPath("small-fit.png") });
    expect((await viewer.locator("img").boundingBox())!.width).toBeGreaterThan(160);
    await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
    await expect(viewer.locator("img")).toHaveCSS("width", "160px");
    await expect(viewer.locator("img")).toHaveCSS("height", "100px");
    await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
    await assertImageFits(viewer, 160, 100);
    await viewer.getByRole("button", { name: "Stäng bild", exact: true }).click();
    await commentsDialog.getByRole("button", { name: "Öppna bild: Tall image", exact: true }).click();
    await expect(viewer.locator("img")).toHaveJSProperty("naturalHeight", 1600);
    await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
    await viewer.getByRole("button", { name: "Zooma in", exact: true }).click();
    await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
    await assertImageFits(viewer, 240, 1600);
    await page.screenshot({ path: testInfo.outputPath("tall-fit.png") });
    if (!scenario.mobile) {
      await page.setViewportSize({ width: scenario.width - 100, height: scenario.height - 150 });
      await assertImageFits(viewer, 240, 1600);
      await page.setViewportSize(scenario);
    }
    await viewer.getByRole("button", { name: "Stäng bild", exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath("thumbnails.png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await context.close();
  });
}

// Check visible dimensions and centering: a disabled button alone cannot prove Fit worked.
async function assertImageFits(viewer: Locator, width: number, height: number) {
  await expect.poll(() => viewer.evaluate((dialog, natural) => {
    const viewport = dialog.querySelector<HTMLElement>(".image-viewport")!;
    const image = dialog.querySelector("img")!.getBoundingClientRect();
    const expectedScale = Math.min(viewport.clientWidth / natural.width, viewport.clientHeight / natural.height);
    const area = viewport.getBoundingClientRect();
    return Math.abs(image.width - natural.width * expectedScale) < 2 &&
      Math.abs(image.height - natural.height * expectedScale) < 2 &&
      image.x >= area.x - 1 && image.right <= area.right + 1 &&
      image.y >= area.y - 1 && image.bottom <= area.bottom + 1;
  }, { width, height })).toBe(true);
}

// The image point under the fingers, pointer or viewport centre must stay put while zooming (#482).
for (const scenario of [
  { name: "phone", width: 390, height: 844, mobile: true },
  { name: "desktop", width: 1600, height: 1000, mobile: false },
]) test(`image zoom keeps its anchor ${scenario.name}`, async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: scenario, isMobile: scenario.mobile, hasTouch: scenario.mobile, locale: "sv-SE" });
  const page = await context.newPage();
  await page.route("https://images.example/**", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200"><rect width="1800" height="1200" fill="#287f83"/><circle cx="450" cy="600" r="60" fill="#fff"/></svg>' }));
  await connect(page, route => route.fulfill({ json: [comment(1, "![Diagram](https://images.example/diagram.png)")] }));
  await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("dialog", { name: "Kommentarer för #1", exact: true }).getByRole("button", { name: "Öppna bild: Diagram", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  await expect(viewer.locator("img")).toHaveJSProperty("naturalWidth", 1800);
  await assertImageFits(viewer, 1800, 1200);
  // Fraction of the image under a client point; equal fractions mean the same image point.
  const imageFraction = (point: { x: number; y: number }) => viewer.locator("img").evaluate((image, p) => {
    const box = image.getBoundingClientRect();
    return { x: (p.x - box.left) / box.width, y: (p.y - box.top) / box.height };
  }, point);
  const expectSamePoint = (actual: { x: number; y: number }, expected: { x: number; y: number }, tolerance = 0.01) => {
    expect(Math.abs(actual.x - expected.x)).toBeLessThan(tolerance);
    expect(Math.abs(actual.y - expected.y)).toBeLessThan(tolerance);
  };
  const area = (await viewer.locator(".image-viewport").boundingBox())!;
  const centre = { x: area.x + area.width / 2, y: area.y + area.height / 2 };

  if (scenario.mobile) {
    // Pinch around the white dot at a quarter of the width, well away from the top-left corner.
    const image = (await viewer.locator("img").boundingBox())!;
    const anchor = { x: image.x + image.width / 4, y: image.y + image.height / 2 };
    const before = await imageFraction(anchor);
    const client = await context.newCDPSession(page);
    const touches = (distance: number, shift = 0) => [{ x: anchor.x - distance + shift, y: anchor.y, id: 1 }, { x: anchor.x + distance + shift, y: anchor.y, id: 2 }];
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touches(20) });
    for (let distance = 30; distance <= 120; distance += 10) await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touches(distance) });
    await expect.poll(async () => (await viewer.locator("img").boundingBox())!.width).toBeGreaterThan(image.width * 4);
    expectSamePoint(await imageFraction(anchor), before);
    // Moving both fingers together pans: the pinched point follows the fingers' midpoint.
    for (let shift = 10; shift <= 40; shift += 10) await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touches(120, shift) });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => (await imageFraction({ x: anchor.x + 40, y: anchor.y })).x).toBeCloseTo(before.x, 2);
    await page.screenshot({ path: testInfo.outputPath("pinch-anchor.png") });
  } else {
    // Ctrl+wheel zooms around the pointer, here off-centre towards the lower left.
    await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
    await expect(viewer.locator("img")).toHaveCSS("width", "1800px");
    const pointer = { x: area.x + area.width * 0.3, y: area.y + area.height * 0.7 };
    const before = await imageFraction(pointer);
    await page.mouse.move(pointer.x, pointer.y);
    await page.keyboard.down("Control");
    for (let step = 0; step < 3; step++) await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await viewer.locator("img").boundingBox())!.width).toBeGreaterThan(2700);
    await expect.poll(async () => Math.abs((await imageFraction(pointer)).x - before.x)).toBeLessThan(0.01);
    expectSamePoint(await imageFraction(pointer), before);
  }
  // The zoom buttons keep the visible centre in place (zooming out first could clamp at an edge).
  const centred = await imageFraction(centre);
  await viewer.getByRole("button", { name: "Zooma in", exact: true }).click();
  await viewer.getByRole("button", { name: "Zooma in", exact: true }).click();
  await viewer.getByRole("button", { name: "Zooma ut", exact: true }).click();
  expectSamePoint(await imageFraction(centre), centred);
  await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
  await assertImageFits(viewer, 1800, 1200);
  await context.close();
});

for (const scenario of [
  { name: "desktop", width: 1600, height: 1000, mobile: false },
  { name: "rail", width: 950, height: 900, mobile: false },
  { name: "portrait", width: 390, height: 844, mobile: true },
  { name: "landscape", width: 844, height: 390, mobile: true },
]) test(`issue image navigation ${scenario.name}`, async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: scenario, isMobile: scenario.mobile, hasTouch: scenario.mobile, locale: "sv-SE" });
  const page = await context.newPage();
  await page.route("https://images.example/**", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200"><rect width="1800" height="1200" fill="#287f83"/></svg>' }));
  await connect(page, route => route.fulfill({ json: [comment(1, "![First](https://images.example/first.png)\n\n![Repeated](https://images.example/first.png)"), comment(2, "[Last](https://images.example/last.png)")] }), "![Description](https://images.example/description.png)", "![Other issue image](https://images.example/other.png)");
  if (scenario.name === "desktop") await page.getByRole("group", { name: "Visningsläge för boarden", exact: true }).getByRole("button", { name: "Lista", exact: true }).click();
  const card = scenario.name === "desktop" ? page.locator(".issue-row").first() : page.locator(".issue-card").first();
  if (scenario.name === "desktop") await page.locator(".issue-row").nth(1).locator(".row-title").click();
  else await page.locator(".issue-card").nth(1).locator(".card-open").press("Enter");
  await expect(page.getByRole("button", { name: "Öppna bild: Other issue image", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".row-popup")).toHaveCount(0);
  // The description is closed, but its images belong to the same issue gallery.
  await card.getByRole("button", { name: "102 kommentarer", exact: true }).click();
  const discussion = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });
  const opener = discussion.getByRole("button", { name: "Öppna bild: Repeated", exact: true });
  await opener.click();
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  const previous = viewer.getByRole("button", { name: "Föregående bild", exact: true });
  const next = viewer.getByRole("button", { name: "Nästa bild", exact: true });
  await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 3 av 4");
  // #309: the toolbar sits directly on the image area and the navigation row comes below it, inside the viewer.
  const [toolbarBox, viewportBox, navigationBox, viewerBox] = await Promise.all([".image-toolbar", ".image-viewport", ".image-navigation"].map(s => viewer.locator(s).boundingBox()).concat(viewer.boundingBox()));
  expect(viewportBox!.y - (toolbarBox!.y + toolbarBox!.height)).toBeLessThanOrEqual(10);
  expect(navigationBox!.y).toBeGreaterThanOrEqual(viewportBox!.y + viewportBox!.height - 1);
  expect(navigationBox!.y + navigationBox!.height).toBeLessThanOrEqual(viewerBox!.y + viewerBox!.height + 1);
  await next.click();
  await expect(viewer.locator("img")).toHaveAttribute("src", "https://images.example/last.png");
  await expect(next).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 4 av 4");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.locator("img")).toHaveAttribute("alt", "Repeated");
  await previous.click();
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.locator("img")).toHaveAttribute("alt", "Description");
  await expect(previous).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 1 av 4");
  await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
  await viewer.locator(".image-viewport").evaluate(el => el.scrollTo(100, 100));
  await page.keyboard.press("ArrowRight");
  await assertImageFits(viewer, 1800, 1200);
  await expect(viewer.locator(".image-viewport")).toHaveJSProperty("scrollLeft", 0);
  await expect(viewer.locator(".image-viewport")).toHaveJSProperty("scrollTop", 0);
  if (scenario.mobile) {
    const client = await context.newCDPSession(page);
    const area = (await viewer.locator(".image-viewport").boundingBox())!;
    const x = area.x + area.width / 2, y = area.y + area.height / 2;
    async function swipe(dx: number, dy = 0) {
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy, id: 1 }] });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await swipe(-80);
    await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 3 av 4");
    await swipe(80);
    await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 2 av 4");
    await swipe(10, 60);
    await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 2 av 4");
    await viewer.getByRole("button", { name: "Originalstorlek", exact: true }).click();
    await swipe(-80);
    await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 2 av 4");
    await viewer.getByRole("button", { name: "Anpassa", exact: true }).click();
  }
  await page.screenshot({ path: testInfo.outputPath("navigation-light.png") });
  await page.evaluate(() => document.documentElement.dataset.theme = "dark");
  await page.screenshot({ path: testInfo.outputPath("navigation-dark.png") });
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await discussion.getByRole("button", { name: "Stäng kommentarer", exact: true }).click();
  if (scenario.name === "desktop") await card.locator(".row-title").click();
  else await card.locator(".card-open").press("Enter");
  const popup = page.locator(".row-popup");
  await expect(popup).toBeVisible();
  await popup.getByRole("button", { name: "Öppna bild: Description", exact: true }).click();
  // Closed comment dialogs supply no stale images; another issue cannot enter this gallery.
  await expect(viewer.locator(".image-navigation")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator("img")).toHaveAttribute("alt", "Description");
  await context.close();
});

test("comment dialogs open centered from cards and list rows and stay centered on resize", async ({ browser }, testInfo) => {
  // A card toolbar's last-child spacing once pinned the modal to the left window edge (#361).
  async function expectCentered(page: Page, dialog: Locator) {
    const box = (await dialog.boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(Math.abs(box.x - (width - box.x - box.width))).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y - (height - box.y - box.height))).toBeLessThanOrEqual(1);
  }
  const scenarios = [
    { name: "desktop", options: { viewport: { width: 1600, height: 1000 } } },
    { name: "phone", options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ];
  for (const scenario of scenarios) {
    const context = await browser.newContext(scenario.options);
    const page = await context.newPage();
    await connect(page, async route => { await route.fulfill({ json: [comment(1, "Centered comment")] }); });
    for (const mode of ["Kort", "Lista"]) {
      await page.getByRole("group", { name: "Visningsläge för boarden", exact: true }).getByRole("button", { name: mode, exact: true }).click();
      // Phone list rows show their comments control directly on line 2 (#429).
      await page.locator(".comment-count:visible").first().click();
      const dialog = page.getByRole("dialog", { name: "Kommentarer för #1" });
      await expect(dialog.getByText("Centered comment"), `${scenario.name} ${mode}`).toBeVisible();
      await expectCentered(page, dialog);
      if (scenario.name === "desktop") {
        await page.screenshot({ path: testInfo.outputPath(`centered-${mode}.png`) });
        await page.setViewportSize({ width: 1300, height: 760 });
        await expectCentered(page, dialog);
        await page.setViewportSize({ width: 1600, height: 1000 });
      }
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
    }
    await context.close();
  }
});

test("comment image carousel displays mentioned repo images in comments and opens lightbox (#442)", async ({ page }) => {
  const svgCutout = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="380"><rect width="300" height="380" fill="#287f83"/><text x="20" y="200" fill="#ffffff">Dancer</text></svg>';
  const base64Content = Buffer.from(svgCutout).toString("base64");

  const commentMarkdown = [
    "Slutfört arbete med karaktärer:",
    "- Cutouts i `assets/wardogs-dancer.png` och referens.",
    "- Uppdaterade GIF:ar:",
    "  - `docs/dancers/olaf.gif`",
    "Alla tester i `scripts/test.js` passerar.",
    // Template names and missing files are no images (#501).
    "Slutbilder heter `<namn>.png`; jämför lokala `cars-frost000.png`.",
  ].join("\n");

  await connect(page, async route => {
    await route.fulfill({ json: [comment(1, commentMarkdown)] });
  });

  await page.route("https://api.github.com/repos/sample/comment-project/contents/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/assets/wardogs-dancer.png") || url.pathname.endsWith("/docs/dancers/olaf.gif")) {
      await route.fulfill({
        json: {
          type: "file",
          encoding: "base64",
          size: svgCutout.length,
          name: url.pathname.split("/").pop(),
          path: url.pathname.replace("/repos/sample/comment-project/contents/", ""),
          content: base64Content,
        },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { message: "Not found" } });
  });

  await page.getByRole("button", { name: "102 kommentarer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });

  await expect(dialog.getByText("Slutfört arbete med karaktärer:")).toBeVisible();
  await expect(dialog.locator("code", { hasText: "assets/wardogs-dancer.png" })).toBeVisible();
  await expect(dialog.locator("code", { hasText: "docs/dancers/olaf.gif" })).toBeVisible();

  const carousel = dialog.getByRole("region", { name: "Omnämnda bilder", exact: true });
  await expect(carousel).toBeVisible();
  await expect(carousel.getByText("Bilder (2)")).toBeVisible();

  const warDogBtn = carousel.getByRole("button", { name: "Öppna bild: wardogs-dancer.png", exact: true });
  const olafBtn = carousel.getByRole("button", { name: "Öppna bild: olaf.gif", exact: true });
  await expect(warDogBtn).toBeVisible();
  await expect(olafBtn).toBeVisible();
  await expect(carousel.getByText("test.js")).toHaveCount(0);
  await expect(carousel.getByText("cars-frost000.png")).toHaveCount(0);
  await expect(dialog.locator(".image-placeholder")).toHaveCount(0);

  await warDogBtn.click();
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("src", /^data:image\/png;base64,/);

  await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 1 av 2");
  await viewer.getByRole("button", { name: "Nästa bild", exact: true }).click();
  await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 2 av 2");
  await expect(viewer.locator("img")).toHaveAttribute("src", /^data:image\/gif;base64,/);

  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
});

test("comment image carousel displays relative markdown images and relative links in comments (#443)", async ({ page }) => {
  const base64Png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const svgCutout = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="380"><rect width="300" height="380" fill="#287f83"/><text x="20" y="200" fill="#ffffff">Relative</text></svg>';
  const base64Svg = Buffer.from(svgCutout).toString("base64");

  const commentMarkdown = [
    "Här är illustrationer med relativa sökvägar:",
    "![Cutout illustration](./assets/relative-dancer.png)",
    "Se även länk till [arkitektur](../docs/arch.svg) och textreferens /docs/flow.png.",
  ].join("\n\n");

  await connect(page, async route => {
    await route.fulfill({ json: [comment(1, commentMarkdown)] });
  });

  await page.route("https://api.github.com/repos/sample/comment-project/contents/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/assets/relative-dancer.png") || url.pathname.endsWith("/docs/arch.svg") || url.pathname.endsWith("/docs/flow.png")) {
      const isPng = url.pathname.endsWith(".png");
      await route.fulfill({
        json: {
          type: "file",
          encoding: "base64",
          size: 100,
          name: url.pathname.split("/").pop(),
          path: url.pathname.replace("/repos/sample/comment-project/contents/", ""),
          content: isPng ? base64Png : base64Svg,
        },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { message: "Not found" } });
  });

  await page.getByRole("button", { name: "102 kommentarer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });

  const carousel = dialog.getByRole("region", { name: "Omnämnda bilder", exact: true });
  await expect(carousel).toBeVisible();
  await expect(carousel.getByText("Bilder (3)")).toBeVisible();

  const relBtn = carousel.getByRole("button", { name: "Öppna bild: Cutout illustration", exact: true });
  const archBtn = carousel.getByRole("button", { name: "Öppna bild: arkitektur", exact: true });
  const flowBtn = carousel.getByRole("button", { name: "Öppna bild: flow.png", exact: true });
  await expect(relBtn).toBeVisible();
  await expect(archBtn).toBeVisible();
  await expect(flowBtn).toBeVisible();

  // The inline markdown image also renders the loaded base64 data URL
  const inlineImg = dialog.locator('img[data-repo-path="assets/relative-dancer.png"]');
  await expect(inlineImg).toBeVisible();
  await expect(inlineImg).toHaveAttribute("src", /^data:image\/png;base64,/);

  await relBtn.click();
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("src", /^data:image\/png;base64,/);
  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
});

test("comment image carousel displays descriptive title/alt caption and keeps filename as secondary text (#475)", async ({ page }) => {
  const base64Png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const commentMarkdown = [
    "Här är bilder med olika beskrivningar:",
    "![Webben, trappan kl. 22](./assets/web-stairs-evening.jpg)",
    "![image](./assets/abc123.png)",
    "![plain-stairs.jpg](./assets/plain-stairs.jpg)",
    '![Alt-text](./assets/titled-image.png "Markdown-titel")',
  ].join("\n\n");

  await connect(page, async route => {
    await route.fulfill({ json: [comment(1, commentMarkdown)] });
  });

  await page.route("https://api.github.com/repos/sample/comment-project/contents/**", async route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split("/").pop();
    await route.fulfill({
      json: {
        type: "file",
        encoding: "base64",
        size: 100,
        name,
        path: url.pathname.replace("/repos/sample/comment-project/contents/", ""),
        content: base64Png,
      },
    });
  });

  await page.getByRole("button", { name: "102 kommentarer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });

  const carousel = dialog.getByRole("region", { name: "Omnämnda bilder", exact: true });
  await expect(carousel).toBeVisible();
  await expect(carousel.getByText("Bilder (4)")).toBeVisible();

  // 1. Descriptive alt text
  const stairsBtn = carousel.getByRole("button", { name: "Öppna bild: Webben, trappan kl. 22", exact: true });
  await expect(stairsBtn).toBeVisible();
  await expect(stairsBtn.locator(".carousel-thumb-caption")).toHaveText("Webben, trappan kl. 22");
  await expect(stairsBtn.locator(".carousel-thumb-secondary")).toHaveText("web-stairs-evening.jpg");

  // 2. Generic alt "image" -> only filename
  const genericBtn = carousel.getByRole("button", { name: "Öppna bild: abc123.png", exact: true });
  await expect(genericBtn).toBeVisible();
  await expect(genericBtn.locator(".carousel-thumb-caption")).toHaveText("abc123.png");
  await expect(genericBtn.locator(".carousel-thumb-secondary")).toHaveCount(0);

  // 3. Filename as alt -> only filename
  const plainBtn = carousel.getByRole("button", { name: "Öppna bild: plain-stairs.jpg", exact: true });
  await expect(plainBtn).toBeVisible();
  await expect(plainBtn.locator(".carousel-thumb-caption")).toHaveText("plain-stairs.jpg");
  await expect(plainBtn.locator(".carousel-thumb-secondary")).toHaveCount(0);

  // 4. Markdown title takes precedence over alt
  const titledBtn = carousel.getByRole("button", { name: "Öppna bild: Markdown-titel", exact: true });
  await expect(titledBtn).toBeVisible();
  await expect(titledBtn.locator(".carousel-thumb-caption")).toHaveText("Markdown-titel");
  await expect(titledBtn.locator(".carousel-thumb-secondary")).toHaveText("titled-image.png");

  // Open lightbox for the descriptive image
  await stairsBtn.click();
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(".viewer-caption-text")).toHaveText("Webben, trappan kl. 22");
  await expect(viewer.locator(".viewer-caption-secondary")).toHaveText("web-stairs-evening.jpg");

  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
});

test("release asset images load directly from their download URL and fall back to a placeholder (#448, #458)", async ({ page }, testInfo) => {
  // 96x64 two-colour PNG; synthetic data only.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAd0lEQVR42u3Q0RAAMAwFsEIUZ0KDmFXBhlCN95G7EKT63Sh/TpQSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGCBAkSJEiQIEGC8oIWwYU5/3IIGpoAAAAASUVORK5CYII=", "base64");
  const base = "https://github.com/sample/comment-project/releases/download/untagged-xyz";
  const releaseApiRequests: string[] = [];
  const assetRequests: { url: string; authorization?: string }[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.hostname === "api.github.com" && url.pathname.includes("/releases")) releaseApiRequests.push(request.url());
    if (url.hostname === "github.com" && url.pathname.includes("/releases/download/")) assetRequests.push({ url: request.url(), authorization: request.headers().authorization });
  });
  await page.route("https://github.com/**/releases/download/**", async route => {
    if (route.request().url().endsWith("/non-existent.png")) await route.fulfill({ status: 404, body: "Not Found" });
    else await route.fulfill({ contentType: "image/png", body: png });
  });
  await connect(page, async route => {
    await route.fulfill({
      json: [
        comment(1, [
          "Before, 1280:",
          `![before](${base}/issue-42-before-1280.png)`,
          "Missing asset:",
          `![missing](${base}/non-existent.png)`,
          `Linked: [linked shot](${base}/linked.png)`,
        ].join("\n")),
      ],
    });
  });

  await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
  const commentsDialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });

  // 1. The comment image keeps its real download URL and the browser loads it.
  // The carousel button shares the accessible name (#475); the inline thumbnail is the <img>.
  const thumbnail = commentsDialog.getByRole("button", { name: "Öppna bild: before", exact: true }).and(commentsDialog.locator("img"));
  await expect(thumbnail).toBeVisible();
  await expect(thumbnail).toHaveAttribute("src", `${base}/issue-42-before-1280.png`);
  await expect.poll(() => thumbnail.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(96);

  // 2. A linked release asset gets a direct preview after the link.
  const linkedPreview = commentsDialog.getByRole("button", { name: "Öppna bild: linked shot", exact: true }).and(commentsDialog.locator("img"));
  await expect(linkedPreview).toHaveAttribute("src", `${base}/linked.png`);
  await expect.poll(() => linkedPreview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(96);

  // 3. The carousel lists the loaded asset with its direct URL and marks the missing one as failed.
  const carousel = commentsDialog.getByRole("region", { name: "Omnämnda bilder", exact: true });
  const carouselBefore = carousel.getByRole("button", { name: "Öppna bild: before", exact: true });
  await expect(carouselBefore).toBeEnabled();
  await expect(carouselBefore.locator("img")).toHaveAttribute("src", `${base}/issue-42-before-1280.png`);
  await expect(carousel.getByRole("button", { name: "Öppna bild: missing", exact: true })).toBeDisabled();

  // 4. A missing asset shows the placeholder with alt text and "Visa på GitHub", never an empty gap.
  const placeholder = commentsDialog.locator(".image-placeholder");
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toContainText("missing");
  const ghLink = placeholder.getByRole("link", { name: "Visa på GitHub" });
  await expect(ghLink).toHaveAttribute("href", `${base}/non-existent.png`);
  await page.screenshot({ path: testInfo.outputPath("release-asset-comment.png") });
  await placeholder.screenshot({ path: testInfo.outputPath("release-asset-placeholder.png") });

  // 5. Both the inline thumbnail and the carousel entry open the asset in the viewer.
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  await thumbnail.click();
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("src", `${base}/issue-42-before-1280.png`);
  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
  await carouselBefore.click();
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("src", `${base}/issue-42-before-1280.png`);
  await page.keyboard.press("Escape");

  // 6. No release API lookups and no token on any asset request.
  expect(releaseApiRequests).toEqual([]);
  expect(assetRequests.length).toBeGreaterThan(0);
  expect(assetRequests.filter(request => request.authorization)).toEqual([]);
});

test("loads and renders raw.githubusercontent images with ref fallback and HTML img tags (#450)", async ({ page }) => {
  const base64Png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  // Intercept raw.githubusercontent.com requests
  await page.route("https://raw.githubusercontent.com/**", async route => {
    const url = route.request().url();
    if (url.includes("stale-commit-sha")) {
      await route.fulfill({ status: 404, body: "Not found" });
    } else {
      await route.fulfill({ contentType: "image/png", body: Buffer.from(base64Png, "base64") });
    }
  });

  await connect(page, async route => {
    await route.fulfill({
      json: [
        comment(1, [
          "Verification screenshot with stale commit SHA:",
          "![Vehicle verification](https://raw.githubusercontent.com/sample/comment-project/stale-commit-sha/docs/verification/car.png)",
          "HTML img tag with direct link:",
          '<img src="https://raw.githubusercontent.com/sample/comment-project/valid-sha/docs/verification/cat.png" width="600" alt="Cat verification">',
        ].join("\n\n")),
      ],
    });
  });

  // Intercept repo contents API
  await page.route("https://api.github.com/repos/sample/comment-project/contents/docs/verification/car.png*", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("ref") === "stale-commit-sha") {
      // Branch commit SHA 404s
      await route.fulfill({ status: 404, json: { message: "No commit found for ref stale-commit-sha" } });
    } else {
      // Default branch fallback succeeds
      await route.fulfill({
        json: {
          type: "file",
          encoding: "base64",
          content: base64Png,
        },
      });
    }
  });

  await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
  const commentsDialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });

  // 1. Vehicle image with stale SHA is recovered via repoFile fallback and rendered
  const vehicleThumb = commentsDialog.getByRole("button", { name: "Öppna bild: Vehicle verification", exact: true }).and(commentsDialog.locator("img"));
  await expect(vehicleThumb).toBeVisible();
  await expect(vehicleThumb).toHaveAttribute("src", /^data:image\/png;base64,/);

  // 2. HTML img tag is cleanly rendered as thumbnail, without escaped &lt;img raw text
  await expect(commentsDialog.locator(".comment-markdown")).not.toContainText("<img");
  await expect(commentsDialog.locator(".comment-markdown")).not.toContainText("&lt;img");
  const catThumb = commentsDialog.getByRole("button", { name: "Öppna bild: Cat verification", exact: true }).and(commentsDialog.locator("img"));
  await expect(catThumb).toBeVisible();
  await expect(catThumb).toHaveAttribute("src", /raw\.githubusercontent\.com/);
});

test("shows clear explanation when private repo image fails due to missing Contents permission (403 and 404) (#452)", async ({ page }) => {
  // Token help mentions Contents: Read-only for private repo images
  await page.goto("/");
  await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await expect(page.locator(".token-form")).toContainText("Contents: Read-only");

  // Intercept raw.githubusercontent.com requests to 404 (simulating private repo without raw web access)
  await page.route("https://raw.githubusercontent.com/**", async route => {
    await route.fulfill({ status: 404, body: "Not found" });
  });

  await connect(page, async route => {
    await route.fulfill({
      json: [
        comment(1, [
          "Private repository image failing with 403:",
          "![Secret diagram](https://raw.githubusercontent.com/sample/comment-project/main/docs/private-secret.png)",
          "Private repository image failing with 404:",
          "![Missing chart](docs/private-missing.png)",
        ].join("\n\n")),
      ],
    });
  });

  // Intercept repo contents API after connect so it takes precedence over generic api route
  // 1. private-secret.png returns 403 Forbidden (missing Contents permission)
  // 2. private-missing.png returns 404 Not Found (in private repo)
  await page.route("https://api.github.com/repos/sample/comment-project/contents/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("private-secret.png")) {
      await route.fulfill({
        status: 403,
        json: { message: "Resource not accessible by personal access token" },
      });
    } else {
      await route.fulfill({
        status: 404,
        json: { message: "Not Found" },
      });
    }
  });

  await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
  const commentsDialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });

  // 1. Placeholders in comment body show the clear cause: tokenen saknar läsrätt till Contents i sample/comment-project
  const placeholders = commentsDialog.locator("[data-image-content] .image-placeholder.preview-failed");
  await expect(placeholders).toHaveCount(2);

  await expect(placeholders.first()).toContainText("Secret diagram");
  await expect(placeholders.first()).toContainText("tokenen saknar läsrätt till Contents i sample/comment-project");
  await expect(placeholders.first().locator("a.image-placeholder-link")).toContainText("Visa på GitHub");

  await expect(placeholders.nth(1)).toContainText("Missing chart");
  await expect(placeholders.nth(1)).toContainText("tokenen saknar läsrätt till Contents i sample/comment-project");

  // 2. Carousel thumbnails show the same placeholder with reason instead of broken images
  const carousel = commentsDialog.locator(".comment-image-carousel");
  await expect(carousel).toBeVisible();
  const carouselPlaceholders = carousel.locator(".carousel-thumb-placeholder.preview-failed");
  await expect(carouselPlaceholders).toHaveCount(2);
  await expect(carouselPlaceholders.first()).toContainText("tokenen saknar läsrätt till Contents i sample/comment-project");
  await expect(carousel.locator("img.comment-thumbnail")).toHaveCount(0);
});

test("escaped img text in image alt, link title and code never becomes markup (#457)", async ({ page }) => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.route("https://e.example/**", route => route.fulfill({ contentType: "image/png", body: png }));
  await connect(page, async route => {
    await route.fulfill({
      json: [comment(1, [
        "![<img src='https://e.example/x style=position:fixed;inset:0 onerror=alert(1) y=/a.png' alt='x'>](https://e.example/b.png)",
        "[click](https://e.example/ \"<img src='https://e.example/x style=position:fixed;inset:0 onclick=alert(1) y=/a.png'>\")",
        "`<img src=\"https://e.example/a.png\" width=\"200\">`",
        "```html\n<img src=\"docs/shot.png\" alt=\"Shot\">\n```",
      ].join("\n\n"))],
    });
  });
  await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
  const markdown = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true }).locator(".comment-markdown").first();
  await expect(markdown.getByRole("link", { name: "click" })).toBeVisible();

  const elements = await markdown.evaluate(root => [...root.querySelectorAll("a, img")].map(element => ({
    tag: element.localName,
    attributes: element.getAttributeNames().filter(name => !name.startsWith("data-")).sort(),
    html: element.outerHTML.slice(0, 200),
  })));
  const allowed: Record<string, string[]> = {
    a: ["aria-haspopup", "href", "rel", "target", "title"],
    img: ["alt", "aria-haspopup", "aria-label", "class", "loading", "referrerpolicy", "role", "src", "tabindex"],
  };
  expect(elements.length).toBeGreaterThan(0);
  for (const element of elements) expect(allowed[element.tag], element.html).toEqual(expect.arrayContaining(element.attributes));
  await expect(markdown.locator("img")).toHaveCount(1);
  await expect(markdown.locator("img")).toHaveAttribute("src", "https://e.example/b.png");
  await expect(markdown.getByRole("link", { name: "click" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(markdown.locator("code").first()).toHaveText('<img src="https://e.example/a.png" width="200">');
  await expect(markdown.locator("pre code")).toHaveText('<img src="docs/shot.png" alt="Shot">');
});

test("backticked image links without ! and standalone image links render as images (#469)", async ({ page }, testInfo) => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const raw = "https://raw.githubusercontent.com/sample/comment-project/0123abc/docs/evidence";
  // far.png is unreachable directly (like a private repository) and must arrive through Contents.
  await page.route("https://raw.githubusercontent.com/**", route => route.request().url().endsWith("/far.png")
    ? route.fulfill({ status: 404, body: "Not found" })
    : route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64") }));
  await connect(page, async route => {
    await route.fulfill({
      json: [comment(1, [
        "**Bevis**",
        `[66 m](\`\` ${raw}/near.png) \`\``,
        `[89 m](\`\`\` ${raw}/far.png \`\`\`)`,
        `[8 m natt](\`\`\`\`\`\`\` ${raw}/night.jpg \`\`\`\`\`\`\`)`,
        "",
        `[Översikt](${raw}/overview.png)`,
        "",
        `Kod: \`${raw}/code.png\` och [sida](\`\` https://example.com/page \`\`)`,
        "",
        "```\n[fenced](`` " + raw + "/fenced.png) ``\n```",
      ].join("\n"))],
    });
  });
  // Registered after connect() so it takes precedence over its catch-all API route.
  await page.route("https://api.github.com/repos/sample/comment-project/contents/docs/evidence/**", route =>
    route.fulfill({ json: { type: "file", encoding: "base64", content: png } }));
  await page.getByRole("button", { name: "102 kommentarer", exact: true }).filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1", exact: true });
  const markdown = dialog.locator(".comment-markdown").first();

  for (const name of ["66 m", "89 m", "8 m natt"]) {
    const thumb = markdown.getByRole("button", { name: `Öppna bild: ${name}`, exact: true }).and(markdown.locator("img"));
    await expect(thumb).toBeVisible();
    await expect(thumb).toHaveAttribute("data-repository", "sample/comment-project");
    await expect.poll(() => thumb.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(markdown.getByRole("button", { name: "Öppna bild: 89 m", exact: true }).and(markdown.locator("img"))).toHaveAttribute("src", /^data:image\/png;base64,/);
  // #471: the carousel tile of the same image waits for the Contents fallback instead of failing.
  const farTile = dialog.locator(".carousel-thumb-button", { hasText: "far.png" });
  await expect(farTile).toBeEnabled();
  await expect(farTile.locator(".carousel-thumb-placeholder")).toHaveCount(0);
  await expect.poll(() => farTile.locator("img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  // The standalone link stays a clickable link and gets a thumbnail beside it.
  await expect(markdown.getByRole("link", { name: "Översikt", exact: true })).toHaveAttribute("href", `${raw}/overview.png`);
  await expect(markdown.getByRole("button", { name: "Öppna bild: Översikt", exact: true }).and(markdown.locator("img"))).toBeVisible();
  // Real code and non-image URLs are untouched; no backtick wrappers remain around the images.
  await expect(markdown.locator("code", { hasText: `${raw}/code.png` })).toBeVisible();
  await expect(markdown.locator("code", { hasText: "https://example.com/page" })).toBeVisible();
  await expect(markdown.locator("pre code")).toHaveText(`[fenced](\`\` ${raw}/fenced.png) \`\``);
  await expect(markdown.locator("p img")).toHaveCount(4);
  await expect(markdown.locator("p").first()).not.toContainText("`");

  await markdown.getByRole("button", { name: "Öppna bild: 66 m", exact: true }).and(markdown.locator("img")).click();
  const viewer = page.getByRole("dialog", { name: "Bildvisare", exact: true });
  await expect(viewer.locator(".image-navigation output")).toHaveText("Bild 1 av 4");
  await page.screenshot({ path: testInfo.outputPath("issue-469-viewer.png") });
  await page.keyboard.press("Escape");
  await dialog.screenshot({ path: testInfo.outputPath("issue-469-comment.png") });
});

for (const scenario of [
  { width: 1600, height: 1000, theme: "light", mobile: false },
  { width: 950, height: 900, theme: "dark", mobile: false },
  { width: 390, height: 844, theme: "dark", mobile: true },
]) test(`image loading during Contents fallback and viewer navigation at ${scenario.width}px (#527)`, async ({ browser }, testInfo) => {
  const { width, height, theme, mobile } = scenario;
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, locale: "sv-SE" });
  await page.addInitScript(value => localStorage.setItem("issueflow-theme", value), theme);
  const raw = "https://raw.githubusercontent.com/sample/comment-project/main/docs/slow.png";
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  let releaseContents!: () => void, releaseBroken!: () => void;
  const contents = new Promise<void>(resolve => { releaseContents = resolve; });
  const broken = new Promise<void>(resolve => { releaseBroken = resolve; });
  await page.route(raw, route => route.fulfill({ status: 404, body: "" }));
  await page.route("https://images.example/missing.png", async route => {
    await broken;
    await route.fulfill({ status: 404, body: "" });
  });
  const body = `![Plan](${raw}) ![Karta](https://images.example/missing.png)`;
  await connect(page, route => route.fulfill({ json: [comment(1, body)] }), "![Skiss](./docs/local.png)");
  await page.route("https://api.github.com/repos/sample/comment-project/contents/**", async route => {
    await contents;
    await route.fulfill({ json: { type: "file", encoding: "base64", content: png } });
  });

  await page.locator(".issue-card .card-open").first().press("Enter");
  const description = page.locator(".issue-markdown");
  await expect(description.locator(".image-spinner")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "102 kommentarer", exact: true }).click();
  const comments = page.getByRole("dialog", { name: "Kommentarer för #1" });
  const inline = comments.locator("[data-image-content]");
  const tile = comments.locator(".carousel-thumb-preview");
  await expect(inline.locator(".image-spinner:visible")).toHaveCount(2);
  await expect(tile.locator(".image-spinner")).toBeVisible();
  await expect(tile.locator(".image-spinner")).toHaveCSS("animation-name", "spin");
  await expect.poll(() => tile.locator(".image-spinner").evaluate(el => el.getAnimations().length)).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(tile.locator(".image-spinner")).toHaveCSS("animation-name", "none");
  const [first, second, preview] = await Promise.all([
    inline.locator(".image-spinner").first().boundingBox(),
    inline.locator(".image-spinner").last().boundingBox(),
    tile.locator(".image-spinner").boundingBox(),
  ]);
  expect(Math.abs(first!.y - second!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(first!.x - preview!.x)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await comments.screenshot({ path: testInfo.outputPath("pending.png") });
  await inline.getByRole("button", { name: "Öppna bild: Plan" }).press("Enter");
  const viewer = page.getByRole("dialog", { name: "Bildvisare" });
  const spinner = viewer.locator(".image-spinner");
  await expect(spinner).toBeVisible();
  await expect(spinner).toHaveCSS("animation-name", "none");
  await expect(viewer.locator(".image-toolbar output")).toHaveText("—");
  const area = (await viewer.locator(".image-viewport").boundingBox())!;
  const indicator = (await spinner.boundingBox())!;
  expect(Math.abs(indicator.x + indicator.width / 2 - area.x - area.width / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(indicator.y + indicator.height / 2 - area.y - area.height / 2)).toBeLessThanOrEqual(1);
  await viewer.screenshot({ path: testInfo.outputPath("viewer-pending.png") });
  releaseContents();
  await expect(viewer.locator("img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(spinner).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(spinner).toBeVisible();
  releaseBroken();
  await expect(spinner).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.locator("img")).toHaveJSProperty("naturalWidth", 1);
  await expect(spinner).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(comments.locator(".image-placeholder")).toBeVisible();
  await expect(comments.locator(".image-spinner:visible")).toHaveCount(0);
  await expect(inline.getByRole("button", { name: "Öppna bild: Plan" })).toBeFocused();
  await page.close();
});

test("a failed image's placeholder links to the commit or branch in its address (#535)", async ({ page }, testInfo) => {
  await page.route("https://github.com/sample/comment-project/**", route => route.abort());
  const base = "https://github.com/sample/comment-project";
  await connect(page, async route => {
    await route.fulfill({ json: [comment(1, [
      `![Commit](${base}/blob/c6b23ea02a7b8e57929ce6bf3f090bb7090aa0b9/534/commit.png?raw=true)`,
      `![Branch](${base}/blob/evidence/534/branch.png?raw=true)`,
      "![Relative](docs/relative.png)",
    ].join("\n\n"))] });
  });
  await page.getByRole("button", { name: "102 kommentarer" }).click();
  const dialog = page.getByRole("dialog", { name: "Kommentarer för #1" });
  const link = (name: string) => dialog.getByRole("group", { name: `Bild: ${name}`, exact: true }).first().getByRole("link", { name: "Visa på GitHub" });
  await expect(link("Commit")).toHaveAttribute("href", `${base}/blob/c6b23ea02a7b8e57929ce6bf3f090bb7090aa0b9/534/commit.png`);
  await expect(link("Branch")).toHaveAttribute("href", `${base}/blob/evidence/534/branch.png`);
  await expect(link("Relative")).toHaveAttribute("href", `${base}/blob/main/docs/relative.png`);
  await page.screenshot({ path: testInfo.outputPath("placeholder-links.png") });
});
