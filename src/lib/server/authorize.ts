import { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { GithubProfile } from "next-auth/providers/github";

import { Authorized, Body, ConfigWithContribution } from "@/types";
import { auth } from "@/lib/env.server";
import log from "@/lib/log";
import { CAPTCHA_FROM_SESSION } from "@/lib/media/media";
import { apiKeyUser } from "./apiKey";
import { readSession } from "./uploadSession";

type AuthFunction = ({
  req,
  body,
}: {
  req: NextRequest;
  body: Body;
}) => Promise<Authorized | undefined>;

const authMethods: Record<string, AuthFunction> = {
  github: async function ({ req }) {
    // TODO, get a new oauth token with octokit
    const token = (await getToken({ req })) as GithubProfile;
    if (token) {
      log.info("authorized github user", { login: token.login });
      return {
        type: "github",
        token,
      };
    }
  },
  captcha: async function ({ req, body }) {
    // a captcha solved for uploading files covers the submission too
    if (body.captcha === CAPTCHA_FROM_SESSION) {
      if (readSession(req)?.auth === "captcha") {
        log.info("authorized captcha via upload session");
        return { type: "captcha" };
      }
      log.warn("captcha session expired");
      return;
    }
    if (body.captcha) {
      const url = `https://hcaptcha.com/siteverify?secret=${auth.captcha.secret}&response=${body.captcha}`;
      const response = await fetch(url, {
        method: "POST",
      });
      const data = await response.json();
      if (data.success) {
        log.info("authorized captcha");
        return {
          type: "captcha",
        };
      } else {
        log.warn("captcha failed");
      }
    }
  },
  api: async function ({ req }) {
    const apiKey = req.headers.get("x-api-key");
    const user = apiKeyUser(apiKey);
    if (user) {
      log.info("authorized API key", { user });
      return {
        type: "api",
        user,
      };
    } else {
      log.warn("api key not found", { key: apiKey?.slice(0, 3) });
    }
  },
  anon: async function () {
    log.info("authorized anon");
    return { type: "anon" };
  },
};

type AuthProps = {
  req: NextRequest;
  body: Body;
  config: ConfigWithContribution;
};

export default async function authorize({
  config,
  req,
  body,
}: AuthProps): Promise<Authorized> {
  if (!config.repo.authorization.includes(body.authorization)) {
    throw new Error("Invalid authorization");
  }
  const authorized = await authMethods[body.authorization]({ req, body });
  if (!authorized) {
    throw new Error("Unauthorized");
  }
  return authorized;
}
