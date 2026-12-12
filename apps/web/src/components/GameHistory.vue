<script setup lang="ts">
import { computed } from "vue";

import type { GameHistoryEntry, VoteHistoryEntry } from "@lrs/protocol";

const props = defineProps<{ history: GameHistoryEntry[] }>();

const entries = computed(() => [...props.history].reverse());

function voteResult(entry: VoteHistoryEntry): string {
  if (entry.result.kind === "exile") return `${entry.result.seat} 号玩家被放逐`;
  if (entry.result.kind === "no_exile") return "无人被放逐";
  const seats = entry.result.seats.map((seat) => `${seat} 号`).join("、");
  return entry.round === 2 ? `${seats} 平票，本轮无人出局` : `${seats} 平票`;
}
</script>

<template>
  <section class="card player-card history-card">
    <p class="eyebrow">游戏记录</p>
    <h2>公开信息</h2>
    <p v-if="entries.length === 0" class="muted">暂无夜晚或投票记录</p>
    <div v-else class="history-list">
      <article
        v-for="(entry, index) in entries"
        :key="`${entry.type}-${index}`"
        class="history-entry"
      >
        <template v-if="entry.type === 'night'">
          <strong>第 {{ entry.night }} 夜</strong>
          <p>
            {{ entry.deaths.length === 0 ? "平安夜" : `${entry.deaths.join("、")} 号玩家出局` }}
          </p>
        </template>
        <template v-else-if="entry.type === 'revival'">
          <strong>第 {{ entry.night }} 夜</strong>
          <p>{{ entry.seat }} 号玩家被复活</p>
        </template>
        <template v-else-if="entry.type === 'white_wolf'">
          <strong>第 {{ entry.day }} 天 · 白狼王自爆</strong>
          <p>{{ entry.whiteWolf }} 号白狼王带走了 {{ entry.target }} 号玩家</p>
        </template>
        <template v-else-if="entry.type === 'vote'">
          <strong>第 {{ entry.day }} 天 · 第{{ entry.round === 1 ? "一" : "二" }}轮投票</strong>
          <p class="history-result">{{ voteResult(entry) }}</p>
          <p class="history-tally">
            票数：
            <span v-for="(item, tallyIndex) in entry.tally" :key="`${item.target}-${tallyIndex}`">
              {{ item.target === null ? "弃票" : `${item.target} 号` }} {{ item.count }} 票<span
                v-if="tallyIndex < entry.tally.length - 1"
                >；</span
              >
            </span>
          </p>
          <div class="ballot-grid" aria-label="投票明细">
            <span v-for="ballot in entry.ballots" :key="ballot.voter" class="ballot-chip">
              {{ ballot.voter }} 号 → {{ ballot.target === null ? "弃票" : `${ballot.target} 号` }}
            </span>
          </div>
        </template>
      </article>
    </div>
  </section>
</template>
