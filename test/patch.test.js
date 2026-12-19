import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-autofix-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = join(root, "base");
  const candidate = join(root, "candidate");
  const patch = join(root, "fix.patch");
  mkdirSync(base);
  mkdirSync(candidate);
  const git = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
  git("init", "-q");
  mkdirSync(join(base, "src"));
  writeFileSync(join(base, "src", "example.txt"), "old\n");
  git("add", "src/example.txt");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-qm", "base");
  git("checkout-index", "--all", `--prefix=${candidate}/`);
  return {
    base, candidate, patch, git,
    run: () => spawnSync("bash", ["scripts/make-patch.sh", base, candidate, patch], { encoding: "utf8" }),
    validate: (allowWeb = false) => spawnSync("bash", [join(process.cwd(), "scripts/validate-patch.sh"), patch], {
      cwd: base, encoding: "utf8", env: { ...process.env, ALLOW_WEB: String(allowWeb) },
    }),
  };
}

test("exports new and modified files without staging anything in the base checkout", (t) => {
  const { base, candidate, patch, git, run } = fixture(t);
  writeFileSync(join(candidate, "src", "example.txt"), "fixed\n");
  writeFileSync(join(candidate, "new.txt"), "regression test\n");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git("status", "--porcelain"), "");
  git("apply", patch);
  assert.equal(readFileSync(join(base, "src", "example.txt"), "utf8"), "fixed\n");
  assert.equal(readFileSync(join(base, "new.txt"), "utf8"), "regression test\n");
});

test("exports and validates dependency metadata, not installed files", (t) => {
  const { candidate, patch, run, validate } = fixture(t);
  for (const parent of [candidate, join(candidate, "src")]) {
    const installed = join(parent, "node_modules");
    mkdirSync(join(installed, ".git"), { recursive: true });
    symlinkSync("missing", join(installed, "link"));
    writeFileSync(join(installed, "large.js"), Buffer.alloc(1048577));
  }
  writeFileSync(join(candidate, "package.json"), '{"dependencies":{"semver":"7.7.4"}}\n');
  writeFileSync(join(candidate, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const output = readFileSync(patch, "utf8");
  assert.match(output, /package\.json/);
  assert.match(output, /pnpm-lock\.yaml/);
  assert.doesNotMatch(output, /node_modules/);
  const staged = validate();
  assert.equal(staged.status, 0, staged.stderr);
});

test("rejects tracked node_modules rather than silently ignoring changes", (t) => {
  const { base, candidate, git, run } = fixture(t);
  mkdirSync(join(base, "node_modules"));
  writeFileSync(join(base, "node_modules", "tracked.txt"), "vendored\n");
  git("add", "node_modules");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-qm", "vendor dependency");
  writeFileSync(join(candidate, "src", "example.txt"), "fixed\n");
  assert.match(run().stderr, /track node_modules/);
});

test("rejects empty proposals, symlinks and nested Git metadata", (t) => {
  const { candidate, run } = fixture(t);
  let result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No patch/);
  const link = join(candidate, "link");
  symlinkSync("src/example.txt", link);
  result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /symlink/);
  rmSync(link);
  mkdirSync(join(candidate, ".git"));
  assert.equal(run().status, 1);
});

test("publisher validates and stages source changes without touching the checkout", (t) => {
  const { base, candidate, git, run, validate } = fixture(t);
  writeFileSync(join(candidate, "src", "example.txt"), "fixed\n");
  assert.equal(run().status, 0);
  const result = validate();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git("show", `${result.stdout.trim()}:src/example.txt`), "fixed\n");
  assert.equal(readFileSync(join(base, "src", "example.txt"), "utf8"), "old\n");
});

test("publisher rejects workflow changes, executable files and installed packages", (t) => {
  const { base, candidate, patch, git, run, validate } = fixture(t);
  mkdirSync(join(base, "src", "node_modules"));
  writeFileSync(join(base, "src", "node_modules", "extra.js"), "installed code\n");
  git("add", "src/node_modules/extra.js");
  writeFileSync(patch, git("diff", "--cached", "HEAD"));
  git("reset", "--quiet", "HEAD");
  assert.match(validate().stderr, /installed dependencies/);
  git("reset", "--quiet", "HEAD");
  mkdirSync(join(candidate, ".github", "workflows"), { recursive: true });
  writeFileSync(join(candidate, ".github", "workflows", "bad.yml"), "name: example\n");
  assert.equal(run().status, 0);
  assert.match(validate(true).stderr, /outside the publishing policy/);
  git("reset", "--quiet", "HEAD");
  rmSync(join(candidate, ".github"), { recursive: true });
  writeFileSync(join(candidate, "src", "script.sh"), "exit 0\n", { mode: 0o755 });
  assert.equal(run().status, 0);
  assert.match(validate().stderr, /unsupported file mode/);
});
