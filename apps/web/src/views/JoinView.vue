<script setup lang="ts">
import { ref } from "vue";

const roomId = ref("");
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
      <button class="primary-button" type="button" disabled>加入功能开发中</button>
      <RouterLink class="text-link" to="/">返回</RouterLink>
    </section>
  </main>
</template>
