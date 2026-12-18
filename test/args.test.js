import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOptions } from "../dist/args.js";

test("requires all inputs and rejects unknown flags", () => {
  assert.throws(() => parseOptions([]), /Missing or invalid/);
  assert.throws(() => parseOptions(["--unknown"]));
  assert.throws(() => parseOptions(["--repo", ".", "--issue", "bug.txt", "--check", " "]), /Missing or invalid/);
});

test("accepts proposal-only mode without a verification command", () => {
  const args = ["--repo", ".", "--issue", "bug.txt", "--propose-only"];
  assert.equal(parseOptions(args).check, undefined);
  assert.throws(() => parseOptions([...args, "--check", "pnpm test"]), /Missing or invalid/);
});

test("parses options and help", () => {
  const result = parseOptions(["--repo", ".", "--issue", "bug.txt", "--check", "pnpm test", "--model", "gpt-5.4"]);
  assert.equal(result.check, "pnpm test");
  assert.equal(result.provider, "openai");
  assert.equal(result.model, "gpt-5.4");
  assert.ok(result.repo.startsWith("/"));
  assert.equal(parseOptions(["--help"]), null);
});

test("accepts qualified model IDs for OpenAI, Codex, and Claude", () => {
  const args = ["--repo", ".", "--issue", "bug.txt", "--propose-only"];
  for (const [provider, model] of [["openai", "gpt-5.4"], ["openai-codex", "gpt-6.2-sol"], ["anthropic", "claude-sonnet-4-6"]]) {
    const result = parseOptions([...args, "--model", `${provider}/${model}`]);
    assert.equal(result.provider, provider);
    assert.equal(result.model, model);
  }
  assert.throws(() => parseOptions([...args, "--model", "invalid/model"]), /Unsupported provider/);
  assert.throws(() => parseOptions([...args, "--model", "openai/"]), /Use --model/);
  assert.throws(() => parseOptions([...args, "--model", "openai/gpt/extra"]), /Use --model/);
});
