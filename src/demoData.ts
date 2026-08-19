import { dateKey, type DailyPlan, type Member, type WorkoutSession } from "./types";

const defaultPreferences = {
  checkInNotifications: true,
  planReminder: true,
  weeklyReport: false,
};

export const demoMembers: Member[] = [
  { id: "me", name: "あなた", email: "you@example.com", initials: "自", color: "lime", role: "admin", active: true, monthlyGoal: 16, photoUrl: null, profileCompleted: true, lastReadActivityAt: null, joinedWithInvite: null, preferences: defaultPreferences },
  { id: "taku", name: "拓海", email: "taku@example.com", initials: "拓", color: "coral", role: "member", active: true, monthlyGoal: 14, photoUrl: null, profileCompleted: true, lastReadActivityAt: null, joinedWithInvite: null, preferences: defaultPreferences },
  { id: "yuta", name: "裕太", email: "yuta@example.com", initials: "裕", color: "blue", role: "member", active: true, monthlyGoal: 12, photoUrl: null, profileCompleted: true, lastReadActivityAt: null, joinedWithInvite: null, preferences: defaultPreferences },
  { id: "ken", name: "健", email: "ken@example.com", initials: "健", color: "yellow", role: "member", active: true, monthlyGoal: 10, photoUrl: null, profileCompleted: true, lastReadActivityAt: null, joinedWithInvite: null, preferences: defaultPreferences },
  { id: "mio", name: "美緒", email: "mio@example.com", initials: "美", color: "purple", role: "member", active: true, monthlyGoal: 8, photoUrl: null, profileCompleted: true, lastReadActivityAt: null, joinedWithInvite: null, preferences: defaultPreferences },
];

function at(dayOffset: number, hour: number, minute: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - dayOffset);
  date.setHours(hour, minute, 0, 0);
  return date;
}

function completed(id: string, uid: string, dayOffset: number, hour: number, minute: number, duration: number, label: string): WorkoutSession {
  const start = at(dayOffset, hour, minute);
  return {
    id,
    uid,
    date: dateKey(start),
    checkInAt: start,
    checkOutAt: new Date(start.getTime() + duration * 60_000),
    durationMinutes: duration,
    label,
    setLogs: [],
  };
}

export const demoSessions: WorkoutSession[] = [
  completed("me-1", "me", 1, 19, 12, 72, "胸・肩"),
  completed("me-2", "me", 4, 18, 45, 58, "脚・腹筋"),
  completed("me-3", "me", 7, 20, 2, 65, "背中・腕"),
  completed("me-4", "me", 10, 10, 30, 48, "全身"),
  ...Array.from({ length: 8 }, (_, index) => completed(`me-old-${index}`, "me", 12 + index * 2, 19, 0, 47 + index, "トレーニング")),
  ...Array.from({ length: 14 }, (_, index) => completed(`taku-${index}`, "taku", index + 1, 18, 20, 52, "トレーニング")),
  ...Array.from({ length: 10 }, (_, index) => completed(`yuta-${index}`, "yuta", index + 2, 20, 0, 54, "トレーニング")),
  ...Array.from({ length: 8 }, (_, index) => completed(`ken-${index}`, "ken", index + 3, 19, 30, 57, "トレーニング")),
  ...Array.from({ length: 6 }, (_, index) => completed(`mio-${index}`, "mio", index + 4, 18, 50, 49, "トレーニング")),
  { id: "taku-active", uid: "taku", date: dateKey(), checkInAt: new Date(Date.now() - 42 * 60_000), checkOutAt: null, durationMinutes: null, label: "トレーニング", setLogs: [] },
];

export const demoPlans: DailyPlan[] = [
  { id: `${dateKey()}_me`, uid: "me", date: dateKey(), status: "going", plannedTime: "19:30", updatedAt: new Date() },
  { id: `${dateKey()}_taku`, uid: "taku", date: dateKey(), status: "going", plannedTime: null, updatedAt: new Date() },
  { id: `${dateKey()}_yuta`, uid: "yuta", date: dateKey(), status: "going", plannedTime: "19:30", updatedAt: new Date() },
  { id: `${dateKey()}_ken`, uid: "ken", date: dateKey(), status: "going", plannedTime: "20:00", updatedAt: new Date() },
  { id: `${dateKey()}_mio`, uid: "mio", date: dateKey(), status: "rest", plannedTime: null, updatedAt: new Date() },
];
