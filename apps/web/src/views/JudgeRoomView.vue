<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";

import type { GameConfig, GameModeId, Role, RoomId, SeatNumber } from "@lrs/protocol";
import { GAME_MODE_DEFINITIONS } from "@lrs/protocol/game-catalog";

import HostingSettings from "../components/HostingSettings.vue";
import CountdownTimer from "../components/CountdownTimer.vue";
import { campLabels, phaseLabel, roleLabels } from "../lib/game";
import { useJudgeStore } from "../stores/judge";

const judge = useJudgeStore();
const router = useRouter();
watch(
  () => judge.authenticated,
  (authenticated) => {
    if (!authenticated) void router.replace("/judge/login");
  },
);
const roomId = ref("42");
const gameModeId = ref<GameModeId>("standard_5");
const gameModeIds = Object.keys(GAME_MODE_DEFINITIONS) as GameModeId[];
const config = reactive({
  hosting: "auto" as GameConfig["hosting"],
  audioSeats: [1, 2] as SeatNumber[],
  lastWordsMode: "standard" as GameConfig["lastWordsMode"],
  wolvesActionSeconds: 60,
  witchActionSeconds: 60,
  seerActionSeconds: 60,
  foxActionSeconds: 60,
  reviverActionSeconds: 60,
  hunterActionSeconds: 30,
  speechSeconds: 120,
  voteSeconds: 30,
});
const capacity = computed(() => GAME_MODE_DEFINITIONS[gameModeId.value].capacity);
watch(capacity, (limit) => {
  config.audioSeats = config.audioSeats.filter((seat) => seat <= limit);
  if (config.hosting === "auto" && !config.audioSeats.length) config.audioSeats = [1];
});
const localError = ref("");
const pageVisible = ref(document.visibilityState === "visible");
const wakeLockActive = ref(false);
const revealedRoles = reactive(new Map<SeatNumber, Role>());
let wakeLock: { release: () => Promise<void> } | null = null;

const activeConfig = computed<GameConfig>(() => ({ gameModeId: gameModeId.value, ...config }));
const canStart = computed(() => {
  const room = judge.snapshot;
  if (room === null || !judge.roomFull) return false;
  return room.status === "waiting" || (room.status === "round_ended" && judge.allReady);
});

watch(
  () => judge.snapshot,
  (room, previous) => {
    if (
      room === null ||
      (previous?.roomId === room.roomId &&
        JSON.stringify(previous.config) === JSON.stringify(room.config))
    )
      return;

    roomId.value = room.roomId;
    config.hosting = room.config.hosting;
    config.audioSeats = [...room.config.audioSeats];
    gameModeId.value = room.config.gameModeId;
    config.lastWordsMode = room.config.lastWordsMode;
    config.wolvesActionSeconds = room.config.wolvesActionSeconds;
    config.witchActionSeconds = room.config.witchActionSeconds;
    config.seerActionSeconds = room.config.seerActionSeconds;
    config.foxActionSeconds = room.config.foxActionSeconds;
    config.reviverActionSeconds = room.config.reviverActionSeconds;
    config.hunterActionSeconds = room.config.hunterActionSeconds;
    config.speechSeconds = room.config.speechSeconds;
    config.voteSeconds = room.config.voteSeconds;
  },
);

watch(
  () => judge.snapshot?.status,
  (status, previousStatus) => {
    if (status !== "playing" || previousStatus !== "playing") revealedRoles.clear();
  },
);

watch(
  () => judge.audioLeader,
  (active) => {
    if (active) void requestWakeLock();
  },
);

onMounted(async () => {
  document.addEventListener("visibilitychange", handleVisibility);
  if (!(await judge.restore())) await router.replace("/judge/login");
});
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", handleVisibility);
  void wakeLock?.release();
});

function handleVisibility(): void {
  pageVisible.value = document.visibilityState === "visible";
  if (pageVisible.value && judge.audioLeader) void requestWakeLock();
}

async function playAudioTest(): Promise<void> {
  await run(async () => {
    await judge.testAudio();
    await requestWakeLock();
  });
}

async function requestWakeLock(): Promise<void> {
  const wakeLockApi = (
    navigator as Navigator & {
      wakeLock?: {
        request: (type: "screen") => Promise<{
          release: () => Promise<void>;
          addEventListener: (type: "release", listener: () => void) => void;
        }>;
      };
    }
  ).wakeLock;
  if (wakeLockApi === undefined || document.visibilityState !== "visible") {
    wakeLockActive.value = false;
    return;
  }
  try {
    const sentinel = await wakeLockApi.request("screen");
    wakeLock = sentinel;
    wakeLockActive.value = true;
    sentinel.addEventListener("release", () => {
      wakeLockActive.value = false;
    });
  } catch {
    wakeLockActive.value = false;
  }
}

async function createRoom(): Promise<void> {
  if (!/^[1-9][0-9]$/.test(roomId.value)) {
    localError.value = "房间号必须是 10～99";
    return;
  }
  await run(() => judge.createRoom(roomId.value as RoomId, activeConfig.value));
}

async function send(event: string, payload: unknown = {}): Promise<void> {
  await run(() => judge.command(event, payload));
}

async function closeRoom(): Promise<void> {
  if (!window.confirm("确定关闭当前房间吗？所有座位令牌将立即失效。")) return;
  await run(() => judge.closeRoom());
}

async function rebuildRoom(): Promise<void> {
  if (!/^[1-9][0-9]$/.test(roomId.value)) {
    localError.value = "新房间号必须是 10～99";
    return;
  }
  if (!window.confirm("确定重建房间吗？当前玩家将全部离开。")) return;
  await run(() => judge.rebuildRoom(roomId.value as RoomId, activeConfig.value));
}

async function kickPlayer(seat: number): Promise<void> {
  if (!window.confirm(`确定将 ${seat} 号玩家移出房间吗？该玩家需要重新加入。`)) return;
  await run(() => judge.kickPlayer(seat as SeatNumber));
}

async function toggleRole(seat: number): Promise<void> {
  const seatNumber = seat as SeatNumber;
  if (revealedRoles.has(seatNumber)) {
    revealedRoles.delete(seatNumber);
    return;
  }
  await run(async () => {
    const revealed = await judge.revealRole(seatNumber);
    revealedRoles.set(seatNumber, revealed.role);
  });
}

function revealedRole(seat: number): Role | undefined {
  return revealedRoles.get(seat as SeatNumber);
}

function roleIsRevealed(seat: number): boolean {
  return revealedRoles.has(seat as SeatNumber);
}

async function run(operation: () => Promise<void>): Promise<void> {
  localError.value = "";
  try {
    await operation();
  } catch (error) {
    localError.value = error instanceof Error ? error.message : "操作失败";
  }
}

async function logout(): Promise<void> {
  await judge.logout();
  await router.replace("/judge/login");
}
</script>

<template>
  <main class="page-shell wide dashboard-shell">
    <header class="topbar">
      <div>
        <p class="eyebrow">法官端</p>
        <h1>房间控制台</h1>
      </div>
      <div class="topbar-actions">
        <span class="connection-dot" :class="{ online: judge.connected }">
          {{ judge.connected ? "实时连接正常" : "连接中断" }}
        </span>
        <button class="ghost-button" type="button" @click="logout">退出登录</button>
      </div>
    </header>

    <p v-if="localError || judge.error" class="error-banner page-message">
      {{ localError || judge.error }}
    </p>
    <p v-if="judge.audioError || judge.snapshot?.audioError" class="error-banner page-message">
      {{ judge.audioError || `语音错误：${judge.snapshot?.audioError}` }}
    </p>
    <p v-if="!pageVisible" class="error-banner page-message">
      法官页面已进入后台，游戏语音和屏幕常亮可能失效，请立即回到前台。
    </p>

    <section v-if="judge.snapshot === null" class="card room-form-card">
      <p class="eyebrow">创建房间</p>
      <h2>配置本场游戏</h2>
      <div class="form-grid">
        <HostingSettings
          v-model:hosting="config.hosting"
          v-model:seats="config.audioSeats"
          :capacity="capacity"
        />
        <label class="field">
          <span>房间号</span>
          <input v-model="roomId" inputmode="numeric" maxlength="2" />
        </label>
        <label class="field">
          <span>游戏模式</span>
          <select v-model="gameModeId">
            <option v-for="id in gameModeIds" :key="id" :value="id">
              {{ GAME_MODE_DEFINITIONS[id].label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>遗言模式</span>
          <select v-model="config.lastWordsMode">
            <option value="standard">标准模式（首夜及放逐）</option>
            <option value="greedy">贪婪模式（除毒杀外均可）</option>
          </select>
        </label>
        <label class="field compact-field">
          <span>狼人行动（秒）</span>
          <input v-model.number="config.wolvesActionSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>女巫行动（秒）</span>
          <input v-model.number="config.witchActionSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>预言家行动（秒）</span>
          <input v-model.number="config.seerActionSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>狐狸 · 妖言（秒）</span>
          <input v-model.number="config.foxActionSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>复生者行动（秒）</span>
          <input v-model.number="config.reviverActionSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>猎人行动（秒）</span>
          <input v-model.number="config.hunterActionSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>每人发言（秒）</span>
          <input v-model.number="config.speechSeconds" type="number" min="5" max="600" />
        </label>
        <label class="field compact-field">
          <span>投票（秒）</span>
          <input v-model.number="config.voteSeconds" type="number" min="5" max="600" />
        </label>
      </div>
      <button class="primary-button" type="button" :disabled="judge.submitting" @click="createRoom">
        创建房间
      </button>
    </section>

    <template v-else>
      <section class="dashboard-grid">
        <article class="card dashboard-card phase-card">
          <div class="section-heading">
            <div>
              <p class="eyebrow">房间 {{ judge.snapshot.roomId }}</p>
              <h2>{{ phaseLabel(judge.snapshot.phase) }}</h2>
            </div>
            <CountdownTimer
              :deadline-at="judge.snapshot.startAt ?? judge.snapshot.deadlineAt"
              :server-now="judge.snapshot.serverNow"
            />
          </div>
          <p v-if="judge.snapshot.winner" class="winner-banner">
            {{ campLabels[judge.snapshot.winner] }}获胜
          </p>
          <div class="control-row">
            <button
              v-if="judge.snapshot.hosting === 'manual'"
              class="primary-button"
              type="button"
              :disabled="
                !canStart ||
                judge.submitting ||
                (!!judge.snapshot.audioSeats.length && !judge.snapshot.speakerSeat)
              "
              @click="send('judge.game_start')"
            >
              {{ judge.snapshot.status === "round_ended" ? "开始下一局" : "开始游戏" }}
            </button>
            <button
              v-if="judge.snapshot.phase !== 'paused'"
              class="secondary-button"
              type="button"
              :disabled="judge.snapshot.status !== 'playing' || judge.submitting"
              @click="send('judge.pause')"
            >
              暂停
            </button>
            <button
              v-else
              class="secondary-button"
              type="button"
              :disabled="judge.submitting"
              @click="send('judge.resume')"
            >
              继续
            </button>
          </div>
          <div v-if="judge.snapshot.audioSeats.length" class="audio-readiness">
            <div>
              <strong
                >{{ judge.snapshot.hosting === "auto" ? "自动主持" : "真人法官" }} ·
                {{
                  judge.snapshot.speakerSeat
                    ? judge.snapshot.speakerSeat + " 号播放"
                    : "等待玩家启用语音"
                }}</strong
              >
              <p>播放顺序 {{ judge.snapshot.audioSeats.join(" → ") }} 号</p>
              <p v-if="judge.snapshot.hosting === 'auto'">
                {{
                  judge.snapshot.startAt
                    ? "游戏即将开始"
                    : "满员、全员在线并准备好后，5 秒自动开局。可关闭本页。"
                }}
              </p>
              <a class="secondary-button" href="/join">进入玩家端</a>
            </div>
          </div>
          <div v-else class="audio-readiness">
            <div>
              <strong>法官语音</strong>
              <p>{{ judge.audioLeader ? "语音播放已自动开启" : "等待当前设备成为语音主连接" }}</p>
              <p v-if="judge.pendingAudioTask">
                语音任务 {{ judge.pendingAudioTask.sequence }} 等待或正在播放
              </p>
              <p>{{ wakeLockActive ? "屏幕常亮已启用" : "未获得屏幕常亮，请避免锁屏" }}</p>
            </div>
            <button
              class="ghost-button"
              type="button"
              :disabled="judge.submitting || !judge.audioLeader || judge.pendingAudioTask !== null"
              @click="playAudioTest"
            >
              播放测试音（可选）
            </button>
          </div>
        </article>

        <article class="card dashboard-card">
          <div class="section-heading">
            <div>
              <p class="eyebrow">座位状态</p>
              <h2>{{ judge.snapshot.occupied }} / {{ judge.snapshot.capacity }}</h2>
            </div>
            <span
              v-if="
                judge.snapshot.status === 'round_ended' ||
                (judge.snapshot.hosting === 'auto' && judge.snapshot.status === 'waiting')
              "
              class="muted"
            >
              已准备 {{ judge.snapshot.players.filter((player) => player.ready).length }} 人
            </span>
          </div>
          <div class="seat-grid">
            <div
              v-for="seat in judge.snapshot.capacity"
              :key="seat"
              class="seat-card"
              :class="{ occupied: judge.snapshot.players.some((player) => player.seat === seat) }"
            >
              <strong>{{ seat }} 号</strong>
              <template v-if="judge.snapshot.players.find((player) => player.seat === seat)">
                <span
                  v-if="judge.snapshot.players.find((player) => player.seat === seat)?.remark"
                  class="player-remark"
                >
                  {{ judge.snapshot.players.find((player) => player.seat === seat)?.remark }}
                </span>
                <span
                  :class="
                    judge.snapshot.players.find((player) => player.seat === seat)?.online
                      ? 'status-online'
                      : 'status-offline'
                  "
                >
                  {{
                    judge.snapshot.players.find((player) => player.seat === seat)?.online
                      ? "在线"
                      : "离线"
                  }}
                  <CountdownTimer
                    :deadline-at="
                      judge.snapshot.players.find((p) => p.seat === seat)?.releaseAt ?? null
                    "
                    :server-now="judge.snapshot.serverNow"
                  />
                </span>
                <span
                  v-if="
                    judge.snapshot.status === 'round_ended' ||
                    (judge.snapshot.hosting === 'auto' && judge.snapshot.status === 'waiting')
                  "
                >
                  {{
                    judge.snapshot.players.find((player) => player.seat === seat)?.ready
                      ? "已准备"
                      : "未准备"
                  }}
                </span>
                <span
                  v-if="judge.snapshot.players.find((player) => player.seat === seat)?.role"
                  class="role-chip"
                  >{{
                    roleLabels[judge.snapshot.players.find((player) => player.seat === seat)!.role!]
                  }}</span
                >
                <span v-else-if="revealedRole(seat)" class="role-chip">
                  身份：{{ roleLabels[revealedRole(seat)!] }}
                </span>
                <button
                  v-if="judge.snapshot.status === 'playing' && judge.snapshot.hosting === 'manual'"
                  class="ghost-button seat-role-button"
                  type="button"
                  :disabled="judge.submitting"
                  @click="toggleRole(seat)"
                >
                  {{ roleIsRevealed(seat) ? "隐藏身份" : "查看身份" }}
                </button>
                <button
                  v-if="['waiting', 'round_ended'].includes(judge.snapshot.status)"
                  class="danger-button seat-kick-button"
                  type="button"
                  :disabled="judge.submitting"
                  @click="kickPlayer(seat)"
                >
                  移出玩家
                </button>
              </template>
              <span v-else class="muted">等待加入</span>
            </div>
          </div>
        </article>
      </section>

      <section class="card dashboard-card danger-zone">
        <div>
          <p class="eyebrow">房间管理</p>
          <p class="muted">关闭会使所有令牌失效；重建可修改房间号、人数和计时。</p>
          <details class="rebuild-settings">
            <summary>设置重建参数</summary>
            <div class="form-grid">
              <HostingSettings
                v-model:hosting="config.hosting"
                v-model:seats="config.audioSeats"
                :capacity="capacity"
              />
              <label class="field compact-field">
                <span>新房间号</span>
                <input v-model="roomId" inputmode="numeric" maxlength="2" />
              </label>
              <label class="field compact-field">
                <span>游戏模式</span>
                <select v-model="gameModeId">
                  <option v-for="id in gameModeIds" :key="id" :value="id">
                    {{ GAME_MODE_DEFINITIONS[id].label }}
                  </option>
                </select>
              </label>
              <label class="field compact-field">
                <span>遗言模式</span>
                <select v-model="config.lastWordsMode">
                  <option value="standard">标准模式（首夜及放逐）</option>
                  <option value="greedy">贪婪模式（除毒杀外均可）</option>
                </select>
              </label>
              <label class="field compact-field">
                <span>狼人行动（秒）</span>
                <input
                  v-model.number="config.wolvesActionSeconds"
                  type="number"
                  min="5"
                  max="600"
                />
              </label>
              <label class="field compact-field">
                <span>女巫行动（秒）</span>
                <input v-model.number="config.witchActionSeconds" type="number" min="5" max="600" />
              </label>
              <label class="field compact-field">
                <span>预言家行动（秒）</span>
                <input v-model.number="config.seerActionSeconds" type="number" min="5" max="600" />
              </label>
              <label class="field compact-field">
                <span>狐狸 · 妖言（秒）</span>
                <input v-model.number="config.foxActionSeconds" type="number" min="5" max="600" />
              </label>
              <label class="field compact-field">
                <span>复生者行动（秒）</span>
                <input
                  v-model.number="config.reviverActionSeconds"
                  type="number"
                  min="5"
                  max="600"
                />
              </label>
              <label class="field compact-field">
                <span>猎人行动（秒）</span>
                <input
                  v-model.number="config.hunterActionSeconds"
                  type="number"
                  min="5"
                  max="600"
                />
              </label>
              <label class="field compact-field">
                <span>每人发言（秒）</span>
                <input v-model.number="config.speechSeconds" type="number" min="5" max="600" />
              </label>
              <label class="field compact-field">
                <span>投票（秒）</span>
                <input v-model.number="config.voteSeconds" type="number" min="5" max="600" />
              </label>
            </div>
          </details>
        </div>
        <div class="control-row">
          <button class="ghost-button" type="button" @click="rebuildRoom">重建房间</button>
          <button class="danger-button" type="button" @click="closeRoom">关闭房间</button>
        </div>
      </section>
    </template>
  </main>
</template>
