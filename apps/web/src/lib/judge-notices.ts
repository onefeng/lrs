import type { JudgeRoomView } from "@lrs/protocol";

type NoticeSnapshot = Pick<JudgeRoomView, "capacity" | "occupied" | "phase" | "players" | "status">;

export function judgeSnapshotNotices(previous: NoticeSnapshot, next: NoticeSnapshot): string[] {
  const notices: string[] = [];
  const wasFull = previous.occupied === previous.capacity;
  const isFull = next.occupied === next.capacity;
  const wasReady =
    wasFull &&
    previous.players.length === previous.capacity &&
    previous.players.every((player) => player.ready);
  const isReady =
    isFull && next.players.length === next.capacity && next.players.every((player) => player.ready);
  if (!wasFull && isFull) notices.push("room_players_full.m4a");
  if (!wasReady && isReady && next.status === "round_ended") {
    notices.push("next_round_ready.m4a");
  }
  if (previous.phase !== "paused" && next.phase === "paused") {
    notices.push("game_paused.m4a");
  }
  return notices;
}
