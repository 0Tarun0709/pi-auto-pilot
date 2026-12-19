import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { codexAuth } from "../dist/codex-auth.js";

const fixtureToken = (exp) => `fixture.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.fixture`;

test("Pi SDK accepts a fresh Codex access token without a refresh token or local login", async () => {
  const token = fixtureToken(Date.now() / 1000 + 3600);
  const runtime = await ModelRuntime.create({ ...codexAuth(token), modelsPath: null });
  const model = runtime.getModel("openai-codex", "gpt-6.2-sol");
  assert.ok(model);
  assert.equal(runtime.hasConfiguredAuth("openai-codex"), true);
  assert.equal((await runtime.getAuth(model))?.auth.apiKey, token);
  assert.equal(await codexAuth(token).credentials.read("openai"), undefined);
});

test("rejects malformed and soon-expiring tokens without echoing the secret", () => {
  assert.throws(() => codexAuth("not-a-token"), /must be a Codex OAuth access token/);
  const expiring = fixtureToken(Date.now() / 1000 + 60);
  assert.throws(() => codexAuth(expiring), (error) => /supply a fresh token/.test(error.message) && !error.message.includes(expiring));
});
