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
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";
import { demoMembers, demoPlans, demoSessions } from "./demoData";
import {
  firebaseAuth,
  firebaseAuthReady,
  firestore,
  isFirebaseConfigured,
  isFirebaseHostingOrigin,
} from "./firebase";
import {
  dateKey,
  initialsFor,
  startOfHistoryWindow,
  type DailyPlan,
  type Member,
  type MemberColor,
  type MemberPreferences,
  type PlanStatus,
  type WorkoutSession,
} from "./types";

type AppStatus = "demo" | "loading" | "signedOut" | "pendingApproval" | "ready" | "error";

interface AppDataValue {
  status: AppStatus;
  currentMember: Member | null;
  signedInEmail: string | null;
  members: Member[];
  plans: DailyPlan[];
  sessions: WorkoutSession[];
  busy: boolean;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  setTodayPlan: (status: PlanStatus, plannedTime?: string | null) => Promise<void>;
  checkIn: () => Promise<void>;
  checkOut: () => Promise<void>;
  cancelCheckIn: () => Promise<void>;
  updateProfile: (name: string, photoUrl: string) => Promise<boolean>;
  updateGoal: (goal: number) => Promise<void>;
  updatePreferences: (preferences: Partial<MemberPreferences>) => Promise<void>;
  inviteMember: (email: string) => Promise<boolean>;
  updateSession: (sessionId: string, checkInAt: Date, checkOutAt: Date | null, label: string) => Promise<boolean>;
  deleteSession: (sessionId: string) => Promise<void>;
}

const AppDataContext = createContext<AppDataValue | null>(null);
const memberColors: MemberColor[] = ["lime", "coral", "blue", "purple", "yellow"];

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
    preferences: {
      checkInNotifications: data.preferences?.checkInNotifications !== false,
      planReminder: data.preferences?.planReminder !== false,
      weeklyReport: data.preferences?.weeklyReport === true,
    },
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
  const [plans, setPlans] = useState<DailyPlan[]>(isFirebaseConfigured ? [] : demoPlans);
  const [sessions, setSessions] = useState<WorkoutSession[]>(isFirebaseConfigured ? [] : demoSessions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsubscribeData = useRef<Array<() => void>>([]);

  const clearSubscriptions = useCallback(() => {
    unsubscribeData.current.forEach((unsubscribe) => unsubscribe());
    unsubscribeData.current = [];
  }, []);

  const subscribeToData = useCallback((user: User) => {
    if (!firestore) return;
    const db = firestore;
    clearSubscriptions();

    const membersQuery = query(collection(db, "members"), where("active", "==", true));
    const plansQuery = query(collection(db, "plans"), where("date", "==", dateKey()));
    const sessionsQuery = query(
      collection(db, "sessions"),
      where("checkInAt", ">=", Timestamp.fromDate(startOfHistoryWindow())),
      orderBy("checkInAt", "desc"),
    );

    const onDataError = (snapshotError: Error) => {
      setError(friendlyError(snapshotError));
      setStatus("error");
    };

    unsubscribeData.current = [
      onSnapshot(membersQuery, (snapshot) => {
        const nextMembers = mapMembers(snapshot);
        setMembers(nextMembers);
        if (nextMembers.some((member) => member.id === user.uid)) setStatus("ready");
      }, onDataError),
      onSnapshot(plansQuery, (snapshot) => setPlans(mapPlans(snapshot)), onDataError),
      onSnapshot(sessionsQuery, (snapshot) => setSessions(mapSessions(snapshot)), onDataError),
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
        setPlans([]);
        setSessions([]);
        setStatus("signedOut");
        return;
      }

      setStatus("loading");
      try {
        const memberRef = doc(db, "members", user.uid);
        const memberSnapshot = await getDoc(memberRef);
        if (!memberSnapshot.exists()) {
          const email = user.email ?? "";
          const name = user.displayName?.trim() || email.split("@")[0] || "メンバー";
          await setDoc(memberRef, {
            name,
            email,
            initials: initialsFor(name, email),
            color: "blue",
            role: "member",
            active: true,
            monthlyGoal: 12,
            photoUrl: user.photoURL ?? null,
            profileCompleted: false,
            preferences: {
              checkInNotifications: true,
              planReminder: true,
              weeklyReport: false,
            },
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (!cancelled) subscribeToData(user);
      } catch (profileError) {
        if (cancelled) return;
        const message = friendlyError(profileError);
        setError(message);
        setStatus(message.includes("登録") ? "pendingApproval" : "error");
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
      return;
    }
    const db = firestore;
    await run(() => setDoc(doc(db, "plans", `${dateKey()}_${uid}`), {
      uid,
      date: dateKey(),
      status: planStatus,
      plannedTime,
      updatedAt: serverTimestamp(),
    }, { merge: true }));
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
      setSessions((current) => [{ id: `${today}_${uid}`, uid, date: today, checkInAt: new Date(), checkOutAt: null, durationMinutes: null, label: "トレーニング" }, ...current]);
      return;
    }
    const db = firestore;
    await run(async () => {
      await setDoc(doc(db, "sessions", `${today}_${uid}`), {
        uid,
        date: today,
        checkInAt: serverTimestamp(),
        checkOutAt: null,
        durationMinutes: null,
        label: "トレーニング",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, "plans", `${dateKey()}_${uid}`), {
        uid,
        date: dateKey(),
        status: "going",
        updatedAt: serverTimestamp(),
      }, { merge: true });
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
      return;
    }
    const db = firestore;
    await run(() => updateDoc(doc(db, "sessions", activeSession.id), {
      checkOutAt: Timestamp.fromDate(now),
      durationMinutes,
      updatedAt: serverTimestamp(),
    }));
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

  const inviteMember = useCallback(async (email: string): Promise<boolean> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      setError("正しいメールアドレスを入力してください。");
      return false;
    }
    if (!currentMember || currentMember.role !== "admin") {
      setError("メンバーを追加できるのは管理者だけです。");
      return false;
    }
    if (!firestore) return true;
    const db = firestore;
    let success = true;
    await run(async () => {
      try {
        await setDoc(doc(db, "allowedEmails", normalizedEmail), {
          email: normalizedEmail,
          invitedBy: currentMember.id,
          createdAt: serverTimestamp(),
        });
      } catch (inviteError) {
        success = false;
        throw inviteError;
      }
    });
    return success;
  }, [currentMember, run]);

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
    plans,
    sessions,
    busy,
    error,
    signIn,
    signOut,
    setTodayPlan,
    checkIn,
    checkOut,
    cancelCheckIn,
    updateProfile,
    updateGoal,
    updatePreferences,
    inviteMember,
    updateSession,
    deleteSession,
  }), [authUser?.email, busy, cancelCheckIn, checkIn, checkOut, currentMember, deleteSession, error, inviteMember, members, plans, sessions, setTodayPlan, signIn, signOut, status, updateGoal, updatePreferences, updateProfile, updateSession]);

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataValue {
  const context = useContext(AppDataContext);
  if (!context) throw new Error("useAppData must be used inside AppDataProvider");
  return context;
}
