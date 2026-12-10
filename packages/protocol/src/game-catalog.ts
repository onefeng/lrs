export const ROLE_IDS = ["wolf", "seer", "witch", "hunter", "villager"] as const;
export type Role = (typeof ROLE_IDS)[number];

export const GAME_MODE_IDS = ["standard_5", "standard_6", "standard_7"] as const;
export type GameModeId = (typeof GAME_MODE_IDS)[number];
export type GameCapacity = 5 | 6 | 7;

export const GAME_MODE_DEFINITIONS = {
  standard_5: {
    label: "5 人标准局",
    capacity: 5,
    roles: ["wolf", "seer", "witch", "villager", "villager"],
  },
  standard_6: {
    label: "6 人标准局",
    capacity: 6,
    roles: ["wolf", "wolf", "seer", "witch", "hunter", "villager"],
  },
  standard_7: {
    label: "7 人标准局",
    capacity: 7,
    roles: ["wolf", "wolf", "seer", "witch", "hunter", "villager", "villager"],
  },
} as const satisfies Record<
  GameModeId,
  { label: string; capacity: GameCapacity; roles: readonly Role[] }
>;
