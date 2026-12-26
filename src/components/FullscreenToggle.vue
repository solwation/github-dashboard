<script setup lang="ts">
import { Maximize2, X } from "@lucide/vue";
import { useLanguage } from "../lib/i18n";

/** Enters full screen, or leaves it as an X (#468); shared by Overview and Orchestras (#548). Styled in style.css. */
defineProps<{ on: boolean }>();
const emit = defineEmits<{ toggle: [] }>();
const { t } = useLanguage();
</script>

<template>
  <button type="button" class="board-fullscreen-toggle" :aria-label="on ? t('Stäng helskärm') : t('Helskärm')" :title="on ? t('Stäng helskärm') : t('Helskärm')" @click="emit('toggle')">
    <X v-if="on" :size="16" aria-hidden="true" /><Maximize2 v-else :size="16" aria-hidden="true" />
  </button>
</template>
