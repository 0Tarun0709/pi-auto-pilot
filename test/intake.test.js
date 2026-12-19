import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function intake(t, { target = "public", runner = "public", token = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pi-intake-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "output");
  const calls = join(dir, "calls");
  writeFileSync(join(dir, "curl"), `#!/usr/bin/env bash
set -euo pipefail
url=\${!#}
printf '%s\n' "$url" >> "$RUNNER_TEMP/calls"
IFS= read -r header
if [[ $TARGET_VISIBILITY == private ]]; then
  [[ $header == 'Authorization: Bearer fixture-token' ]] || exit 22
else
  [[ -z $header ]]
fi
case "$url" in
  https://api.github.com/repos/example/target)
    printf '{"visibility":"%s","archived":false,"default_branch":"main"}\n' "$TARGET_VISIBILITY" ;;
  https://api.github.com/repos/example/target/issues/7)
    printf '{"state":"open","number":7,"title":"Fix value","body":"Details"}\n' ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  const result = spawnSync("bash", ["scripts/read-issue.sh"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, AUTOFIX_READ_TOKEN: token,
      RUNNER_REPO_VISIBILITY: runner, TARGET_VISIBILITY: target, TARGET_REPO: "example/target",
      ISSUE: "7", GITHUB_OUTPUT: output, RUNNER_TEMP: dir },
  });
  return { result, output, calls, issue: join(dir, "issue.txt") };
}

test("reads public issues anonymously and private issues with a scoped token", (t) => {
  for (const target of ["public", "private"]) {
    const { result, output, issue } = intake(t, { target, runner: target, token: target === "private" ? "fixture-token" : "" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, "utf8"), `branch=main\nvisibility=${target}\n`);
    assert.equal(readFileSync(issue, "utf8"), "Issue #7: Fix value\n\nDetails\n");
  }
});

test("never sends a read token from a public runner repository", (t) => {
  const { result, calls } = intake(t, { target: "private", token: "fixture-token" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires a private Auto Pilot repository/);
  assert.equal(existsSync(calls), false);
});

test("fails without writing an issue when credentials cannot read the private target", (t) => {
  const { result, issue } = intake(t, { target: "private", runner: "private" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cannot read target/);
  assert.equal(existsSync(issue), false);
});
