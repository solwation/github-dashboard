import { expect, test } from "@playwright/test";
import { groupingFixture, setBoardGrouping } from "./support/board-grouping";

for (const mode of ["embedded", "timeout", "unsupported"] as const) {
  test(`BoosterAI sign-in: ${mode}`, async ({ page }) => {
    const authorizations: string[] = [];
    await page.route("https://api.github.com/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/user") authorizations.push(route.request().headers().authorization);
      await route.fulfill({ json: path === "/user" ? { login: "sample" } : [] });
    });
    await page.addInitScript(mode => {
      const channel = Object.assign(new EventTarget(), {
        postMessage(request: string) {
          if (request !== "issueflow:ready:1") return;
          const type = "boosterai:session:1";
          window.postMessage({ type, token: "wrong_channel" }, "*");
          channel.dispatchEvent(new MessageEvent("message", { data: { type, token: "invalid token" } }));
          if (mode === "embedded") {
            for (const token of ["synthetic_one", "synthetic_two"])
              channel.dispatchEvent(new MessageEvent("message", { data: { type, token } }));
          }
        },
      });
      Object.assign(window, { BoosterAI: { version: mode === "unsupported" ? 2 : 1 } });
      Object.assign((window as any).chrome ??= {}, { webview: channel });
    }, mode);
    await page.goto("/");
    if (mode === "embedded") {
      await expect(page.locator(".username")).toHaveText("sample");
      await expect(page.locator(".handoff-button")).toHaveCount(0);
      expect(await page.evaluate(async () => {
        const path = "/src/lib/vault.ts";
        return (await import(/* @vite-ignore */ path)).loadToken();
      })).toBeNull();
      expect(await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage]))).not.toContain("synthetic_one");
      await page.reload();
      await expect(page.locator(".username")).toHaveText("sample");
      expect(authorizations).toEqual(["Bearer synthetic_one", "Bearer synthetic_one"]);
    } else {
      if (mode === "timeout") await expect(page.getByRole("alert")).toContainText("BoosterAI");
      else await expect(page.getByRole("button", { name: "Anslut GitHub" })).toBeVisible();
      expect(authorizations).toEqual([]);
    }
  });
}

// #531: inside BoosterAI an issue's details open in a host window (issueflow:popup:1); with an older host
// (no `popups: 1`) or in a browser they stay in the page.
for (const mode of ["host window", "older host", "browser"] as const) {
  test(`issue popups: ${mode}`, async ({ context }) => {
    const hosted = mode !== "browser", windows = mode === "host window";
    const repo = { id: 1, name: "alpha", full_name: "sample/alpha", description: "Fictional popup fixture", private: true, html_url: "https://github.com/sample/alpha", owner: { login: "sample" } };
    const stamp = new Date(Date.now() - 86_400_000).toISOString();
    const issue = { id: 1, number: 1, title: "alpha task 1", body: "Fictional popup description.", comments: 0, state: "open", created_at: stamp, updated_at: stamp, closed_at: null, html_url: `${repo.html_url}/issues/1`, assignees: [], labels: [] };
    await context.route("https://github.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>GitHub stub</title>" }));
    await context.route("https://api.github.com/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/user") return route.fulfill({ json: { login: "popup-fixture", avatar_url: "" } });
      if (url.pathname === "/user/repos") return route.fulfill({ json: [repo] });
      if (url.pathname === "/graphql") return route.fulfill({ json: { data: { repository: { issue: { parent: null, subIssuesSummary: { total: 0, completed: 0 } } } } } });
      if (url.pathname === "/repos/sample/alpha/issues/1") return route.fulfill({ json: issue });
      if (url.pathname === "/repos/sample/alpha/issues") return route.fulfill({ json: url.searchParams.get("state") === "closed" ? [] : [issue] });
      return route.fulfill({ json: [] });
    });
    if (hosted) await context.addInitScript(windows => {
      const posted: unknown[] = [];
      const channel = Object.assign(new EventTarget(), {
        postMessage(request: unknown) {
          posted.push(request);
          if (request === "issueflow:ready:1")
            setTimeout(() => channel.dispatchEvent(new MessageEvent("message", { data: { type: "boosterai:session:1", token: "synthetic_popup" } })));
        },
      });
      Object.assign(window, { BoosterAI: windows ? { version: 1, popups: 1 } : { version: 1 }, hostMessages: posted });
      Object.assign((window as any).chrome ??= {}, { webview: channel });
    }, windows);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    if (!hosted) {
      await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
      await page.getByLabel("GitHub personal access token").fill("fictional-popup-token");
      await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
    }
    await page.getByRole("dialog").getByRole("checkbox", { name: repo.full_name }).check();
    await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
    const messages = () => page.evaluate(() => (window as any).hostMessages?.filter((item: unknown) => typeof item === "object") ?? []);
    const viewMode = page.getByRole("group", { name: "Visningsläge för boarden", exact: true });
    for (const mode of ["Kort", "Lista"] as const) {
      await viewMode.getByRole("button", { name: mode, exact: true }).click();
      if (mode === "Kort") await page.locator(".issue-card .issue-title").first().click();
      else await page.getByRole("button", { name: "alpha task 1", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: /alpha task 1/ });
      if (windows) {
        await expect.poll(async () => (await messages()).length).toBe(mode === "Kort" ? 1 : 2);
        expect((await messages()).at(-1)).toEqual({ type: "issueflow:popup:1", route: "#popup/issue/sample/alpha/1", title: "alpha task 1", width: 720, height: 820 });
        await expect(page.locator(".row-popup-backdrop")).toHaveCount(0);
        await expect(dialog).toHaveCount(0);
        await expect(page.locator("body")).not.toHaveAttribute("style", /fixed/);
      } else {
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        expect(await messages()).toEqual([]);
      }
    }
    // The popup route as its own document: only the issue, signed in through the host (or, in a browser, the saved session).
    const popup = await context.newPage();
    await popup.goto("/#popup/issue/sample/alpha/1");
    await expect(popup.locator(".popup-page .issue-card.in-popup .issue-title")).toHaveText("alpha task 1");
    await expect(popup.locator(".sidebar")).toHaveCount(0);
    await expect(popup).toHaveTitle(/alpha task 1/);
    // #539: a BoosterAI window closes from its own title bar, so the page draws no second close button nor keeps room for one.
    const closeButton = popup.getByRole("button", { name: "Stäng", exact: true });
    await expect(closeButton).toHaveCount(windows ? 0 : 1);
    const reserved = await popup.locator(".popup-page .issue-title").evaluate(element => getComputedStyle(element).paddingRight);
    expect(reserved).toBe(windows ? "0px" : "44px");
    if (process.env.EVIDENCE_DIR) await popup.screenshot({ path: `${process.env.EVIDENCE_DIR}/issue-popup-${mode.replace(" ", "-")}.png` });
    await popup.keyboard.press("Escape");
    if (windows) {
      expect(await popup.evaluate(() => (window as any).hostMessages)).toEqual(["issueflow:ready:1", "issueflow:close:1"]);
    } else {
      // Without a popup window to close, the page goes back to the board.
      await expect(popup.locator(".sidebar")).toBeVisible();
    }
  });
}

// #532: the comment count on a card or row opens the comments in a host window too; the popup route shows them over
// the whole window, and an older host or a browser keeps the dialog.
for (const mode of ["host window", "older host", "browser"] as const) {
  test(`comment popups: ${mode}`, async ({ context }) => {
    const hosted = mode !== "browser", windows = mode === "host window";
    const repo = { id: 1, name: "alpha", full_name: "sample/alpha", description: "Fictional popup fixture", private: true, html_url: "https://github.com/sample/alpha", owner: { login: "sample" } };
    const stamp = new Date(Date.now() - 86_400_000).toISOString();
    const issue = { id: 1, number: 1, title: "alpha task 1", body: "Fictional popup description.", comments: 2, state: "open", created_at: stamp, updated_at: stamp, closed_at: null, html_url: `${repo.html_url}/issues/1`, assignees: [], labels: [] };
    const image = "https://images.example.test/sketch.svg";
    const comment = (id: number, body: string) => ({ id, body, html_url: `${issue.html_url}#issuecomment-${id}`, created_at: stamp, user: { login: "fictional-author" } });
    await context.route(image, route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#147d69"/><circle cx="160" cy="90" r="50" fill="#fff"/></svg>' }));
    await context.route("https://api.github.com/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/user") return route.fulfill({ json: { login: "popup-fixture", avatar_url: "" } });
      if (url.pathname === "/user/repos") return route.fulfill({ json: [repo] });
      if (url.pathname === "/graphql") return route.fulfill({ json: { data: { repository: { issue: { parent: null, subIssuesSummary: { total: 0, completed: 0 } } } } } });
      if (url.pathname === "/repos/sample/alpha/issues/1/comments") return route.fulfill({ json: [comment(1, `The first **fictional** note.\n\n![Sketch](${image})`), comment(2, "A second fictional reply.")] });
      if (url.pathname === "/repos/sample/alpha/issues/1") return route.fulfill({ json: issue });
      if (url.pathname === "/repos/sample/alpha/issues") return route.fulfill({ json: url.searchParams.get("state") === "closed" ? [] : [issue] });
      return route.fulfill({ json: [] });
    });
    if (hosted) await context.addInitScript(windows => {
      const posted: unknown[] = [];
      const channel = Object.assign(new EventTarget(), {
        postMessage(request: unknown) {
          posted.push(request);
          if (request === "issueflow:ready:1")
            setTimeout(() => channel.dispatchEvent(new MessageEvent("message", { data: { type: "boosterai:session:1", token: "synthetic_popup" } })));
        },
      });
      Object.assign(window, { BoosterAI: windows ? { version: 1, popups: 1 } : { version: 1 }, hostMessages: posted });
      Object.assign((window as any).chrome ??= {}, { webview: channel });
    }, windows);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    if (!hosted) {
      await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
      await page.getByLabel("GitHub personal access token").fill("fictional-popup-token");
      await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
    }
    await page.getByRole("dialog").getByRole("checkbox", { name: repo.full_name }).check();
    await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
    const messages = () => page.evaluate(() => (window as any).hostMessages?.filter((item: unknown) => typeof item === "object") ?? []);
    const viewMode = page.getByRole("group", { name: "Visningsläge för boarden", exact: true });
    const dialog = page.getByRole("dialog", { name: "Kommentarer för #1" });
    for (const [index, view] of (["Kort", "Lista"] as const).entries()) {
      await viewMode.getByRole("button", { name: view, exact: true }).click();
      await page.getByRole("button", { name: "2 kommentarer", exact: true }).first().click();
      if (windows) {
        await expect.poll(async () => (await messages()).length).toBe(index + 1);
        expect((await messages()).at(-1)).toEqual({ type: "issueflow:popup:1", route: "#popup/comments/sample/alpha/1", title: "Kommentarer för #1 · alpha task 1", width: 720, height: 820 });
        await expect(page.locator("dialog[open]")).toHaveCount(0);
      } else {
        await expect(dialog.getByText("A second fictional reply.")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).not.toBeVisible();
        expect(await messages()).toEqual([]);
      }
    }
    // The route as its own document: the comments over the whole window, with the image viewer.
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 720, height: 820 });
    await popup.goto("/#popup/comments/sample/alpha/1");
    const list = popup.locator(".popup-page .comments-page");
    await expect(list.getByRole("heading", { name: "Kommentarer för #1" })).toBeVisible();
    await expect(list.getByText("A second fictional reply.")).toBeVisible();
    await expect(popup).toHaveTitle(/Kommentarer för #1 alpha task 1/);
    await expect(popup.locator(".sidebar, .comment-count, .issue-card")).toHaveCount(0);
    expect(await list.boundingBox()).toEqual({ x: 0, y: 0, width: 720, height: 820 });
    await list.locator("img.comment-thumbnail").first().click();
    const viewer = popup.getByRole("dialog", { name: "Bildvisare" });
    await expect(viewer).toBeVisible();
    await popup.keyboard.press("Escape");
    await expect(viewer).not.toBeVisible();
    // #539: only outside a BoosterAI window does the page draw its own close button.
    await expect(list.getByRole("button", { name: "Stäng kommentarer", exact: true })).toHaveCount(windows ? 0 : 1);
    if (process.env.EVIDENCE_DIR && windows) for (const theme of ["light", "dark"] as const) {
      await popup.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
      await popup.screenshot({ path: `${process.env.EVIDENCE_DIR}/comments-popup-${theme}.png` });
    }
    if (windows) {
      expect(await popup.evaluate(() => (window as any).hostMessages)).toEqual(["issueflow:ready:1"]);
      await popup.keyboard.press("Escape");
      expect(await popup.evaluate(() => (window as any).hostMessages)).toEqual(["issueflow:ready:1", "issueflow:close:1"]);
    } else {
      await popup.getByRole("button", { name: "Stäng kommentarer", exact: true }).click();
      await expect(popup.locator(".sidebar")).toBeVisible();
    }
  });
}

// #534: inside BoosterAI a Swimlanes List wider than the pane scrolls the document (the pane's own scrollbar at the bottom
// edge) instead of its inner box; a browser keeps the inner scroller and an unscrolled page.
for (const mode of ["host", "browser"] as const) {
  test(`wide swimlane board scrolls the ${mode === "host" ? "document in BoosterAI" : "board in a browser"}`, async ({ page }) => {
    test.setTimeout(90000);
    const evidence = process.env.EVIDENCE_DIR, hosted = mode === "host";
    const repos = await groupingFixture(page, 5);
    if (hosted) await page.addInitScript(() => {
      const channel = Object.assign(new EventTarget(), {
        postMessage(request: unknown) {
          if (request === "issueflow:ready:1")
            setTimeout(() => channel.dispatchEvent(new MessageEvent("message", { data: { type: "boosterai:session:1", token: "synthetic_wide" } })));
        },
      });
      Object.assign(window, { BoosterAI: { version: 1 } });
      Object.assign((window as any).chrome ??= {}, { webview: channel });
    });
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.goto("/");
    if (!hosted) {
      await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
      await page.getByLabel("GitHub personal access token").fill("fictional-wide-token");
      await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
    }
    for (const repo of repos) await page.getByRole("dialog").getByRole("checkbox", { name: repo.full_name }).check();
    await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
    await expect(page.locator('html[data-host="boosterai"]')).toHaveCount(hosted ? 1 : 0);
    const viewMode = page.getByRole("group", { name: "Visningsläge för boarden", exact: true });
    const overflow = () => page.evaluate(() => {
      const viewport = document.querySelector<HTMLElement>(".swimlane-table-viewport");
      return { document: document.documentElement.scrollWidth - innerWidth, board: viewport ? viewport.scrollWidth - viewport.clientWidth : 0, scrollX };
    });
    for (const size of [{ width: 1000, height: 900 }, { width: 1600, height: 1000 }]) {
      await page.setViewportSize(size);
      // Joined and Split boards fit the width in both modes, so they never scroll the document.
      for (const group of ["none", "split"] as const) for (const view of ["Kort", "Lista"] as const) {
        await setBoardGrouping(page, group);
        await viewMode.getByRole("button", { name: view, exact: true }).click();
        expect((await overflow()).document).toBeLessThanOrEqual(0);
      }
      await setBoardGrouping(page, "swimlanes");
      for (const theme of evidence ? ["light", "dark"] as const : ["light"] as const) {
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
        // Cards swimlanes are bands that fit the width in both modes.
        await viewMode.getByRole("button", { name: "Kort", exact: true }).click();
        await page.evaluate(() => scrollTo(0, 0));
        expect((await overflow()).document).toBeLessThanOrEqual(0);
        if (evidence) await page.screenshot({ path: `${evidence}/${mode}-cards-${size.width}x${size.height}-${theme}.png` });
        await viewMode.getByRole("button", { name: "Lista", exact: true }).click();
        const table = page.locator(".swimlane-table"), viewport = page.locator(".swimlane-table-viewport");
        await expect(table.locator("thead th")).toHaveCount(5);
        const measured = await overflow();
        if (!hosted) {
          expect(measured.document).toBeLessThanOrEqual(0);
          expect(measured.board).toBeGreaterThan(100);
          if (evidence) await page.screenshot({ path: `${evidence}/${mode}-list-${size.width}x${size.height}-${theme}.png` });
          continue;
        }
        // The inner box is no scroller any more, so the document scrolls.
        await expect(viewport).toHaveCSS("overflow-x", "visible");
        expect(measured.document).toBeGreaterThan(100);
        // The box reaches the table's right edge, and the footer is below it rather than beside an inner scrollbar.
        const edges = await page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const main = document.querySelector("main")!;
          return { viewport: box(".swimlane-table-viewport"), table: box(".swimlane-table"), footer: box(".board-footer"),
            content: main.getBoundingClientRect().left + parseFloat(getComputedStyle(main).paddingLeft), padding: parseFloat(getComputedStyle(main).paddingRight) };
        });
        expect(Math.abs(edges.viewport.right - edges.table.right)).toBeLessThanOrEqual(2);
        expect(edges.footer.top).toBeGreaterThan(edges.viewport.bottom);
        if (evidence) await page.screenshot({ path: `${evidence}/${mode}-list-${size.width}x${size.height}-${theme}.png` });
        // Keyboard: the focused board scrolls the document, with its focus ring around the whole board.
        await page.evaluate(() => scrollTo(0, document.querySelector<HTMLElement>(".swimlane-table-viewport")!.getBoundingClientRect().top + scrollY - 120));
        await page.locator("#issue-search input").focus();
        await page.keyboard.press("Escape");
        await viewport.focus();
        await page.keyboard.press("ArrowRight");
        await expect.poll(async () => (await overflow()).scrollX).toBeGreaterThan(0);
        expect(await viewport.evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle)).toBe("solid");
        await page.keyboard.press("End");
        // #536: the header, summary, toolbar and footer stay where they were while only the board moves sideways.
        await page.evaluate(() => scrollTo(0, 0));
        const chrome = () => page.evaluate(() => [".topbar", ".page-heading", ".stats", ".board-toolbar", ".board-footer"].map(selector => {
          const box = document.querySelector(selector)!.getBoundingClientRect();
          return { selector, left: Math.round(box.left), right: Math.round(box.right) };
        }));
        const before = await chrome();
        for (const part of before) { expect(part.left).toBeGreaterThanOrEqual(edges.content - edges.padding - 1); expect(part.right).toBeLessThanOrEqual(size.width); }
        await page.evaluate(() => scrollTo(document.documentElement.scrollWidth, scrollY));
        expect((await overflow()).scrollX).toBeGreaterThan(100);
        expect(await chrome()).toEqual(before);
        const scrolled = await page.evaluate(() => {
          const label = document.querySelector(".swimlane-table-status .board-column")!.getBoundingClientRect();
          const last = [...document.querySelectorAll(".swimlane-table-project")].at(-1)!.getBoundingClientRect();
          const sidebar = document.querySelector(".sidebar")!.getBoundingClientRect();
          return { label: label.left, labelRight: label.right, last: last.right, sidebar: sidebar.right, scrollX, inset: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--host-board-left")) };
        });
        expect(scrolled.scrollX).toBeGreaterThan(100);
        // The sticky status label stays at main's content edge, clear of the fixed sidebar, and spans the visible width.
        expect(Math.abs(scrolled.label - edges.content)).toBeLessThanOrEqual(1);
        expect(Math.abs(scrolled.inset - edges.content)).toBeLessThanOrEqual(1);
        expect(scrolled.label).toBeGreaterThanOrEqual(scrolled.sidebar);
        expect(scrolled.labelRight).toBeLessThanOrEqual(size.width);
        // Scrolled to the end, main's side padding remains to the right of the board.
        expect(Math.abs(size.width - scrolled.last - edges.padding)).toBeLessThanOrEqual(2);
        // A long jump paints its far end a moment later.
        if (evidence) await page.waitForTimeout(500);
        if (evidence) await page.screenshot({ path: `${evidence}/${mode}-list-${size.width}x${size.height}-${theme}-scrolled.png` });
        // A jump to the first repository column brings it back beside the sidebar, not under it.
        await page.locator(".swimlane-table-project").first().evaluate(el => el.scrollIntoView({ block: "nearest", inline: "nearest" }));
        const first = await page.locator(".swimlane-table-project").first().evaluate(el => el.getBoundingClientRect().left);
        expect(first).toBeGreaterThanOrEqual(scrolled.sidebar);
        await page.evaluate(() => scrollTo(0, 0));
      }
    }
    if (!hosted) return;
    // #536: in full screen the toolbar stays too, and the edge handle stays usable above the open sidebar's backdrop.
    await page.getByRole("button", { name: "Helskärm", exact: true }).click();
    const toolbar = page.locator(".board-toolbar"), left = async () => Math.round((await toolbar.boundingBox())!.x);
    const start = await left();
    expect(start).toBeLessThan(60);
    await page.evaluate(() => scrollTo(document.documentElement.scrollWidth, 0));
    expect((await overflow()).scrollX).toBeGreaterThan(50);
    expect(await left()).toBe(start);
    await expect(page.getByRole("button", { name: "Stäng helskärm", exact: true })).toBeInViewport();
    await page.getByRole("button", { name: "Öppna vänstermeny", exact: true }).click();
    await expect(page.locator("aside.sidebar")).toBeVisible();
    if (evidence) await page.screenshot({ path: `${evidence}/${mode}-fullscreen-menu.png` });
    await page.getByRole("button", { name: "Dölj vänstermeny", exact: true }).click();
    await expect(page.locator("aside.sidebar")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("header.topbar")).toBeVisible();
    // A phone-width pane keeps the handle in the toolbar row, and leaving List hands the page its ordinary width back.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Helskärm", exact: true }).click();
    await expect(toolbar.locator(".board-fullscreen-handle")).toBeVisible();
    await page.evaluate(() => scrollTo(document.documentElement.scrollWidth, 0));
    expect((await overflow()).scrollX).toBeGreaterThan(100);
    if (evidence) await page.screenshot({ path: `${evidence}/${mode}-fullscreen-390.png` });
    await page.getByRole("button", { name: "Stäng helskärm", exact: true }).click();
    await page.evaluate(() => scrollTo(document.documentElement.scrollWidth, 0));
    if (evidence) await page.screenshot({ path: `${evidence}/${mode}-list-390-scrolled.png` });
    await viewMode.getByRole("button", { name: "Kort", exact: true }).click();
    await expect.poll(async () => (await overflow()).document).toBeLessThanOrEqual(0);
  });
}
