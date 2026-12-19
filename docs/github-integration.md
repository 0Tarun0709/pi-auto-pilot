# GitHub integration reference

Use [shaftoe/pi-coding-agent-action](https://github.com/shaftoe/pi-coding-agent-action) as the reference for GitHub event handling and Pi integration. In particular, consult its [example workflow](https://github.com/shaftoe/pi-coding-agent-action/blob/develop/.github/workflows/pi.yml), [action inputs](https://github.com/shaftoe/pi-coding-agent-action/blob/develop/action.yml), and [security guidance](https://github.com/shaftoe/pi-coding-agent-action#securing-your-workflows). The links track its development branch and may change.

Our runner remains independent of the hosting provider. We do **not** invoke the reference action directly: its example runs Pi with GitHub write permissions, while our intended design separates agent execution from publishing. Disabling its built-in GitHub tools would not stop shell commands from accessing credentials.

## Run the GitHub pilot

Push this project to a GitHub repository with Actions enabled and restrict write access to trusted maintainers. In its **Settings → Secrets and variables → Actions**, set:

| Kind | Name | Example |
| --- | --- | --- |
| Variable | `AUTOFIX_TARGET_REPO` | `owner/public-node-repo` |
| Variable | `AUTOFIX_VERIFY_COMMAND` | `pnpm install --frozen-lockfile && pnpm test` |
| Secret | `OPENAI_API_KEY` | Set for OpenAI runs |
| Secret | `ANTHROPIC_API_KEY` | Set for Claude runs |
| Optional variable | `AUTOFIX_MODEL` | `openai/gpt-5.4` (default) or `anthropic/claude-sonnet-4-6` |

If `AUTOFIX_MODEL` is unset, the workflow still honors the legacy `AUTOFIX_OPENAI_MODEL` variable. GitHub Actions uses API keys only; keep Pi OAuth credentials local.

Go to **Actions → Propose a fix → Run workflow**, select the default branch, and enter an open issue number in the target. GitHub requires write access to dispatch the workflow; this project’s maintainers control the target and verification command. The workflow supports trusted public Node.js targets only. It has no GitHub write permission and neither container receives a GitHub token. Only the proposal and review containers receive the selected provider's API key. This uses a separate review conversation, inspired by Face Dancer (Mel), not a separate service or a delegated task inside the proposer session. Every attempt starts from a clean snapshot plus the previous patch, if any, not the agent's leftover files. A fresh, read-only Pi session reviews the exact exported patch using the bundled [code-review skill](../skills/code-review/SKILL.md). The skill is reviewer guidance, not workflow code. The reviewer returns findings to the next proposal attempt; it has no shell tool, cannot post comments, and does not approve PRs on GitHub. The configured verification command runs on that same patched snapshot in a separate container without API or GitHub credentials.

The proposer can install dependencies and run focused checks inside its disposable candidate. The patch contains changes to manifests and lockfiles, not installed `node_modules` trees (including workspace installs). Targets that track `node_modules` are unsupported. Set the verification command to do a clean, lockfile-based install before running checks so it exercises the same dependency changes on the exact patch. The proposer and reviewer both get the bundled [Ponytail skill](../skills/ponytail/SKILL.md) as trusted guidance to keep fixes complete and avoid unnecessary dependencies.

Review reports separate blockers from advisory findings and record what the reviewer inspected and did not check. Code validates the report and computes the review gate from the presence of blockers. Blockers and up to 4 KiB of verification failure output go back to the proposer. The next reviewer sees the previous blockers, checks whether they were resolved, and reviews the full current patch for new regressions.

A patch is uploaded only if **both gates pass on the same attempt**, with a limit of three attempts. Invalid review reports and runner failures stop the job. Logs show gate outcomes, not model or test output. Keep the verification command controlled by maintainers; review the diff yourself, since a patch can change the repository's tests or scripts and an internal review pass is not a guarantee.

Download `issue-<number>-patch` from a successful run. `result.txt` records which attempt cleared both gates and the advisory finding count. Raw model and test output stays in the job, not in the artifact or PR. Inspect `fix.patch` as untrusted content and check out the commit in `base-commit.txt` before trying `git apply --check fix.patch`. Tracked symlinks and submodules, and candidate files larger than 1 MiB outside `node_modules`, are outside the pilot’s scope.

## Optional: open a draft pull request

1. In the runner repo, create the `autofix-publish` GitHub environment. Configure required reviewers, prevent self-review, and restrict deployments to the default branch. **Leave publishing off if your GitHub plan doesn't support these protections.** Naming an environment in YAML does not enforce approval by itself.
2. Add `AUTOFIX_PUBLISH_TOKEN` to that environment, not the repo-wide secrets. For the pilot, use a fine-grained PAT restricted to the target repository with **Contents: read/write** and **Pull requests: read/write**. Check that the target's branch rules allow creation of `pi-autofix/*` branches.
3. Check the target's CI **before** publishing. Pushing a branch or opening a same-repo draft PR can trigger workflows using a PAT. Make sure workflows that execute proposal code get no secrets or write permissions. If you can't guarantee that, leave publishing off and review the artifact instead.
4. Select `publish` when dispatching. Review the patch artifact before approving the environment. The publisher uses a separate runner, checks the exact base, and accepts only non-executable files under `src/`, `test/`, or `tests/`, plus root `package.json` and supported root lockfiles. Changes to manifests elsewhere may need manual publishing. Pay particular attention to new dependencies and lifecycle scripts when reviewing the artifact. It does not check out or run proposed code. If the target branch advanced, start a new run. If the push succeeds but PR creation fails, the run's `pi-autofix/issue-*` branch may remain; clean it up manually.

Containers are not a complete sandbox. Network egress is not restricted in this pilot, and issue or repository content may contain prompt injection. Commands run by the agent can access the selected provider's API key; use a dedicated, restricted key and monitor spend. Do not use the workflow on a self-hosted runner or for untrusted targets. For further design guidance see [GitHub Agentic Workflows security architecture](https://github.github.com/gh-aw/introduction/architecture/).
