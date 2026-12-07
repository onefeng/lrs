<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import { useJudgeStore } from "../stores/judge";

const username = ref("admin");
const password = ref("");
const loading = ref(false);
const judge = useJudgeStore();
const router = useRouter();

onMounted(async () => {
  if (await judge.restore()) await router.replace("/judge/room");
});

async function login(): Promise<void> {
  loading.value = true;
  try {
    await judge.login(username.value, password.value);
    await router.push("/judge/room");
  } catch {
    // Store exposes the stable server message.
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="page-shell">
    <section class="card">
      <p class="eyebrow">法官端</p>
      <h1>管理员登录</h1>
      <label class="field">
        <span>用户名</span>
        <input v-model="username" autocomplete="username" />
      </label>
      <label class="field">
        <span>密码</span>
        <input
          v-model="password"
          autocomplete="current-password"
          type="password"
          @keyup.enter="login"
        />
      </label>
      <p v-if="judge.error" class="error-banner">{{ judge.error }}</p>
      <button class="primary-button" type="button" :disabled="loading || !password" @click="login">
        {{ loading ? "登录中…" : "登录" }}
      </button>
      <RouterLink class="text-link" to="/">返回</RouterLink>
    </section>
  </main>
</template>
