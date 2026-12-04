import { createHash, timingSafeEqual } from "crypto";

import { auth } from "@/lib/env.server";

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

/** the user an `x-api-key` header belongs to, if it is a configured key */
export function apiKeyUser(apiKey: string | null): string | undefined {
  const { keys } = auth.api;
  if (!apiKey || !keys) return;
  // compare digests in constant time, and against every configured key
  const given = digest(apiKey);
  let user: string | undefined;
  keys.forEach((name, key) => {
    if (timingSafeEqual(given, digest(key))) user = name;
  });
  return user;
}
