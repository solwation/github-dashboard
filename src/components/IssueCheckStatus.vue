<script setup lang="ts">
import { computed } from "vue";
import { CloudOff, RefreshCw } from "@lucide/vue";
import type { IssueCheck } from "../lib/lane-freshness";
import { useLanguage } from "../lib/i18n";

/** Stands in for the running timer until the issue is checked against GitHub (#553). */
const props = defineProps<{ state: IssueCheck }>();
const { t } = useLanguage();
const title = computed(() => props.state === "checking"
  ? t("Kontrollerar om arbetet fortfarande pågår. Tidsgränsen bedöms när GitHub har svarat.")
  : t("Kunde inte kontrolleras mot GitHub ännu, så tidsgränsen bedöms inte. Nytt försök görs automatiskt."));
</script>

<template>
  <span class="check-status" :title="title"
    ><component :is="state === 'checking' ? RefreshCw : CloudOff" :size="12" aria-hidden="true" /><span class="check-status-text">{{ state === "checking" ? t("Kontrolleras") : t("Ej kontrollerad") }}</span></span
  >
</template>
