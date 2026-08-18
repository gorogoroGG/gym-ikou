import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
  ArrowRight,
  Bell,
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
  LogIn,
  LogOut,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  TimerReset,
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
import { useAppData } from "./AppDataContext";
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

function Avatar({ member, size = "normal" }: { member: Member; size?: "small" | "normal" | "large" }) {
  return <span className={`avatar avatar-${member.color} avatar-${size}`}>{member.initials}</span>;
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
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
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

function HomeScreen() {
  const { currentMember, members, plans, sessions, busy, setTodayPlan, checkIn, checkOut } = useAppData();
  const now = useNow();
  if (!currentMember) return null;

  const today = dateKey(now);
  const currentPlan = plans.find((plan) => plan.uid === currentMember.id && plan.date === today);
  const currentStatus = currentPlan?.status ?? null;
  const activeSession = sessions.find((session) => session.uid === currentMember.id && !session.checkOutAt);
  const currentMonthSessions = monthSessions(sessions, now).filter((session) => session.uid === currentMember.id);
  const currentMinutes = currentMonthSessions.filter((session) => session.checkOutAt).reduce((sum, session) => sum + minutesForSession(session), 0);

  const people = members.filter((member) => member.id !== currentMember.id).map((member) => {
    const active = sessions.find((session) => session.uid === member.id && !session.checkOutAt);
    const plan = plans.find((item) => item.uid === member.id && item.date === today);
    if (active) return { member, active: true, state: "トレーニング中", detail: `${minutesForSession(active, now)}分経過` };
    if (plan?.status === "going") return { member, active: false, state: plan.plannedTime ? `${plan.plannedTime}ごろ` : "時間は未定", detail: "行く予定" };
    if (plan?.status === "rest") return { member, active: false, state: "今日は休む", detail: "行かない" };
    return { member, active: false, state: "まだ未回答", detail: "—" };
  });
  const goingCount = people.filter((person) => person.active || plans.some((plan) => plan.uid === person.member.id && plan.date === today && plan.status === "going")).length + (activeSession || currentStatus === "going" ? 1 : 0);
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日　${weekdayLabels[now.getDay()]}曜日`;

  return (
    <main className="screen home-screen">
      <div className="topbar">
        <div className="brand-mark"><span>ジム行く？</span></div>
        <button className="icon-button" aria-label="通知"><Bell size={19} /></button>
      </div>

      <section className="hello-row">
        <div><p className="eyebrow">{dateLabel}</p><h1>今日はどうする？</h1></div>
        <Avatar member={currentMember} size="large" />
      </section>

      <section className={`mission-card ${activeSession ? "is-active" : ""}`}>
        <div className="mission-top">
          <span className="live-label"><span />{activeSession ? "いまジムにいます" : currentPlan ? "今日の予定" : "予定を教えてください"}</span>
          <span className="streak"><Target size={14} /> 目標{currentMember.monthlyGoal}回</span>
        </div>
        <div className="mission-main">
          <div>
            <p>{activeSession ? `開始 ${activeSession.checkInAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}` : currentStatus === "going" ? currentPlan?.plannedTime ? `${currentPlan.plannedTime}ごろに行く予定` : "行く予定・時間は未定" : currentStatus === "rest" ? "今日は行かない予定" : "まだ回答していません"}</p>
            <strong>{activeSession ? `${minutesForSession(activeSession, now)}分経過` : currentStatus === "going" ? "行く予定" : currentStatus === "rest" ? "ゆっくり休む" : "未回答"}</strong>
          </div>
          <div className="goal-ring"><span>{currentMonthSessions.length}<small>/ {currentMember.monthlyGoal}</small></span></div>
        </div>
        <div className="plan-switch" role="group" aria-label="今日の予定">
          <button disabled={busy || Boolean(activeSession)} className={currentStatus === "going" ? "selected" : ""} onClick={() => void setTodayPlan("going", currentPlan?.plannedTime ?? "19:30")}><Zap size={16} />行く予定</button>
          <button disabled={busy || Boolean(activeSession)} className={currentStatus === "rest" ? "selected" : ""} onClick={() => void setTodayPlan("rest")}><TimerReset size={16} />行かない</button>
        </div>
        {(currentStatus === "going" || activeSession) && (
          <button disabled={busy} className="primary-action" onClick={() => void (activeSession ? checkOut() : checkIn())}>
            <span className="action-icon">{busy ? <LoaderCircle className="spin" size={20} /> : activeSession ? <Check size={22} /> : <Dumbbell size={22} />}</span>
            <span><small>{activeSession ? "終了時刻を記録" : "到着時刻を記録"}</small>{activeSession ? "ジムを出る" : "ジムに着いた"}</span>
            <ArrowRight size={21} />
          </button>
        )}
      </section>

      <section className="section-block">
        <div className="section-title">
          <div><span className="mini-live" /><h2>今日のメンバー</h2></div>
          <span className="count-pill">{goingCount}人が行く予定</span>
        </div>
        <div className="people-strip">
          {people.map((person) => (
            <article className={`person-card ${person.active ? "active-person" : ""}`} key={person.member.id}>
              <div className="person-avatar-wrap"><Avatar member={person.member} />{person.active && <span className="online-dot" />}</div>
              <strong>{person.member.name}</strong><span>{person.state}</span><small>{person.detail}</small>
            </article>
          ))}
          {people.length === 0 && <p className="empty-row">ほかのメンバーが参加すると、ここに表示されます。</p>}
        </div>
      </section>

      <section className="mini-stats">
        <div><span className="stat-icon"><TrendingUp size={18} /></span><p>今月の回数<strong>{currentMonthSessions.length}<small>回</small></strong></p></div>
        <div><span className="stat-icon"><Clock3 size={18} /></span><p>合計時間<strong>{formatDuration(currentMinutes)}</strong></p></div>
      </section>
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

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return <button disabled={disabled} className={`toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)} aria-label={on ? "オン" : "オフ"}><span /></button>;
}

function SettingsScreen() {
  const { status, currentMember, members, sessions, busy, signOut, updateGoal, updatePreferences, inviteMember } = useAppData();
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteSent, setInviteSent] = useState(false);
  if (!currentMember) return null;
  const currentCount = monthSessions(sessions).filter((session) => session.uid === currentMember.id).length;

  const shareInvite = async () => {
    const shareData = { title: "ジム行く？", text: "身内用のジム連絡帳に参加してください。", url: window.location.origin + window.location.pathname };
    if (navigator.share) await navigator.share(shareData);
    else await navigator.clipboard.writeText(shareData.url);
  };

  const submitInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!(await inviteMember(inviteEmail))) return;
    setInviteSent(true);
    await shareInvite();
  };

  return (
    <main className="screen settings-screen">
      <ScreenHeader title="設定" eyebrow="自分の設定" />
      {status === "demo" && <div className="demo-notice"><WifiOff size={17} /><div><strong>現在はデモモードです</strong><span>Firebaseの設定後、自動的に共有モードへ切り替わります。</span></div></div>}
      <section className="profile-card">
        <div className="profile-avatar"><Avatar member={currentMember} size="large" /><button aria-label="プロフィールを編集"><Pencil size={13} /></button></div>
        <div><h2>{currentMember.name}</h2><p>{currentMember.email}</p><span><ShieldCheck size={13} /> {currentMember.role === "admin" ? "管理者" : "メンバー"}</span></div>
        <button className="chevron-button" aria-label="プロフィールを開く"><ChevronRight size={19} /></button>
      </section>

      <p className="settings-label">目標</p>
      <section className="goal-card">
        <div className="goal-title"><span className="setting-icon"><Target size={20} /></span><div><strong>月間目標</strong><small>自分のペースで続けよう</small></div></div>
        <div className="stepper"><button disabled={busy} onClick={() => void updateGoal(currentMember.monthlyGoal - 1)} aria-label="目標を減らす"><Minus size={17} /></button><strong>{currentMember.monthlyGoal}<small>回 / 月</small></strong><button disabled={busy} onClick={() => void updateGoal(currentMember.monthlyGoal + 1)} aria-label="目標を増やす"><Plus size={17} /></button></div>
        <div className="goal-note"><Sparkles size={15} /><span>現在{currentCount}回。あと<strong>{Math.max(0, currentMember.monthlyGoal - currentCount)}回</strong>で達成！</span></div>
      </section>

      <p className="settings-label">通知</p>
      <section className="settings-list">
        <div><span className="setting-icon"><Bell size={19} /></span><p><strong>仲間のチェックイン</strong><small>誰かがジムに着いたとき</small></p><Toggle disabled={busy} on={currentMember.preferences.checkInNotifications} onChange={(next) => void updatePreferences({ checkInNotifications: next })} /></div>
        <div><span className="setting-icon"><Clock3 size={19} /></span><p><strong>予定のリマインド</strong><small>予定時刻の30分前</small></p><Toggle disabled={busy} on={currentMember.preferences.planReminder} onChange={(next) => void updatePreferences({ planReminder: next })} /></div>
        <div><span className="setting-icon"><Trophy size={19} /></span><p><strong>週間レポート</strong><small>毎週日曜日にお知らせ</small></p><Toggle disabled={busy} on={currentMember.preferences.weeklyReport} onChange={(next) => void updatePreferences({ weeklyReport: next })} /></div>
      </section>

      <p className="settings-label">グループ</p>
      <section className="settings-list compact">
        <button><span className="setting-icon"><UsersRound size={19} /></span><p><strong>いつものメンバー</strong><small>{members.length}人が参加中</small></p><ChevronRight size={18} /></button>
        <button onClick={() => setShowInvite((current) => !current)}><span className="setting-icon"><UserRound size={19} /></span><p><strong>メンバーを招待</strong><small>{currentMember.role === "admin" ? "メールを許可してURLを共有" : "管理者に追加を依頼してください"}</small></p><ChevronRight size={18} /></button>
      </section>
      {showInvite && currentMember.role === "admin" && (
        <form className="invite-form" onSubmit={(event) => void submitInvite(event)}>
          <label htmlFor="invite-email">招待する人のGoogleメール</label>
          <div><input id="invite-email" type="email" value={inviteEmail} onChange={(event) => { setInviteEmail(event.target.value); setInviteSent(false); }} placeholder="friend@example.com" required /><button disabled={busy} type="submit">{inviteSent ? "追加済み" : "追加する"}</button></div>
          <p>{inviteSent ? "利用許可に追加しました。共有画面からURLを送れます。" : "このアドレスでログインした人だけが利用できます。"}</p>
        </form>
      )}

      {status !== "demo" && <button disabled={busy} className="logout-button" onClick={() => void signOut()}><LogOut size={18} />ログアウト</button>}
      <p className="version">身内専用・試作版</p>
    </main>
  );
}

function AccessScreen({ kind }: { kind: "login" | "pending" | "loading" | "error" }) {
  const { signedInEmail, busy, error, signIn, signOut } = useAppData();
  const isGitHubPages = window.location.hostname.endsWith("github.io");
  const isInstalled = window.matchMedia("(display-mode: standalone)").matches
    || ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
  return (
    <div className="access-stage">
      <main className="access-card">
        <div className="access-brand">ジム行く？</div>
        {kind === "loading" && <><LoaderCircle className="spin access-loader" size={28} /><h1>読み込んでいます</h1><p>メンバー情報を確認しています。</p></>}
        {kind === "login" && <><span className="access-icon"><Dumbbell size={25} /></span><h1>いつものメンバーで<br />ジムを続けよう。</h1><p>最初の1回だけログインしてください。次回からは、開くとすぐ自分の画面が表示されます。</p>{isGitHubPages && isInstalled && firebaseHostingUrl ? <div className="pwa-move-notice"><strong>iPhone版の公開先が変わりました</strong><p>下のボタンから開き直し、Safariの共有メニューで「ホーム画面に追加」してください。</p><a href={firebaseHostingUrl}>iPhone用ページを開く</a></div> : <button disabled={busy} className="google-button" onClick={() => void signIn()}><LogIn size={18} />Googleでログイン</button>}{error && <p className="access-error" role="alert">{error}</p>}</>}
        {kind === "pending" && <><span className="access-icon"><ShieldCheck size={25} /></span><h1>メンバー登録待ちです</h1><p><strong>{signedInEmail}</strong> を管理者の許可リストへ追加すると利用できます。</p><button className="secondary-button" onClick={() => void signOut()}>別のアカウントを使う</button></>}
        {kind === "error" && <><span className="access-icon"><WifiOff size={25} /></span><h1>読み込めませんでした</h1><p>{error}</p><button className="secondary-button" onClick={() => window.location.reload()}>もう一度読み込む</button></>}
      </main>
    </div>
  );
}

export default function App() {
  const { status, error } = useAppData();
  const [activeTab, setActiveTab] = useState<TabId>("home");

  if (status === "loading") return <AccessScreen kind="loading" />;
  if (status === "signedOut") return <AccessScreen kind="login" />;
  if (status === "pendingApproval") return <AccessScreen kind="pending" />;
  if (status === "error") return <AccessScreen kind="error" />;

  return (
    <div className="app-stage">
      <div className="phone-shell">
        <div className="status-spacer" />
        {error && <div className="error-toast">{error}</div>}
        <div className="screen-wrap" key={activeTab}>
          {activeTab === "home" && <HomeScreen />}
          {activeTab === "ranking" && <RankingScreen />}
          {activeTab === "history" && <HistoryScreen />}
          {activeTab === "settings" && <SettingsScreen />}
        </div>
        <nav className="bottom-nav" aria-label="メインメニュー">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return <button key={tab.id} className={activeTab === tab.id ? "active" : ""} onClick={() => setActiveTab(tab.id)}><span><Icon size={21} strokeWidth={activeTab === tab.id ? 2.5 : 2} /></span><small>{tab.label}</small></button>;
          })}
        </nav>
      </div>
    </div>
  );
}
