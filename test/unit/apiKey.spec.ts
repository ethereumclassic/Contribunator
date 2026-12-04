import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";

import type { Body, ConfigWithContribution } from "@/types";
import { auth } from "@/lib/env.server";
import { apiKeyUser } from "@/lib/server/apiKey";
import authorize from "@/lib/server/authorize";

// API_KEYS in .env.test: key1:abc123|key2:def456|key3:ghi789

// names every object has, none of them is a configured key
const INHERITED = [
  "constructor",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
];

test("finds the user of a configured API key", () => {
  expect(apiKeyUser("abc123")).toBe("key1");
  expect(apiKeyUser("def456")).toBe("key2");
  expect(apiKeyUser("ghi789")).toBe("key3");
});

test("rejects unknown API keys", () => {
  for (const key of [null, "", "nope", "abc12", "abc1234", "ABC123", "key1"]) {
    expect(apiKeyUser(key)).toBeUndefined();
  }
  for (const key of INHERITED) {
    expect(apiKeyUser(key)).toBeUndefined();
  }
});

test("rejects API keys when none are configured", () => {
  const { keys } = auth.api;
  auth.api.keys = null;
  try {
    expect(apiKeyUser("abc123")).toBeUndefined();
    expect(apiKeyUser("constructor")).toBeUndefined();
  } finally {
    auth.api.keys = keys;
  }
});

test("authorizes requests by API key", async () => {
  const config = {
    repo: { authorization: ["api"] },
  } as unknown as ConfigWithContribution;
  const body = { authorization: "api" } as Body;
  const withKey = (key?: string) =>
    authorize({
      config,
      body,
      req: new NextRequest("http://localhost:3000/api/contribute", {
        method: "POST",
        headers: key === undefined ? {} : { "x-api-key": key },
      }),
    });
  expect(await withKey("def456")).toEqual({ type: "api", user: "key2" });
  await expect(withKey()).rejects.toThrow("Unauthorized");
  for (const key of ["nope", ...INHERITED]) {
    await expect(withKey(key)).rejects.toThrow("Unauthorized");
  }
});
