import { Body, Data, Meta } from "@/types";

export function destructureMeta(body: Body): { meta: Meta; data: Data } {
  const {
    authorization,
    captcha,
    repo,
    contribution,
    ...data
  } = body;

  return {
    meta: {
      authorization,
      captcha,
      repo,
      contribution,
    },
    data,
  };
}
