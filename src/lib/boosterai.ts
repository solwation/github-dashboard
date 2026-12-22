/** A UI hint, never a permission grant. Only the top-level WebView2 document can sign in. */
interface HostWindow extends Window {
  BoosterAI?: { version?: number };
  chrome?: { webview?: EventTarget & { postMessage(message: string): void } };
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
