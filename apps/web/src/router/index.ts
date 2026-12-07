import { createRouter, createWebHistory } from "vue-router";

import HomeView from "../views/HomeView.vue";
import JoinView from "../views/JoinView.vue";
import JudgeLoginView from "../views/JudgeLoginView.vue";
import JudgeRoomView from "../views/JudgeRoomView.vue";
import PlayerView from "../views/PlayerView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: HomeView },
    { path: "/join", component: JoinView },
    { path: "/play", component: PlayerView },
    { path: "/judge/login", component: JudgeLoginView },
    { path: "/judge/room", component: JudgeRoomView },
  ],
});
