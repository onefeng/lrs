<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import { usePlayerStore } from "../stores/player";

const roomId = ref("");
const loading = ref(false);
const localError = ref("");
const router = useRouter();
const player = usePlayerStore();

onMounted(async () => {
  if (await player.restore()) await router.replace("/play");
});

async function join(): Promise<void> {
  if (!/^[1-9][0-9]$/.test(roomId.value)) {
    localError.value = "请输入 10～99 的两位数房间号";
    return;
  }
  loading.value = true;
  localError.value = "";
  try {
    await player.join(roomId.value);
    await router.push("/play");
  } catch (error) {
    localError.value = error instanceof Error ? error.message : "加入失败";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="page-shell">
    <section class="card">
      <p class="eyebrow">玩家端</p>
      <h1>加入房间</h1>
      <label class="field">
        <span>两位数房间号</span>
        <input v-model="roomId" inputmode="numeric" maxlength="2" placeholder="例如 42" />
      </label>
      <p v-if="localError || player.error" class="error-banner">{{ localError || player.error }}</p>
      <button class="primary-button" type="button" :disabled="loading" @click="join">
        {{ loading ? "正在加入…" : "加入房间" }}
      </button>
      <RouterLink class="text-link" to="/">返回</RouterLink>
    </section>
  </main>
</template>
