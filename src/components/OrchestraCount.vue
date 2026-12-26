<script setup lang="ts">
import { computed } from "vue";
import { Music } from "@lucide/vue";
import { progressOrchestras } from "../lib/orchestras";
import { useLanguage } from "../lib/i18n";
import type { Lane, Rules } from "../lib/model";
/** How many orchestras have work in progress in a project (#541); nothing when there are none. */
const props = defineProps<{ lane: Lane; rules?: Rules; compact?: boolean }>();
const { t } = useLanguage();
const names = computed(() => props.lane.loading ? [] : progressOrchestras(props.lane.issues, props.rules));
const label = computed(() => t(names.value.length === 1 ? "{count} orkester" : "{count} orkestrar", { count: names.value.length }));
</script>
<template>
  <span v-if="names.length" class="private-badge orchestra-count" :class="{ compact }" :title="t('Orkestrar med pågående issues: {names}', { names: names.join(', ') })">
    <Music :size="12" aria-hidden="true" /><span class="orchestra-count-text">{{ label }}</span><span class="orchestra-count-number" aria-hidden="true">{{ names.length }}</span>
  </span>
</template>
<style scoped>
.orchestra-count { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--text); white-space: nowrap; font-variant-numeric: tabular-nums; }
.orchestra-count svg { flex: 0 0 var(--icon-xs); }
.orchestra-count-number { display: none; }
/* Narrow headings keep the icon and number; the words stay for screen readers. */
.compact .orchestra-count-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.compact .orchestra-count-number { display: inline; }
@media (max-width: 950px) {
  .orchestra-count-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .orchestra-count-number { display: inline; }
}
</style>
