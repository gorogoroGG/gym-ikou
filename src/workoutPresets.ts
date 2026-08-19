import type { TempoCue, TempoPhase, WorkoutPreset } from "./types";

function phase(id: string, label: string, seconds: number, cue: TempoCue): TempoPhase {
  return { id, label, seconds, cue };
}

export const defaultWorkoutPresets: WorkoutPreset[] = [
  {
    id: "bench-press",
    name: "ベンチプレス",
    reps: 10,
    sets: 3,
    preparationSeconds: 5,
    setRestSeconds: 90,
    builtIn: true,
    phases: [
      phase("lift", "上げる", 5, "lift"),
      phase("hold", "キープ", 1, "hold"),
      phase("lower", "下ろす", 3, "lower"),
      phase("rep-rest", "次の回まで", 3, "rest"),
    ],
  },
  {
    id: "squat",
    name: "スクワット",
    reps: 10,
    sets: 3,
    preparationSeconds: 5,
    setRestSeconds: 90,
    builtIn: true,
    phases: [
      phase("lower", "しゃがむ", 3, "lower"),
      phase("hold", "止める", 1, "hold"),
      phase("lift", "立ち上がる", 2, "lift"),
      phase("rep-rest", "整える", 2, "rest"),
    ],
  },
  {
    id: "dumbbell-curl",
    name: "ダンベルカール",
    reps: 12,
    sets: 3,
    preparationSeconds: 5,
    setRestSeconds: 60,
    builtIn: true,
    phases: [
      phase("lift", "上げる", 2, "lift"),
      phase("hold", "絞る", 1, "hold"),
      phase("lower", "ゆっくり下ろす", 3, "lower"),
      phase("rep-rest", "次の回まで", 1, "rest"),
    ],
  },
  {
    id: "plank",
    name: "プランク",
    reps: 1,
    sets: 3,
    preparationSeconds: 5,
    setRestSeconds: 45,
    builtIn: true,
    phases: [phase("hold", "姿勢をキープ", 30, "hold")],
  },
];

export function mergeWorkoutPresets(overrides: WorkoutPreset[]): WorkoutPreset[] {
  const byId = new Map(defaultWorkoutPresets.map((preset) => [preset.id, preset]));
  overrides.forEach((preset) => byId.set(preset.id, preset));
  return Array.from(byId.values());
}
