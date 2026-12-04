import { test, expect } from "@playwright/test";
import { createHmac } from "crypto";
import { NextRequest } from "next/server";

import type { Body, ConfigWithContribution } from "@/types";
import authorize from "@/lib/server/authorize";
import {
  createSession,
  readSession,
  SESSION_COOKIE,
  SESSION_HOURS,
  SESSION_MAX_HOURS,
  sessionCookieOptions,
  UploadSession,
} from "@/lib/server/uploadSession";

// NEXTAUTH_SECRET in .env.test: test

const HOUR = 3600 * 1000;
const START = Date.UTC(2026, 0, 1);
const realNow = Date.now;

function setTime(hours: number) {
  Date.now = () => START + hours * HOUR;
}

function withCookie(cookie?: string) {
  return new NextRequest("http://localhost:3000/api/upload", {
    method: "POST",
    headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
  });
}

// a cookie with a valid signature for any content
function signed(session: object) {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const signature = createHmac("sha256", "test")
    .update(`upload-session:${payload}`)
    .digest("base64url");
  return `${payload}.${signature}`;
}

test.describe.configure({ mode: "serial" });

test.beforeEach(() => setTime(0));

test.afterEach(() => {
  Date.now = realNow;
});

test("issues a session that can be read back", () => {
  const { session, cookie } = createSession("captcha");
  expect(session).toEqual({
    sid: expect.stringMatching(/^[\w-]{16}$/),
    auth: "captcha",
    iat: START,
    exp: START + SESSION_HOURS * HOUR,
  });
  expect(cookie).toBe(signed(session));
  expect(readSession(withCookie(cookie))).toEqual(session);
  expect(sessionCookieOptions(session).maxAge).toBe(SESSION_HOURS * 3600);
  expect(readSession(withCookie())).toBeUndefined();
  expect(readSession(withCookie(`${cookie}x`))).toBeUndefined();
  expect(readSession(withCookie(cookie.replace(".", "x.")))).toBeUndefined();
});

test("expires", () => {
  const { cookie } = createSession("captcha");
  setTime(SESSION_HOURS - 0.01);
  expect(readSession(withCookie(cookie))).toBeTruthy();
  setTime(SESSION_HOURS + 0.01);
  expect(readSession(withCookie(cookie))).toBeUndefined();
});

test("a renewed session keeps its id and its age", () => {
  const first = createSession("captcha");
  let cookie = first.cookie;
  // renewed every hour, with the session as the only authorization
  for (let hours = 1; hours < SESSION_MAX_HOURS; hours++) {
    setTime(hours);
    const previous = readSession(withCookie(cookie));
    expect(previous).toBeTruthy();
    const renewed = createSession("captcha", previous, true);
    expect(renewed.session).toEqual({
      sid: first.session.sid,
      auth: "captcha",
      iat: START,
      exp: START + SESSION_MAX_HOURS * HOUR,
    });
    expect(sessionCookieOptions(renewed.session).maxAge).toBe(
      (SESSION_MAX_HOURS - hours) * 3600
    );
    cookie = renewed.cookie;
  }
  // the last renewal does not outlive the first session
  setTime(SESSION_MAX_HOURS - 0.01);
  expect(readSession(withCookie(cookie))).toBeTruthy();
  setTime(SESSION_MAX_HOURS + 0.01);
  expect(readSession(withCookie(cookie))).toBeUndefined();
  expect(readSession(withCookie(first.cookie))).toBeUndefined();
});

test("a new authorization starts a new lifetime, with the same id", () => {
  const first = createSession("captcha");
  setTime(10);
  const { session, cookie } = createSession(
    "captcha",
    readSession(withCookie(first.cookie))
  );
  expect(session).toEqual({
    sid: first.session.sid,
    auth: "captcha",
    iat: START + 10 * HOUR,
    exp: START + (10 + SESSION_HOURS) * HOUR,
  });
  setTime(SESSION_MAX_HOURS + 1);
  expect(readSession(withCookie(cookie))).toEqual(session);
});

test("refuses sessions older than the maximum lifetime", () => {
  const session: UploadSession = {
    sid: "abc",
    auth: "captcha",
    iat: START,
    exp: START + 1000 * HOUR,
  };
  expect(readSession(withCookie(signed(session)))).toEqual(session);
  setTime(SESSION_MAX_HOURS + 0.01);
  // signed and not expired, but too old
  expect(readSession(withCookie(signed(session)))).toBeUndefined();
  // and sessions of unknown age
  for (const iat of [undefined, null, "", `${Date.now()}`, {}]) {
    expect(
      readSession(withCookie(signed({ ...session, iat })))
    ).toBeUndefined();
  }
  const { iat, ...legacy } = session;
  expect(readSession(withCookie(signed(legacy)))).toBeUndefined();
});

test("a session stands in for the captcha until it is too old", async () => {
  const config = {
    repo: { authorization: ["captcha"] },
  } as unknown as ConfigWithContribution;
  const body = { authorization: "captcha", captcha: "upload-session" } as Body;
  const withSession = (cookie: string) =>
    authorize({ config, body, req: withCookie(cookie) });

  let { cookie } = createSession("captcha");
  for (let hours = 1; hours < SESSION_MAX_HOURS; hours++) {
    setTime(hours);
    expect(await withSession(cookie)).toEqual({ type: "captcha" });
    cookie = createSession(
      "captcha",
      readSession(withCookie(cookie)),
      true
    ).cookie;
  }
  setTime(SESSION_MAX_HOURS + 0.01);
  await expect(withSession(cookie)).rejects.toThrow("Unauthorized");
  // a session from another authorization is not a solved captcha
  const github = createSession("github").cookie;
  await expect(withSession(github)).rejects.toThrow("Unauthorized");
});
