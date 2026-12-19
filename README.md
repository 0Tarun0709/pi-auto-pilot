# pi-auto-pilot

A standalone Pi SDK runner for investigating and fixing a bug in a local checkout. It is independent of the Git hosting provider. The local runner does **not** push or open pull requests.

## Requirements

- Node.js 22.19 or newer and pnpm 11
- Pi credentials for the selected provider (see below)
- A disposable checkout of a trusted repository

```sh
pnpm install
pnpm build
pnpm start --repo /path/to/checkout --issue /path/to/issue.txt --check 'pnpm test' \
  --model openai-codex/gpt-6.2-sol
```

The issue file is plain text. `--check` is a shell command you choose for the target project. It runs after Pi finishes; a nonzero exit makes the runner fail. Run `pnpm start --help` for options. Review changes in the checkout with `git diff` and `git status`; new files also appear in the latter. Changes remain in place even on failure.

### Choose a provider

| `--model` example | Credentials |
| --- | --- |
| `openai-codex/gpt-6.2-sol` | Existing Pi Codex login (`/login openai-codex`), or a short-lived `OPENAI_CODEX_ACCESS_TOKEN`; no API key needed |
| `openai/gpt-5.4` (default) | `OPENAI_API_KEY` or OpenAI credentials saved in Pi |
| `anthropic/claude-sonnet-4-6` | `ANTHROPIC_API_KEY` or Anthropic credentials saved in Pi |

Use Pi's `/model` to find models available to your account. Bare model IDs still select `openai`. Don't copy your Pi auth file into the project or GitHub Actions.

## Security

**This runner is not a sandbox.** Pi can run arbitrary shell commands, access files and environment variables, and use the network with the permissions of the running user. Issue text, repository instructions, code, dependencies, and test commands can all be malicious; prompt instructions are not a security boundary. Run only in a disposable isolated environment with restricted credentials and network access. Code running locally can access your Pi login files and any API keys in the environment. Use a dedicated key with spending limits for automation. Do not expose Git write credentials to the runner. Pi sends relevant repository and issue content to the model provider.

Extension, skill, prompt template, and theme discovery is disabled. The proposer and reviewer use the bundled [Ponytail skill](skills/ponytail/SKILL.md), pinned from [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail/tree/5cc61361772831d090f2f4c37129580d3be692ff). Repository context files such as `AGENTS.md` may still be loaded; only use trusted repositories. The verification command is supplied by the operator, not the issue. Passing checks is not proof that a change is safe or correct.

## GitHub pilot

Use the manual **Propose a fix** workflow for an issue in a trusted Node.js repository. For private targets, host Auto Pilot in a private repository and configure a scoped `AUTOFIX_READ_TOKEN`. Pi proposes a patch, a fresh Pi session reviews it, and a separate container runs your verification command. The agent can install dependencies as needed; the exported patch keeps manifest and lockfile changes, not installed packages. Include a clean dependency install in your verification command. Review or check failures feed the next attempt, up to three attempts. By default it only uploads a patch that cleared both gates. Optional draft PR publishing uses a separate job and requires a protected GitHub environment. See [GitHub setup and publishing safeguards](docs/github-integration.md). Bitbucket can later use the same runner with a different integration.
