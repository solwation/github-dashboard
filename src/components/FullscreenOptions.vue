<script setup lang="ts">
import { onBeforeUnmount, ref, useId, watch } from "vue";
import { Menu } from "@lucide/vue";
import { useLanguage } from "../lib/i18n";

/**
 * A toolbar's view choices (#549, #550). In full screen on phones they open from one button, so the toolbar keeps a
 * single row; everywhere else the wrapper has no box and the choices stay in the toolbar. style.css decides which.
 */
const props = defineProps<{ on: boolean; /** Data is being fetched; shown on the button, since the status is in the menu. */ busy?: boolean }>();
const { t } = useLanguage();
const id = "board-options-" + useId();
const open = ref(false);
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
function close(refocus: boolean) {
  open.value = false;
  if (refocus) trigger.value?.focus({ preventScroll: true });
}
const inside = (target: EventTarget | null) => target instanceof Node && (panel.value?.contains(target) || trigger.value?.contains(target));
function outside(event: Event) { if (!inside(event.target)) close(false); }
// Captured before the page's own Escape, which leaves full screen.
function escape(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.preventDefault(); event.stopPropagation();
  close(true);
}
function focusLeft(event: FocusEvent) { if (open.value && event.relatedTarget && !inside(event.relatedTarget)) close(false); }
/** The choice itself has already been made by the button that was pressed. */
function chosen(event: MouseEvent) { if (open.value && event.target instanceof Element && event.target.closest("button")) close(true); }
function resized() { if (!trigger.value?.offsetParent) close(false); }
function listen(on: boolean) {
  const change = on ? "addEventListener" : "removeEventListener";
  document[change]("pointerdown", outside, true);
  document[change]("keydown", escape as EventListener, true);
  window[change]("resize", resized);
}
watch(open, listen);
watch(() => props.on, () => close(false));
onBeforeUnmount(() => listen(false));
</script>

<template>
  <button v-if="on" ref="trigger" type="button" class="board-options-trigger" :aria-label="t('Visningsval')" :title="t('Visningsval')" :aria-expanded="open" :aria-controls="id"
    @click="open = !open" @focusout="focusLeft">
    <Menu :size="16" aria-hidden="true" /><span v-if="busy" class="lane-sync-spinner" aria-hidden="true" />
  </button>
  <div :id="id" ref="panel" class="board-options" :class="{ 'is-open': open }" @click="chosen" @focusout="focusLeft"><slot /></div>
</template>
