import { describe, expect, it, vi } from "vitest";
import { boosterHost, boosterPopupHost, closeHostPopup, commentsPopupRoute, issuePopupRoute, openHostPopup, parsePopupRoute, POPUP_SIZE } from "../src/lib/boosterai";

function hostWindow(post = vi.fn()) {
  const channel = Object.assign(new EventTarget(), { postMessage: post });
  const win = { BoosterAI: { version: 1, popups: 1 }, chrome: { webview: channel } } as any;
  win.top = win;
  return { win, channel, post };
}

describe("BoosterAI popup protocol (#531)", () => {
  it("builds and parses only canonical issue popup routes", () => {
    expect(issuePopupRoute("solwation/github-dashboard", 531)).toBe("#popup/issue/solwation/github-dashboard/531");
    expect(parsePopupRoute("#popup/issue/solwation/github-dashboard/531")).toEqual({ view: "issue", repository: "solwation/github-dashboard", number: 531 });
    expect(commentsPopupRoute("solwation/github-dashboard", 532)).toBe("#popup/comments/solwation/github-dashboard/532");
    expect(parsePopupRoute("#popup/comments/solwation/github-dashboard/532")).toEqual({ view: "comments", repository: "solwation/github-dashboard", number: 532 });
    expect(commentsPopupRoute("a/..", 1)).toBeNull();
    for (const [repository, number] of [["solwation", 1], ["a/b/c", 1], ["a/..", 1], ["a/b c", 1], ["a/b", 0], ["a/b", 1.5], ["a/b", Number.MAX_SAFE_INTEGER + 1]] as const)
      expect(issuePopupRoute(repository, number)).toBeNull();
    for (const hash of ["", "#overview", "#popup/issue/a/b", "#popup/issue/a/b/0", "#popup/issue/a/b/01", "#popup/issue/a/b/1/extra",
      "#popup/issue/a%2Fb/c/1", "#popup/issue/a/../1", "#popup/other/a/b/1", "#popup/issue/a/b/1?x"])
      expect(parsePopupRoute(hash)).toBeNull();
  });

  it("posts one versioned request with route, title and size, and reports when it could not", () => {
    const { win, post } = hostWindow();
    const channel = boosterHost(win);
    expect(openHostPopup(channel, "#popup/issue/a/b/7", "Title".repeat(60))).toBe(true);
    expect(post).toHaveBeenCalledWith({ type: "issueflow:popup:1", route: "#popup/issue/a/b/7", title: "Title".repeat(40), ...POPUP_SIZE });
    expect(openHostPopup(channel, null, "No route")).toBe(false);
    expect(openHostPopup(null, "#popup/issue/a/b/7", "No host")).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    const failing = boosterHost(hostWindow(vi.fn(() => { throw new Error("closed"); })).win);
    expect(openHostPopup(failing, "#popup/issue/a/b/7", "Failing host")).toBe(false);
  });

  it("asks only a host to close the popup window", () => {
    const { win, post } = hostWindow();
    expect(closeHostPopup(boosterHost(win))).toBe(true);
    expect(post).toHaveBeenCalledWith("issueflow:close:1");
    expect(closeHostPopup(null)).toBe(false);
  });

  it("delegates popups only to a host that says it opens them", () => {
    const { win } = hostWindow();
    expect(boosterPopupHost(win)).not.toBeNull();
    win.BoosterAI = { version: 1 };
    expect(boosterHost(win)).not.toBeNull();
    expect(boosterPopupHost(win)).toBeNull();
    win.BoosterAI = { version: 1, popups: 2 };
    expect(boosterPopupHost(win)).toBeNull();
  });

  it("finds no host in a frame or with another protocol version", () => {
    const frame = hostWindow().win;
    frame.top = {};
    expect(boosterHost(frame)).toBeNull();
    expect(boosterPopupHost(frame)).toBeNull();
    const other = hostWindow().win;
    other.BoosterAI.version = 2;
    expect(boosterHost(other)).toBeNull();
  });
});
