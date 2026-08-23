import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
  ArrowRight,
  Bell,
  Camera,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  Check,
  ChevronRight,
  Clock3,
  Dumbbell,
  Flame,
  History,
  House,
  LoaderCircle,
  Link2,
  LogIn,
  LogOut,
  MailPlus,
  MapPin,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  ShieldCheck,
  Share2,
  Sparkles,
  Target,
  TimerReset,
  Ban,
  Copy,
  TrendingUp,
  Trophy,
  Trash2,
  UserRound,
  UsersRound,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { firebaseHostingUrl } from "./firebase";
import { disablePushNotifications, enablePushNotifications, listenForForegroundPush, pushState, type PushState } from "./pushNotifications";
import { useAppData } from "./AppDataContext";
import { WorkoutMode, WorkoutPresetManager } from "./WorkoutMode";
import {
  dateKey,
  formatDuration,
  minutesForSession,
  startOfMonth,
  type Member,
  type RankingEntry,
  type WorkoutSession,
} from "./types";

type TabId = "home" | "ranking" | "history" | "settings";

const tabs: { id: TabId; label: string; icon: ComponentType<{ size?: number; strokeWidth?: number }> }[] = [
  { id: "home", label: "今日", icon: House },
  { id: "ranking", label: "ランキング", icon: ChartNoAxesColumnIncreasing },
  { id: "history", label: "履歴", icon: History },
  { id: "settings", label: "設定", icon: Settings },
];

const weekdayLabels = ["日", "月", "火", "水", "木", "金", "土"];

function useLockViewportGestures() {
  useEffect(() => {
    const preventGesture = (event: Event) => event.preventDefault();
    const preventMultiTouch = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault();
    };

    // iOS Safariはviewport設定だけではピンチ操作を許す場合がある。
    document.addEventListener("gesturestart", preventGesture, { passive: false });
    document.addEventListener("gesturechange", preventGesture, { passive: false });
    document.addEventListener("gestureend", preventGesture, { passive: false });
    document.addEventListener("touchmove", preventMultiTouch, { passive: false });

    return () => {
      document.removeEventListener("gesturestart", preventGesture);
      document.removeEventListener("gesturechange", preventGesture);
      document.removeEventListener("gestureend", preventGesture);
      document.removeEventListener("touchmove", preventMultiTouch);
    };
  }, []);
}

function Avatar({ member, size = "normal" }: { member: Member; size?: "small" | "normal" | "large" }) {
  return <span className={`avatar avatar-${member.color} avatar-${size}`}>{member.photoUrl ? <img src={member.photoUrl} alt="" /> : member.initials}</span>;
}

function ScreenHeader({ title, eyebrow, action }: { title: string; eyebrow: string; action?: React.ReactNode }) {
  return (
    <header className="screen-header">
      <div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1></div>
      {action}
    </header>
  );
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function elapsedClock(start: Date, end = new Date()): string {
  const totalSeconds = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

function monthSessions(sessions: WorkoutSession[], date = new Date()): WorkoutSession[] {
  const start = startOfMonth(date).getTime();
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
  return sessions.filter((session) => session.checkInAt.getTime() >= start && session.checkInAt.getTime() < end);
}

function rankingFor(members: Member[], sessions: WorkoutSession[]): RankingEntry[] {
  const currentSessions = monthSessions(sessions);
  return members.map((member) => {
    const owned = currentSessions.filter((session) => session.uid === member.id);
    return {
      member,
      count: owned.length,
      minutes: owned.filter((session) => session.checkOutAt).reduce((sum, session) => sum + minutesForSession(session), 0),
    };
  });
}

function weekStart(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const mondayOffset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - mondayOffset);
  return start;
}

function weeklyStreak(sessions: WorkoutSession[], now = new Date()): number {
  const visitedWeeks = new Set(sessions.map((session) => dateKey(weekStart(session.checkInAt))));
  const cursor = weekStart(now);
  if (!visitedWeeks.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 7);
  let streak = 0;
  while (visitedWeeks.has(dateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 7);
  }
  return streak;
}

function activityText(type: string, actorName: string, targetName?: string, emoji?: string | null): string {
  if (type === "plan_going") return `${actorName}さんが「行く」にしました`;
  if (type === "plan_rest") return `${actorName}さんが今日は休む予定です`;
  if (type === "check_in") return `${actorName}さんがジムに着きました`;
  if (type === "check_out") return `${actorName}さんがジムを出ました`;
  if (type === "cheer") return `${actorName}さんが${targetName ?? "仲間"}さんに ${emoji ?? "🔥"} を送りました`;
  return `${actorName}さんの更新があります`;
}

function relativeTime(date: Date, now = new Date()): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1_000));
  if (seconds < 60) return "たった今";
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}分前`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}時間前`;
  return `${Math.floor(seconds / 86_400)}日前`;
}

function ActivityPanel({ onClose }: { onClose: () => void }) {
  const { activities, currentMember, members, markActivitiesRead } = useAppData();
  const visible = activities.filter((activity) => activity.actorUid !== currentMember?.id);
  useEffect(() => {
    void markActivitiesRead();
  }, [markActivitiesRead]);
  return (
    <div className="modal-backdrop activity-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="activity-panel" role="dialog" aria-modal="true" aria-labelledby="activity-title">
        <header><div><p>みんなの動き</p><h2 id="activity-title">通知</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
        <div className="activity-list">
          {visible.map((activity) => {
            const actor = members.find((member) => member.id === activity.actorUid);
            const target = members.find((member) => member.id === activity.targetUid);
            if (!actor) return null;
            return <article key={activity.id}><Avatar member={actor} size="small" /><div><strong>{activityText(activity.type, actor.name, target?.name, activity.emoji)}</strong><span>{relativeTime(activity.createdAt)}</span></div></article>;
          })}
          {visible.length === 0 && <p className="empty-row">まだ通知はありません。みんなの予定や到着がここに表示されます。</p>}
        </div>
      </section>
    </div>
  );
}

function HomeScreen() {
  const { currentMember, members, plans, sessions, activities, reactions, busy, setTodayPlan, clearTodayPlan, checkIn, toggleReaction } = useAppData();
  const now = useNow();
  const [showActivities, setShowActivities] = useState(false);
  const [snackbar, setSnackbar] = useState<{ message: string; previous: { status: "going" | "rest"; plannedTime: string | null } | null } | null>(null);
  const currentId = currentMember?.id ?? "";

  const today = dateKey(now);
  const currentPlan = plans.find((plan) => plan.uid === currentId && plan.date === today);
  const currentStatus = currentPlan?.status ?? null;
  const todaySession = sessions.find((session) => session.uid === currentId && session.date === today);
  const activeSession = todaySession && !todaySession.checkOutAt ? todaySession : null;
  const completedToday = todaySession?.checkOutAt ? todaySession : null;
  const currentMonthSessions = monthSessions(sessions, now).filter((session) => session.uid === currentId);
  const currentMinutes = currentMonthSessions.filter((session) => session.checkOutAt).reduce((sum, session) => sum + minutesForSession(session), 0);

  const allPeople = members.map((member) => {
    const todayRecord = sessions.find((session) => session.uid === member.id && session.date === today);
    const active = todayRecord && !todayRecord.checkOutAt ? todayRecord : null;
    const plan = plans.find((item) => item.uid === member.id && item.date === today);
    if (active) return { member, kind: "inside" as const, state: "いまジムにいる", detail: elapsedClock(active.checkInAt, now) };
    if (todayRecord?.checkOutAt) return { member, kind: "complete" as const, state: "今日のジム完了", detail: formatDuration(minutesForSession(todayRecord)) };
    if (plan?.status === "going") return { member, kind: "going" as const, state: "行く予定", detail: plan.plannedTime ? `${plan.plannedTime}ごろ` : "時間は未定" };
    if (plan?.status === "rest") return { member, kind: "rest" as const, state: "行かない予定", detail: "今日は休む" };
    return { member, kind: "unanswered" as const, state: "まだ未回答", detail: "予定待ち" };
  });
  const people = allPeople.filter((person) => person.member.id !== currentId);
  const groups = [
    { id: "inside", label: "いまジムにいる", people: people.filter((person) => person.kind === "inside") },
    { id: "going", label: "行く予定", people: people.filter((person) => person.kind === "going") },
    { id: "complete", label: "ジムから帰った", people: people.filter((person) => person.kind === "complete") },
    { id: "rest", label: "今日は行かない", people: people.filter((person) => person.kind === "rest") },
    { id: "unanswered", label: "まだ未回答", people: people.filter((person) => person.kind === "unanswered") },
  ];
  const statusBoard = [
    { id: "rest", label: "今日は行かない", shortLabel: "休み", icon: TimerReset, people: allPeople.filter((person) => person.kind === "rest") },
    { id: "going", label: "行く予定", shortLabel: "予定", icon: ArrowRight, people: allPeople.filter((person) => person.kind === "going") },
    { id: "inside", label: "いまジムにいる", shortLabel: "滞在中", icon: Dumbbell, people: allPeople.filter((person) => person.kind === "inside") },
    { id: "complete", label: "ジムから帰った", shortLabel: "完了", icon: Check, people: allPeople.filter((person) => person.kind === "complete") },
  ];
  const unansweredPeople = allPeople.filter((person) => person.kind === "unanswered");
  const answeredCount = allPeople.filter((person) => person.kind !== "unanswered").length;
  const unreadCount = activities.filter((activity) => activity.actorUid !== currentId && (!currentMember?.lastReadActivityAt || activity.createdAt > currentMember.lastReadActivityAt)).length;
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日　${weekdayLabels[now.getDay()]}曜日`;

  useEffect(() => {
    if (!snackbar) return;
    const timer = window.setTimeout(() => setSnackbar(null), 4_500);
    return () => window.clearTimeout(timer);
  }, [snackbar]);

  const changePlan = async (status: "going" | "rest") => {
    const previous = currentPlan ? { status: currentPlan.status, plannedTime: currentPlan.plannedTime } : null;
    await setTodayPlan(status);
    setSnackbar({ message: status === "going" ? "今日の予定を「行く」にしました" : "今日の予定を「行かない」にしました", previous });
  };

  const undoPlan = async () => {
    if (!snackbar) return;
    const previous = snackbar.previous;
    setSnackbar(null);
    if (previous) await setTodayPlan(previous.status, previous.plannedTime);
    else await clearTodayPlan();
  };

  if (!currentMember) return null;
  if (activeSession) return <WorkoutMode session={activeSession} />;

  return (
    <main className="screen home-screen">
      <div className="topbar">
        <div className="brand-mark"><span>ジム行く？</span></div>
        <button className="icon-button notification-button" aria-label={`通知${unreadCount ? `${unreadCount}件` : ""}`} onClick={() => setShowActivities(true)}><Bell size={19} />{unreadCount > 0 && <span>{Math.min(unreadCount, 9)}</span>}</button>
      </div>

      <section className="hello-row">
        <div><p className="eyebrow">{dateLabel}</p><h1>今日はどうする？</h1></div>
        <Avatar member={currentMember} size="large" />
      </section>

      {completedToday ? (
        <section className="gym-state-card is-complete">
          <span className="complete-icon"><Check size={26} /></span>
          <p>本日の記録</p>
          <h2>今日はカウント済みです</h2>
          <strong>{formatDuration(minutesForSession(completedToday))}</strong>
          <small>{completedToday.checkInAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} — {completedToday.checkOutAt?.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}</small>
          <div className="complete-note">到着ボタンは明日また表示されます</div>
        </section>
      ) : currentStatus === "going" ? (
        <section className="gym-state-card is-going">
          <div className="plan-state-heading"><span><MapPin size={17} />今日の予定</span><strong>ジムに行く</strong><p>着いたら下のボタンを押してください。</p></div>
          <button disabled={busy} className="arrive-button" onClick={() => void checkIn()}><span className="action-icon">{busy ? <LoaderCircle className="spin" size={20} /> : <Dumbbell size={22} />}</span><span><small>到着時刻を記録</small>ジムに着いた</span><ArrowRight size={22} /></button>
          <button disabled={busy} className="switch-plan-button" onClick={() => void changePlan("rest")}><TimerReset size={16} />行かない予定に変更</button>
        </section>
      ) : currentStatus === "rest" ? (
        <section className="gym-state-card is-rest">
          <div className="plan-state-heading"><span><TimerReset size={17} />今日の予定</span><strong>今日は行かない</strong><p>予定が変わっても、すぐ切り替えられます。</p></div>
          <button disabled={busy} className="change-to-going-button" onClick={() => void changePlan("going")}><Zap size={19} /><span><small>予定を変更</small>やっぱりジムに行く</span><ArrowRight size={21} /></button>
        </section>
      ) : (
        <section className="gym-state-card is-unanswered">
          <div className="question-heading"><span>今日の予定</span><h2>ジム、どうする？</h2><p>いまの気分で選んでOK。あとから変更できます。</p></div>
          <div className="first-plan-actions" role="group" aria-label="今日の予定">
            <button disabled={busy} className="choose-going" onClick={() => void changePlan("going")}><Zap size={20} /><span><small>今日は</small>ジムに行く</span><ArrowRight size={20} /></button>
            <button disabled={busy} className="choose-rest" onClick={() => void changePlan("rest")}><TimerReset size={18} />今日は行かない</button>
          </div>
        </section>
      )}

      <section className="section-block">
        <div className="section-title">
          <div><span className="mini-live" /><h2>今日のメンバー</h2></div>
          <span className="count-pill">回答 {answeredCount}/{members.length}人</span>
        </div>
        <div className="status-board" aria-label="今日のメンバー状況">
          {statusBoard.map((group) => {
            const StatusIcon = group.icon;
            return <section className={`status-board-card status-${group.id}`} key={group.id}>
              <header><span><StatusIcon size={17} /></span><p><small>{group.shortLabel}</small><strong>{group.label}</strong></p><b>{group.people.length}</b></header>
              <div>{group.people.map((person) => <span className="status-person-chip" key={person.member.id}><Avatar member={person.member} size="small" /><em>{person.member.name}{person.member.id === currentId ? "（自分）" : ""}</em></span>)}{group.people.length === 0 && <small className="status-empty">該当者なし</small>}</div>
            </section>;
          })}
        </div>
        {unansweredPeople.length > 0 && <div className="unanswered-strip"><MoreHorizontal size={16} /><span>未回答</span><div>{unansweredPeople.map((person) => <span key={person.member.id}><Avatar member={person.member} size="small" />{person.member.name}</span>)}</div></div>}
        <div className="status-flow-hint" aria-hidden="true"><span>予定</span><i /><span>ジムにいる</span><i /><span>帰宅</span></div>
        <div className="member-groups status-details">
          {groups.filter((group) => group.people.length > 0).map((group) => <section className={`member-group group-${group.id}`} key={group.id}>
            <header><strong>{group.label}</strong><span>{group.people.length}</span></header>
            <div>{group.people.map((person) => {
              const memberReactions = reactions.filter((reaction) => reaction.targetUid === person.member.id);
              return <article className="member-status-row" key={person.member.id}>
                <div className="person-avatar-wrap"><Avatar member={person.member} size="small" />{person.kind === "inside" && <span className="online-dot" />}</div>
                <p><strong>{person.member.name}</strong><span>{person.state} · {person.detail}</span></p>
                <div className="cheer-actions" aria-label={`${person.member.name}さんを応援`}>
                  {["🔥", "💪", "👏"].map((emoji) => {
                    const count = memberReactions.filter((reaction) => reaction.emoji === emoji).length;
                    const mine = memberReactions.some((reaction) => reaction.emoji === emoji && reaction.actorUid === currentMember.id);
                    return <button className={mine ? "selected" : ""} disabled={busy} key={emoji} onClick={() => void toggleReaction(person.member.id, emoji)}>{emoji}{count > 0 && <small>{count}</small>}</button>;
                  })}
                </div>
              </article>;
            })}</div>
          </section>)}
          {people.length === 0 && <p className="empty-row">ほかのメンバーが参加すると、ここに表示されます。</p>}
        </div>
      </section>

      <section className="mini-stats">
        <div><span className="stat-icon"><TrendingUp size={18} /></span><p>今月の回数<strong>{currentMonthSessions.length}<small>回</small></strong></p></div>
        <div><span className="stat-icon"><Clock3 size={18} /></span><p>合計時間<strong>{formatDuration(currentMinutes)}</strong></p></div>
      </section>
      {showActivities && <ActivityPanel onClose={() => setShowActivities(false)} />}
      {snackbar && <div className="snackbar" role="status"><span><Check size={16} />{snackbar.message}</span><button onClick={() => void undoPlan()}>元に戻す</button></div>}
    </main>
  );
}

function RankingScreen() {
  const { currentMember, members, sessions } = useAppData();
  const [metric, setMetric] = useState<"count" | "time">("count");
  const now = new Date();
  const entries = useMemo(() => rankingFor(members, sessions).sort((a, b) => metric === "count" ? b.count - a.count || b.minutes - a.minutes : b.minutes - a.minutes || b.count - a.count), [members, metric, sessions]);
  const totalVisits = entries.reduce((sum, item) => sum + item.count, 0);
  const groupGoal = members.reduce((sum, member) => sum + member.monthlyGoal, 0) || 1;
  const progress = Math.min(100, Math.round((totalVisits / groupGoal) * 100));
  const daysRemaining = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();

  return (
    <main className="screen ranking-screen">
      <ScreenHeader title="ランキング" eyebrow={`${now.getMonth() + 1}月の記録`} action={<button className="month-button">{now.getMonth() + 1}月 <ChevronRight size={16} /></button>} />
      <section className="league-card">
        <div className="league-copy"><span><UsersRound size={14} /> {members.length}人の合計</span><h2>今月は{totalVisits}回</h2><p>みんなの目標、合計{groupGoal}回まであと{Math.max(0, groupGoal - totalVisits)}回</p></div>
        <div className="team-progress"><span style={{ width: `${progress}%` }} /></div>
        <div className="league-bottom"><strong>{totalVisits} / {groupGoal}</strong><span>残り{daysRemaining}日</span></div>
      </section>
      <div className="segmented-control">
        <button className={metric === "count" ? "selected" : ""} onClick={() => setMetric("count")}><Target size={16} />回数</button>
        <button className={metric === "time" ? "selected" : ""} onClick={() => setMetric("time")}><Clock3 size={16} />合計時間</button>
      </div>
      <section className="rank-list">
        {entries.map((item, index) => (
          <article key={item.member.id} className={item.member.id === currentMember?.id ? "me" : ""}>
            <span className="rank-number">{String(index + 1).padStart(2, "0")}</span>
            <Avatar member={item.member} size="small" />
            <div><strong>{item.member.name}{item.member.id === currentMember?.id && <em>自分</em>}</strong><span>{metric === "count" ? formatDuration(item.minutes) : `${item.count}回`}</span></div>
            <b>{metric === "count" ? `${item.count}回` : formatDuration(item.minutes)}</b>
            <small>{index === 0 ? "首位" : ""}</small>
          </article>
        ))}
      </section>
    </main>
  );
}

function HistoryScreen() {
  const { currentMember, sessions } = useAppData();
  const [editingSession, setEditingSession] = useState<WorkoutSession | null>(null);
  if (!currentMember) return null;
  const now = new Date();
  const ownedSessions = sessions.filter((session) => session.uid === currentMember.id).sort((a, b) => b.checkInAt.getTime() - a.checkInAt.getTime());
  const currentSessions = monthSessions(ownedSessions, now);
  const completed = currentSessions.filter((session) => session.checkOutAt);
  const totalMinutes = completed.reduce((sum, session) => sum + minutesForSession(session), 0);
  const averageMinutes = completed.length ? Math.round(totalMinutes / completed.length) : 0;
  const previousDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const previousCount = monthSessions(ownedSessions, previousDate).length;
  const change = previousCount ? Math.round(((currentSessions.length - previousCount) / previousCount) * 100) : null;
  const monthBuckets = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 6 + index, 1);
    return { label: `${date.getMonth() + 1}月`, count: monthSessions(ownedSessions, date).length };
  });
  const maxCount = Math.max(1, ...monthBuckets.map((month) => month.count));
  const streak = weeklyStreak(ownedSessions, now);
  const bestMonth = Math.max(0, ...monthBuckets.map((month) => month.count));
  const firstWeekday = new Date(now.getFullYear(), now.getMonth(), 1).getDay();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const visitedDays = new Set(currentSessions.map((session) => session.checkInAt.getDate()));
  const calendarCells = Array.from({ length: firstWeekday + daysInMonth }, (_, index) => index < firstWeekday ? null : index - firstWeekday + 1);

  return (
    <main className="screen history-screen">
      <ScreenHeader title="トレーニング履歴" eyebrow="これまでの記録" action={<button className="icon-button pale" aria-label="カレンダー"><CalendarDays size={19} /></button>} />
      <section className="history-summary">
        <div className="summary-heading"><div><span>{now.getMonth() + 1}月</span><h2>{currentSessions.length}回行きました</h2></div>{change !== null && <span className="up-label"><TrendingUp size={14} /> 前月比{change >= 0 ? "+" : ""}{change}%</span>}</div>
        <div className="bar-chart" aria-label="直近7か月の回数">
          {monthBuckets.map((month, index) => <div key={month.label}><span style={{ height: `${Math.max(5, (month.count / maxCount) * 100)}%` }} className={index === 6 ? "current" : ""} /><small>{month.label}</small></div>)}
        </div>
        <div className="summary-grid">
          <div><Clock3 size={17} /><span>合計時間<strong>{formatDuration(totalMinutes)}</strong></span></div>
          <div><Zap size={17} /><span>平均時間<strong>{averageMinutes}分</strong></span></div>
          <div><Flame size={17} /><span>目標まで<strong>あと{Math.max(0, currentMember.monthlyGoal - currentSessions.length)}回</strong></span></div>
        </div>
      </section>
      <section className="streak-card">
        <div><span><Flame size={18} /></span><p>連続記録<strong>{streak}週間</strong><small>週1回以上を続けた週</small></p></div>
        <div><span><Trophy size={18} /></span><p>自己ベスト<strong>月{bestMonth}回</strong><small>直近7か月の最高</small></p></div>
      </section>
      <section className="calendar-card">
        <header><div><CalendarDays size={17} /><strong>{now.getFullYear()}年 {now.getMonth() + 1}月</strong></div><span>{visitedDays.size}日</span></header>
        <div className="calendar-weekdays">{weekdayLabels.map((label) => <span key={label}>{label}</span>)}</div>
        <div className="calendar-grid">{calendarCells.map((day, index) => <span key={`${day ?? "blank"}-${index}`} className={`${day && visitedDays.has(day) ? "visited" : ""} ${day === now.getDate() ? "today" : ""}`}>{day}</span>)}</div>
      </section>
      <section className="timeline-section">
        <div className="section-title"><div><h2>{now.getMonth() + 1}月の記録</h2></div><span className="count-pill">{currentSessions.length}件</span></div>
        <div className="timeline">
          {currentSessions.map((session) => (
            <article key={session.id}>
              <div className="date-tile"><strong>{String(session.checkInAt.getDate()).padStart(2, "0")}</strong><span>{weekdayLabels[session.checkInAt.getDay()]}</span></div>
              <span className="timeline-dot" />
              <div className="session-card">
                <div><span className="workout-symbol"><Dumbbell size={18} /></span><p><strong>{session.label}</strong><small>{session.checkInAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} — {session.checkOutAt?.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }) ?? "利用中"}</small></p></div>
                <button aria-label="記録を修正" onClick={() => setEditingSession(session)}><MoreHorizontal size={19} /></button>
                <footer><span><Clock3 size={14} /> {formatDuration(minutesForSession(session))}</span><span><Check size={14} /> {session.checkOutAt ? "記録済み" : "利用中"}</span></footer>
                {session.setLogs.length > 0 && <div className="workout-log-summary">{Array.from(new Set(session.setLogs.map((log) => log.name))).map((name) => {
                  const logs = session.setLogs.filter((log) => log.name === name);
                  return <span key={name}><Dumbbell size={12} /><strong>{name}</strong>{logs.length}セット・{logs.reduce((sum, log) => sum + log.reps, 0)}回</span>;
                })}</div>}
              </div>
            </article>
          ))}
          {currentSessions.length === 0 && <p className="empty-row">今月の記録はまだありません。最初の1回を記録しましょう。</p>}
        </div>
      </section>
      {editingSession && <SessionEditor session={editingSession} onClose={() => setEditingSession(null)} />}
    </main>
  );
}

function localInputValue(date: Date | null): string {
  if (!date) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function SessionEditor({ session, onClose }: { session: WorkoutSession; onClose: () => void }) {
  const { busy, updateSession, deleteSession } = useAppData();
  const [checkIn, setCheckIn] = useState(() => localInputValue(session.checkInAt));
  const [checkOut, setCheckOut] = useState(() => localInputValue(session.checkOutAt));
  const [label, setLabel] = useState(session.label);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const success = await updateSession(session.id, new Date(checkIn), checkOut ? new Date(checkOut) : null, label);
    if (success) onClose();
  };

  const remove = async () => {
    if (!window.confirm("この記録を削除しますか？")) return;
    await deleteSession(session.id);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <form className="session-editor" onSubmit={(event) => void save(event)}>
        <header><div><p>記録の修正</p><h2>{session.checkInAt.getMonth() + 1}月{session.checkInAt.getDate()}日</h2></div><button type="button" onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
        <label>内容<input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="例：胸・肩" /></label>
        <label>到着時刻<input required type="datetime-local" value={checkIn} onChange={(event) => setCheckIn(event.target.value)} /></label>
        <label>退出時刻<input type="datetime-local" value={checkOut} onChange={(event) => setCheckOut(event.target.value)} /><small>空欄にすると「利用中」になります。</small></label>
        <div className="editor-actions"><button disabled={busy} type="button" className="delete-button" onClick={() => void remove()}><Trash2 size={17} />削除</button><button disabled={busy} type="submit" className="save-button">保存する</button></div>
      </form>
    </div>
  );
}

function resizeProfileImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("画像ファイルを選んでください。"));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      reject(new Error("画像は10MB以下にしてください。"));
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const startX = (image.naturalWidth - side) / 2;
      const startY = (image.naturalHeight - side) / 2;
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 320;
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("画像を読み込めませんでした。"));
        return;
      }
      context.drawImage(image, startX, startY, side, side, 0, 0, 320, 320);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("画像を読み込めませんでした。"));
    };
    image.src = objectUrl;
  });
}

function ProfileEditor({ required = false, onClose }: { required?: boolean; onClose?: () => void }) {
  const { currentMember, busy, updateProfile } = useAppData();
  const [name, setName] = useState(currentMember?.name ?? "");
  const [photoUrl, setPhotoUrl] = useState(currentMember?.photoUrl ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  if (!currentMember) return null;

  const choosePhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setLocalError(null);
    try {
      setPhotoUrl(await resizeProfileImage(file));
    } catch (imageError) {
      setLocalError(imageError instanceof Error ? imageError.message : "画像を読み込めませんでした。");
    }
    event.target.value = "";
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    if (!name.trim()) {
      setLocalError("表示する名前を入力してください。");
      return;
    }
    if (!photoUrl) {
      setLocalError("プロフィール画像を選んでください。");
      return;
    }
    if (await updateProfile(name, photoUrl)) onClose?.();
  };

  return (
    <div className="modal-backdrop profile-backdrop" role="presentation" onMouseDown={(event) => { if (!required && event.currentTarget === event.target) onClose?.(); }}>
      <form className="profile-editor" onSubmit={(event) => void save(event)} role="dialog" aria-modal="true" aria-labelledby="profile-title">
        <header>
          <div><p>{required ? "はじめに" : "プロフィール"}</p><h2 id="profile-title">{required ? "自分の目印を設定" : "名前と写真を変更"}</h2></div>
          {!required && <button type="button" onClick={onClose} aria-label="閉じる"><X size={20} /></button>}
        </header>
        <p className="profile-intro">みんながひと目で分かる名前と写真を設定してください。</p>
        <label className="photo-picker">
          <span className={`profile-photo-preview ${photoUrl ? "has-photo" : ""}`}>{photoUrl ? <img src={photoUrl} alt="選択したプロフィール" /> : <UserRound size={34} />}</span>
          <span><Camera size={16} />{photoUrl ? "写真を変更" : "写真を選ぶ"}</span>
          <input type="file" accept="image/*" onChange={(event) => void choosePhoto(event)} />
        </label>
        <label className="profile-name-field">表示する名前<input autoComplete="name" maxLength={30} value={name} onChange={(event) => setName(event.target.value)} placeholder="例：たくみ" /></label>
        {localError && <p className="profile-error" role="alert">{localError}</p>}
        <button disabled={busy} className="profile-save" type="submit">{busy ? <LoaderCircle className="spin" size={18} /> : required ? "この内容ではじめる" : "変更を保存"}</button>
        {required && <small className="profile-required-note">設定後は「設定」画面からいつでも変更できます。</small>}
      </form>
    </div>
  );
}

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return <button disabled={disabled} className={`toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)} aria-label={on ? "オン" : "オフ"}><span /></button>;
}

function MemberManagement({ onClose }: { onClose: () => void }) {
  const { currentMember, managedMembers, busy, setMemberActive } = useAppData();
  const active = managedMembers.filter((member) => member.active);
  const inactive = managedMembers.filter((member) => !member.active);
  const isAdmin = currentMember?.role === "admin";
  return (
    <div className="modal-backdrop member-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="member-manager" role="dialog" aria-modal="true" aria-labelledby="member-manager-title">
        <header><div><p>グループ設定</p><h2 id="member-manager-title">メンバー管理</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
        {!isAdmin && <p className="manager-note">メンバーの利用停止や再開は管理者だけが変更できます。</p>}
        <div className="managed-section"><h3>参加中 <span>{active.length}</span></h3>{active.map((member) => <article key={member.id}><Avatar member={member} size="small" /><p><strong>{member.name}{member.id === currentMember?.id && "（自分）"}</strong><small>{member.email}</small></p>{isAdmin && member.id !== currentMember?.id && <button disabled={busy} className="disable-member" onClick={() => void setMemberActive(member.id, false)}>利用停止</button>}</article>)}</div>
        {inactive.length > 0 && <div className="managed-section inactive"><h3>利用停止中 <span>{inactive.length}</span></h3>{inactive.map((member) => <article key={member.id}><Avatar member={member} size="small" /><p><strong>{member.name}</strong><small>{member.email}</small></p>{isAdmin && <button disabled={busy} className="enable-member" onClick={() => void setMemberActive(member.id, true)}>再開する</button>}</article>)}</div>}
      </section>
    </div>
  );
}

function AllowedEmailManager({ onClose }: { onClose: () => void }) {
  const { currentMember, managedMembers, allowedEmails, busy, addAllowedEmail, removeAllowedEmail } = useAppData();
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  if (currentMember?.role !== "admin") return null;

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage(null);
    setLocalError(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setLocalError("正しいメールアドレスを入力してください。");
      return;
    }
    if (allowedEmails.includes(normalizedEmail)) {
      setLocalError("このメールアドレスは登録済みです。");
      return;
    }
    if (await addAllowedEmail(normalizedEmail)) {
      setEmail("");
      setMessage(`${normalizedEmail} を登録しました。`);
    } else {
      setLocalError("登録できませんでした。通信を確認して、もう一度お試しください。");
    }
  };

  return (
    <div className="modal-backdrop allowed-email-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="allowed-email-manager" role="dialog" aria-modal="true" aria-labelledby="allowed-email-title">
        <header><div><p>管理者専用</p><h2 id="allowed-email-title">ログイン許可メール</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
        <p className="manager-note">友達がGoogleログインで使うメールアドレスを登録してください。登録後、友達には通常のアプリURLからログインしてもらいます。</p>
        <form className="allowed-email-form" onSubmit={(event) => void register(event)}>
          <label>友達のメールアドレス<input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="friend@example.com" /></label>
          <button disabled={busy || !email.trim()} type="submit">{busy ? <LoaderCircle className="spin" size={17} /> : <MailPlus size={17} />}ログインを許可する</button>
          <small>Gmail以外でも、そのメールアドレスでGoogleアカウントを作っていれば利用できます。</small>
        </form>
        {message && <p className="allowed-email-success" role="status"><Check size={15} />{message}</p>}
        {localError && <p className="allowed-email-error" role="alert">{localError}</p>}
        <div className="allowed-email-list">
          <h3>許可済み <span>{allowedEmails.length}</span></h3>
          {allowedEmails.map((allowedEmail) => {
            const member = managedMembers.find((item) => item.email.toLowerCase() === allowedEmail);
            return <article key={allowedEmail}><div><strong>{allowedEmail}</strong><small>{member?.active ? `${member.name}・参加済み` : member ? `${member.name}・利用停止中` : "ログイン待ち"}</small></div>{!member?.active && <button disabled={busy} onClick={() => void removeAllowedEmail(allowedEmail)}>取り消す</button>}</article>;
          })}
          {allowedEmails.length === 0 && <p className="empty-row">まだ許可したメールアドレスはありません。</p>}
        </div>
      </section>
    </div>
  );
}

function GroupInviteManager({ onClose }: { onClose: () => void }) {
  const { currentMember, managedMembers, groupInvites, busy, createGroupInvite, getGroupInviteUrl, revokeGroupInvite } = useAppData();
  const [label, setLabel] = useState("友達グループ");
  const [maxUses, setMaxUses] = useState(10);
  const [validDays, setValidDays] = useState(7);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const isAdmin = currentMember?.role === "admin";

  const shareUrl = async (url: string) => {
    setLocalError(null);
    try {
      if (navigator.share) await navigator.share({ title: "ジム行く？に参加", text: "この招待リンクからジムグループに参加してください。", url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      setLocalError("共有できませんでした。リンクをコピーして送ってください。");
    }
  };

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setLocalError("リンクをコピーできませんでした。");
    }
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const url = await createGroupInvite(label, maxUses, validDays);
    if (url) setCreatedUrl(url);
  };

  const shareExisting = async (inviteId: string) => {
    const url = await getGroupInviteUrl(inviteId);
    if (url) await shareUrl(url);
    else setLocalError("招待リンクを読み込めませんでした。");
  };

  const now = Date.now();
  return <div className="modal-backdrop group-invite-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="group-invite-manager" role="dialog" aria-modal="true" aria-labelledby="group-invite-title">
      <header><div><p>まとめて招待</p><h2 id="group-invite-title">グループ招待リンク</h2></div><button onClick={onClose} aria-label="閉じる"><X size={20} /></button></header>
      {!isAdmin ? <p className="manager-note">招待リンクを作れるのは管理者だけです。</p> : <>
        <form className="group-invite-form" onSubmit={(event) => void create(event)}>
          <label>招待名<input maxLength={30} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="例：高校の友達" /></label>
          <div><label>参加できる人数<select value={maxUses} onChange={(event) => setMaxUses(Number(event.target.value))}><option value="5">5人</option><option value="10">10人</option><option value="20">20人</option><option value="50">50人</option></select></label><label>有効期限<select value={validDays} onChange={(event) => setValidDays(Number(event.target.value))}><option value="1">24時間</option><option value="3">3日</option><option value="7">7日</option><option value="14">14日</option><option value="30">30日</option></select></label></div>
          <button disabled={busy} type="submit"><Link2 size={17} />招待リンクを作る</button>
          <small>同じリンクをLINEグループなどへ送れます。上限か期限に達すると自動で使えなくなります。</small>
        </form>
        {createdUrl && <section className="created-invite"><span><Check size={17} /></span><p><strong>招待リンクを作成しました</strong><small>このリンクをまとめて送ってください。</small></p><div><button onClick={() => void shareUrl(createdUrl)}><Share2 size={15} />共有</button><button onClick={() => void copyUrl(createdUrl)}><Copy size={15} />{copied ? "コピー済み" : "コピー"}</button></div></section>}
        {localError && <p className="group-invite-error">{localError}</p>}
        <div className="group-invite-list"><h3>発行したリンク <span>{groupInvites.length}</span></h3>{groupInvites.map((invite) => {
          const joinedMembers = managedMembers.filter((member) => member.joinedWithInvite === invite.id);
          const usable = invite.active && invite.expiresAt.getTime() > now && invite.usedCount < invite.maxUses;
          const statusLabel = !invite.active ? "停止済み" : invite.expiresAt.getTime() <= now ? "期限切れ" : invite.usedCount >= invite.maxUses ? "上限到達" : `残り${invite.maxUses - invite.usedCount}人`;
          return <article className={usable ? "" : "inactive"} key={invite.id}><header><div><strong>{invite.label}</strong><small>{invite.expiresAt.toLocaleDateString("ja-JP")}まで</small></div><span className={usable ? "usable" : ""}>{statusLabel}</span></header><div className="invite-usage"><span><i style={{ width: `${Math.min(100, (invite.usedCount / invite.maxUses) * 100)}%` }} /></span><strong>{invite.usedCount}/{invite.maxUses}人</strong></div>{joinedMembers.length > 0 && <div className="invite-joined">{joinedMembers.map((member) => <span key={member.id}><Avatar member={member} size="small" />{member.name}</span>)}</div>}<footer>{usable && <button onClick={() => void shareExisting(invite.id)}><Share2 size={14} />もう一度共有</button>}{usable && (confirmRevoke === invite.id ? <button className="confirm-stop" onClick={() => { void revokeGroupInvite(invite.id); setConfirmRevoke(null); }}>本当に停止する</button> : <button onClick={() => setConfirmRevoke(invite.id)}><Ban size={14} />停止</button>)}</footer></article>;
        })}{groupInvites.length === 0 && <p className="empty-row">まだ招待リンクはありません。</p>}</div>
      </>}
    </section>
  </div>;
}

function SettingsScreen() {
  const { status, currentMember, members, sessions, busy, signOut, updateGoal, updatePreferences } = useAppData();
  const [showGroupInvites, setShowGroupInvites] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [showAllowedEmails, setShowAllowedEmails] = useState(false);
  const [showWorkoutPresets, setShowWorkoutPresets] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushState>("default");
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  useEffect(() => {
    void pushState().then(setPushStatus);
  }, []);
  if (!currentMember) return null;
  const currentCount = monthSessions(sessions).filter((session) => session.uid === currentMember.id).length;

  const changePush = async () => {
    setPushBusy(true);
    setPushError(null);
    try {
      if (pushStatus === "enabled") {
        await disablePushNotifications(currentMember.id);
        await updatePreferences({ checkInNotifications: false });
        setPushStatus("default");
      } else {
        const next = await enablePushNotifications(currentMember.id, true);
        setPushStatus(next);
        if (next === "enabled") await updatePreferences({ checkInNotifications: true });
        else if (next === "denied") setPushError("iPhoneの設定で、このアプリの通知を許可してください。");
        else if (next === "unconfigured") setPushError("プッシュ通知の送信設定がまだ完了していません。");
      }
    } catch {
      setPushError("通知を設定できませんでした。通信を確認してもう一度お試しください。");
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <main className="screen settings-screen">
      <ScreenHeader title="設定" eyebrow="自分の設定" />
      {status === "demo" && <div className="demo-notice"><WifiOff size={17} /><div><strong>現在はデモモードです</strong><span>Firebaseの設定後、自動的に共有モードへ切り替わります。</span></div></div>}
      <section className="profile-card">
        <div className="profile-avatar"><Avatar member={currentMember} size="large" /><button onClick={() => setShowProfile(true)} aria-label="プロフィールを編集"><Pencil size={13} /></button></div>
        <div><h2>{currentMember.name}</h2><p>{currentMember.email}</p><span><ShieldCheck size={13} /> {currentMember.role === "admin" ? "管理者" : "メンバー"}</span></div>
        <button className="chevron-button" onClick={() => setShowProfile(true)} aria-label="プロフィールを開く"><ChevronRight size={19} /></button>
      </section>

      <p className="settings-label">目標</p>
      <section className="goal-card">
        <div className="goal-title"><span className="setting-icon"><Target size={20} /></span><div><strong>月間目標</strong><small>自分のペースで続けよう</small></div></div>
        <div className="stepper"><button disabled={busy} onClick={() => void updateGoal(currentMember.monthlyGoal - 1)} aria-label="目標を減らす"><Minus size={17} /></button><strong>{currentMember.monthlyGoal}<small>回 / 月</small></strong><button disabled={busy} onClick={() => void updateGoal(currentMember.monthlyGoal + 1)} aria-label="目標を増やす"><Plus size={17} /></button></div>
        <div className="goal-note"><Sparkles size={15} /><span>現在{currentCount}回。あと<strong>{Math.max(0, currentMember.monthlyGoal - currentCount)}回</strong>で達成！</span></div>
      </section>

      <p className="settings-label">通知</p>
      <section className="settings-list">
        <div><span className="setting-icon"><Bell size={19} /></span><p><strong>プッシュ通知</strong><small>{pushStatus === "enabled" ? "アプリを閉じていても届きます" : pushStatus === "unsupported" ? "この端末では利用できません" : "みんなの到着や退出をお知らせ"}</small></p><button disabled={busy || pushBusy || pushStatus === "unsupported"} className={`push-control ${pushStatus === "enabled" ? "on" : ""}`} onClick={() => void changePush()}>{pushBusy ? "設定中" : pushStatus === "enabled" ? "オン" : "設定"}</button></div>
        <div><span className="setting-icon"><Clock3 size={19} /></span><p><strong>予定のリマインド</strong><small>予定時刻の30分前</small></p><Toggle disabled={busy} on={currentMember.preferences.planReminder} onChange={(next) => void updatePreferences({ planReminder: next })} /></div>
        <div><span className="setting-icon"><Trophy size={19} /></span><p><strong>週間レポート</strong><small>毎週日曜日にお知らせ</small></p><Toggle disabled={busy} on={currentMember.preferences.weeklyReport} onChange={(next) => void updatePreferences({ weeklyReport: next })} /></div>
      </section>
      <div className="notification-events"><p>通知される変更</p><div><span className="event-going"><ArrowRight size={14} />行く予定</span><span className="event-rest"><TimerReset size={14} />行かない</span><span className="event-inside"><Dumbbell size={14} />ジム到着</span><span className="event-complete"><Check size={14} />ジム退出</span></div><small>自分以外のメンバーが状態を変えたときに届きます。iPhoneではホーム画面に追加したアプリから設定してください。</small></div>
      {pushError && <p className="push-error">{pushError}</p>}

      <p className="settings-label">トレーニング</p>
      <section className="settings-list compact">
        <button onClick={() => setShowWorkoutPresets(true)}><span className="setting-icon"><TimerReset size={19} /></span><p><strong>テンポプリセット</strong><small>種目ごとの動作・回数・休憩を設定</small></p><ChevronRight size={18} /></button>
      </section>

      <p className="settings-label">グループ</p>
      <section className="settings-list compact">
        <button onClick={() => setShowMembers(true)}><span className="setting-icon"><UsersRound size={19} /></span><p><strong>いつものメンバー</strong><small>{members.length}人が参加中{currentMember.role === "admin" ? "・管理できます" : ""}</small></p><ChevronRight size={18} /></button>
        {currentMember.role === "admin" && <button onClick={() => setShowAllowedEmails(true)}><span className="setting-icon"><MailPlus size={19} /></span><p><strong>ログイン許可メール</strong><small>友達のメールアドレスを事前登録</small></p><ChevronRight size={18} /></button>}
        <button onClick={() => setShowGroupInvites(true)}><span className="setting-icon"><Link2 size={19} /></span><p><strong>グループ招待リンク</strong><small>{currentMember.role === "admin" ? "同じURLでまとめて招待" : "招待リンクは管理者が作成します"}</small></p><ChevronRight size={18} /></button>
      </section>

      {status !== "demo" && <button disabled={busy} className="logout-button" onClick={() => void signOut()}><LogOut size={18} />ログアウト</button>}
      <p className="version">身内専用・試作版</p>
      {showProfile && <ProfileEditor onClose={() => setShowProfile(false)} />}
      {showMembers && <MemberManagement onClose={() => setShowMembers(false)} />}
      {showAllowedEmails && currentMember.role === "admin" && <AllowedEmailManager onClose={() => setShowAllowedEmails(false)} />}
      {showGroupInvites && <GroupInviteManager onClose={() => setShowGroupInvites(false)} />}
      {showWorkoutPresets && <WorkoutPresetManager onClose={() => setShowWorkoutPresets(false)} />}
    </main>
  );
}

function AccessScreen({ kind }: { kind: "login" | "pending" | "loading" | "error" }) {
  const { signedInEmail, hasPendingInvite, busy, error, signIn, signOut } = useAppData();
  const isGitHubPages = window.location.hostname.endsWith("github.io");
  const isInstalled = window.matchMedia("(display-mode: standalone)").matches
    || ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
  return (
    <div className="access-stage">
      <main className="access-card">
        <div className="access-brand">ジム行く？</div>
        {kind === "loading" && <><LoaderCircle className="spin access-loader" size={28} /><h1>読み込んでいます</h1><p>メンバー情報を確認しています。</p></>}
        {kind === "login" && <><span className="access-icon"><Dumbbell size={25} /></span><h1>{hasPendingInvite ? <>招待を受け取りました。<br />グループに参加しよう。</> : <>いつものメンバーで<br />ジムを続けよう。</>}</h1><p>{hasPendingInvite ? "Googleでログインすると、そのままメンバー登録が完了します。メールアドレスを管理者へ伝える必要はありません。" : "最初の1回だけログインしてください。次回からは、開くとすぐ自分の画面が表示されます。"}</p>{isGitHubPages && isInstalled && firebaseHostingUrl ? <div className="pwa-move-notice"><strong>iPhone版の公開先が変わりました</strong><p>下のボタンから開き直し、Safariの共有メニューで「ホーム画面に追加」してください。</p><a href={`${firebaseHostingUrl}${window.location.hash}`}>iPhone用ページを開く</a></div> : <button disabled={busy} className="google-button" onClick={() => void signIn()}><LogIn size={18} />{hasPendingInvite ? "Googleでログインして参加" : "Googleでログイン"}</button>}{error && <p className="access-error" role="alert">{error}</p>}</>}
        {kind === "pending" && <><span className="access-icon"><ShieldCheck size={25} /></span><h1>{error ? "この招待では参加できません" : "メンバー登録待ちです"}</h1><p>{error ?? <><strong>{signedInEmail}</strong> を管理者の許可リストへ追加すると利用できます。</>}</p><button className="google-button" onClick={() => window.location.reload()}>登録を確認する</button><button className="secondary-button access-secondary-action" onClick={() => void signOut()}>別のアカウントを使う</button></>}
        {kind === "error" && <><span className="access-icon"><WifiOff size={25} /></span><h1>読み込めませんでした</h1><p>{error}</p><button className="secondary-button" onClick={() => window.location.reload()}>もう一度読み込む</button></>}
      </main>
    </div>
  );
}

export default function App() {
  const { status, error, currentMember, sessions } = useAppData();
  const [activeTab, setActiveTab] = useState<TabId>("home");
  useLockViewportGestures();
  useEffect(() => {
    let unsubscribe: () => void = () => undefined;
    void listenForForegroundPush().then((next) => { unsubscribe = next; });
    return () => unsubscribe();
  }, []);

  if (status === "loading") return <AccessScreen kind="loading" />;
  if (status === "signedOut") return <AccessScreen kind="login" />;
  if (status === "pendingApproval") return <AccessScreen kind="pending" />;
  if (status === "error") return <AccessScreen kind="error" />;
  const trainingActive = Boolean(currentMember && sessions.some((session) => session.uid === currentMember.id && session.date === dateKey() && !session.checkOutAt) && activeTab === "home");

  return (
    <div className="app-stage">
      <div className={`phone-shell ${trainingActive ? "training-shell" : ""}`}>
        <div className="status-spacer" />
        {error && <div className="error-toast">{error}</div>}
        <div className="screen-wrap" key={activeTab}>
          {activeTab === "home" && <HomeScreen />}
          {activeTab === "ranking" && <RankingScreen />}
          {activeTab === "history" && <HistoryScreen />}
          {activeTab === "settings" && <SettingsScreen />}
        </div>
        {!trainingActive && <nav className="bottom-nav" aria-label="メインメニュー">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return <button key={tab.id} aria-current={activeTab === tab.id ? "page" : undefined} className={activeTab === tab.id ? "active" : ""} onClick={() => setActiveTab(tab.id)}><span><Icon size={21} strokeWidth={activeTab === tab.id ? 2.5 : 2} /></span><small>{tab.label}</small></button>;
          })}
        </nav>}
        {currentMember && !currentMember.profileCompleted && <ProfileEditor required />}
      </div>
    </div>
  );
}
