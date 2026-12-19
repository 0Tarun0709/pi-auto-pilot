import { parseArgs } from "node:util";
import { resolve } from "node:path";

export const usage = `Usage: pi-autofix --repo PATH --issue FILE (--check COMMAND | --propose-only | --review PATCH) [--model [PROVIDER/]MODEL]

Providers: openai (default), openai-codex, anthropic. Uses Pi's configured credentials.
For Codex, OPENAI_CODEX_ACCESS_TOKEN can supply a short-lived OAuth access token.
Use --propose-only when verification runs separately. Pass --feedback FILE to provide prior findings.
Example: pnpm start --repo /tmp/my-repo --issue /tmp/issue.txt --check 'pnpm test'`;

export function parseOptions(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      repo: { type: "string" },
      issue: { type: "string" },
      check: { type: "string" },
      "propose-only": { type: "boolean" },
      review: { type: "string" },
      feedback: { type: "string" },
      model: { type: "string", default: "gpt-5.4" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help) return null;
  const proposeOnly = values["propose-only"] === true;
  const modes = Number(proposeOnly) + Number(values.check !== undefined) + Number(values.review !== undefined);
  if (positionals.length || !values.repo?.trim() || !values.issue?.trim() || !values.model?.trim()
      || modes !== 1 || values.check?.trim() === "" || values.review?.trim() === ""
      || (values.feedback !== undefined && (values.check !== undefined || !values.feedback.trim()))) {
    throw new Error(`Missing or invalid arguments.\n\n${usage}`);
  }
  const parts = values.model.trim().split("/");
  const [provider, model] = parts.length === 1 ? ["openai", parts[0]] : parts;
  if (parts.length > 2 || !model?.trim()) throw new Error("Use --model [PROVIDER/]MODEL");
  if (provider !== "openai" && provider !== "openai-codex" && provider !== "anthropic") {
    throw new Error("Unsupported provider. Use openai, openai-codex, or anthropic.");
  }
  return {
    repo: resolve(values.repo), issue: resolve(values.issue), check: values.check, provider, model,
    review: values.review && resolve(values.review), feedback: values.feedback && resolve(values.feedback),
  };
}
