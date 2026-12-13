<script setup lang="ts">
import type { GameConfig, SeatNumber } from "@lrs/protocol";
defineProps<{ capacity: number }>();
const hosting = defineModel<GameConfig["hosting"]>("hosting", { required: true });
const seats = defineModel<SeatNumber[]>("seats", { required: true });
function setHosting(event: Event) {
  const selected = (event.target as HTMLSelectElement).value as GameConfig["hosting"];
  hosting.value = selected;
  seats.value = selected === "auto" ? [1, 2] : [];
}
</script>
<template>
  <div class="hosting-settings">
    <label class="field"
      ><span>主持模式</span>
      <select :value="hosting" @change="setHosting">
        <option value="auto">自动主持 · 全员准备后 5 秒开局</option>
        <option value="manual">真人法官 · 手动开局</option>
      </select></label
    >
    <p class="muted">
      {{
        hosting === "auto"
          ? "管理员可离线，局中不能查看身份。"
          : "法官可按座位查看身份。不选座位时由法官播放。"
      }}
    </p>
    <p>语音播放顺序 · 同时仅一台设备</p>
    <div class="control-row">
      <button
        v-for="n in capacity"
        :key="n"
        type="button"
        class="target-button"
        :class="{ selected: seats.includes(n as SeatNumber) }"
        :aria-pressed="seats.includes(n as SeatNumber)"
        :disabled="hosting === 'auto' && seats.length === 1 && seats[0] === n"
        @click="
          seats = seats.includes(n as SeatNumber)
            ? seats.filter((s) => s !== n)
            : [...seats, n as SeatNumber]
        "
      >
        {{ n }} 号
      </button>
    </div>
    <p class="muted">
      {{
        seats.length
          ? "按选择顺序接管：" + seats.join(" → ") + " 号，需在玩家端启用语音。"
          : "使用法官设备播放"
      }}
    </p>
  </div>
</template>
<style scoped>
.hosting-settings {
  grid-column: 1/-1;
  border-block: 1px solid #ffffff24;
  padding: 16px 0;
}
.control-row {
  flex-wrap: wrap;
}
</style>
