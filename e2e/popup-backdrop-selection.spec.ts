import { expect, test } from "@playwright/test";

const repo = { id: 1, name: "alpha", full_name: "sample/alpha", description: "Fictional backdrop fixture", private: true, html_url: "https://github.com/sample/alpha", owner: { login: "sample" } };
const stamp = new Date(Date.now() - 86_400_000).toISOString();

test("a drag from the issue popup panel to the backdrop keeps it open; a backdrop click closes it, in Cards and List", async ({ page, context }) => {
  await context.route("https://github.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>GitHub stub</title>" }));
  await page.route("https://api.github.com/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/user") return route.fulfill({ json: { login: "backdrop-fixture", avatar_url: "" } });
    if (url.pathname === "/user/repos") return route.fulfill({ json: [repo] });
    if (url.pathname === "/graphql") return route.fulfill({ json: { data: { repository: { issue: { parent: null, subIssuesSummary: { total: 0, completed: 0 } } } } } });
    if (url.pathname.endsWith("/issues")) {
      const issue = { id: 1, number: 1, title: "alpha task 1", body: "Selectable description text for the drag.", comments: 0, state: "open", created_at: stamp, updated_at: stamp, closed_at: null, html_url: `${repo.html_url}/issues/1`, assignees: [], labels: [] };
      return route.fulfill({ json: url.searchParams.get("state") === "closed" ? [] : [issue] });
    }
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/"); await page.getByRole("button", { name: "Anslut GitHub", exact: true }).click();
  await page.getByLabel("GitHub personal access token").fill("fictional-backdrop-token");
  await page.getByRole("button", { name: "Anslut konto", exact: true }).click();
  await page.getByRole("dialog").getByRole("checkbox", { name: repo.full_name }).check();
  await page.getByRole("button", { name: "Visa översikt", exact: true }).click();
  const viewMode = page.getByRole("group", { name: "Visningsläge för boarden", exact: true });
  for (const mode of ["Kort", "Lista"] as const) {
    await viewMode.getByRole("button", { name: mode, exact: true }).click();
    const opener = (mode === "Kort" ? page.locator("button.card-open") : page.locator('button.row-title[aria-haspopup="dialog"]')).first();
    await expect(opener).not.toHaveAttribute("aria-controls", /.*/);
    if (mode === "Kort") await page.locator(".issue-card .issue-title").first().click();
    else await page.getByRole("button", { name: "alpha task 1", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: /alpha task 1/ });
    await expect(dialog).toBeVisible();
    await expect(opener).toHaveAttribute("aria-controls", /.+/);
    const panel = (await dialog.boundingBox())!;
    // Press inside the panel, release over the backdrop: a text selection drag.
    await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2);
    await page.mouse.down();
    await page.mouse.move(4, 4, { steps: 5 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    // Press and release on the backdrop closes.
    await page.locator(".row-popup-backdrop").click({ position: { x: 4, y: 4 } });
    await expect(dialog).toHaveCount(0);
    await expect(opener).not.toHaveAttribute("aria-controls", /.*/);
  }
});
