<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { X } from "@lucide/vue";
import { useLanguage } from "../lib/i18n";
import { boosterPopupHost, openHostPopup } from "../lib/boosterai";

/**
 * Shared modal popup dialog for full issue details in both Cards and List views (#488).
 * Locks page scroll, marks sibling body subtrees inert, traps Tab/Shift+Tab focus, and
 * defers Escape and focus management while any nested native <dialog open> is active.
 * On phones the popup fills the whole screen (#552) and the page behind it is hidden, in place.
 * Inside BoosterAI (#531) a popup with a `route` opens in the host's own window instead and is never drawn here.
 */
const props = defineProps<{
  open: boolean;
  panelId: string;
  title: string;
  /** The standalone page for this popup (`#popup/...`); with it, BoosterAI shows the popup in its own window. */
  route?: string | null;
}>();

const emit = defineEmits<{
  close: [refocus: boolean];
}>();

const { t } = useLanguage();
const dialog = ref<HTMLElement>();
const closeButton = ref<HTMLButtonElement>();
const host = boosterPopupHost();
/** Handed to the host: the parent still sees the open/close cycle, but nothing is drawn or locked here. */
const delegated = ref(false);

let pageLocked = false;
let lockedScrollY = 0;
let inertElements: Array<{ element: HTMLElement; inert: boolean }> = [];

function lockPage() {
  if (pageLocked || typeof document === "undefined") return;
  pageLocked = true;
  lockedScrollY = window.scrollY;
  // The page keeps its height and scroll position (style.css only stops it from scrolling). Collapsing it or resetting
  // the scroll here leaves iOS showing the old position, with the popup above what is in view (#552).
  document.documentElement.classList.add("issue-popup-open");
  inertElements = Array.from(document.body.children)
    .filter((element): element is HTMLElement => element instanceof HTMLElement && !element.matches(".row-popup-backdrop, .safe-area-top"))
    .map(element => ({ element, inert: element.inert }));
  inertElements.forEach(({ element }) => { element.inert = true; });
}

function unlockPage() {
  if (!pageLocked || typeof document === "undefined") return;
  pageLocked = false;
  document.documentElement.classList.remove("issue-popup-open");
  inertElements.forEach(({ element, inert }) => { element.inert = inert; });
  inertElements = [];
  if (window.scrollY !== lockedScrollY) window.scrollTo(window.scrollX, lockedScrollY);
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return;
  // Never steal focus or intercept Escape when a nested native <dialog open> (comments, image viewer) is active.
  if (document.querySelector("dialog[open]")) return;
  if (event.key === "Tab") {
    const popup = dialog.value ?? document.getElementById(props.panelId);
    const controls = popup
      ? Array.from(popup.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        )).filter(el => el.offsetParent !== null)
      : [];
    if (!controls.length) {
      event.preventDefault();
      closeButton.value?.focus();
      return;
    }
    if (event.shiftKey && (document.activeElement === controls[0] || !popup?.contains(document.activeElement))) {
      event.preventDefault();
      controls.at(-1)?.focus();
    } else if (!event.shiftKey && (document.activeElement === controls.at(-1) || !popup?.contains(document.activeElement))) {
      event.preventDefault();
      controls[0]?.focus();
    }
  }
  if (event.key === "Escape" && !event.defaultPrevented) {
    event.preventDefault();
    emit("close", true);
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen && openHostPopup(host, props.route ?? null, props.title)) {
      delegated.value = true;
      emit("close", false);
    } else if (isOpen) {
      window.addEventListener("keydown", onKeydown);
      void nextTick(() => {
        if (!props.open) return;
        lockPage();
        closeButton.value?.focus({ preventScroll: true });
      });
    } else {
      delegated.value = false;
      window.removeEventListener("keydown", onKeydown);
      unlockPage();
    }
  },
  { flush: "sync", immediate: true },
);

// Close only when both press and release land on the backdrop, so a text selection
// dragged from the panel out over the backdrop does not dismiss the popup.
let pressedOnBackdrop = false;
function onBackdropPointerdown(event: PointerEvent) {
  pressedOnBackdrop = event.target === event.currentTarget;
}
function onBackdropClick(event: MouseEvent) {
  const closeIt = pressedOnBackdrop && event.target === event.currentTarget;
  pressedOnBackdrop = false;
  if (closeIt) emit("close", true);
}

onBeforeUnmount(() => {
  unlockPage();
  window.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open && !delegated" class="modal-backdrop row-popup-backdrop" @pointerdown="onBackdropPointerdown" @click="onBackdropClick">
      <div ref="dialog" :id="panelId" class="row-popup" role="dialog" aria-modal="true" :aria-label="title">
        <button
          ref="closeButton"
          type="button"
          class="row-popup-close"
          :aria-label="t('Stäng')"
          :title="t('Stäng')"
          @click="emit('close', true)"
        >
          <X :size="20" aria-hidden="true" />
        </button>
        <slot />
      </div>
    </div>
  </Teleport>
</template>
