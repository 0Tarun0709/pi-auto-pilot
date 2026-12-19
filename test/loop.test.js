import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseReview } from "../dist/review.js";

function loop(t, scenario, codex = false, saveLogs = false) {
  const work = mkdtempSync(join(tmpdir(), "pi-loop-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const base = join(work, "base");
  mkdirSync(base);
  mkdirSync(join(work, "artifact"));
  writeFileSync(join(work, "issue.txt"), "Fix value\n");
  writeFileSync(join(base, "value"), "original\n");
  const git = (...args) => execFileSync("git", ["-C", base, ...args]);
  git("init", "-q");
  git("add", "value");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-qm", "base");
  // Stand in for the three containers; keep real Git snapshots and patch application.
  writeFileSync(join(work, "docker"), `#!/usr/bin/env bash
set -euo pipefail
for arg do
  case "$arg" in
    type=bind,src=*,dst=/target*) mount=\${arg#type=bind,src=}; target=\${mount%%,dst=*} ;;
    type=bind,src=*,dst=/feedback.txt*) mount=\${arg#type=bind,src=}; feedback=\${mount%%,dst=*} ;;
    ANTHROPIC_API_KEY|OPENAI_API_KEY|OPENAI_CODEX_ACCESS_TOKEN) [[ -z \${key:-} ]] || exit 42; key=$arg ;;
  esac
done
case " $* " in
  *' --propose-only '*)
    [[ $key == "$EXPECTED_KEY" ]]
    echo 'AUTOFIX_TRACE Tool edit started' >&2
    echo 'AUTOFIX_TRACE Tool bash started token=not-for-logs' >&2
    echo '::warning::untrusted output' >&2
    echo 'private proposer text'
    if [[ $SCENARIO == policy-* ]]; then
      if [[ $SCENARIO != policy-revise || $target == *candidate-1 ]]; then
        mkdir -p "$target/web"
        echo fixed > "$target/web/value"
      else
        grep -q 'outside the publishing policy' "$feedback"
        grep -q 'Allowed changes:' "$feedback"
        rm "$target/web/value"
        mkdir -p "$target/src"
        echo fixed > "$target/src/value"
      fi
      exit 0
    fi
    if [[ $target == *candidate-1 ]]; then
      echo first > "$target/value"
    else
      if [[ $target == *candidate-2 ]]; then
        grep -q 'Please fix the value' "$feedback"
        grep -q 'wrong value' "$feedback"
        grep -qx first "$target/value"
      fi
      echo fixed > "$target/value"
    fi ;;
  *' --review '*)
    [[ $key == "$EXPECTED_KEY" ]]
    if [[ $SCENARIO == policy-* ]]; then
      echo '{"approved":true,"findings":[]}'
      exit 0
    fi
    if [[ $target == *snapshot-2 ]]; then
      grep -q 'Please fix the value' "$feedback"
      ! grep -q 'wrong value' "$feedback"
    fi
    if [[ $SCENARIO == invalid ]]; then echo invalid; exit 0; fi
    if [[ $target == *snapshot-1 || $SCENARIO == reject ]]; then
      approved=false
      [[ $SCENARIO != contradictory ]] || approved=true
      printf '{"approved":%s,"findings":[{"severity":"blocker","path":"value","line":1,"problem":"Wrong result","fix":"Please fix the value"}]}\n' "$approved"
    else
      echo '{"approved":true,"findings":[{"severity":"nit","path":"value","line":1,"problem":"Minor point","fix":"Optional cleanup"}]}'
    fi ;;
  *' bash -c '*)
    [[ -z \${key:-} ]]
    if [[ $SCENARIO == policy-* ]]; then
      grep -qx fixed "$target/web/value" 2>/dev/null || grep -qx fixed "$target/src/value"
      exit
    fi
    [[ $SCENARIO != check-fail ]] && grep -qx fixed "$target/value" || { echo 'wrong value'; exit 1; }
    echo verification-mutated > "$target/value"
    echo 'test suite passed with raw output' ;;
esac
`, { mode: 0o755 });
  const result = spawnSync("bash", ["scripts/propose-loop.sh", base, work], {
    encoding: "utf8", env: { ...process.env, PATH: `${work}:${process.env.PATH}`, SCENARIO: scenario,
      GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: join(work, "summary.md"), SAVE_TEST_LOGS: String(saveLogs),
      PUBLISH_REQUESTED: String(scenario.startsWith("policy-") && scenario !== "policy-artifact"),
      ALLOW_WEB: String(scenario === "policy-web"),
      MODEL: codex ? "openai-codex/gpt-6.2-sol" : "anthropic/claude-sonnet-4-6",
      EXPECTED_KEY: codex ? "OPENAI_CODEX_ACCESS_TOKEN" : "ANTHROPIC_API_KEY",
      ANTHROPIC_API_KEY: "fixture-key", OPENAI_CODEX_ACCESS_TOKEN: "fixture-token", VERIFY_COMMAND: "fixture check" },
  });
  return { result, patch: join(work, "artifact", "fix.patch"), report: join(work, "artifact", "result.txt"),
    summary: join(work, "summary.md"), testLogs: join(work, "test-logs") };
}

test("derives the gate from blockers and preserves review scope", () => {
  const nit = { severity: "nit", path: "src/example.ts", line: 12, problem: "Minor point", fix: "Optional cleanup" };
  const blocker = { ...nit, severity: "blocker", problem: "Breaks empty input", fix: "Handle empty input" };
  const scope = { inspected: ["Patch and callers"], notChecked: ["Tests not run"] };
  assert.deepEqual(parseReview(JSON.stringify({ findings: [nit], ...scope })), { approved: true, findings: [nit], ...scope });
  assert.deepEqual(parseReview(JSON.stringify({ approved: true, findings: [nit, blocker], ...scope })),
    { approved: false, findings: [blocker, nit], ...scope });
  for (const invalid of ["APPROVE", "{}", JSON.stringify({ ...scope, findings: [{ ...nit, line: 0 }] }),
    JSON.stringify({ ...scope, findings: [{ ...nit, severity: "urgent" }] }),
    JSON.stringify({ findings: [], inspected: [], notChecked: [] })]) {
    assert.throws(() => parseReview(invalid), /valid review report/);
  }
});

test("retries with review and check feedback, then exports only the passing patch", (t) => {
  const { result, patch, report } = loop(t, "pass");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Attempt 2\/3/);
  assert.doesNotMatch(result.stdout, /wrong value|Attempt 3/);
  const output = readFileSync(patch, "utf8");
  assert.match(output, /^\+fixed$/m);
  assert.doesNotMatch(output, /verification-mutated/);
  assert.match(readFileSync(report, "utf8"), /advisory findings: 1.*attempt 2/);
});

test("traces safe events and summarizes gates without exposing raw outputs", (t) => {
  const { result, summary, testLogs } = loop(t, "pass");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::group::Attempt 1\/3/);
  assert.match(result.stdout, /Pi: Tool edit started/);
  const notes = readFileSync(summary, "utf8");
  assert.match(notes, /1 blocker\(s\), 0 advisory/);
  assert.match(notes, /Verification failed \(exit 1/);
  assert.match(notes, /Verification passed \(exit 0/);
  assert.match(notes, /All required gates passed/);
  for (const output of [result.stdout, result.stderr, notes]) {
    assert.doesNotMatch(output, /wrong value|not-for-logs|::warning::|private proposer text|test suite passed with raw output/);
  }
  assert.equal(existsSync(testLogs), false);
});

test("keeps opted-in verification tails separate from the patch and live logs", (t) => {
  const { result, testLogs } = loop(t, "pass", false, true);
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(join(testLogs, "attempt-1.txt"), "utf8"), /wrong value/);
  assert.match(readFileSync(join(testLogs, "attempt-2.txt"), "utf8"), /test suite passed with raw output/);
  assert.doesNotMatch(result.stdout, /wrong value|test suite passed with raw output/);
});

test("forwards only the selected Codex token to the model containers, not verification", (t) => {
  const { result, patch } = loop(t, "pass", true);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(patch), true);
});

test("retries publishing policy rejections before review and verification", (t) => {
  const { result, patch, report } = loop(t, "policy-revise");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Publishing policy rejected[\s\S]*::group::Attempt 2\/3/);
  assert.equal(result.stdout.match(/Reviewing exported patch/g)?.length, 1);
  assert.match(readFileSync(patch, "utf8"), /b\/src\/value/);
  assert.doesNotMatch(readFileSync(patch, "utf8"), /b\/web\/value/);
  assert.match(readFileSync(report, "utf8"), /attempt 2/);
});

test("allows web patches for artifact-only runs or when publishing explicitly allows web", (t) => {
  for (const scenario of ["policy-artifact", "policy-web"]) {
    const { result, patch, report } = loop(t, scenario);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /Publishing policy rejected/);
    assert.match(readFileSync(patch, "utf8"), /b\/web\/value/);
    assert.match(readFileSync(report, "utf8"), /attempt 1/);
  }
});

test("stops at three policy rejections without exporting a patch", (t) => {
  const { result, patch } = loop(t, "policy-reject");
  assert.equal(result.status, 1);
  assert.equal(result.stdout.match(/Publishing policy rejected/g)?.length, 3);
  assert.doesNotMatch(result.stdout, /Reviewing exported patch|Running verification/);
  assert.equal(existsSync(patch), false);
});

test("stops at three attempts when review rejects patches even if checks pass", (t) => {
  const { result, patch } = loop(t, "reject");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Attempt 3\/3/);
  assert.match(result.stdout, /No patch cleared all required gates/);
  assert.equal(existsSync(patch), false);
});

test("does not export patches approved by review when verification keeps failing", (t) => {
  const { result, patch } = loop(t, "check-fail");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Attempt 3\/3/);
  assert.equal(existsSync(patch), false);
});

test("fails closed on malformed or contradictory reviews", (t) => {
  for (const scenario of ["invalid", "contradictory"]) {
    const { result, patch } = loop(t, scenario);
    assert.equal(result.status, 1);
    assert.equal(existsSync(patch), false);
  }
});
