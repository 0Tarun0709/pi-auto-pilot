import { parseArgs } from "node:util";
import { resolve } from "node:path";

export const usage = `Usage: pi-autofix --repo PATH --issue FILE (--check COMMAND | --propose-only) [--model MODEL]

Runs Pi in a local checkout. Use --propose-only when verification runs separately.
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
  return { repo: resolve(values.repo), issue: resolve(values.issue), check: values.check, model: values.model };
}
