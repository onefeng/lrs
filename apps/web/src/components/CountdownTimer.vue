<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps<{
  deadlineAt: number | null;
  serverNow: number;
}>();

const remainingMs = ref(0);
let localDeadline = 0;
let timer: number | null = null;

function synchronize(): void {
  localDeadline = props.deadlineAt === null ? 0 : Date.now() + (props.deadlineAt - props.serverNow);
  update();
}

function update(): void {
  remainingMs.value = localDeadline === 0 ? 0 : Math.max(0, localDeadline - Date.now());
}

const display = computed(() => {
  const totalSeconds = Math.ceil(remainingMs.value / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
});

watch(() => [props.deadlineAt, props.serverNow], synchronize);
onMounted(() => {
  synchronize();
  timer = window.setInterval(update, 250);
});
onBeforeUnmount(() => {
  if (timer !== null) window.clearInterval(timer);
});
</script>

<template>
  <span v-if="deadlineAt !== null" class="countdown" aria-live="polite">{{ display }}</span>
</template>
