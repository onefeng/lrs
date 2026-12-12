<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import type { Role } from "@lrs/protocol";

import { roleColors, roleLabels } from "../lib/game";

defineProps<{ role: Role }>();
const revealed = ref(false);

function hide(): void {
  revealed.value = false;
}

function handleVisibility(): void {
  if (document.visibilityState !== "visible") hide();
}

onMounted(() => {
  document.addEventListener("visibilitychange", handleVisibility);
  window.addEventListener("blur", hide);
});
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", handleVisibility);
  window.removeEventListener("blur", hide);
});
</script>

<template>
  <section
    class="identity-card"
    :class="{ revealed }"
    :style="revealed ? roleColors[role] : undefined"
  >
    <template v-if="revealed">
      <span class="identity-label">你的身份</span>
      <strong>{{ roleLabels[role] }}</strong>
      <button class="ghost-button" type="button" @click="hide">隐藏身份</button>
    </template>
    <template v-else>
      <span class="identity-seal">?</span>
      <button class="secondary-button" type="button" @click="revealed = true">点击查看身份</button>
    </template>
  </section>
</template>
