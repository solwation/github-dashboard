<script setup lang="ts">
import { computed } from "vue";
import { Music } from "@lucide/vue";
import { useLanguage } from "../lib/i18n";
/** The orchestra that owns an issue (#540): a field of its own instead of its `orkester: <name>` label. */
const props = defineProps<{ names: string[]; /** Popups have room for the field's name. */ caption?: boolean }>();
const { t } = useLanguage();
const text = computed(() => props.names.join(", "));
</script>
<template>
  <span class="issue-orchestra" :class="{ captioned: caption }" :title="t('Orkester: {name}', { name: text })">
    <Music :size="12" aria-hidden="true" /><span :class="{ 'sr-only': !caption }">{{ t("Orkester") }}: </span><span class="issue-orchestra-name">{{ text }}</span>
  </span>
</template>
<style scoped>
.issue-orchestra { display: inline-flex; align-items: center; gap: var(--space-1); min-width: 0; max-width: 100%; color: var(--text); font-size: 10px; font-weight: 600; line-height: 1.4; }
.issue-orchestra svg { flex: 0 0 var(--icon-xs); color: var(--muted); }
.issue-orchestra-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.issue-orchestra.captioned { display: flex; margin-top: var(--space-2); font-size: 11px; }
.captioned .issue-orchestra-name { white-space: normal; overflow-wrap: anywhere; }
</style>
