<script setup lang="ts">
import { PanelLeftClose, PanelLeftOpen } from "@lucide/vue";
import { useLanguage } from "../lib/i18n";

/** Opens the hidden left menu in full screen (#468): on the page's edge, or in the toolbar row on phones. Styled in style.css. */
defineProps<{ open: boolean }>();
const emit = defineEmits<{ toggle: [] }>();
const { t } = useLanguage();
</script>

<template>
  <button type="button" class="board-fullscreen-handle" :aria-label="open ? t('Dölj vänstermeny') : t('Öppna vänstermeny')" :title="open ? t('Dölj vänstermeny') : t('Öppna vänstermeny')"
    aria-controls="app-sidebar" :aria-expanded="open" @click="emit('toggle')">
    <PanelLeftClose v-if="open" :size="16" aria-hidden="true" /><PanelLeftOpen v-else :size="16" aria-hidden="true" />
  </button>
</template>
