type ServiceAccount = { client_email: string; private_key: string };
type FirestoreValue = { stringValue?: string; booleanValue?: boolean; timestampValue?: string; integerValue?: string };
type FirestoreDocument = { name?: string; fields?: Record<string, FirestoreValue> };

const jsonHeaders = { "Content-Type": "application/json" };

function corsHeaders(origin: string, env: Env): HeadersInit {
  return {
    ...jsonHeaders,
    "Access-Control-Allow-Origin": allowedOrigin(origin, env) ? origin : "https://gym-ikou.firebaseapp.com",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function allowedOrigin(origin: string, env: Env): boolean {
  return env.ALLOWED_ORIGINS.split(",").map((value) => value.trim()).includes(origin);
}

function responseJson(body: object, status: number, origin: string, env: Env): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin, env) });
}

function base64Url(input: string | ArrayBuffer): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function pemBytes(pem: string): ArrayBuffer {
  const encoded = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(encoded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer;
}

async function googleAccessToken(env: Env): Promise<string> {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount;
  if (!account.client_email || !account.private_key) throw new Error("Service account secret is incomplete");
  const now = Math.floor(Date.now() / 1_000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3_600,
  }));
  const unsigned = `${header}.${claim}`;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(account.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64Url(signature)}` }),
  });
  if (!tokenResponse.ok) throw new Error(`OAuth failed: ${tokenResponse.status}`);
  const tokenBody = await tokenResponse.json<{ access_token: string }>();
  return tokenBody.access_token;
}

async function firebaseUid(idToken: string, env: Env): Promise<string | null> {
  const authResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ idToken }),
  });
  if (!authResponse.ok) return null;
  const body = await authResponse.json<{ users?: Array<{ localId?: string }> }>();
  return body.users?.[0]?.localId ?? null;
}

function firestoreBase(env: Env): string {
  return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
}

async function firestoreGet(path: string, accessToken: string, env: Env): Promise<FirestoreDocument | null> {
  const result = await fetch(`${firestoreBase(env)}/${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (result.status === 404) return null;
  if (!result.ok) throw new Error(`Firestore read failed: ${result.status}`);
  return result.json<FirestoreDocument>();
}

function field(document: FirestoreDocument | null, key: string): FirestoreValue {
  return document?.fields?.[key] ?? {};
}

async function activityMessage(activity: FirestoreDocument, accessToken: string, env: Env): Promise<{ title: string; body: string; actorUid: string; targetUid: string | null; type: string }> {
  const actorUid = field(activity, "actorUid").stringValue ?? "";
  const targetUid = field(activity, "targetUid").stringValue ?? null;
  const type = field(activity, "type").stringValue ?? "";
  const emoji = field(activity, "emoji").stringValue ?? "🔥";
  const actor = await firestoreGet(`members/${encodeURIComponent(actorUid)}`, accessToken, env);
  const target = targetUid ? await firestoreGet(`members/${encodeURIComponent(targetUid)}`, accessToken, env) : null;
  const actorName = field(actor, "name").stringValue ?? "メンバー";
  const targetName = field(target, "name").stringValue ?? "あなた";
  const messages: Record<string, string> = {
    plan_going: `${actorName}さんがジムに行く予定です`,
    plan_rest: `${actorName}さんが今日は休む予定です`,
    check_in: `${actorName}さんがジムに着きました`,
    check_out: `${actorName}さんがジムを出ました`,
    cheer: `${actorName}さんが${targetName}さんに ${emoji} を送りました`,
  };
  return { title: "ジム行く？", body: messages[type] ?? `${actorName}さんの更新があります`, actorUid, targetUid, type };
}

async function tokenDocuments(accessToken: string, env: Env): Promise<FirestoreDocument[]> {
  const result = await fetch(`${firestoreBase(env)}/pushTokens?pageSize=100`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!result.ok) throw new Error(`Push token read failed: ${result.status}`);
  const body = await result.json<{ documents?: FirestoreDocument[] }>();
  return body.documents ?? [];
}

async function sendFcm(token: string, title: string, body: string, accessToken: string, env: Env): Promise<boolean> {
  const result = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, ...jsonHeaders },
    body: JSON.stringify({ message: { token, notification: { title, body }, webpush: { fcm_options: { link: "https://gym-ikou.firebaseapp.com/" }, notification: { icon: "https://gym-ikou.firebaseapp.com/pwa-192x192.png", badge: "https://gym-ikou.firebaseapp.com/pwa-192x192.png" } } } }),
  });
  return result.ok;
}

async function markActivitySent(activityId: string, count: number, accessToken: string, env: Env): Promise<void> {
  const url = `${firestoreBase(env)}/activities/${encodeURIComponent(activityId)}?updateMask.fieldPaths=pushSentAt&updateMask.fieldPaths=pushSentCount`;
  const result = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${accessToken}`, ...jsonHeaders },
    body: JSON.stringify({ fields: { pushSentAt: { timestampValue: new Date().toISOString() }, pushSentCount: { integerValue: String(count) } } }),
  });
  if (!result.ok) throw new Error(`Activity update failed: ${result.status}`);
}

async function handleNotify(request: Request, env: Env, origin: string): Promise<Response> {
  if (!allowedOrigin(origin, env)) return responseJson({ error: "origin_not_allowed" }, 403, origin, env);
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return responseJson({ error: "unauthorized" }, 401, origin, env);
  const uid = await firebaseUid(authorization.slice(7), env);
  if (!uid) return responseJson({ error: "unauthorized" }, 401, origin, env);
  const input = await request.json<{ activityId?: string }>();
  const activityId = input.activityId ?? "";
  if (!/^[A-Za-z0-9]{20}$/.test(activityId)) return responseJson({ error: "invalid_activity" }, 400, origin, env);

  const accessToken = await googleAccessToken(env);
  const activity = await firestoreGet(`activities/${activityId}`, accessToken, env);
  if (!activity || field(activity, "actorUid").stringValue !== uid) return responseJson({ error: "activity_not_found" }, 404, origin, env);
  if (field(activity, "pushSentAt").timestampValue) return responseJson({ sent: 0, duplicate: true }, 200, origin, env);
  const createdAt = Date.parse(field(activity, "createdAt").timestampValue ?? "");
  if (!Number.isFinite(createdAt) || Math.abs(Date.now() - createdAt) > 5 * 60_000) return responseJson({ error: "activity_expired" }, 409, origin, env);

  const message = await activityMessage(activity, accessToken, env);
  const tokens = await tokenDocuments(accessToken, env);
  const recipients = tokens.filter((item) => {
    const tokenUid = field(item, "uid").stringValue;
    const enabled = field(item, "enabled").booleanValue !== false;
    if (!enabled || !tokenUid || tokenUid === message.actorUid) return false;
    return message.type !== "cheer" || tokenUid === message.targetUid;
  });
  const results = await Promise.all(recipients.map((item) => sendFcm(field(item, "token").stringValue ?? "", message.title, message.body, accessToken, env)));
  const sent = results.filter(Boolean).length;
  await markActivitySent(activityId, sent, accessToken, env);
  return responseJson({ sent }, 200, origin, env);
}

export default {
  async fetch(request, env): Promise<Response> {
    const origin = request.headers.get("Origin") ?? "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    if (request.method !== "POST") return responseJson({ service: "gym-ikou-notifications" }, 200, origin, env);
    try {
      return await handleNotify(request, env, origin);
    } catch (error) {
      console.error(JSON.stringify({ event: "push_error", message: error instanceof Error ? error.message : "unknown" }));
      return responseJson({ error: "push_failed" }, 500, origin, env);
    }
  },
} satisfies ExportedHandler<Env>;
