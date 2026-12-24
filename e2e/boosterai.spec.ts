import { expect, test } from "@playwright/test";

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
    await popup.keyboard.press("Escape");
    if (windows) {
      expect(await popup.evaluate(() => (window as any).hostMessages)).toEqual(["issueflow:ready:1", "issueflow:close:1"]);
      await popup.getByRole("button", { name: "Stäng", exact: true }).click();
      expect((await popup.evaluate(() => (window as any).hostMessages)).at(-1)).toBe("issueflow:close:1");
    } else {
      // Without a popup window to close, the page goes back to the board.
      await expect(popup.locator(".sidebar")).toBeVisible();
    }
  });
}
