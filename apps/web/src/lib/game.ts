import type { Camp, GamePhase, Role } from "@lrs/protocol";

export const roleLabels: Record<Role, string> = {
  wolf: "狼人",
  white_wolf: "白狼王",
  seer: "预言家",
  witch: "女巫",
  hunter: "猎人",
  wild_child: "野孩子",
  fox: "狐狸",
  reviver: "复生者",
  villager: "村民",
};

// A saturated card background paired with lighter lettering for the dark player UI.
export const roleColors = {
  wolf: { "--role-base": "#980d22", "--role-ink": "#ff9696" },
  white_wolf: { "--role-base": "#52627c", "--role-ink": "#e6f1ff" },
  seer: { "--role-base": "#174dba", "--role-ink": "#95caff" },
  witch: { "--role-base": "#56158c", "--role-ink": "#dfaaff" },
  hunter: { "--role-base": "#80510e", "--role-ink": "#ffcd67" },
  wild_child: { "--role-base": "#486415", "--role-ink": "#c2e982" },
  fox: { "--role-base": "#a33b08", "--role-ink": "#ffa975" },
  reviver: { "--role-base": "#00635c", "--role-ink": "#72efda" },
  villager: { "--role-base": "#735640", "--role-ink": "#efd4b1" },
} satisfies Record<Role, { "--role-base": string; "--role-ink": string }>;

export const campLabels: Record<Camp, string> = {
  wolves: "狼人阵营",
  good: "好人阵营",
  fox: "狐狸",
};

export const phaseLabels: Record<GamePhase, string> = {
  waiting_for_players: "等待玩家",
  dealing: "身份分配",
  wild_child_open_audio: "野孩子请睁眼",
  wild_child_choice: "野孩子选择榜样",
  wild_child_close_audio: "野孩子请闭眼",
  night_begin_audio: "夜晚开始",
  reviver_open_audio: "复生者请睁眼",
  reviver_action: "复生者行动",
  reviver_close_audio: "复生者请闭眼",
  wolves_open_audio: "狼人请睁眼",
  wolves_action: "狼人行动",
  wolves_close_audio: "狼人请闭眼",
  witch_open_audio: "女巫请睁眼",
  witch_action: "女巫行动",
  witch_close_audio: "女巫请闭眼",
  fox_open_audio: "狐狸请睁眼",
  fox_action: "狐狸 · 妖言",
  fox_close_audio: "狐狸请闭眼",
  seer_open_audio: "预言家请睁眼",
  seer_action: "预言家行动",
  seer_result_audio: "查验结果",
  seer_close_audio: "预言家请闭眼",
  night_settlement: "夜间结算",
  day_announcement_audio: "天亮公布",
  last_words: "遗言",
  day_speech: "白天发言",
  speech_end_audio: "发言结束播报",
  vote_round_1: "第一轮投票",
  tie_speech: "平票发言",
  vote_round_2: "第二轮投票",
  vote_result_audio: "投票结果播报",
  exile_settlement: "放逐结算",
  white_wolf_result_audio: "白狼王自爆结果",
  hunter_action: "猎人行动",
  hunter_result_audio: "猎人结果",
  victory_settlement: "胜负结算",
  round_ended: "本局结束",
  paused: "游戏已暂停",
};

export function phaseLabel(phase: string | null): string {
  if (phase === null) return "等待开始";
  return phaseLabels[phase as GamePhase] ?? phase;
}
