import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  GoogleAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import {
  Timestamp,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  where,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";
import { demoMembers, demoPlans, demoSessions } from "./demoData";
import {
  firebaseAuth,
  firebaseAuthReady,
  firebaseHostingUrl,
  firestore,
  isFirebaseConfigured,
  isFirebaseHostingOrigin,
} from "./firebase";
import {
  dateKey,
  initialsFor,
  startOfHistoryWindow,
  type Activity,
  type ActivityType,
  type CheerReaction,
  type DailyPlan,
  type GroupInvite,
  type Member,
  type MemberColor,
  type MemberPreferences,
  type PlanStatus,
  type TempoCue,
  type TempoPhase,
  type WorkoutPreset,
  type WorkoutSession,
} from "./types";
import { notifyPush } from "./pushNotifications";
import { mergeWorkoutPresets } from "./workoutPresets";

type AppStatus = "demo" | "loading" | "signedOut" | "pendingApproval" | "ready" | "error";

interface AppDataValue {
  status: AppStatus;
  currentMember: Member | null;
  signedInEmail: string | null;
  members: Member[];
  managedMembers: Member[];
  plans: DailyPlan[];
  sessions: WorkoutSession[];
  activities: Activity[];
  reactions: CheerReaction[];
  workoutPresets: WorkoutPreset[];
  groupInvites: GroupInvite[];
  allowedEmails: string[];
  hasPendingInvite: boolean;
  busy: boolean;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  setTodayPlan: (status: PlanStatus, plannedTime?: string | null) => Promise<void>;
  clearTodayPlan: () => Promise<void>;
  checkIn: () => Promise<void>;
  checkOut: () => Promise<void>;
  cancelCheckIn: () => Promise<void>;
  updateProfile: (name: string, photoUrl: string) => Promise<boolean>;
  updateGoal: (goal: number) => Promise<void>;
  updatePreferences: (preferences: Partial<MemberPreferences>) => Promise<void>;
  createGroupInvite: (label: string, maxUses: number, validDays: number) => Promise<string | null>;
  getGroupInviteUrl: (inviteId: string) => Promise<string | null>;
  revokeGroupInvite: (inviteId: string) => Promise<void>;
  addAllowedEmail: (email: string) => Promise<boolean>;
  removeAllowedEmail: (email: string) => Promise<void>;
  setMemberActive: (memberId: string, active: boolean) => Promise<void>;
  toggleReaction: (targetUid: string, emoji: string) => Promise<void>;
  markActivitiesRead: () => Promise<void>;
  saveWorkoutPreset: (preset: WorkoutPreset) => Promise<boolean>;
  deleteWorkoutPreset: (presetId: string) => Promise<void>;
  recordExerciseSet: (sessionId: string, preset: WorkoutPreset, reps: number) => Promise<void>;
  updateSession: (sessionId: string, checkInAt: Date, checkOutAt: Date | null, label: string) => Promise<boolean>;
  deleteSession: (sessionId: string) => Promise<void>;
}

const AppDataContext = createContext<AppDataValue | null>(null);
const memberColors: MemberColor[] = ["lime", "coral", "blue", "purple", "yellow"];
const pendingInviteKey = "gym-ikou-pending-invite";

function inviteTokenFromBrowser(): string | null {
  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;
  const token = new URLSearchParams(hash).get("invite") ?? new URLSearchParams(window.location.search).get("invite");
  if (token && /^[A-Za-z0-9_-]{32}$/.test(token)) {
    localStorage.setItem(pendingInviteKey, token);
    return token;
  }
  const stored = localStorage.getItem(pendingInviteKey);
  return stored && /^[A-Za-z0-9_-]{32}$/.test(stored) ? stored : null;
}

function clearInviteToken(): void {
  localStorage.removeItem(pendingInviteKey);
  if (window.location.hash.includes("invite=")) history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

function randomInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function inviteIdForToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function inviteUrl(token: string): string {
  const url = new URL(firebaseHostingUrl ?? `${window.location.origin}${window.location.pathname}`);
  url.hash = new URLSearchParams({ invite: token }).toString();
  return url.toString();
}

function toDate(value: unknown, fallback = new Date()): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") return new Date(value);
  return fallback;
}

function memberFromDoc(id: string, data: DocumentData): Member {
  const email = String(data.email ?? "");
  const name = String(data.name ?? email.split("@")[0] ?? "メンバー");
  return {
    id,
    name,
    email,
    initials: String(data.initials ?? initialsFor(name, email)),
    color: memberColors.includes(data.color) ? data.color : "blue",
    role: data.role === "admin" ? "admin" : "member",
    active: data.active !== false,
    monthlyGoal: Number(data.monthlyGoal ?? 12),
    photoUrl: typeof data.photoUrl === "string" && data.photoUrl ? data.photoUrl : null,
    profileCompleted: data.profileCompleted === true,
    lastReadActivityAt: data.lastReadActivityAt ? toDate(data.lastReadActivityAt) : null,
    joinedWithInvite: typeof data.joinedWithInvite === "string" ? data.joinedWithInvite : null,
    preferences: {
      checkInNotifications: data.preferences?.checkInNotifications !== false,
      planReminder: data.preferences?.planReminder !== false,
      weeklyReport: data.preferences?.weeklyReport === true,
    },
  };
}

function groupInviteFromDoc(id: string, data: DocumentData): GroupInvite {
  return {
    id,
    label: String(data.label ?? "グループ招待"),
    createdBy: String(data.createdBy ?? ""),
    createdAt: toDate(data.createdAt),
    expiresAt: toDate(data.expiresAt),
    maxUses: Math.max(2, Math.min(50, Number(data.maxUses ?? 10))),
    usedCount: Math.max(0, Number(data.usedCount ?? 0)),
    active: data.active === true,
  };
}

function initialMemberDocument(user: User, joinedWithInvite?: string): DocumentData {
  const email = user.email ?? "";
  const name = user.displayName?.trim() || email.split("@")[0] || "メンバー";
  return {
    name,
    email,
    initials: initialsFor(name, email),
    color: "blue",
    role: "member",
    active: true,
    monthlyGoal: 12,
    photoUrl: user.photoURL ?? null,
    profileCompleted: false,
    lastReadActivityAt: null,
    ...(joinedWithInvite ? { joinedWithInvite } : {}),
    preferences: {
      checkInNotifications: true,
      planReminder: true,
      weeklyReport: false,
    },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function mapActivities(snapshot: QuerySnapshot<DocumentData>): Activity[] {
  return snapshot.docs.map((item) => {
    const data = item.data();
    const type: ActivityType = ["plan_going", "plan_rest", "check_in", "check_out", "cheer"].includes(data.type)
      ? data.type
      : "plan_going";
    return {
      id: item.id,
      actorUid: String(data.actorUid),
      targetUid: data.targetUid ? String(data.targetUid) : null,
      type,
      emoji: data.emoji ? String(data.emoji) : null,
      createdAt: toDate(data.createdAt),
    };
  });
}

function mapReactions(snapshot: QuerySnapshot<DocumentData>): CheerReaction[] {
  return snapshot.docs.map((item) => {
    const data = item.data();
    return {
      id: item.id,
      date: String(data.date),
      actorUid: String(data.actorUid),
      targetUid: String(data.targetUid),
      emoji: String(data.emoji),
      createdAt: toDate(data.createdAt),
    };
  });
}

const tempoCues: TempoCue[] = ["lift", "hold", "lower", "rest"];

function workoutPresetFromDoc(id: string, data: DocumentData): WorkoutPreset {
  const phases = Array.isArray(data.phases) ? data.phases.map((item: DocumentData, index: number): TempoPhase => ({
    id: String(item.id ?? `phase-${index + 1}`),
    label: String(item.label ?? "動作"),
    seconds: Math.max(0.5, Math.min(120, Number(item.seconds ?? 1))),
    cue: tempoCues.includes(item.cue) ? item.cue : "hold",
  })) : [];
  return {
    id: String(data.presetId ?? id),
    name: String(data.name ?? "カスタム種目"),
    phases,
    reps: Math.max(1, Math.min(100, Number(data.reps ?? 10))),
    sets: Math.max(1, Math.min(20, Number(data.sets ?? 3))),
    preparationSeconds: Math.max(0, Math.min(30, Number(data.preparationSeconds ?? 5))),
    setRestSeconds: Math.max(0, Math.min(600, Number(data.setRestSeconds ?? 60))),
    builtIn: data.builtIn === true,
  };
}

function mapMembers(snapshot: QuerySnapshot<DocumentData>): Member[] {
  return snapshot.docs.map((item) => memberFromDoc(item.id, item.data()));
}

function mapPlans(snapshot: QuerySnapshot<DocumentData>): DailyPlan[] {
  return snapshot.docs.map((item) => {
    const data = item.data();
    return {
      id: item.id,
      uid: String(data.uid),
      date: String(data.date),
      status: data.status === "rest" ? "rest" : "going",
      plannedTime: data.plannedTime ? String(data.plannedTime) : null,
      updatedAt: toDate(data.updatedAt),
    };
  });
}

function mapSessions(snapshot: QuerySnapshot<DocumentData>): WorkoutSession[] {
  return snapshot.docs.map((item) => {
    const data = item.data();
    return {
      id: item.id,
      uid: String(data.uid),
      date: String(data.date ?? dateKey(toDate(data.checkInAt))),
      checkInAt: toDate(data.checkInAt),
      checkOutAt: data.checkOutAt ? toDate(data.checkOutAt) : null,
      durationMinutes: typeof data.durationMinutes === "number" ? data.durationMinutes : null,
      label: String(data.label ?? "トレーニング"),
      setLogs: Array.isArray(data.setLogs) ? data.setLogs.map((log: DocumentData) => ({
        presetId: String(log.presetId ?? "custom"),
        name: String(log.name ?? "トレーニング"),
        reps: Math.max(1, Number(log.reps ?? 1)),
        completedAt: toDate(log.completedAt),
      })) : [],
    };
  });
}

function friendlyError(error: unknown): string {
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  if (code.includes("permission-denied")) return "このアカウントはまだ利用メンバーに登録されていません。";
  if (code.includes("unauthorized-domain")) return "このURLはGoogleログインの許可対象になっていません。管理者に連絡してください。";
  if (code.includes("popup-closed")) return "ログイン画面が閉じられました。もう一度お試しください。";
  if (code.includes("popup-blocked")) return "ログイン画面がブロックされました。ポップアップを許可して、もう一度お試しください。";
  if (code.includes("redirect-cancelled-by-user")) return "ログインがキャンセルされました。もう一度お試しください。";
  if (code.includes("network")) return "通信できませんでした。接続を確認してください。";
  return "処理に失敗しました。少し待ってから、もう一度お試しください。";
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AppStatus>(isFirebaseConfigured ? "loading" : "demo");
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [members, setMembers] = useState<Member[]>(isFirebaseConfigured ? [] : demoMembers);
  const [managedMembers, setManagedMembers] = useState<Member[]>(isFirebaseConfigured ? [] : demoMembers);
  const [plans, setPlans] = useState<DailyPlan[]>(isFirebaseConfigured ? [] : demoPlans);
  const [sessions, setSessions] = useState<WorkoutSession[]>(isFirebaseConfigured ? [] : demoSessions);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [reactions, setReactions] = useState<CheerReaction[]>([]);
  const [presetOverrides, setPresetOverrides] = useState<WorkoutPreset[]>([]);
  const [groupInvites, setGroupInvites] = useState<GroupInvite[]>([]);
  const [allowedEmails, setAllowedEmails] = useState<string[]>([]);
  const [hasPendingInvite, setHasPendingInvite] = useState(() => Boolean(inviteTokenFromBrowser()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsubscribeData = useRef<Array<() => void>>([]);
  const unsubscribeInvites = useRef<() => void>(() => undefined);
  const unsubscribeAllowedEmails = useRef<() => void>(() => undefined);

  const clearSubscriptions = useCallback(() => {
    unsubscribeData.current.forEach((unsubscribe) => unsubscribe());
    unsubscribeData.current = [];
  }, []);

  const subscribeToData = useCallback((user: User) => {
    if (!firestore) return;
    const db = firestore;
    clearSubscriptions();

    const membersQuery = query(collection(db, "members"));
    const plansQuery = query(collection(db, "plans"), where("date", "==", dateKey()));
    const sessionsQuery = query(
      collection(db, "sessions"),
      where("checkInAt", ">=", Timestamp.fromDate(startOfHistoryWindow())),
      orderBy("checkInAt", "desc"),
    );
    const activitiesQuery = query(collection(db, "activities"), orderBy("createdAt", "desc"), limit(80));
    const reactionsQuery = query(collection(db, "reactions"), where("date", "==", dateKey()));
    const presetsQuery = query(collection(db, "workoutPresets"), where("uid", "==", user.uid));

    const onDataError = (snapshotError: Error) => {
      setError(friendlyError(snapshotError));
      setStatus("error");
    };

    unsubscribeData.current = [
      onSnapshot(membersQuery, (snapshot) => {
        const allMembers = mapMembers(snapshot);
        const self = allMembers.find((member) => member.id === user.uid);
        setManagedMembers(allMembers);
        setMembers(allMembers.filter((member) => member.active));
        if (self?.active) setStatus("ready");
        else setStatus("pendingApproval");
      }, onDataError),
      onSnapshot(plansQuery, (snapshot) => setPlans(mapPlans(snapshot)), onDataError),
      onSnapshot(sessionsQuery, (snapshot) => setSessions(mapSessions(snapshot)), onDataError),
      onSnapshot(activitiesQuery, (snapshot) => setActivities(mapActivities(snapshot).slice(0, 80)), onDataError),
      onSnapshot(reactionsQuery, (snapshot) => setReactions(mapReactions(snapshot)), onDataError),
      onSnapshot(presetsQuery, (snapshot) => setPresetOverrides(snapshot.docs.map((item) => workoutPresetFromDoc(item.id, item.data()))), onDataError),
    ];
  }, [clearSubscriptions]);

  useEffect(() => {
    if (!firebaseAuth || !firestore) return;
    const auth = firebaseAuth;
    const db = firestore;
    let cancelled = false;

    // リダイレクト認証から戻った直後のエラーも画面に表示する。
    void firebaseAuthReady
      .then(() => getRedirectResult(auth))
      .catch((redirectError) => {
        if (!cancelled) setError(friendlyError(redirectError));
      });

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      clearSubscriptions();
      setAuthUser(user);
      setError(null);
      if (!user) {
        setMembers([]);
        setManagedMembers([]);
        setPlans([]);
        setSessions([]);
        setActivities([]);
        setReactions([]);
        setPresetOverrides([]);
        setGroupInvites([]);
        setStatus("signedOut");
        return;
      }

      setStatus("loading");
      try {
        const memberRef = doc(db, "members", user.uid);
        const memberSnapshot = await getDoc(memberRef);
        if (memberSnapshot.exists() && inviteTokenFromBrowser()) {
          clearInviteToken();
          setHasPendingInvite(false);
        }
        if (memberSnapshot.exists() && memberSnapshot.data().active === false) {
          setStatus("pendingApproval");
          return;
        }
        if (!memberSnapshot.exists()) {
          const inviteToken = inviteTokenFromBrowser();
          if (inviteToken) {
            const inviteId = await inviteIdForToken(inviteToken);
            await runTransaction(db, async (transaction) => {
              const groupInviteRef = doc(db, "groupInvites", inviteId);
              const inviteSnapshot = await transaction.get(groupInviteRef);
              if (!inviteSnapshot.exists()) throw Object.assign(new Error("招待リンクが見つかりません。"), { code: "invite/invalid" });
              const inviteData = inviteSnapshot.data();
              const expiresAt = toDate(inviteData.expiresAt).getTime();
              const usedCount = Number(inviteData.usedCount ?? 0);
              const maxUses = Number(inviteData.maxUses ?? 0);
              if (inviteData.active !== true) throw Object.assign(new Error("この招待リンクは停止されています。"), { code: "invite/revoked" });
              if (expiresAt <= Date.now()) throw Object.assign(new Error("この招待リンクは期限切れです。"), { code: "invite/expired" });
              if (usedCount >= maxUses) throw Object.assign(new Error("この招待リンクは参加上限に達しました。"), { code: "invite/full" });
              transaction.set(memberRef, initialMemberDocument(user, inviteId));
              transaction.update(groupInviteRef, { usedCount: usedCount + 1, updatedAt: serverTimestamp() });
            });
            clearInviteToken();
            setHasPendingInvite(false);
          } else {
            await setDoc(memberRef, initialMemberDocument(user));
          }
        }
        if (!cancelled) subscribeToData(user);
      } catch (profileError) {
        if (cancelled) return;
        const inviteMessage = profileError instanceof Error && "code" in profileError && String(profileError.code).startsWith("invite/") ? profileError.message : null;
        const message = inviteMessage ?? friendlyError(profileError);
        setError(message);
        setStatus(inviteMessage || message.includes("登録") ? "pendingApproval" : "error");
      }
    });

    return () => {
      cancelled = true;
      unsubscribeAuth();
      clearSubscriptions();
    };
  }, [clearSubscriptions, subscribeToData]);

  const currentMember = useMemo(() => {
    const currentId = isFirebaseConfigured ? authUser?.uid : "me";
    return members.find((member) => member.id === currentId) ?? null;
  }, [authUser?.uid, members]);
  const workoutPresets = useMemo(() => mergeWorkoutPresets(presetOverrides), [presetOverrides]);

  useEffect(() => {
    unsubscribeInvites.current();
    unsubscribeInvites.current = () => undefined;
    unsubscribeAllowedEmails.current();
    unsubscribeAllowedEmails.current = () => undefined;
    if (!firestore || currentMember?.role !== "admin") {
      setGroupInvites([]);
      setAllowedEmails([]);
      return;
    }
    const invitesQuery = query(collection(firestore, "groupInvites"), orderBy("createdAt", "desc"), limit(30));
    const allowedEmailsQuery = query(collection(firestore, "allowedEmails"));
    unsubscribeInvites.current = onSnapshot(invitesQuery, (snapshot) => {
      setGroupInvites(snapshot.docs.map((item) => groupInviteFromDoc(item.id, item.data())));
    }, (snapshotError) => setError(friendlyError(snapshotError)));
    unsubscribeAllowedEmails.current = onSnapshot(allowedEmailsQuery, (snapshot) => {
      setAllowedEmails(snapshot.docs
        .map((item) => String(item.data().email ?? item.id).trim().toLowerCase())
        .filter(Boolean)
        .sort((left, right) => left.localeCompare(right)));
    }, (snapshotError) => setError(friendlyError(snapshotError)));
    return () => {
      unsubscribeInvites.current();
      unsubscribeAllowedEmails.current();
    };
  }, [currentMember?.role]);

  const run = useCallback(async (operation: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (operationError) {
      setError(friendlyError(operationError));
    } finally {
      setBusy(false);
    }
  }, []);

  const signIn = useCallback(async () => {
    if (!firebaseAuth) return;
    const auth = firebaseAuth;
    await run(async () => {
      await firebaseAuthReady;
      const provider = new GoogleAuthProvider();
      const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent);
      const isStandalone = window.matchMedia("(display-mode: standalone)").matches
        || ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));

      // Firebase Hostingでは認証画面も同じドメインに置かれるため、
      // iPhoneのPWAでもログイン結果を確実に受け取れる。
      if (isFirebaseHostingOrigin && (isAppleMobile || isStandalone)) {
        await signInWithRedirect(auth, provider);
        return;
      }

      try {
        await signInWithPopup(auth, provider);
      } catch (popupError) {
        const code = typeof popupError === "object" && popupError && "code" in popupError ? String(popupError.code) : "";
        if (code.includes("popup-blocked")) {
          await signInWithRedirect(auth, provider);
          return;
        }
        throw popupError;
      }
    });
  }, [run]);

  const signOut = useCallback(async () => {
    if (!firebaseAuth) return;
    const auth = firebaseAuth;
    await run(() => firebaseSignOut(auth));
  }, [run]);

  const setTodayPlan = useCallback(async (planStatus: PlanStatus, plannedTime: string | null = null) => {
    const uid = currentMember?.id;
    if (!uid) return;
    if (!firestore) {
      setPlans((current) => [
        ...current.filter((plan) => !(plan.uid === uid && plan.date === dateKey())),
        { id: `${dateKey()}_${uid}`, uid, date: dateKey(), status: planStatus, plannedTime, updatedAt: new Date() },
      ]);
      setActivities((current) => [{ id: crypto.randomUUID(), actorUid: uid, targetUid: null, type: planStatus === "going" ? "plan_going" : "plan_rest", emoji: null, createdAt: new Date() }, ...current]);
      return;
    }
    const db = firestore;
    await run(async () => {
      const batch = writeBatch(db);
      batch.set(doc(db, "plans", `${dateKey()}_${uid}`), {
        uid,
        date: dateKey(),
        status: planStatus,
        plannedTime,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      const activityRef = doc(collection(db, "activities"));
      batch.set(activityRef, {
        actorUid: uid,
        targetUid: null,
        type: planStatus === "going" ? "plan_going" : "plan_rest",
        emoji: null,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      void notifyPush(activityRef.id).catch(() => undefined);
    });
  }, [currentMember?.id, run]);

  const clearTodayPlan = useCallback(async () => {
    const uid = currentMember?.id;
    if (!uid) return;
    if (!firestore) {
      setPlans((current) => current.filter((plan) => !(plan.uid === uid && plan.date === dateKey())));
      return;
    }
    const db = firestore;
    await run(() => deleteDoc(doc(db, "plans", `${dateKey()}_${uid}`)));
  }, [currentMember?.id, run]);

  const checkIn = useCallback(async () => {
    const uid = currentMember?.id;
    const today = dateKey();
    if (!uid) return;
    if (sessions.some((session) => session.uid === uid && session.date === today)) {
      setError("今日はすでにジムの記録があります。");
      return;
    }
    if (!firestore) {
      setSessions((current) => [{ id: `${today}_${uid}`, uid, date: today, checkInAt: new Date(), checkOutAt: null, durationMinutes: null, label: "トレーニング", setLogs: [] }, ...current]);
      setActivities((current) => [{ id: crypto.randomUUID(), actorUid: uid, targetUid: null, type: "check_in", emoji: null, createdAt: new Date() }, ...current]);
      return;
    }
    const db = firestore;
    await run(async () => {
      const batch = writeBatch(db);
      batch.set(doc(db, "sessions", `${today}_${uid}`), {
        uid,
        date: today,
        checkInAt: serverTimestamp(),
        checkOutAt: null,
        durationMinutes: null,
        label: "トレーニング",
        setLogs: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, "plans", `${dateKey()}_${uid}`), {
        uid,
        date: dateKey(),
        status: "going",
        updatedAt: serverTimestamp(),
      }, { merge: true });
      const activityRef = doc(collection(db, "activities"));
      batch.set(activityRef, {
        actorUid: uid,
        targetUid: null,
        type: "check_in",
        emoji: null,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      void notifyPush(activityRef.id).catch(() => undefined);
    });
  }, [currentMember?.id, run, sessions]);

  const checkOut = useCallback(async () => {
    const uid = currentMember?.id;
    if (!uid) return;
    const activeSession = sessions.find((session) => session.uid === uid && session.date === dateKey() && !session.checkOutAt);
    if (!activeSession) return;
    const now = new Date();
    const durationMinutes = Math.max(1, Math.round((now.getTime() - activeSession.checkInAt.getTime()) / 60_000));
    if (!firestore) {
      setSessions((current) => current.map((session) => session.id === activeSession.id ? { ...session, checkOutAt: now, durationMinutes } : session));
      setActivities((current) => [{ id: crypto.randomUUID(), actorUid: uid, targetUid: null, type: "check_out", emoji: null, createdAt: new Date() }, ...current]);
      return;
    }
    const db = firestore;
    await run(async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, "sessions", activeSession.id), {
        checkOutAt: Timestamp.fromDate(now),
        durationMinutes,
        updatedAt: serverTimestamp(),
      });
      const activityRef = doc(collection(db, "activities"));
      batch.set(activityRef, {
        actorUid: uid,
        targetUid: null,
        type: "check_out",
        emoji: null,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      void notifyPush(activityRef.id).catch(() => undefined);
    });
  }, [currentMember?.id, run, sessions]);

  const cancelCheckIn = useCallback(async () => {
    const uid = currentMember?.id;
    if (!uid) return;
    const today = dateKey();
    const activeSession = sessions.find((session) => session.uid === uid && session.date === today && !session.checkOutAt);
    if (!activeSession) return;
    if (!firestore) {
      setSessions((current) => current.filter((session) => session.id !== activeSession.id));
      return;
    }
    const db = firestore;
    await run(() => deleteDoc(doc(db, "sessions", activeSession.id)));
  }, [currentMember?.id, run, sessions]);

  const updateProfile = useCallback(async (name: string, photoUrl: string): Promise<boolean> => {
    const uid = currentMember?.id;
    const normalizedName = name.trim().slice(0, 30);
    if (!uid || !currentMember) return false;
    if (!normalizedName) {
      setError("表示する名前を入力してください。");
      return false;
    }
    if (!photoUrl) {
      setError("プロフィール画像を選んでください。");
      return false;
    }
    const next = {
      name: normalizedName,
      initials: initialsFor(normalizedName, currentMember.email),
      photoUrl,
      profileCompleted: true,
    };
    if (!firestore) {
      setMembers((current) => current.map((member) => member.id === uid ? { ...member, ...next } : member));
      return true;
    }
    const db = firestore;
    let success = true;
    await run(async () => {
      try {
        await updateDoc(doc(db, "members", uid), { ...next, updatedAt: serverTimestamp() });
      } catch (profileError) {
        success = false;
        throw profileError;
      }
    });
    return success;
  }, [currentMember, run]);

  const updateGoal = useCallback(async (goal: number) => {
    const uid = currentMember?.id;
    if (!uid) return;
    const normalizedGoal = Math.min(100, Math.max(1, Math.round(goal)));
    if (!firestore) {
      setMembers((current) => current.map((member) => member.id === uid ? { ...member, monthlyGoal: normalizedGoal } : member));
      return;
    }
    const db = firestore;
    await run(() => updateDoc(doc(db, "members", uid), { monthlyGoal: normalizedGoal, updatedAt: serverTimestamp() }));
  }, [currentMember?.id, run]);

  const updatePreferences = useCallback(async (preferences: Partial<MemberPreferences>) => {
    const uid = currentMember?.id;
    if (!uid || !currentMember) return;
    const nextPreferences = { ...currentMember.preferences, ...preferences };
    if (!firestore) {
      setMembers((current) => current.map((member) => member.id === uid ? { ...member, preferences: nextPreferences } : member));
      return;
    }
    const db = firestore;
    await run(() => updateDoc(doc(db, "members", uid), { preferences: nextPreferences, updatedAt: serverTimestamp() }));
  }, [currentMember, run]);

  const createGroupInvite = useCallback(async (label: string, maxUses: number, validDays: number): Promise<string | null> => {
    if (!currentMember || currentMember.role !== "admin") {
      setError("招待リンクを作れるのは管理者だけです。");
      return null;
    }
    const normalizedLabel = label.trim().slice(0, 30) || "友達グループ";
    const normalizedMaxUses = Math.max(2, Math.min(50, Math.round(maxUses)));
    const normalizedValidDays = Math.max(1, Math.min(30, Math.round(validDays)));
    const token = randomInviteToken();
    const inviteId = await inviteIdForToken(token);
    if (!firestore) return inviteUrl(token);
    const db = firestore;
    let result: string | null = null;
    await run(async () => {
      const batch = writeBatch(db);
      batch.set(doc(db, "groupInvites", inviteId), {
          label: normalizedLabel,
          createdBy: currentMember.id,
          createdAt: serverTimestamp(),
          expiresAt: Timestamp.fromDate(new Date(Date.now() + normalizedValidDays * 24 * 60 * 60 * 1_000)),
          maxUses: normalizedMaxUses,
          usedCount: 0,
          active: true,
          updatedAt: serverTimestamp(),
        });
      batch.set(doc(db, "groupInviteSecrets", inviteId), {
          token,
          invitedBy: currentMember.id,
          createdAt: serverTimestamp(),
        });
      await batch.commit();
      result = inviteUrl(token);
    });
    return result;
  }, [currentMember, run]);

  const getGroupInviteUrl = useCallback(async (inviteId: string): Promise<string | null> => {
    if (!currentMember || currentMember.role !== "admin" || !firestore) return null;
    const secretSnapshot = await getDoc(doc(firestore, "groupInviteSecrets", inviteId));
    const token = secretSnapshot.exists() ? String(secretSnapshot.data().token ?? "") : "";
    return /^[A-Za-z0-9_-]{32}$/.test(token) ? inviteUrl(token) : null;
  }, [currentMember]);

  const revokeGroupInvite = useCallback(async (inviteId: string) => {
    if (!currentMember || currentMember.role !== "admin") {
      setError("招待リンクを停止できるのは管理者だけです。");
      return;
    }
    if (!firestore) {
      setGroupInvites((current) => current.map((invite) => invite.id === inviteId ? { ...invite, active: false } : invite));
      return;
    }
    const db = firestore;
    await run(() => updateDoc(doc(db, "groupInvites", inviteId), { active: false, updatedAt: serverTimestamp() }));
  }, [currentMember, run]);

  const addAllowedEmail = useCallback(async (email: string): Promise<boolean> => {
    if (!currentMember || currentMember.role !== "admin") {
      setError("メールアドレスを登録できるのは管理者だけです。");
      return false;
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("正しいメールアドレスを入力してください。");
      return false;
    }
    if (!firestore) {
      setAllowedEmails((current) => current.includes(normalizedEmail) ? current : [...current, normalizedEmail].sort());
      return true;
    }
    const db = firestore;
    let success = false;
    await run(async () => {
      await setDoc(doc(db, "allowedEmails", normalizedEmail), {
        email: normalizedEmail,
        invitedBy: currentMember.id,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      success = true;
    });
    return success;
  }, [currentMember, run]);

  const removeAllowedEmail = useCallback(async (email: string) => {
    if (!currentMember || currentMember.role !== "admin") {
      setError("メールアドレスの登録を取り消せるのは管理者だけです。");
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (managedMembers.some((member) => member.active && member.email.toLowerCase() === normalizedEmail)) {
      setError("参加中のメンバーは「いつものメンバー」から利用停止にしてください。");
      return;
    }
    if (!firestore) {
      setAllowedEmails((current) => current.filter((item) => item !== normalizedEmail));
      return;
    }
    const db = firestore;
    await run(() => deleteDoc(doc(db, "allowedEmails", normalizedEmail)));
  }, [currentMember, managedMembers, run]);

  const setMemberActive = useCallback(async (memberId: string, active: boolean) => {
    if (!currentMember || currentMember.role !== "admin") {
      setError("メンバーを管理できるのは管理者だけです。");
      return;
    }
    if (memberId === currentMember.id && !active) {
      setError("自分自身は利用停止にできません。");
      return;
    }
    const target = managedMembers.find((member) => member.id === memberId);
    if (!target) return;
    if (!firestore) {
      setManagedMembers((current) => current.map((member) => member.id === memberId ? { ...member, active } : member));
      setMembers((current) => active
        ? [...current.filter((member) => member.id !== memberId), { ...target, active: true }]
        : current.filter((member) => member.id !== memberId));
      return;
    }
    const db = firestore;
    await run(async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, "members", memberId), { active, updatedAt: serverTimestamp() });
      const emailRef = doc(db, "allowedEmails", target.email.toLowerCase());
      if (active) {
        batch.set(emailRef, { email: target.email.toLowerCase(), invitedBy: currentMember.id, updatedAt: serverTimestamp() }, { merge: true });
      } else {
        batch.delete(emailRef);
      }
      await batch.commit();
    });
  }, [currentMember, managedMembers, run]);

  const toggleReaction = useCallback(async (targetUid: string, emoji: string) => {
    const uid = currentMember?.id;
    if (!uid || uid === targetUid || !["🔥", "💪", "👏"].includes(emoji)) return;
    const reactionId = `${dateKey()}_${targetUid}_${uid}_${emoji}`;
    const exists = reactions.some((reaction) => reaction.id === reactionId);
    if (!firestore) {
      if (exists) setReactions((current) => current.filter((reaction) => reaction.id !== reactionId));
      else setReactions((current) => [...current, { id: reactionId, date: dateKey(), actorUid: uid, targetUid, emoji, createdAt: new Date() }]);
      return;
    }
    const db = firestore;
    await run(async () => {
      const reactionRef = doc(db, "reactions", reactionId);
      if (exists) {
        await deleteDoc(reactionRef);
        return;
      }
      const batch = writeBatch(db);
      batch.set(reactionRef, { date: dateKey(), actorUid: uid, targetUid, emoji, createdAt: serverTimestamp() });
      const activityRef = doc(collection(db, "activities"));
      batch.set(activityRef, { actorUid: uid, targetUid, type: "cheer", emoji, createdAt: serverTimestamp() });
      await batch.commit();
      void notifyPush(activityRef.id).catch(() => undefined);
    });
  }, [currentMember?.id, reactions, run]);

  const markActivitiesRead = useCallback(async () => {
    const uid = currentMember?.id;
    const readAt = new Date();
    if (!uid) return;
    if (!firestore) {
      setMembers((current) => current.map((member) => member.id === uid ? { ...member, lastReadActivityAt: readAt } : member));
      return;
    }
    await updateDoc(doc(firestore, "members", uid), { lastReadActivityAt: serverTimestamp(), updatedAt: serverTimestamp() });
  }, [currentMember?.id]);

  const saveWorkoutPreset = useCallback(async (preset: WorkoutPreset): Promise<boolean> => {
    const uid = currentMember?.id;
    const normalized: WorkoutPreset = {
      ...preset,
      id: preset.id || crypto.randomUUID(),
      name: preset.name.trim().slice(0, 30),
      reps: Math.max(1, Math.min(100, Math.round(preset.reps))),
      sets: Math.max(1, Math.min(20, Math.round(preset.sets))),
      preparationSeconds: Math.max(0, Math.min(30, Number(preset.preparationSeconds))),
      setRestSeconds: Math.max(0, Math.min(600, Number(preset.setRestSeconds))),
      phases: preset.phases.map((phase, index) => ({
        id: phase.id || `phase-${index + 1}`,
        label: phase.label.trim().slice(0, 20) || "動作",
        seconds: Math.max(0.5, Math.min(120, Number(phase.seconds))),
        cue: tempoCues.includes(phase.cue) ? phase.cue : "hold",
      })),
    };
    if (!uid || !normalized.name || normalized.phases.length === 0) {
      setError("種目名と、1つ以上の動作を設定してください。");
      return false;
    }
    if (!firestore) {
      setPresetOverrides((current) => [...current.filter((item) => item.id !== normalized.id), normalized]);
      return true;
    }
    const db = firestore;
    let success = true;
    await run(async () => {
      try {
        await setDoc(doc(db, "workoutPresets", `${uid}_${normalized.id}`), {
          uid,
          presetId: normalized.id,
          name: normalized.name,
          phases: normalized.phases,
          reps: normalized.reps,
          sets: normalized.sets,
          preparationSeconds: normalized.preparationSeconds,
          setRestSeconds: normalized.setRestSeconds,
          builtIn: normalized.builtIn,
          updatedAt: serverTimestamp(),
        });
      } catch (presetError) {
        success = false;
        throw presetError;
      }
    });
    return success;
  }, [currentMember?.id, run]);

  const deleteWorkoutPreset = useCallback(async (presetId: string) => {
    const uid = currentMember?.id;
    if (!uid) return;
    if (!firestore) {
      setPresetOverrides((current) => current.filter((item) => item.id !== presetId));
      return;
    }
    const db = firestore;
    await run(() => deleteDoc(doc(db, "workoutPresets", `${uid}_${presetId}`)));
  }, [currentMember?.id, run]);

  const recordExerciseSet = useCallback(async (sessionId: string, preset: WorkoutPreset, reps: number) => {
    const uid = currentMember?.id;
    const log = { presetId: preset.id, name: preset.name, reps: Math.max(1, reps), completedAt: new Date() };
    if (!uid) return;
    if (!firestore) {
      setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, setLogs: [...session.setLogs, log] } : session));
      return;
    }
    const db = firestore;
    await run(() => updateDoc(doc(db, "sessions", sessionId), {
      setLogs: arrayUnion({ ...log, completedAt: Timestamp.fromDate(log.completedAt) }),
      label: preset.name,
      updatedAt: serverTimestamp(),
    }));
  }, [currentMember?.id, run]);

  const updateSession = useCallback(async (sessionId: string, checkInAt: Date, checkOutAt: Date | null, label: string): Promise<boolean> => {
    const existingSession = sessions.find((session) => session.id === sessionId);
    if (existingSession && dateKey(checkInAt) !== existingSession.date) {
      setError("記録の日付は別の日に変更できません。");
      return false;
    }
    if (checkOutAt && checkOutAt <= checkInAt) {
      setError("退出時刻は到着時刻より後にしてください。");
      return false;
    }
    const durationMinutes = checkOutAt ? Math.max(1, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60_000)) : null;
    if (!firestore) {
      setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, checkInAt, checkOutAt, durationMinutes, label: label.trim() || "トレーニング" } : session));
      return true;
    }
    const db = firestore;
    let success = true;
    await run(async () => {
      try {
        await updateDoc(doc(db, "sessions", sessionId), {
          checkInAt: Timestamp.fromDate(checkInAt),
          checkOutAt: checkOutAt ? Timestamp.fromDate(checkOutAt) : null,
          durationMinutes,
          label: label.trim() || "トレーニング",
          updatedAt: serverTimestamp(),
        });
      } catch (sessionError) {
        success = false;
        throw sessionError;
      }
    });
    return success;
  }, [run, sessions]);

  const deleteSession = useCallback(async (sessionId: string) => {
    if (!firestore) {
      setSessions((current) => current.filter((session) => session.id !== sessionId));
      return;
    }
    const db = firestore;
    await run(() => deleteDoc(doc(db, "sessions", sessionId)));
  }, [run]);

  const value = useMemo<AppDataValue>(() => ({
    status,
    currentMember,
    signedInEmail: authUser?.email ?? null,
    members,
    managedMembers,
    plans,
    sessions,
    activities,
    reactions,
    workoutPresets,
    groupInvites,
    allowedEmails,
    hasPendingInvite,
    busy,
    error,
    signIn,
    signOut,
    setTodayPlan,
    clearTodayPlan,
    checkIn,
    checkOut,
    cancelCheckIn,
    updateProfile,
    updateGoal,
    updatePreferences,
    createGroupInvite,
    getGroupInviteUrl,
    revokeGroupInvite,
    addAllowedEmail,
    removeAllowedEmail,
    setMemberActive,
    toggleReaction,
    markActivitiesRead,
    saveWorkoutPreset,
    deleteWorkoutPreset,
    recordExerciseSet,
    updateSession,
    deleteSession,
  }), [activities, addAllowedEmail, allowedEmails, authUser?.email, busy, cancelCheckIn, checkIn, checkOut, clearTodayPlan, createGroupInvite, currentMember, deleteSession, deleteWorkoutPreset, error, getGroupInviteUrl, groupInvites, hasPendingInvite, managedMembers, markActivitiesRead, members, plans, reactions, recordExerciseSet, removeAllowedEmail, revokeGroupInvite, saveWorkoutPreset, sessions, setMemberActive, setTodayPlan, signIn, signOut, status, toggleReaction, updateGoal, updatePreferences, updateProfile, updateSession, workoutPresets]);

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataValue {
  const context = useContext(AppDataContext);
  if (!context) throw new Error("useAppData must be used inside AppDataProvider");
  return context;
}
