/* global firebase */
importScripts("https://www.gstatic.com/firebasejs/12.17.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.17.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyBqTlJPDabEtroH6VutH9NdEtbzA02wPrs",
  authDomain: "gym-ikou.firebaseapp.com",
  projectId: "gym-ikou",
  storageBucket: "gym-ikou.firebasestorage.app",
  messagingSenderId: "396654216371",
  appId: "1:396654216371:web:075c3169e077f525bd9cc6",
});

firebase.messaging().onBackgroundMessage((payload) => {
  if (payload.notification) return;
  self.registration.showNotification(payload.data?.title ?? "ジム行く？", {
    body: payload.data?.body ?? "みんなの更新があります。",
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    data: { url: payload.data?.url ?? "/" },
  });
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data?.url ?? "/"));
});
