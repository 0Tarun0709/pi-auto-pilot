import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseReview } from "../dist/review.js";

function loop(t, scenario, codex = false) {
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
    [[ $SCENARIO != check-fail ]] && grep -qx fixed "$target/value" || { echo 'wrong value'; exit 1; }
    echo verification-mutated > "$target/value" ;;
esac
`, { mode: 0o755 });
  const result = spawnSync("bash", ["scripts/propose-loop.sh", base, work], {
    encoding: "utf8", env: { ...process.env, PATH: `${work}:${process.env.PATH}`, SCENARIO: scenario,
      MODEL: codex ? "openai-codex/gpt-6.2-sol" : "anthropic/claude-sonnet-4-6",
      EXPECTED_KEY: codex ? "OPENAI_CODEX_ACCESS_TOKEN" : "ANTHROPIC_API_KEY",
      ANTHROPIC_API_KEY: "fixture-key", OPENAI_CODEX_ACCESS_TOKEN: "fixture-token", VERIFY_COMMAND: "fixture check" },
  });
  return { result, patch: join(work, "artifact", "fix.patch"), report: join(work, "artifact", "result.txt") };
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

test("forwards only the selected Codex token to the model containers, not verification", (t) => {
  const { result, patch } = loop(t, "pass", true);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(patch), true);
});

test("stops at three attempts when review rejects patches even if checks pass", (t) => {
  const { result, patch } = loop(t, "reject");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Attempt 3\/3/);
  assert.match(result.stderr, /No patch cleared both gates/);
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
