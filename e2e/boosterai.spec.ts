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
