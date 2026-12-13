<script setup lang="ts">
import { computed } from "vue";
import type { SeatNumber, SpeechPlan } from "@lrs/protocol";
const props = defineProps<{ plan: SpeechPlan; current: SeatNumber; self: SeatNumber }>();
const directions = {
  clockwise: "↻ 顺时针",
  counterclockwise: "↺ 逆时针",
  random: "平票 PK · 随机顺序",
};
const index = computed(() => props.plan.seats.indexOf(props.current));
const next = computed(() => props.plan.seats[index.value + 1]);
const ahead = computed(() => props.plan.seats.indexOf(props.self) - index.value);
</script>
<template>
  <div class="speech-order">
    <div class="summary">
      <span>{{ directions[plan.direction] }}</span><span
        >第 {{ index + 1 }} / {{ plan.seats.length }} 位</span
      >
    </div>
    <ol aria-label="发言顺序">
      <li
        v-for="(seat, i) in plan.seats"
        :key="seat"
        :class="{ done: i < index }"
        :aria-current="seat === current ? 'step' : undefined"
      >
        {{ seat }}号<small>{{
          seat === self ? "我" : i < index ? "已讲" : seat === current ? "发言" : ""
        }}</small>
      </li>
    </ol>
    <p aria-live="polite">
      {{ next ? "下一位 " + next + " 号" : "本轮最后一位"
      }}<span v-if="ahead > 1"> · 你前面还有 {{ ahead }} 人</span
      ><span v-else-if="ahead === 1"> · 请准备发言</span>
    </p>
  </div>
</template>
<style scoped>
.speech-order {
  margin: 16px 0;
  color: #e3dacb;
  font-size: 0.9rem;
}
.summary,
ol {
  display: flex;
  justify-content: space-between;
  gap: 4px;
}
ol {
  list-style: none;
  padding: 0;
  margin: 12px 0;
}
li {
  flex: 1;
  display: grid;
  place-items: center;
  min-width: 0;
  background: #ffffff0d;
  border-radius: 9px;
  padding: 8px 0;
  font-weight: 700;
  font-size: clamp(0.75rem, 3.8vw, 1rem);
}
small {
  font-size: 0.72rem;
  min-height: 1rem;
}
.done {
  color: #99999f;
  background: transparent;
}
li[aria-current] {
  background: #f2c271;
  color: #22180e;
}
</style>
