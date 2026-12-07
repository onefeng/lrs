import { createRouter, createWebHistory } from "vue-router";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: () => import("../views/HomeView.vue") },
    { path: "/join", component: () => import("../views/JoinView.vue") },
    { path: "/play", component: () => import("../views/PlayerView.vue") },
    { path: "/judge/login", component: () => import("../views/JudgeLoginView.vue") },
    { path: "/judge/room", component: () => import("../views/JudgeRoomView.vue") },
  ],
});
