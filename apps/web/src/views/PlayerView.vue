<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";

import type { PlayerActionPayload, SeatNumber } from "@lrs/protocol";

import CountdownTimer from "../components/CountdownTimer.vue";
import GameHistory from "../components/GameHistory.vue";
import SpeechOrder from "../components/SpeechOrder.vue";
import IdentityCard from "../components/IdentityCard.vue";
import { campLabels, phaseLabel, roleColors, roleLabels } from "../lib/game";
import { usePlayerStore } from "../stores/player";

const player = usePlayerStore();
const router = useRouter();
let wakeLock: WakeLockSentinel | undefined;
async function syncWakeLock() {
  if (!player.audioLeader || document.hidden) {
    await wakeLock?.release();
    wakeLock = undefined;
    return;
  }
  if (!navigator.wakeLock || (wakeLock && !wakeLock.released)) return;
  const lock = await navigator.wakeLock.request("screen").catch(() => undefined);
  if (!player.audioLeader || document.hidden) await lock?.release();
  else wakeLock = lock;
}
watch(() => player.audioLeader, syncWakeLock);
onMounted(() => {
  document.addEventListener("visibilitychange", syncWakeLock);
  void syncWakeLock();
});
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", syncWakeLock);
  void wakeLock?.release();
});
const selectedTarget = ref<SeatNumber | null>(null);
const targetChosen = ref(false);
const witchChoice = ref<"antidote" | "none" | "poison" | null>(null);
const remarkDraft = ref("");

const state = computed(() => player.snapshot);
const selfIsSpeaker = computed(() => state.value?.currentSpeakerSeat === state.value?.self.seat);
const isSpeechPhase = computed(() =>
  ["last_words", "day_speech", "tie_speech"].includes(state.value?.phase ?? ""),
);
const isVotePhase = computed(() =>
  ["vote_round_1", "vote_round_2"].includes(state.value?.phase ?? ""),
);

watch(
  () => state.value?.self.remark,
  (remark) => {
    remarkDraft.value = remark ?? "";
  },
  { immediate: true },
);

watch(
  () => state.value?.phaseInstanceId,
  () => {
    selectedTarget.value = null;
    targetChosen.value = false;
    witchChoice.value = null;
  },
);

watch(
  () => player.hasSession,
  (hasSession) => {
    if (!hasSession) void router.replace("/join");
  },
);

onMounted(async () => {
  if (player.connecting || player.connected) return;
  if (!(await player.restore())) await router.replace("/join");
});

function chooseTarget(seat: SeatNumber | null): void {
  selectedTarget.value = seat;
  targetChosen.value = true;
}

function seatLabel(seat: SeatNumber): string {
  const remark = state.value?.players.find((item) => item.seat === seat)?.remark;
  return `${seat} 号${remark ? ` · ${remark}` : ""}`;
}

async function saveRemark(): Promise<void> {
  await submit({ type: "remark", remark: remarkDraft.value });
}

async function submit(payload: PlayerActionPayload): Promise<boolean> {
  try {
    await player.submit(payload);
    return true;
  } catch {
    // Store keeps the stable error message.
    return false;
  }
}

async function submitWitch(
  action: Extract<PlayerActionPayload, { type: "witch" }>["action"],
): Promise<void> {
  witchChoice.value = action.type;
  if (!(await submit({ type: "witch", action }))) witchChoice.value = null;
}

async function leave(): Promise<void> {
  if (!window.confirm("确定退出房间吗？退出后将立即释放你的座位。")) return;
  try {
    await player.submit({ type: "leave" });
    await router.replace("/join");
  } catch {
    // Store keeps the stable error message.
  }
}
</script>

<template>
  <main class="page-shell player-shell">
    <section v-if="state === null" class="card player-card loading-card">
      <p class="eyebrow">玩家端</p>
      <h1>正在恢复座位</h1>
      <p class="muted">{{ player.connecting ? "正在连接房间…" : "等待服务端快照…" }}</p>
      <p v-if="player.error" class="error-banner">{{ player.error }}</p>
    </section>

    <section v-else class="player-layout">
      <header class="player-header card">
        <div>
          <p class="eyebrow">房间 {{ state.roomId }}</p>
          <h1>
            {{ state.self.seat }} 号玩家<span v-if="state.self.remark">
              · {{ state.self.remark }}</span
            >
          </h1>
        </div>
        <div class="player-status">
          <span class="connection-dot" :class="{ online: player.connected }">
            {{ player.connected ? "已连接" : "连接中断" }}
          </span>
          <CountdownTimer
            :deadline-at="state.startAt ?? state.deadlineAt"
            :server-now="state.serverNow"
          />
        </div>
      </header>

      <p v-if="player.error" class="error-banner page-message">{{ player.error }}</p>

      <section
        v-if="
          state.audioSeats.length &&
          (state.status !== 'playing' ||
            player.audioLeader ||
            !state.speakerSeat ||
            state.audioSeats.includes(state.self.seat))
        "
        class="card player-card"
      >
        <p class="eyebrow">单设备语音 · {{ state.audioSeats.join(" → ") }} 号</p>
        <h2>
          {{
            player.audioLeader
              ? "本机正在主持"
              : state.speakerSeat
                ? state.speakerSeat + " 号正在主持"
                : "等待启用语音"
          }}
        </h2>
        <p v-if="player.audioLeader" class="muted">请保持页面在前台，避免锁屏。出局后仍需播放。</p>
        <p v-else-if="player.audioEnabled" class="muted">本机已待命，播放设备断线时自动接管。</p>
        <button
          v-else-if="
            state.audioSeats.includes(state.self.seat) ||
            (state.phase === 'paused' && !state.speakerSeat)
          "
          class="secondary-button full-button"
          :disabled="player.testing || !player.connected"
          @click="player.enableAudio"
        >
          {{
            player.testing
              ? "正在播放测试音…"
              : state.phase === "paused" && !state.speakerSeat
                ? "接管语音"
                : "启用语音"
          }}
        </button>
      </section>
      <section
        v-if="state.hosting === 'auto' && state.status !== 'playing'"
        class="card player-card"
      >
        <p class="eyebrow">
          自动主持 · 已准备 {{ state.players.filter((p) => p.ready).length }} / {{ state.capacity }}
        </p>
        <h2>{{ state.startAt ? "游戏即将开始" : "全员在线并准备后 5 秒开局" }}</h2>
        <div class="mini-seat-grid">
          <span
            v-for="p in state.players"
            :key="p.seat"
            class="mini-seat"
            :class="{ dead: !p.online }"
            >{{ p.seat }}号 {{ p.remark }} ·
            {{ !p.online ? "离线" : p.ready ? "已准备" : "未准备" }}
            <CountdownTimer
              v-if="p.releaseAt"
              :deadline-at="p.releaseAt"
              :server-now="state.serverNow"
          /></span>
        </div>
        <button
          class="primary-button full-button"
          :disabled="player.submitting || !player.connected"
          @click="submit({ type: 'ready', ready: !state.self.ready })"
        >
          {{
            state.self.ready
              ? "取消准备"
              : state.status === "waiting"
                ? "我已准备"
                : "再来一局 / 已准备"
          }}
        </button>
      </section>
      <section v-if="state.status === 'waiting'" class="card player-card remark-card">
        <div>
          <p class="eyebrow">玩家备注</p>
          <h2>让大家一眼认出你</h2>
          <p class="muted">最多 16 个字符，游戏开始后将锁定。</p>
        </div>
        <form class="remark-form" @submit.prevent="saveRemark">
          <input
            v-model="remarkDraft"
            maxlength="16"
            placeholder="例如：小明、穿红衣服"
            aria-label="玩家备注"
          />
          <button
            class="primary-button"
            type="submit"
            :disabled="
              player.submitting || !player.connected || remarkDraft.trim() === state.self.remark
            "
          >
            {{ player.submitting ? "保存中…" : "保存备注" }}
          </button>
        </form>
      </section>

      <IdentityCard
        v-if="state.self.role && state.status !== 'round_ended'"
        :role="state.self.role"
      />

      <section
        v-if="state.self.skillsDisabled && state.status !== 'round_ended'"
        class="card player-card result-card"
      >
        <p class="eyebrow">复活状态</p>
        <h2>你的角色技能已失效</h2>
        <p class="muted">你仍可正常发言和投票；狼人阵营仍可参与夜间杀人。</p>
      </section>

      <section
        v-if="state.self.fox !== null && state.status !== 'round_ended'"
        class="card player-card result-card"
      >
        <p class="eyebrow">狐狸状态</p>
        <h2>妖言已生效 {{ state.self.fox.successfulReversals }} 次</h2>
        <p v-if="state.self.fox.canReverse" class="muted">
          你免疫普通狼刀，通常会被查验为好人。只要妖言生效过，且你在阵营结算时仍存活，即可独立获胜。
        </p>
        <p v-else class="muted">
          复活后无法再施展妖言，也不再免疫普通狼刀。此前妖言的生效次数仍计入独立胜利判定。
        </p>
      </section>

      <section
        v-if="state.self.reviver !== null && state.status !== 'round_ended'"
        class="card player-card result-card"
      >
        <p class="eyebrow">复生者状态</p>
        <h2 v-if="state.self.skillsDisabled">复活技能已失效</h2>
        <h2 v-else-if="state.self.reviver.available">复活技能尚未使用</h2>
        <h2 v-else>复活技能已使用</h2>
        <p class="muted">
          {{
            state.self.skillsDisabled
              ? "复活后角色技能失效，本局不能再使用复活。"
              : state.self.reviver.available
                ? "本局仍可在复生者行动阶段复活一名已死亡玩家。"
                : "本局的复活机会已经消耗，不能再次选择复活目标。"
          }}
        </p>
      </section>

      <section
        v-if="
          state.self.wildChild !== null &&
          state.self.wildChild.modelSeat !== null &&
          state.status !== 'round_ended'
        "
        class="card player-card result-card"
      >
        <p class="eyebrow">野孩子状态</p>
        <h2>榜样：{{ seatLabel(state.self.wildChild.modelSeat!) }}</h2>
        <p :class="state.self.wildChild?.turned ? 'death-notice' : 'muted'">
          {{
            state.self.wildChild?.turned
              ? "榜样已经死亡，你已转变为狼人阵营，并可参与夜间杀人。"
              : "你当前属于好人阵营；榜样死亡后将转变为狼人阵营。"
          }}
        </p>
      </section>

      <section class="card player-card phase-summary">
        <p class="eyebrow">当前流程</p>
        <h2>{{ phaseLabel(state.phase) }}</h2>
        <p v-if="state.currentSpeakerSeat" class="muted">
          当前由 {{ seatLabel(state.currentSpeakerSeat) }}玩家发言
        </p>
        <p v-if="!state.self.alive && state.status === 'playing'" class="death-notice">
          你已出局，请继续关注公共流程
        </p>
      </section>

      <section
        v-if="state.phase === 'wild_child_choice' && state.self.role === 'wild_child'"
        class="card player-card action-card"
      >
        <p class="eyebrow">野孩子行动</p>
        <h2>选择一名玩家作为榜样</h2>
        <p class="muted">
          榜样死亡后，你将转变为狼人阵营。选择后不能修改，30 秒内未选择将由系统随机指定。
        </p>
        <div class="target-grid">
          <button
            v-for="seat in state.self.selectableTargets"
            :key="seat"
            class="target-button"
            :class="{ selected: selectedTarget === seat }"
            type="button"
            :disabled="player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
        </div>
        <button
          class="primary-button full-button"
          type="button"
          :disabled="selectedTarget === null || player.submitting || !player.connected"
          @click="submit({ type: 'wild_child', target: selectedTarget! })"
        >
          确认榜样
        </button>
      </section>

      <section
        v-if="
          state.phase === 'reviver_action' &&
          state.self.role === 'reviver' &&
          state.self.alive &&
          !state.self.skillsDisabled
        "
        class="card player-card action-card"
      >
        <p class="eyebrow">复生者行动</p>
        <template v-if="state.self.reviver?.available">
          <h2>是否复活一名已死亡玩家？</h2>
          <p class="muted">
            全局限一次，选择将在次日天亮时生效。复活者失去角色技能，但仍可投票；狼人从后续夜晚起仍可参与狼刀。
          </p>
          <div class="target-grid">
            <button
              v-for="seat in state.self.selectableTargets"
              :key="seat"
              class="target-button"
              :class="{ selected: targetChosen && selectedTarget === seat }"
              type="button"
              :disabled="state.self.actionSubmitted || player.submitting"
              @click="chooseTarget(seat)"
            >
              {{ seatLabel(seat) }}
            </button>
            <button
              class="target-button special"
              :class="{ selected: targetChosen && selectedTarget === null }"
              type="button"
              :disabled="state.self.actionSubmitted || player.submitting"
              @click="chooseTarget(null)"
            >
              本夜不复活
            </button>
          </div>
          <button
            class="primary-button full-button"
            type="button"
            :disabled="!targetChosen || state.self.actionSubmitted || player.submitting"
            @click="submit({ type: 'reviver', target: selectedTarget })"
          >
            {{ state.self.actionSubmitted ? "已提交" : "确认选择" }}
          </button>
        </template>
        <template v-else>
          <h2>复活技能已使用</h2>
          <p class="muted">本局不能再次选择复活目标，请等待其他玩家完成夜间行动。</p>
          <button class="secondary-button full-button" type="button" disabled>本局已使用</button>
        </template>
      </section>

      <section
        v-if="
          state.phase === 'wolves_action' &&
          state.self.alive &&
          state.self.selectableTargets.length > 0
        "
        class="card player-card action-card"
      >
        <p class="eyebrow">狼人行动</p>
        <h2>选择今晚的目标</h2>
        <div class="target-grid">
          <button
            v-for="seat in state.self.selectableTargets"
            :key="seat"
            class="target-button"
            :class="{ selected: targetChosen && selectedTarget === seat }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
          <button
            class="target-button special"
            :class="{ selected: targetChosen && selectedTarget === null }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(null)"
          >
            空刀
          </button>
        </div>
        <button
          class="primary-button full-button"
          type="button"
          :disabled="
            !targetChosen || state.self.actionSubmitted || player.submitting || !player.connected
          "
          @click="submit({ type: 'wolf', target: selectedTarget })"
        >
          {{ state.self.actionSubmitted ? "已提交" : "确认目标" }}
        </button>
      </section>

      <section
        v-if="
          state.phase === 'fox_action' &&
          state.self.role === 'fox' &&
          state.self.alive &&
          !state.self.skillsDisabled
        "
        class="card player-card action-card"
      >
        <p class="eyebrow">狐狸 · 妖言</p>
        <h2>今晚要对谁施展妖言？</h2>
        <p class="muted">
          可以选择自己。若预言家今晚查验你选中的玩家，妖言便会生效，预言家将看到相反的结果。
        </p>
        <div class="target-grid">
          <button
            v-for="seat in state.self.selectableTargets"
            :key="seat"
            class="target-button"
            :class="{ selected: targetChosen && selectedTarget === seat }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
          <button
            class="target-button special"
            :class="{ selected: targetChosen && selectedTarget === null }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(null)"
          >
            本夜不使用妖言
          </button>
        </div>
        <button
          class="primary-button full-button"
          type="button"
          :disabled="!targetChosen || state.self.actionSubmitted || player.submitting"
          @click="submit({ type: 'fox', target: selectedTarget })"
        >
          {{ state.self.actionSubmitted ? "已提交" : "确认选择" }}
        </button>
      </section>

      <section
        v-if="
          state.phase === 'witch_action' &&
          state.self.role === 'witch' &&
          state.self.alive &&
          !state.self.skillsDisabled
        "
        class="card player-card action-card"
      >
        <p class="eyebrow">女巫行动</p>
        <h2>今晚是否使用药物？</h2>
        <p v-if="state.self.witch?.wolfTarget" class="intel-banner">
          今晚狼人目标：{{ seatLabel(state.self.witch.wolfTarget) }}
        </p>
        <p v-if="witchChoice !== null" class="submission-feedback">
          {{ player.submitting ? "正在提交女巫行动…" : "女巫行动已提交，请等待流程继续" }}
        </p>
        <div class="potion-grid">
          <button
            class="secondary-button"
            :class="{ selected: witchChoice === 'antidote' }"
            type="button"
            :disabled="
              !state.self.witch?.antidoteAvailable ||
              !state.self.witch.wolfTarget ||
              state.self.actionSubmitted ||
              player.submitting
            "
            @click="submitWitch({ type: 'antidote' })"
          >
            {{
              !state.self.witch?.antidoteAvailable
                ? "解药已使用"
                : witchChoice === "antidote"
                  ? player.submitting
                    ? "正在提交解药…"
                    : "解药已提交"
                  : "使用解药"
            }}
          </button>
          <button
            class="secondary-button"
            :class="{ selected: witchChoice === 'none' }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="submitWitch({ type: 'none' })"
          >
            {{
              witchChoice === "none"
                ? player.submitting
                  ? "正在提交不使用药物…"
                  : "已提交不使用药物"
                : "不使用药物"
            }}
          </button>
        </div>
        <template v-if="state.self.witch?.poisonAvailable">
          <p class="muted">或选择一名存活玩家使用毒药</p>
          <div class="target-grid">
            <button
              v-for="seat in state.self.selectableTargets"
              :key="seat"
              class="target-button"
              :class="{ selected: targetChosen && selectedTarget === seat }"
              type="button"
              :disabled="state.self.actionSubmitted || player.submitting"
              @click="chooseTarget(seat)"
            >
              {{ seatLabel(seat) }}
            </button>
          </div>
        </template>
        <button
          class="primary-button full-button"
          :class="{ selected: witchChoice === 'poison' }"
          type="button"
          :disabled="
            !state.self.witch?.poisonAvailable ||
            !targetChosen ||
            selectedTarget === null ||
            state.self.actionSubmitted ||
            player.submitting
          "
          @click="submitWitch({ type: 'poison', target: selectedTarget! })"
        >
          {{
            !state.self.witch?.poisonAvailable
              ? "毒药已使用"
              : witchChoice === "poison"
                ? player.submitting
                  ? "正在提交毒药…"
                  : "毒药已提交"
                : "确认使用毒药"
          }}
        </button>
      </section>

      <section
        v-if="
          state.phase === 'seer_action' &&
          state.self.role === 'seer' &&
          state.self.alive &&
          !state.self.skillsDisabled &&
          !state.self.seerResult
        "
        class="card player-card action-card"
      >
        <p class="eyebrow">预言家行动</p>
        <h2>选择一名玩家查验</h2>
        <div class="target-grid">
          <button
            v-for="seat in state.self.selectableTargets"
            :key="seat"
            class="target-button"
            :class="{ selected: selectedTarget === seat }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
        </div>
        <button
          class="primary-button full-button"
          type="button"
          :disabled="selectedTarget === null || state.self.actionSubmitted || player.submitting"
          @click="submit({ type: 'seer', target: selectedTarget! })"
        >
          确认查验
        </button>
      </section>

      <section
        v-if="
          ['seer_action', 'seer_result_audio'].includes(state.phase ?? '') &&
          state.self.role === 'seer' &&
          state.self.seerResult
        "
        class="card player-card result-card"
      >
        <p class="eyebrow">查验结果</p>
        <h2>
          {{ seatLabel(state.self.selectedTarget!) }}是{{ campLabels[state.self.seerResult] }}
        </h2>
      </section>

      <section v-if="isSpeechPhase" class="card player-card action-card">
        <p class="eyebrow">{{ state.phase === "last_words" ? "遗言" : "发言阶段" }}</p>
        <h2 v-if="selfIsSpeaker">现在轮到你发言</h2>
        <h2 v-else>请听 {{ seatLabel(state.currentSpeakerSeat!) }}玩家发言</h2>
        <SpeechOrder
          v-if="state.speechPlan && state.currentSpeakerSeat"
          :plan="state.speechPlan"
          :current="state.currentSpeakerSeat"
          :self="state.self.seat"
        />
        <button
          v-if="selfIsSpeaker"
          class="primary-button full-button"
          type="button"
          :disabled="player.submitting || !player.connected"
          @click="submit({ type: 'finish_speech' })"
        >
          结束发言
        </button>
      </section>

      <section v-if="state.self.whiteWolf?.canExplode" class="card player-card action-card">
        <p class="eyebrow">白狼王技能</p>
        <h2>自爆并带走一名玩家</h2>
        <p class="muted">确认后你与目标立即死亡，不留遗言，并直接进入夜晚。</p>
        <div class="target-grid">
          <button
            v-for="seat in state.self.whiteWolf.targets"
            :key="seat"
            class="target-button"
            :class="{ selected: selectedTarget === seat }"
            type="button"
            :disabled="player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
        </div>
        <button
          class="danger-button full-button"
          type="button"
          :disabled="selectedTarget === null || player.submitting"
          @click="submit({ type: 'white_wolf', target: selectedTarget! })"
        >
          确认自爆
        </button>
      </section>

      <section v-if="isVotePhase && state.self.alive" class="card player-card action-card">
        <p class="eyebrow">{{ state.phase === "vote_round_2" ? "第二轮投票" : "放逐投票" }}</p>
        <h2>选择要放逐的玩家</h2>
        <div class="target-grid">
          <button
            v-for="seat in state.self.selectableTargets"
            :key="seat"
            class="target-button"
            :class="{ selected: targetChosen && selectedTarget === seat }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
          <button
            class="target-button special"
            :class="{ selected: targetChosen && selectedTarget === null }"
            type="button"
            :disabled="state.self.actionSubmitted || player.submitting"
            @click="chooseTarget(null)"
          >
            弃票
          </button>
        </div>
        <button
          class="primary-button full-button"
          type="button"
          :disabled="!targetChosen || state.self.actionSubmitted || player.submitting"
          @click="submit({ type: 'vote', target: selectedTarget })"
        >
          {{ state.self.actionSubmitted ? "已投票" : "确认投票" }}
        </button>
      </section>

      <section
        v-if="state.phase === 'hunter_action' && state.self.selectableTargets.length > 0"
        class="card player-card action-card"
      >
        <p class="eyebrow">猎人行动</p>
        <h2>选择开枪目标</h2>
        <div class="target-grid">
          <button
            v-for="seat in state.self.selectableTargets"
            :key="seat"
            class="target-button"
            :class="{ selected: targetChosen && selectedTarget === seat }"
            type="button"
            :disabled="player.submitting"
            @click="chooseTarget(seat)"
          >
            {{ seatLabel(seat) }}
          </button>
          <button
            class="target-button special"
            :class="{ selected: targetChosen && selectedTarget === null }"
            type="button"
            :disabled="player.submitting"
            @click="chooseTarget(null)"
          >
            不开枪
          </button>
        </div>
        <button
          class="primary-button full-button"
          type="button"
          :disabled="!targetChosen || player.submitting"
          @click="submit({ type: 'hunter', target: selectedTarget })"
        >
          确认选择
        </button>
      </section>

      <section v-if="state.status === 'round_ended'" class="card player-card end-card">
        <p class="eyebrow">本局结束</p>
        <h2>{{ state.winner ? `${campLabels[state.winner]}获胜` : "游戏结束" }}</h2>
        <div class="reveal-grid">
          <div
            v-for="item in state.players"
            :key="item.seat"
            class="reveal-card"
            :style="item.role ? roleColors[item.role] : undefined"
          >
            <strong>{{ item.seat }} 号</strong>
            <span v-if="item.remark" class="player-remark">{{ item.remark }}</span>
            <span class="reveal-role">{{ item.role ? roleLabels[item.role] : "等待新玩家" }}</span>
          </div>
        </div>
        <button
          v-if="state.hosting === 'manual'"
          class="primary-button full-button"
          type="button"
          :disabled="player.submitting"
          @click="submit({ type: 'ready', ready: !state.self.ready })"
        >
          {{ state.self.ready ? "取消准备" : "再来一局 / 已准备" }}
        </button>
        <button
          class="ghost-button full-button"
          type="button"
          :disabled="player.submitting"
          @click="leave"
        >
          退出房间并释放座位
        </button>
      </section>

      <button
        v-if="state.status === 'waiting'"
        class="ghost-button full-button"
        :disabled="player.submitting || !player.connected"
        @click="leave"
      >
        退出房间并释放座位
      </button>
      <GameHistory :history="state.history" />

      <section class="card player-card public-board">
        <p class="eyebrow">场上状态</p>
        <div class="mini-seat-grid">
          <span
            v-for="item in state.players"
            :key="item.seat"
            class="mini-seat"
            :class="{ dead: !item.alive }"
            >{{ item.seat }}号<span v-if="item.remark"> · {{ item.remark }}</span> ·
            {{ item.releaseAt ? "离线" : item.alive ? "存活" : "出局" }}
            <CountdownTimer
              v-if="item.releaseAt"
              :deadline-at="item.releaseAt"
              :server-now="state.serverNow"
          /></span>
        </div>
      </section>
    </section>
  </main>
</template>
