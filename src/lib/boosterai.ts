/** A UI hint, never a permission grant. Only the top-level WebView2 document can sign in. */
interface HostWindow extends Window {
  BoosterAI?: { version?: number; popups?: number };
  chrome?: { webview?: EventTarget & { postMessage(message: unknown): void } };
}

export function boosterHost(win: HostWindow = window) {
  const channel = win.chrome?.webview;
  if (win !== win.top || win.BoosterAI?.version !== 1 || typeof channel?.postMessage !== "function" ||
      typeof channel.addEventListener !== "function" || typeof channel.removeEventListener !== "function") return null;
  return channel;
}

/** Never listen for window messages or read a credential from the URL. */
export function requestBoosterToken(channel: NonNullable<ReturnType<typeof boosterHost>>): Promise<string | null> {
  return new Promise(resolve => {
    const finish = (token: string | null) => {
      clearTimeout(timer);
      channel.removeEventListener("message", receive);
      resolve(token);
    };
    const receive = (event: Event) => {
      const data = (event as MessageEvent).data;
      if (data?.type === "boosterai:session:1" && typeof data.token === "string" &&
          /^[A-Za-z0-9_]{1,1024}$/.test(data.token)) finish(data.token);
    };
    const timer = setTimeout(() => finish(null), 8000);
    channel.addEventListener("message", receive);
    try { channel.postMessage("issueflow:ready:1"); }
    catch { finish(null); }
  });
}

type HostChannel = NonNullable<ReturnType<typeof boosterHost>>;

/** A host that also opens popups in its own windows (`popups: 1`, #531); older BoosterAI versions keep them in the page. */
export function boosterPopupHost(win: HostWindow = window) {
  return win.BoosterAI?.popups === 1 ? boosterHost(win) : null;
}

/** The size the in-page issue popup asks for, in CSS pixels; the host scales it by its zoom and clamps it to the screen. */
export const POPUP_SIZE = { width: 720, height: 820 } as const;

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/** What a popup page shows: one issue's details (#531) or its comments (#532). */
export type PopupView = "issue" | "comments";

function popupRoute(view: PopupView, repository: string, number: number): string | null {
  const [owner, repo, ...rest] = repository.split("/");
  if (rest.length || !owner || !repo || !NAME.test(owner) || !NAME.test(repo) || repo === "." || repo === ".." ||
      !Number.isSafeInteger(number) || number < 1) return null;
  return `#popup/${view}/${owner}/${repo}/${number}`;
}

/** `#popup/issue/<owner>/<repo>/<number>`: the standalone page for one issue's details (#531). */
export const issuePopupRoute = (repository: string, number: number) => popupRoute("issue", repository, number);

/** `#popup/comments/<owner>/<repo>/<number>`: the standalone page for one issue's comments (#532). */
export const commentsPopupRoute = (repository: string, number: number) => popupRoute("comments", repository, number);

export function parsePopupRoute(hash: string): { view: PopupView; repository: string; number: number } | null {
  const match = /^#popup\/(issue|comments)\/([^/]+)\/([^/]+)\/([1-9]\d{0,9})$/.exec(hash);
  if (!match) return null;
  const view = match[1] as PopupView, repository = `${match[2]}/${match[3]}`, number = Number(match[4]);
  return popupRoute(view, repository, number) === hash ? { view, repository, number } : null;
}

/**
 * Asks the host to show `route` in its own window (`issueflow:popup:1`). True when the request was posted, so the page
 * must not draw the popup itself; false (nothing posted) leaves the in-page popup as in a browser.
 */
export function openHostPopup(channel: HostChannel | null, route: string | null, title: string): boolean {
  if (!channel || !route) return false;
  try {
    channel.postMessage({ type: "issueflow:popup:1", route, title: title.slice(0, 200), ...POPUP_SIZE });
    return true;
  } catch { return false; }
}

/** Asks the host to close the popup window that shows this page (`issueflow:close:1`). */
export function closeHostPopup(channel: HostChannel | null): boolean {
  if (!channel) return false;
  try { channel.postMessage("issueflow:close:1"); return true; }
  catch { return false; }
}
