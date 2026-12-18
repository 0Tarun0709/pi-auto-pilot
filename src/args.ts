import { parseArgs } from "node:util";
import { resolve } from "node:path";

export const usage = `Usage: pi-autofix --repo PATH --issue FILE (--check COMMAND | --propose-only) [--model [PROVIDER/]MODEL]

Providers: openai (default), openai-codex, anthropic. Uses Pi's configured credentials.
Use --propose-only when verification runs separately.
Example: pnpm start --repo /tmp/my-repo --issue /tmp/issue.txt --check 'pnpm test'`;

export function parseOptions(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      repo: { type: "string" },
      issue: { type: "string" },
      check: { type: "string" },
      "propose-only": { type: "boolean" },
      model: { type: "string", default: "gpt-5.4" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help) return null;
  const proposeOnly = values["propose-only"] === true;
  if (positionals.length || !values.repo?.trim() || !values.issue?.trim() || !values.model?.trim()
      || (proposeOnly ? values.check !== undefined : !values.check?.trim())) {
    throw new Error(`Missing or invalid arguments.\n\n${usage}`);
  }
  const parts = values.model.trim().split("/");
  const [provider, model] = parts.length === 1 ? ["openai", parts[0]] : parts;
  if (parts.length > 2 || !model?.trim()) throw new Error("Use --model [PROVIDER/]MODEL");
  if (provider !== "openai" && provider !== "openai-codex" && provider !== "anthropic") {
    throw new Error("Unsupported provider. Use openai, openai-codex, or anthropic.");
  }
  return { repo: resolve(values.repo), issue: resolve(values.issue), check: values.check, provider, model };
}
