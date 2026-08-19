import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  Check,
  ChevronRight,
  Clock3,
  Dumbbell,
  Headphones,
  ListRestart,
  LoaderCircle,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Trash2,
  Timer,
  UsersRound,
  Volume2,
  X,
} from "lucide-react";
import { useAppData } from "./AppDataContext";
import { dateKey, type Member, type TempoCue, type TempoPhase, type WorkoutPreset, type WorkoutSession } from "./types";

type TimerStage = "idle" | "preparing" | "phase" | "setRest" | "complete";
type WakeLockHandle = { release: () => Promise<void>; addEventListener?: (type: string, listener: () => void) => void };

const cueLabels: Record<TempoCue, string> = {
  lift: "上げる系",
  hold: "キープ系",
  lower: "下ろす系",
  rest: "休憩系",
};

const cueFrequency: Record<TempoCue, number> = { lift: 720, hold: 920, lower: 430, rest: 320 };

function elapsedClock(start: Date, end = new Date()): string {
  const seconds = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1_000));
  return [Math.floor(seconds / 3_600), Math.floor((seconds % 3_600) / 60), seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function MiniAvatar({ member }: { member: Member }) {
  return <span className={`avatar avatar-${member.color} avatar-small`}>{member.photoUrl ? <img src={member.photoUrl} alt="" /> : member.initials}</span>;
}

function WorkoutConfirm({ title, body, confirmLabel, danger = false, busy, onConfirm, onClose }: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  return <div className="modal-backdrop workout-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target && !busy) onClose(); }}>
    <section className="workout-confirm" role="dialog" aria-modal="true" aria-labelledby="workout-confirm-title">
      <span><Dumbbell size={21} /></span><p>トレーニング中</p><h2 id="workout-confirm-title">{title}</h2><small>{body}</small>
      <div><button disabled={busy} onClick={onClose}>戻る</button><button disabled={busy} className={danger ? "danger" : "primary"} onClick={() => void onConfirm()}>{busy ? <LoaderCircle className="spin" size={17} /> : confirmLabel}</button></div>
    </section>
  </div>;
}

function TrainingMembersPanel({ onClose }: { onClose: () => void }) {
  const { currentMember, members, plans, sessions } = useAppData();
  const today = dateKey();
  const others = members.filter((member) => member.id !== currentMember?.id);
  return <div className="modal-backdrop training-sheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="training-sheet" role="dialog" aria-modal="true" aria-labelledby="training-members-title">
      <header><div><p>トレーニングの合間に</p><h2 id="training-members-title">みんなの様子</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
      <div>{others.map((member) => {
        const session = sessions.find((item) => item.uid === member.id && item.date === today);
        const plan = plans.find((item) => item.uid === member.id && item.date === today);
        const state = session && !session.checkOutAt ? "いまジム" : session?.checkOutAt ? "完了" : plan?.status === "going" ? "行く予定" : plan?.status === "rest" ? "今日は休み" : "未回答";
        return <article key={member.id}><MiniAvatar member={member} /><p><strong>{member.name}</strong><small>{state}</small></p>{session && !session.checkOutAt && <span className="training-live-dot" />}</article>;
      })}{others.length === 0 && <p className="empty-row">ほかのメンバーはまだいません。</p>}</div>
    </section>
  </div>;
}

function TrainingActivityPanel({ onClose }: { onClose: () => void }) {
  const { activities, currentMember, members, markActivitiesRead } = useAppData();
  useEffect(() => { void markActivitiesRead(); }, [markActivitiesRead]);
  const visible = activities.filter((activity) => activity.actorUid !== currentMember?.id).slice(0, 20);
  const label = (type: string, name: string) => type === "check_in" ? `${name}さんがジムに着きました` : type === "check_out" ? `${name}さんがジムを出ました` : type === "plan_going" ? `${name}さんが行く予定です` : type === "plan_rest" ? `${name}さんは今日は休みです` : `${name}さんから応援が届きました`;
  return <div className="modal-backdrop training-sheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="training-sheet" role="dialog" aria-modal="true" aria-labelledby="training-activity-title">
      <header><div><p>みんなの動き</p><h2 id="training-activity-title">通知</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
      <div>{visible.map((activity) => {
        const actor = members.find((member) => member.id === activity.actorUid);
        if (!actor) return null;
        return <article key={activity.id}><MiniAvatar member={actor} /><p><strong>{label(activity.type, actor.name)}</strong><small>{activity.createdAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}</small></p></article>;
      })}{visible.length === 0 && <p className="empty-row">新しい通知はありません。</p>}</div>
    </section>
  </div>;
}

function PresetEditor({ initial, onClose }: { initial: WorkoutPreset; onClose: () => void }) {
  const { busy, saveWorkoutPreset } = useAppData();
  const [preset, setPreset] = useState<WorkoutPreset>(() => structuredClone(initial));
  const updateNumber = (key: "reps" | "sets" | "preparationSeconds" | "setRestSeconds", value: number) => setPreset((current) => ({ ...current, [key]: value }));
  const updatePhase = (index: number, patch: Partial<TempoPhase>) => setPreset((current) => ({ ...current, phases: current.phases.map((phase, phaseIndex) => phaseIndex === index ? { ...phase, ...patch } : phase) }));
  const movePhase = (index: number, offset: number) => setPreset((current) => {
    const next = [...current.phases];
    const target = index + offset;
    if (target < 0 || target >= next.length) return current;
    [next[index], next[target]] = [next[target], next[index]];
    return { ...current, phases: next };
  });
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (await saveWorkoutPreset(preset)) onClose();
  };
  return <form className="preset-editor" onSubmit={(event) => void save(event)}>
    <header><button type="button" onClick={onClose} aria-label="一覧に戻る"><ArrowLeft size={18} /></button><div><p>テンポ設定</p><h2>{initial.name ? "プリセットを編集" : "新しいプリセット"}</h2></div></header>
    <label className="preset-name">種目名<input required maxLength={30} value={preset.name} onChange={(event) => setPreset((current) => ({ ...current, name: event.target.value }))} placeholder="例：ベンチプレス" /></label>
    <div className="preset-number-grid">
      <label>回数<input type="number" min="1" max="100" value={preset.reps} onChange={(event) => updateNumber("reps", Number(event.target.value))} /></label>
      <label>セット<input type="number" min="1" max="20" value={preset.sets} onChange={(event) => updateNumber("sets", Number(event.target.value))} /></label>
      <label>準備<input type="number" min="0" max="30" value={preset.preparationSeconds} onChange={(event) => updateNumber("preparationSeconds", Number(event.target.value))} /><small>秒</small></label>
      <label>セット休憩<input type="number" min="0" max="600" value={preset.setRestSeconds} onChange={(event) => updateNumber("setRestSeconds", Number(event.target.value))} /><small>秒</small></label>
    </div>
    <div className="phase-editor-title"><div><strong>1回の動作</strong><small>上から順に音で案内します</small></div><button type="button" onClick={() => setPreset((current) => ({ ...current, phases: [...current.phases, { id: crypto.randomUUID(), label: "新しい動作", seconds: 2, cue: "hold" }] }))}><Plus size={15} />追加</button></div>
    <div className="phase-editor-list">{preset.phases.map((phase, index) => <article key={phase.id}>
      <span>{index + 1}</span>
      <div><input aria-label={`${index + 1}番目の動作名`} value={phase.label} onChange={(event) => updatePhase(index, { label: event.target.value })} /><select aria-label={`${index + 1}番目の音`} value={phase.cue} onChange={(event) => updatePhase(index, { cue: event.target.value as TempoCue })}>{Object.entries(cueLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div>
      <label><input aria-label={`${index + 1}番目の秒数`} type="number" min="0.5" max="120" step="0.5" value={phase.seconds} onChange={(event) => updatePhase(index, { seconds: Number(event.target.value) })} /><small>秒</small></label>
      <div className="phase-order"><button type="button" disabled={index === 0} onClick={() => movePhase(index, -1)} aria-label="上へ"><ArrowUp size={13} /></button><button type="button" disabled={index === preset.phases.length - 1} onClick={() => movePhase(index, 1)} aria-label="下へ"><ArrowDown size={13} /></button><button type="button" disabled={preset.phases.length === 1} onClick={() => setPreset((current) => ({ ...current, phases: current.phases.filter((_, phaseIndex) => phaseIndex !== index) }))} aria-label="動作を削除"><Trash2 size={13} /></button></div>
    </article>)}</div>
    <button disabled={busy} className="preset-save" type="submit">この設定を保存</button>
  </form>;
}

export function WorkoutPresetManager({ onClose }: { onClose: () => void }) {
  const { workoutPresets, busy, deleteWorkoutPreset } = useAppData();
  const [editing, setEditing] = useState<WorkoutPreset | null>(null);
  if (editing) return <div className="modal-backdrop preset-backdrop"><section className="preset-manager" role="dialog" aria-modal="true"><PresetEditor initial={editing} onClose={() => setEditing(null)} /></section></div>;
  const createPreset = () => setEditing({ id: crypto.randomUUID(), name: "", reps: 10, sets: 3, preparationSeconds: 5, setRestSeconds: 60, builtIn: false, phases: [{ id: crypto.randomUUID(), label: "上げる", seconds: 2, cue: "lift" }, { id: crypto.randomUUID(), label: "下ろす", seconds: 3, cue: "lower" }] });
  return <div className="modal-backdrop preset-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="preset-manager" role="dialog" aria-modal="true" aria-labelledby="preset-manager-title">
      <header><div><p>自分のテンポ</p><h2 id="preset-manager-title">種目プリセット</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
      <button className="new-preset" onClick={createPreset}><Plus size={17} />新しいプリセットを作る</button>
      <div className="preset-manager-list">{workoutPresets.map((preset) => <article key={preset.id}><div><strong>{preset.name}</strong><span>{preset.reps}回 × {preset.sets}セット　休憩{preset.setRestSeconds}秒</span><small>{preset.phases.map((phase) => `${phase.label}${phase.seconds}秒`).join(" → ")}</small></div><button onClick={() => setEditing(preset)} aria-label={`${preset.name}を編集`}><Pencil size={16} /></button>{!preset.builtIn && <button disabled={busy} onClick={() => void deleteWorkoutPreset(preset.id)} aria-label={`${preset.name}を削除`}><Trash2 size={15} /></button>}</article>)}</div>
    </section>
  </div>;
}

export function WorkoutMode({ session }: { session: WorkoutSession }) {
  const { currentMember, workoutPresets, activities, sessions, busy, checkOut, cancelCheckIn, recordExerciseSet } = useAppData();
  const [now, setNow] = useState(() => new Date());
  const [activePane, setActivePane] = useState<"stay" | "interval">("stay");
  const [selectedId, setSelectedId] = useState(workoutPresets[0]?.id ?? "");
  const [stage, setStage] = useState<TimerStage>("idle");
  const [paused, setPaused] = useState(false);
  const [phaseIndex, setPhaseIndex] = useState(0);
  const [repNumber, setRepNumber] = useState(1);
  const [setNumber, setSetNumber] = useState(1);
  const [remainingMs, setRemainingMs] = useState(0);
  const [confirmation, setConfirmation] = useState<"checkout" | "cancel" | null>(null);
  const [showPeople, setShowPeople] = useState(false);
  const [showActivities, setShowActivities] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [soundTesting, setSoundTesting] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [showLongStay, setShowLongStay] = useState(false);
  const selected = workoutPresets.find((preset) => preset.id === selectedId) ?? workoutPresets[0];
  const deadlineRef = useRef(Number.POSITIVE_INFINITY);
  const audioRef = useRef<AudioContext | null>(null);
  const wakeLockRef = useRef<WakeLockHandle | null>(null);
  const countdownCueRef = useRef<number | null>(null);

  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 1_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    const elapsed = now.getTime() - session.checkInAt.getTime();
    const key = `long-stay-reminder-${session.id}`;
    const lastShown = Number(localStorage.getItem(key) ?? 0);
    if (elapsed >= 3 * 60 * 60 * 1_000 && now.getTime() - lastShown >= 60 * 60 * 1_000) {
      localStorage.setItem(key, String(now.getTime()));
      setShowLongStay(true);
    }
  }, [now, session.checkInAt, session.id]);

  const ensureAudio = useCallback(async () => {
    const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    audioRef.current ??= new AudioContextClass();
    if (audioRef.current.state === "suspended") await audioRef.current.resume();
    return audioRef.current;
  }, []);

  const playTone = useCallback(async (frequency: number, duration = 0.11, volume = 0.13) => {
    const context = await ensureAudio();
    if (!context) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = frequency;
    oscillator.type = "sine";
    gain.gain.setValueAtTime(volume, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + duration);
  }, [ensureAudio]);

  const releaseWakeLock = useCallback(async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    setWakeLockActive(false);
    if (lock) await lock.release().catch(() => undefined);
  }, []);

  const requestWakeLock = useCallback(async () => {
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockHandle> } }).wakeLock;
    if (!wakeLock || document.visibilityState !== "visible" || wakeLockRef.current) return;
    try {
      const handle = await wakeLock.request("screen");
      wakeLockRef.current = handle;
      setWakeLockActive(true);
      handle.addEventListener?.("release", () => { wakeLockRef.current = null; setWakeLockActive(false); });
    } catch { setWakeLockActive(false); }
  }, []);

  const beginCountdown = useCallback((nextStage: TimerStage, seconds: number, cue?: TempoCue) => {
    const duration = Math.max(0.05, seconds) * 1_000;
    deadlineRef.current = performance.now() + duration;
    countdownCueRef.current = null;
    setRemainingMs(duration);
    setStage(nextStage);
    if (cue) void playTone(cueFrequency[cue]);
  }, [playTone]);

  const finishSet = useCallback(() => {
    if (!selected) return;
    void recordExerciseSet(session.id, selected, selected.reps);
    void playTone(1_020, 0.16, 0.16);
    if (setNumber < selected.sets) beginCountdown("setRest", selected.setRestSeconds || 0.1, "rest");
    else {
      setStage("complete");
      setRemainingMs(0);
      void releaseWakeLock();
      window.setTimeout(() => void playTone(1_260, 0.2, 0.16), 180);
    }
  }, [beginCountdown, playTone, recordExerciseSet, releaseWakeLock, selected, session.id, setNumber]);

  const advance = useCallback(() => {
    if (!selected) return;
    deadlineRef.current = Number.POSITIVE_INFINITY;
    if (stage === "preparing") {
      setPhaseIndex(0);
      beginCountdown("phase", selected.phases[0].seconds, selected.phases[0].cue);
      return;
    }
    if (stage === "phase") {
      if (phaseIndex < selected.phases.length - 1) {
        const next = phaseIndex + 1;
        setPhaseIndex(next);
        beginCountdown("phase", selected.phases[next].seconds, selected.phases[next].cue);
      } else if (repNumber < selected.reps) {
        setRepNumber((value) => value + 1);
        setPhaseIndex(0);
        beginCountdown("phase", selected.phases[0].seconds, selected.phases[0].cue);
      } else finishSet();
      return;
    }
    if (stage === "setRest") {
      setSetNumber((value) => value + 1);
      setRepNumber(1);
      setPhaseIndex(0);
      beginCountdown("phase", selected.phases[0].seconds, selected.phases[0].cue);
    }
  }, [beginCountdown, finishSet, phaseIndex, repNumber, selected, stage]);

  useEffect(() => {
    if (stage === "idle" || stage === "complete" || paused) return;
    const timer = window.setInterval(() => {
      const left = Math.max(0, deadlineRef.current - performance.now());
      setRemainingMs(left);
      const whole = Math.ceil(left / 1_000);
      if (whole <= 3 && whole > 0 && countdownCueRef.current !== whole) {
        countdownCueRef.current = whole;
        void playTone(860, 0.045, 0.07);
      }
      if (left <= 0) advance();
    }, 50);
    return () => window.clearInterval(timer);
  }, [advance, paused, playTone, stage]);

  useEffect(() => {
    if (stage !== "idle" && stage !== "complete" && !paused) void requestWakeLock();
    else void releaseWakeLock();
  }, [paused, releaseWakeLock, requestWakeLock, stage]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && stage !== "idle" && stage !== "complete" && !paused) void requestWakeLock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { document.removeEventListener("visibilitychange", onVisibility); void releaseWakeLock(); };
  }, [paused, releaseWakeLock, requestWakeLock, stage]);

  const start = async () => {
    if (!selected) return;
    await ensureAudio();
    setRepNumber(1); setSetNumber(1); setPhaseIndex(0); setPaused(false);
    if (selected.preparationSeconds > 0) beginCountdown("preparing", selected.preparationSeconds, "rest");
    else beginCountdown("phase", selected.phases[0].seconds, selected.phases[0].cue);
  };

  const togglePause = async () => {
    if (!paused) {
      setRemainingMs(Math.max(0, deadlineRef.current - performance.now()));
      setPaused(true);
      await releaseWakeLock();
    } else {
      await ensureAudio();
      deadlineRef.current = performance.now() + remainingMs;
      setPaused(false);
    }
  };

  const rewind = () => {
    if (!selected || stage !== "phase") return;
    if (phaseIndex > 0) {
      const previous = phaseIndex - 1;
      setPhaseIndex(previous);
      beginCountdown("phase", selected.phases[previous].seconds, selected.phases[previous].cue);
    } else if (repNumber > 1) {
      const previous = selected.phases.length - 1;
      setRepNumber((value) => value - 1);
      setPhaseIndex(previous);
      beginCountdown("phase", selected.phases[previous].seconds, selected.phases[previous].cue);
    } else beginCountdown("phase", selected.phases[0].seconds, selected.phases[0].cue);
  };

  const testSound = async () => {
    setSoundTesting(true);
    await ensureAudio();
    await playTone(720, 0.12, 0.14);
    window.setTimeout(() => void playTone(430, 0.12, 0.14), 300);
    window.setTimeout(() => { void playTone(1_020, 0.18, 0.16); setSoundTesting(false); }, 600);
  };

  const resetToSelection = () => { setStage("idle"); setPaused(false); setRemainingMs(0); setRepNumber(1); setSetNumber(1); setPhaseIndex(0); };
  const currentPhase = selected?.phases[phaseIndex];
  const stageLabel = stage === "preparing" ? "準備してください" : stage === "setRest" ? "セット間の休憩" : currentPhase?.label ?? "テンポガイド";
  const stageCue = stage === "setRest" || stage === "preparing" ? "rest" : currentPhase?.cue ?? "hold";
  const phaseDuration = stage === "preparing" ? selected?.preparationSeconds ?? 1 : stage === "setRest" ? selected?.setRestSeconds ?? 1 : currentPhase?.seconds ?? 1;
  const progress = Math.max(0, Math.min(100, 100 - (remainingMs / (phaseDuration * 1_000)) * 100));
  const unread = activities.filter((activity) => activity.actorUid !== currentMember?.id && (!currentMember?.lastReadActivityAt || activity.createdAt > currentMember.lastReadActivityAt)).length;
  const activeMemberCount = sessions.filter((item) => item.date === dateKey(now) && !item.checkOutAt).length;
  const intervalRunning = stage !== "idle" && stage !== "complete";

  return <main className="training-screen">
    <header className="training-topbar"><div><span className="live-pulse" /><p>チェックイン中<strong>{session.checkInAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}から</strong></p></div><nav><button onClick={() => setShowPeople(true)} aria-label="みんなの様子"><UsersRound size={18} /></button><button className="training-bell" onClick={() => setShowActivities(true)} aria-label={`通知${unread ? `${unread}件` : ""}`}><Bell size={18} />{unread > 0 && <span>{Math.min(9, unread)}</span>}</button></nav></header>

    <div className="training-pane-scroll">
    {activePane === "stay" ? <section className="training-stay-home">
      <div className="stay-heading"><p>現在の滞在時間</p><h1>{elapsedClock(session.checkInAt, now)}</h1><span><span className="live-pulse" />いまジムにいます</span></div>
      <div className="stay-time-details"><span><small>到着時刻</small><strong>{session.checkInAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}</strong></span><span><small>完了したセット</small><strong>{session.setLogs.length}</strong></span></div>
      {intervalRunning && <button className="running-interval-card" onClick={() => setActivePane("interval")}><span><Timer size={20} /></span><p><small>インターバル実行中</small><strong>{selected?.name}</strong></p><ChevronRight size={19} /></button>}
      <button className="stay-members-card" onClick={() => setShowPeople(true)}><span><UsersRound size={20} /></span><p><small>現在のジム</small><strong>{activeMemberCount}人がチェックイン中</strong></p><ChevronRight size={18} /></button>
      <div className="stay-guidance"><Clock3 size={17} /><p><strong>トレーニング中はこの画面のままでOK</strong><small>テンポ機能を使うときだけ、下の「インターバル」を開いてください。</small></p></div>
      <button className="stay-checkout" onClick={() => setConfirmation("checkout")}>ジムを出る</button>
      <button className="cancel-training-arrival" onClick={() => setConfirmation("cancel")}>チェックインを取り消す</button>
    </section> : stage === "idle" ? <section className="workout-launcher">
      <div className="launcher-heading"><p>今日の種目</p><h1>テンポを選んで始める</h1><span>音に合わせて、焦らず丁寧に動きましょう。</span></div>
      <div className="preset-picker">{workoutPresets.map((preset) => <button key={preset.id} className={selected?.id === preset.id ? "selected" : ""} onClick={() => setSelectedId(preset.id)}><span><Dumbbell size={17} /></span><p><strong>{preset.name}</strong><small>{preset.reps}回 × {preset.sets}セット</small></p><ChevronRight size={17} /></button>)}</div>
      {selected && <section className="selected-preset"><header><div><p>選択中</p><h2>{selected.name}</h2></div><button onClick={() => setShowPresets(true)}><Pencil size={14} />編集</button></header><div className="tempo-route">{selected.phases.map((phase, index) => <span key={phase.id} className={`cue-${phase.cue}`}><small>{index + 1}</small>{phase.label}<strong>{phase.seconds}秒</strong></span>)}</div><footer><span>準備 {selected.preparationSeconds}秒</span><span>セット休憩 {selected.setRestSeconds}秒</span></footer></section>}
      <button className="sound-test" disabled={soundTesting} onClick={() => void testSound()}><Headphones size={18} /><span><strong>{soundTesting ? "再生中…" : "イヤホンの音を確認"}</strong><small>開始前に音量を調整してください</small></span><Volume2 size={17} /></button>
      <button className="start-tempo" disabled={!selected} onClick={() => void start()}><Play size={24} fill="currentColor" /><span><small>画面を点灯したまま</small>テンポガイドを開始</span><ArrowRight size={22} /></button>
    </section> : stage === "complete" ? <section className="workout-complete">
      <span><Check size={30} /></span><p>プリセット完了</p><h1>{selected?.name}</h1><strong>{selected?.reps}回 × {selected?.sets}セット</strong><small>完了したセットを今日の記録に保存しました。</small><button onClick={resetToSelection}><Plus size={18} />別の種目を始める</button><button className="complete-checkout" onClick={() => setConfirmation("checkout")}>今日のトレーニングを終える</button>
    </section> : <section className={`tempo-player cue-${stageCue} ${paused ? "is-paused" : ""}`}>
      <header><p>{selected?.name}</p><span>{wakeLockActive ? "画面点灯中" : "画面を開いたまま使ってください"}</span></header>
      <div className="tempo-counts"><span>SET <strong>{setNumber}</strong> / {selected?.sets}</span><span>REP <strong>{repNumber}</strong> / {selected?.reps}</span></div>
      <div className="phase-display"><p>{paused ? "一時停止中" : stageLabel}</p><strong>{(remainingMs / 1_000).toFixed(1)}</strong><small>秒</small><div><span style={{ width: `${progress}%` }} /></div></div>
      {stage === "phase" && <div className="phase-dots">{selected?.phases.map((phase, index) => <span className={index === phaseIndex ? "current" : index < phaseIndex ? "done" : ""} key={phase.id}>{phase.label}</span>)}</div>}
      <button className="pause-tempo" onClick={() => void togglePause()}>{paused ? <Play size={23} fill="currentColor" /> : <Pause size={23} fill="currentColor" />}<span>{paused ? "再開する" : "一時停止"}</span></button>
      <div className="tempo-secondary"><button disabled={stage !== "phase"} onClick={rewind}><RotateCcw size={17} />1段階戻る</button><button onClick={advance}><SkipForward size={17} />スキップ</button></div>
      <button className="change-exercise" onClick={resetToSelection}><ListRestart size={16} />種目を選び直す</button>
    </section>}

    {activePane === "interval" && <footer className="training-session-footer"><span>完了したセット <strong>{session.setLogs.length}</strong></span><span>到着 {session.checkInAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}</span></footer>}
    </div>
    <nav className="training-tabs" aria-label="チェックイン中のメニュー">
      <button className={activePane === "stay" ? "selected" : ""} onClick={() => setActivePane("stay")}><Clock3 size={20} /><span>滞在状況</span></button>
      <button className={activePane === "interval" ? "selected" : ""} onClick={() => setActivePane("interval")}><Dumbbell size={20} /><span>インターバル</span>{intervalRunning && <i />}</button>
    </nav>
    {confirmation === "checkout" && <WorkoutConfirm title="ジムを出ますか？" body="現在の時刻で終了し、完了した種目と滞在時間を保存します。" confirmLabel="ジムを出る" busy={busy} onClose={() => setConfirmation(null)} onConfirm={async () => { await checkOut(); setConfirmation(null); }} />}
    {confirmation === "cancel" && <WorkoutConfirm title="チェックインを取り消しますか？" body="間違えて到着を押した場合に使います。今回のセット記録も削除されます。" confirmLabel="記録を取り消す" danger busy={busy} onClose={() => setConfirmation(null)} onConfirm={async () => { await cancelCheckIn(); setConfirmation(null); }} />}
    {showLongStay && !confirmation && <WorkoutConfirm title="まだジムにいますか？" body="チェックインから3時間以上たっています。退出の押し忘れでなければ、そのまま続けて大丈夫です。" confirmLabel="退出を確認" busy={busy} onClose={() => setShowLongStay(false)} onConfirm={async () => { setShowLongStay(false); setConfirmation("checkout"); }} />}
    {showPeople && <TrainingMembersPanel onClose={() => setShowPeople(false)} />}
    {showActivities && <TrainingActivityPanel onClose={() => setShowActivities(false)} />}
    {showPresets && <WorkoutPresetManager onClose={() => setShowPresets(false)} />}
  </main>;
}
