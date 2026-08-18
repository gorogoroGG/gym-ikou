export type PlanStatus = "going" | "rest";
export type MemberColor = "lime" | "coral" | "blue" | "purple" | "yellow";

export interface MemberPreferences {
  checkInNotifications: boolean;
  planReminder: boolean;
  weeklyReport: boolean;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  initials: string;
  color: MemberColor;
  role: "admin" | "member";
  active: boolean;
  monthlyGoal: number;
  photoUrl: string | null;
  profileCompleted: boolean;
  preferences: MemberPreferences;
}

export interface DailyPlan {
  id: string;
  uid: string;
  date: string;
  status: PlanStatus;
  plannedTime: string | null;
  updatedAt: Date;
}

export interface WorkoutSession {
  id: string;
  uid: string;
  date: string;
  checkInAt: Date;
  checkOutAt: Date | null;
  durationMinutes: number | null;
  label: string;
}

export interface RankingEntry {
  member: Member;
  count: number;
  minutes: number;
}

export function dateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function startOfMonth(date = new Date()): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function startOfHistoryWindow(date = new Date()): Date {
  return new Date(date.getFullYear(), date.getMonth() - 6, 1);
}

export function minutesForSession(session: WorkoutSession, now = new Date()): number {
  if (session.durationMinutes !== null) return session.durationMinutes;
  const end = session.checkOutAt ?? now;
  return Math.max(0, Math.round((end.getTime() - session.checkInAt.getTime()) / 60_000));
}

export function formatDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}分`;
  return `${hours}時間${String(minutes).padStart(2, "0")}分`;
}

export function initialsFor(name: string, email: string): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed.slice(0, 1).toUpperCase();
  return email.slice(0, 1).toUpperCase();
}
