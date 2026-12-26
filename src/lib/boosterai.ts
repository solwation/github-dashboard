/** A UI hint, never a permission grant. Only the top-level WebView2 document can sign in. */
interface HostWindow extends Window {
  BoosterAI?: { version?: number; popups?: number; orchestras?: number };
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

/** A host that knows its running orchestras (`orchestras: 1`, #543); others are never asked. */
export function boosterOrchestraHost(win: HostWindow = window) {
  return win.BoosterAI?.orchestras === 1 ? boosterHost(win) : null;
}

/** What a running orchestra does according to the host, which sees the session itself. */
export const hostOrchestraStates = ["working", "waiting", "blocked", "idle"] as const;
export type HostOrchestraState = (typeof hostOrchestraStates)[number];
export interface HostOrchestra {
  /** The name after `orkester:` in the owner label. */
  id: string;
  state: HostOrchestraState;
  /** The host can bring this orchestra's tab forward. */
  canOpen: boolean;
}

/** GitHub labels hold 50 characters, so a longer name cannot match one. */
const ORCHESTRA_ID = /^[^\p{Cc}]{1,50}$/u;
const MAX_HOST_ORCHESTRAS = 200;

/** The complete list in a `boosterai:orchestras:1` message, or null when it is another or an invalid message. */
export function parseHostOrchestras(data: unknown): HostOrchestra[] | null {
  const message = data as { type?: unknown; orchestras?: unknown } | null;
  if (typeof message !== "object" || message?.type !== "boosterai:orchestras:1" || !Array.isArray(message.orchestras) ||
      message.orchestras.length > MAX_HOST_ORCHESTRAS) return null;
  const result: HostOrchestra[] = [];
  for (const item of message.orchestras) {
    if (typeof item !== "object" || item === null || typeof item.id !== "string" || !ORCHESTRA_ID.test(item.id) ||
        !hostOrchestraStates.includes(item.state)) return null;
    result.push({ id: item.id, state: item.state, canOpen: item.canOpen === true });
  }
  return result;
}

/**
 * Asks the host for its orchestras (`issueflow:orchestras:1`) and follows every new list it sends until
 * the returned function is called. Nothing received is stored.
 */
export function watchHostOrchestras(channel: HostChannel | null, onChange: (orchestras: HostOrchestra[]) => void): () => void {
  if (!channel) return () => {};
  const receive = (event: Event) => {
    const orchestras = parseHostOrchestras((event as MessageEvent).data);
    if (orchestras) onChange(orchestras);
  };
  channel.addEventListener("message", receive);
  try { channel.postMessage("issueflow:orchestras:1"); } catch { /* The host may still send a list. */ }
  return () => channel.removeEventListener("message", receive);
}

/** Asks the host to show the tab where an orchestra runs (`issueflow:orchestra:1`). */
export function openHostOrchestra(channel: HostChannel | null, id: string): boolean {
  if (!channel) return false;
  try { channel.postMessage({ type: "issueflow:orchestra:1", id }); return true; }
  catch { return false; }
}
