import { createApp } from "vue";
import App from "./App.vue";
import PopupApp from "./PopupApp.vue";
import { parsePopupRoute } from "./lib/boosterai";
import "./style.css";
// A popup route (#531, #532) is a document of its own: only that popup, without the board.
const popup = parsePopupRoute(window.location.hash);
(popup ? createApp(PopupApp, popup) : createApp(App)).mount("#app");

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register(new URL("sw.js", document.baseURI), { updateViaCache: "none" })
      .catch(() => {
        /* Dashboard remains usable if offline installation is unavailable. */
      });
  });
}
