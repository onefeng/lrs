import { describe, expect, it } from "vitest";

import { RoomRepository, type RoomRepositoryError } from "../src/room/repository.js";

describe("RoomRepository.kickPlayer", () => {
  it("removes a player only before a round or after it ends", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", {
      gameModeId: "standard_5",
      lastWordsMode: "standard",
      wolvesActionSeconds: 60,
      witchActionSeconds: 60,
      seerActionSeconds: 60,
      foxActionSeconds: 60,
      reviverActionSeconds: 60,
      hunterActionSeconds: 30,
      speechSeconds: 120,
      voteSeconds: 30,
    });
    const joined = rooms.join("42");
    const player = rooms.findPlayerByToken(joined.resumeToken)?.player;

    expect(rooms.kickPlayer("42", joined.seat).player.id).toBe(player?.id);
    expect(rooms.findPlayerByToken(joined.resumeToken)).toBeNull();

    rooms.join("42");
    room.status = "playing";
    expect(() => rooms.kickPlayer("42", 1)).toThrowError(
      expect.objectContaining<Partial<RoomRepositoryError>>({
        code: "PLAYER_REMOVAL_NOT_ALLOWED",
      }),
    );
  });
});

describe("RoomRepository.updatePlayerRemark", () => {
  it("updates only the owning player before the game starts", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", {
      gameModeId: "standard_5",
      lastWordsMode: "standard",
      wolvesActionSeconds: 60,
      witchActionSeconds: 60,
      seerActionSeconds: 60,
      foxActionSeconds: 60,
      reviverActionSeconds: 60,
      hunterActionSeconds: 30,
      speechSeconds: 120,
      voteSeconds: 30,
    });
    const joined = rooms.join("42");
    const player = rooms.findPlayerByToken(joined.resumeToken)!.player;

    rooms.updatePlayerRemark("42", player.id, "穿红衣服");
    expect(player.remark).toBe("穿红衣服");

    room.status = "playing";
    expect(() => rooms.updatePlayerRemark("42", player.id, "临时改名")).toThrowError(
      expect.objectContaining<Partial<RoomRepositoryError>>({
        code: "REMARK_UPDATE_NOT_ALLOWED",
      }),
    );
  });
});
