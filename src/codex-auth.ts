import type { CreateModelRuntimeOptions } from "@earendil-works/pi-coding-agent";

const providerId = "openai-codex";

export function codexAuth(access: string): CreateModelRuntimeOptions {
  const parts = access.split(".");
  let exp: unknown;
  try {
    if (parts.length === 3) {
      exp = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))?.exp;
    }
  } catch {
    // Don't include the token or parser output in the error.
  }
  if (typeof exp !== "number" || !Number.isFinite(exp)) {
    throw new Error("OPENAI_CODEX_ACCESS_TOKEN must be a Codex OAuth access token with an expiry");
  }
  const expires = exp * 1000;
  const expired = () => new Error("OPENAI_CODEX_ACCESS_TOKEN is expired or will expire within five minutes; supply a fresh token");
  // Pi requests at least five minutes of validity. CI has no refresh credential.
  if (expires <= Date.now() + 300_000) throw expired();
  const credential = { type: "oauth" as const, access, expires, refresh: "" };
  return {
    credentials: {
      read: async (id) => id === providerId ? credential : undefined,
      list: async () => [{ providerId, type: credential.type }],
      modify: async () => { throw expired(); },
      delete: async () => { throw new Error("The Codex CI credential store is read-only"); },
    },
  };
}
