import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";

import type { AuthType } from "@/types";

// An upload session is a signed cookie handed out after the same check a
// submission goes through (GitHub login, API key or captcha). Uploads happen
// before the form is submitted, so the session lets a captcha user upload
// several files, resume them, and then submit, after solving one captcha.

export const SESSION_COOKIE = "c11r_upload";
export const SESSION_HOURS = 12;
// A session can be renewed with its own cookie, but only up to this long
// after the check it was issued for: then that check is due again.
export const SESSION_MAX_HOURS = 12;

const HOUR = 3600 * 1000;

export type UploadSession = {
  /** random id, uploads are stored under uploads/<sid>/ */
  sid: string;
  auth: AuthType;
  /** when the authorization was checked, ms since epoch */
  iat: number;
  /** expiry, ms since epoch */
  exp: number;
};

function secret() {
  const s = process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("NEXTAUTH_SECRET is required for uploads");
  return s;
}

function sign(payload: string) {
  return createHmac("sha256", secret())
    .update(`upload-session:${payload}`)
    .digest("base64url");
}

export function createSession(
  auth: AuthType,
  // keep the id of a still valid session, so its uploads can be resumed
  previous?: UploadSession,
  // the previous session itself was the authorization: it keeps its age
  renewal = false
): {
  session: UploadSession;
  cookie: string;
} {
  const now = Date.now();
  const iat = renewal && previous ? previous.iat : now;
  const session = {
    sid: previous?.sid || randomBytes(12).toString("base64url"),
    auth,
    iat,
    exp: Math.min(now + SESSION_HOURS * HOUR, iat + SESSION_MAX_HOURS * HOUR),
  };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return { session, cookie: `${payload}.${sign(payload)}` };
}

export function readSession(req: NextRequest): UploadSession | undefined {
  const value = req.cookies.get(SESSION_COOKIE)?.value;
  if (!value) return;
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
    return;
  try {
    const session = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as UploadSession;
    const now = Date.now();
    if (!session.sid || !(session.exp >= now)) return;
    // sessions from before `iat` existed have no known age
    if (typeof session.iat !== "number") return;
    if (!(session.iat + SESSION_MAX_HOURS * HOUR >= now)) return;
    return session;
  } catch {
    return;
  }
}

export function sessionCookieOptions(session?: UploadSession) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/api",
    maxAge: session
      ? Math.max(0, Math.ceil((session.exp - Date.now()) / 1000))
      : SESSION_HOURS * 3600,
  };
}
