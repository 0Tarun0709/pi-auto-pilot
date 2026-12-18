# pi-auto-pilot

A standalone Pi SDK runner for investigating and fixing a bug in a local checkout. It is independent of the Git hosting provider. The local runner does **not** push or open pull requests.

## Requirements

- Node.js 22.19 or newer and pnpm 11
- An OpenAI API key
- A disposable checkout of a trusted repository

```sh
pnpm install
pnpm build
export OPENAI_API_KEY='your-key'
pnpm start --repo /path/to/checkout --issue /path/to/issue.txt --check 'pnpm test'
```

The issue file is plain text. `--check` is a shell command you choose for the target project. It runs after Pi finishes; a nonzero exit makes the runner fail. Use `--model MODEL` to select another OpenAI model (default `gpt-5.4`). Run `pnpm start --help` for options. Review changes in the checkout with `git diff` and `git status`; new files also appear in the latter. Changes remain in place even on failure.

## Security

**This runner is not a sandbox.** Pi can run arbitrary shell commands, access files and environment variables, and use the network with the permissions of the running user. Issue text, repository instructions, code, dependencies, and test commands can all be malicious; prompt instructions are not a security boundary. Run only in a disposable isolated environment with restricted credentials and network access. The OpenAI API key is accessible to code in the environment; use a limited key and spending limits. Do not expose Git write credentials to the runner. Pi sends relevant repository and issue content to the model provider.

Extensions, skills, prompt templates and themes are disabled by default. Repository context files such as `AGENTS.md` may still be loaded; only use trusted repositories. The verification command is supplied by the operator, not the issue. Passing checks is not proof that a change is safe or correct.

## GitHub pilot

Use the manual **Propose a fix** workflow to generate and verify a patch for an issue in a trusted public Node.js repository. By default it only uploads a patch. Optional draft PR publishing uses a separate job and requires a protected GitHub environment. See [GitHub setup and publishing safeguards](docs/github-integration.md). Bitbucket can later use the same runner with a different integration.
