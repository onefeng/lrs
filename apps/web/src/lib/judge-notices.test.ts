import { describe, expect, it } from "vitest";

import type { JudgeRoomView } from "@lrs/protocol";

import { judgeSnapshotNotices } from "./judge-notices";

function snapshot(
  overrides: Partial<JudgeRoomView> = {},
): Pick<JudgeRoomView, "capacity" | "occupied" | "phase" | "players" | "status"> {
  return {
    capacity: 5,
    occupied: 4,
    phase: null,
    players: [],
    status: "waiting",
    ...overrides,
  };
}

describe("judge snapshot notices", () => {
  it("announces a full room and a ready next round only on transitions", () => {
    const full = snapshot({ occupied: 5 });
    expect(judgeSnapshotNotices(snapshot(), full)).toEqual(["room_players_full.m4a"]);

    const readyPlayers = Array.from({ length: 5 }, (_, index) => ({
      seat: (index + 1) as 1 | 2 | 3 | 4 | 5,
      remark: "",
      online: true,
      ready: true,
      alive: true,
    }));
    const ready = snapshot({ occupied: 5, players: readyPlayers, status: "round_ended" });
    expect(judgeSnapshotNotices(full, ready)).toEqual(["next_round_ready.m4a"]);
    expect(judgeSnapshotNotices(ready, ready)).toEqual([]);
  });

  it("announces the transition into pause", () => {
    const playing = snapshot({ phase: "wolves_action", status: "playing" });
    const paused = snapshot({ phase: "paused", status: "playing" });
    expect(judgeSnapshotNotices(playing, paused)).toEqual(["game_paused.m4a"]);
    expect(judgeSnapshotNotices(paused, playing)).toEqual([]);
  });
});
