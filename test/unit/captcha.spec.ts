import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";

import type { Body, ConfigWithContribution } from "@/types";
import authorize from "@/lib/server/authorize";
import verifyCaptcha from "@/lib/server/verifyCaptcha";

// HCAPTCHA_SECRET and NEXT_PUBLIC_HCAPTCHA_SITEKEY in .env.test: xxx

// hCaptcha is never called from tests: fetch is replaced
type Call = { url: string; init: RequestInit };
const realFetch = globalThis.fetch;
let calls: Call[];

function mockVerify(reply: () => Response | Promise<Response>) {
  calls = [];
  globalThis.fetch = (async (url: any, init: any) => {
    calls.push({ url: `${url}`, init });
    return reply();
  }) as typeof fetch;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });

test.describe.configure({ mode: "serial" });

test.afterEach(() => {
  globalThis.fetch = realFetch;
});

test("posts the secret and the response as a form", async () => {
  mockVerify(() => json({ success: true }));
  expect(await verifyCaptcha("some-token")).toBe(true);
  expect(calls).toHaveLength(1);
  const { url, init } = calls[0];
  expect(url).toBe("https://hcaptcha.com/siteverify");
  expect(init.method).toBe("POST");
  expect(init.headers).toEqual({
    "content-type": "application/x-www-form-urlencoded",
  });
  expect(init.body).toBe("secret=xxx&response=some-token&sitekey=xxx");
});

test("encodes the response", async () => {
  mockVerify(() => json({ success: false }));
  const token = "a&secret=other&sitekey=other#?=% +b";
  expect(await verifyCaptcha(token)).toBe(false);
  const { url, init } = calls[0];
  // nothing is put in the url
  expect(url).toBe("https://hcaptcha.com/siteverify");
  const params = new URLSearchParams(init.body as string);
  expect(params.getAll("secret")).toEqual(["xxx"]);
  expect(params.getAll("response")).toEqual([token]);
  expect(params.getAll("sitekey")).toEqual(["xxx"]);
  expect(Array.from(params.keys())).toEqual(["secret", "response", "sitekey"]);
});

test("only accepts string responses", async () => {
  mockVerify(() => json({ success: true }));
  for (const token of [undefined, null, "", 0, 1, true, {}, [], ["a", "b"]]) {
    expect(await verifyCaptcha(token)).toBe(false);
  }
  expect(calls).toHaveLength(0);
});

test("fails unless hCaptcha confirms the response", async () => {
  const replies: (() => Response)[] = [
    () => json({ success: false, "error-codes": ["invalid-input-response"] }),
    () => json({ success: "true" }),
    () => json({}),
    () => json(null),
    () => json({ success: true }, 500),
    () => json({ success: true }, 302),
    () => json({ success: true, sitekey: "another-site" }),
    () => new Response("<html>not json</html>", { status: 200 }),
    () => {
      throw new Error("network down");
    },
  ];
  for (const reply of replies) {
    mockVerify(reply);
    expect(await verifyCaptcha("some-token")).toBe(false);
    expect(calls).toHaveLength(1);
  }
  mockVerify(() => json({ success: true, sitekey: "xxx" }));
  expect(await verifyCaptcha("some-token")).toBe(true);
});

test("authorizes requests by captcha", async () => {
  const config = {
    repo: { authorization: ["captcha"] },
  } as unknown as ConfigWithContribution;
  const withCaptcha = (captcha: unknown) =>
    authorize({
      config,
      body: { authorization: "captcha", captcha } as Body,
      req: new NextRequest("http://localhost:3000/api/contribute", {
        method: "POST",
      }),
    });

  mockVerify(() => json({ success: true }));
  expect(await withCaptcha("some-token")).toEqual({ type: "captcha" });
  expect(calls).toHaveLength(1);

  // not a string: refused without asking hCaptcha
  mockVerify(() => json({ success: true }));
  for (const captcha of [undefined, "", 1, true, {}, ["some-token"]]) {
    await expect(withCaptcha(captcha)).rejects.toThrow("Unauthorized");
  }
  // no upload session cookie
  await expect(withCaptcha("upload-session")).rejects.toThrow("Unauthorized");
  expect(calls).toHaveLength(0);

  mockVerify(() => json({ success: false }));
  await expect(withCaptcha("some-token")).rejects.toThrow("Unauthorized");
  expect(calls).toHaveLength(1);
});
