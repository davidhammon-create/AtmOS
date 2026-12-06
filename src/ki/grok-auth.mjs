import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Public OAuth client of the official grok CLI. Not an API key. */
const CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const ISSUER = "https://auth.x.ai";
const SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "grok-cli:access",
  "api:access",
  "conversations:read",
  "conversations:write",
  "workspaces:read",
  "workspaces:write",
];
const ALLOWED_HOSTS = new Set(["accounts.x.ai", "auth.x.ai"]);
const CHAT_URL = "https://cli-chat-proxy.grok.com/v1/chat/completions";
const SESSION_PATH = join(homedir(), ".grok", "atmos-xai-session.json");

let pending = null;

function httpsOnAllowedHost(value) {
  if (typeof value !== "string") return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) return null;
  return url.toString();
}

async function readSession() {
  try {
    const data = JSON.parse(await readFile(SESSION_PATH, "utf8"));
    if (!data || typeof data.accessToken !== "string" || !data.accessToken) return null;
    return data;
  } catch {
    return null;
  }
}

async function writeSession(data) {
  await mkdir(dirname(SESSION_PATH), { recursive: true });
  await writeFile(SESSION_PATH, `${JSON.stringify(data)}\n`, { mode: 0o600 });
  await chmod(SESSION_PATH, 0o600);
}

function expired(session) {
  return typeof session.expiresAtMs === "number" && session.expiresAtMs <= Date.now() + 60_000;
}

function emailFromIdToken(idToken) {
  if (typeof idToken !== "string") return undefined;
  const part = idToken.split(".")[1];
  if (!part) return undefined;
  try {
    const json = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof json.email === "string" ? json.email : undefined;
  } catch {
    return undefined;
  }
}

async function tokenRequest(fields) {
  const response = await fetch(`${ISSUER}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

async function saveTokens(tokens) {
  const expiresAtMs =
    typeof tokens.expires_in === "number" ? Date.now() + tokens.expires_in * 1000 : undefined;
  const previous = await readSession();
  await writeSession({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || previous?.refreshToken,
    expiresAtMs,
    email: emailFromIdToken(tokens.id_token) ?? previous?.email,
  });
}

async function refreshSession(session) {
  if (!session.refreshToken) return session;
  const { ok, data } = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
    client_id: CLIENT_ID,
  });
  if (!ok || typeof data.access_token !== "string") return null;
  await saveTokens(data);
  return readSession();
}

async function usableSession() {
  let session = await readSession();
  if (!session) return null;
  if (!expired(session)) return session;
  session = await refreshSession(session);
  if (!session || expired(session)) return null;
  return session;
}

export async function grokStatus() {
  const session = await usableSession();
  if (session) {
    return {
      loggedIn: true,
      email: session.email ?? null,
      verificationUri: null,
      userCode: null,
      message: "Mit Grok angemeldet",
    };
  }
  if (pending && pending.expiresAt > Date.now()) {
    return {
      loggedIn: false,
      email: null,
      verificationUri: pending.verificationUri,
      userCode: pending.userCode,
      message: "Anmeldung wartet",
    };
  }
  return {
    loggedIn: false,
    email: null,
    verificationUri: null,
    userCode: null,
    message: "Nicht angemeldet",
  };
}

async function poll(deviceCode, intervalSec, expiresAt) {
  let waitMs = Math.max(1, intervalSec) * 1000;
  while (Date.now() < expiresAt) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    const { ok, data } = await tokenRequest({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: deviceCode,
      client_id: CLIENT_ID,
    });
    if (ok && typeof data.access_token === "string") {
      await saveTokens(data);
      pending = null;
      return;
    }
    const error = typeof data.error === "string" ? data.error : "";
    if (error === "authorization_pending") continue;
    if (error === "slow_down") {
      waitMs += 5000;
      continue;
    }
    pending = null;
    return;
  }
  pending = null;
}

export async function startGrokLogin() {
  const current = await grokStatus();
  if (current.loggedIn || current.verificationUri) return current;

  const response = await fetch(`${ISSUER}/oauth2/device/code`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-grok-client-surface": "cli",
    },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      scope: SCOPES.join(" "),
      referrer: "grok-build",
    }),
  });
  if (!response.ok) {
    throw new Error("Grok-Anmeldung ist gerade nicht erreichbar");
  }
  const data = await response.json();
  const verificationUri =
    httpsOnAllowedHost(data.verification_uri_complete) ?? httpsOnAllowedHost(data.verification_uri);
  const userCode = typeof data.user_code === "string" ? data.user_code : "";
  if (!verificationUri || !/^[A-Za-z0-9-]+$/.test(userCode) || typeof data.device_code !== "string") {
    throw new Error("Grok-Anmeldung hat keine gültige Adresse geliefert");
  }
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 300;
  pending = {
    verificationUri,
    userCode,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  void poll(data.device_code, data.interval ?? 5, pending.expiresAt);
  return grokStatus();
}

export async function askGrok(prompt) {
  const session = await usableSession();
  if (!session) throw new Error("Mit Grok anmelden");
  const response = await fetch(CHAT_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session.accessToken}`,
      "X-XAI-Token-Auth": "xai-grok-cli",
      "x-grok-model-override": "grok-build",
    },
    body: JSON.stringify({
      model: "grok-build",
      messages: [{ role: "user", content: prompt }],
      stream: false,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error("Grok hat den Aufruf abgelehnt");
  }
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Grok hat keine Antwort geliefert");
  }
  return text.trim();
}
