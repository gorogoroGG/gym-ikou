import { deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getMessaging, getToken, isSupported, onMessage, type Messaging } from "firebase/messaging";
import { firebaseApp, firebaseAuth, firestore, isFirebaseHostingOrigin } from "./firebase";

export type PushState = "unsupported" | "unconfigured" | "default" | "denied" | "enabled";

const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
const workerUrl = import.meta.env.VITE_PUSH_WORKER_URL as string | undefined;
let messagingPromise: Promise<Messaging | null> | null = null;

async function messagingInstance(): Promise<Messaging | null> {
  if (!firebaseApp || !await isSupported()) return null;
  messagingPromise ??= Promise.resolve(getMessaging(firebaseApp));
  return messagingPromise;
}

async function tokenId(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function pushState(): Promise<PushState> {
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !await isSupported()) return "unsupported";
  if (!vapidKey) return "unconfigured";
  if (Notification.permission === "granted") return "enabled";
  return Notification.permission;
}

export async function enablePushNotifications(uid: string, enabled = true): Promise<PushState> {
  if (!firebaseApp || !firestore || !vapidKey || (!isFirebaseHostingOrigin && location.hostname !== "localhost" && location.hostname !== "127.0.0.1")) return "unconfigured";
  const messaging = await messagingInstance();
  if (!messaging) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", { scope: "/firebase-cloud-messaging-push-scope" });
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
  if (!token) return "default";
  await setDoc(doc(firestore, "pushTokens", await tokenId(token)), {
    uid,
    token,
    enabled,
    platform: /iPhone|iPad|iPod/.test(navigator.userAgent) ? "ios" : "web",
    updatedAt: serverTimestamp(),
  }, { merge: true });
  return "enabled";
}

export async function disablePushNotifications(uid: string): Promise<void> {
  if (!firestore || !vapidKey) return;
  const messaging = await messagingInstance();
  if (!messaging) return;
  const registration = await navigator.serviceWorker.getRegistration("/firebase-cloud-messaging-push-scope");
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
  if (token) await deleteDoc(doc(firestore, "pushTokens", await tokenId(token)));
  void uid;
}

export async function notifyPush(activityId: string): Promise<void> {
  if (!workerUrl || !firebaseAuth?.currentUser) return;
  const idToken = await firebaseAuth.currentUser.getIdToken();
  const response = await fetch(workerUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ activityId }),
  });
  if (!response.ok) throw new Error(`Push request failed: ${response.status}`);
}

export async function listenForForegroundPush(): Promise<() => void> {
  const messaging = await messagingInstance();
  if (!messaging) return () => undefined;
  return onMessage(messaging, (payload) => {
    if (Notification.permission !== "granted" || document.visibilityState !== "hidden") return;
    const title = payload.notification?.title ?? "ジム行く？";
    const notification = new Notification(title, {
      body: payload.notification?.body ?? "みんなの更新があります。",
      icon: "/pwa-192x192.png",
    });
    notification.onclick = () => window.focus();
  });
}
