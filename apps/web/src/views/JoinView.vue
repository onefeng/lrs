<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";
import type { RoomAvailability } from "@lrs/protocol";
import CountdownTimer from "../components/CountdownTimer.vue";
import { apiRequest, ApiClientError, errorMessage } from "../lib/api";
import { usePlayerStore } from "../stores/player";

const roomId = ref("");
const loading = ref(true);
const localError = ref("");
const full = ref<RoomAvailability | null>(null);
const waiting = ref(false);
const router = useRouter();
const player = usePlayerStore();
let timer: number | undefined;
let generation = 0;
function reset() {
  generation++;
  window.clearTimeout(timer);
  full.value = null;
  waiting.value = false;
  localError.value = "";
}
onBeforeUnmount(reset);
onMounted(async () => {
  if (await player.restore()) await router.replace("/play");
  loading.value = false;
});

async function join(instanceId?: string) {
  if (!/^[1-9][0-9]$/.test(roomId.value)) {
    localError.value = "请输入 10～99 的两位数房间号";
    return;
  }
  loading.value = true;
  localError.value = "";
  try {
    await player.join(roomId.value, instanceId);
    await router.replace("/play");
  } catch (error) {
    if (error instanceof ApiClientError && error.error.code === "ROOM_FULL") await refresh();
    else {
      reset();
      localError.value = errorMessage(error);
    }
  } finally {
    loading.value = false;
  }
}

async function refresh() {
  const id = generation;
  try {
    const room = await apiRequest<RoomAvailability>(
      "/api/v1/rooms/" + roomId.value + "/availability",
    );
    if (id !== generation) return;
    if (room.status === "closed" || (full.value && full.value.instanceId !== room.instanceId)) {
      reset();
      localError.value = "房间已关闭或重建，请重新加入";
      return;
    }
    if (room.status === "playing") {
      reset();
      localError.value = "游戏已开始，请等待本局结束";
      return;
    }
    full.value = room;
    if (room.occupied < room.capacity) {
      if (waiting.value) {
        waiting.value = false;
        await join(room.instanceId);
      } else reset();
      return;
    }
    if (room.nextReleaseAt === null) {
      waiting.value = false;
      return;
    }
    if (waiting.value) timer = window.setTimeout(refresh, 1000);
  } catch (error) {
    if (id === generation) {
      reset();
      localError.value = errorMessage(error);
    }
  }
}
</script>

<template>
  <main class="page-shell">
    <section class="card">
      <p class="eyebrow">玩家端</p>
      <h1>加入房间</h1>
      <label class="field"
        ><span>两位数房间号</span>
        <input
          v-model="roomId"
          :disabled="loading || waiting"
          inputmode="numeric"
          maxlength="2"
          placeholder="例如 42"
          @input="reset"
        />
      </label>
      <p v-if="localError || player.error" class="error-banner">{{ localError || player.error }}</p>
      <div v-if="full" aria-live="polite">
        <p>房间已满 · 当前在线 {{ full.online }} / {{ full.capacity }}</p>
        <template v-if="full.nextReleaseAt">
          <p>{{ full.occupied - full.online }} 人暂时离线，预计释放座位还需</p>
          <CountdownTimer :deadline-at="full.nextReleaseAt" :server-now="full.serverNow" />
          <p class="muted">
            {{
              waiting ? "正在等待空位，座位释放后会自动尝试加入。" : "原玩家及时返回时会保留座位。"
            }}
          </p>
        </template>
        <p v-else class="muted">所有玩家均在线，暂无可用座位。</p>
      </div>
      <button v-if="waiting" class="secondary-button" @click="reset">取消等待</button>
      <button
        v-else-if="full?.nextReleaseAt"
        class="primary-button"
        :disabled="loading"
        @click="
          waiting = true;
          refresh();
        "
      >
        自动等待加入
      </button>
      <button v-else class="primary-button" :disabled="loading" @click="join()">
        {{ loading ? "正在连接…" : full ? "重新尝试" : "加入房间" }}
      </button>
      <RouterLink class="text-link" to="/">返回</RouterLink>
    </section>
  </main>
</template>
