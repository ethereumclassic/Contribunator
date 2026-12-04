import { auth } from "@/lib/env.server";
import log from "@/lib/log";

const VERIFY_URL = "https://hcaptcha.com/siteverify";

/** asks hCaptcha whether a response token from the widget is valid */
export default async function verifyCaptcha(token: unknown): Promise<boolean> {
  const { key, secret } = auth.captcha;
  if (typeof token !== "string" || !token || !secret) return false;
  // sent as a form, so the values are encoded
  const params = new URLSearchParams({ secret, response: token });
  // the token has to be one from our own widget
  if (key) params.set("sitekey", key);
  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });
    if (!response.ok) {
      log.warn("captcha verification unavailable", { status: response.status });
      return false;
    }
    const data = await response.json();
    if (data?.success !== true) return false;
    if (key && data.sitekey !== undefined && data.sitekey !== key) return false;
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : `${err}`;
    log.warn("captcha verification failed", { message });
    return false;
  }
}
