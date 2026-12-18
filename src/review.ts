type Finding = {
  severity: "blocker" | "should-fix" | "nit";
  path: string | null;
  line: number | null;
  problem: string;
  fix: string;
};

const shortText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;

const notes = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 8 && value.every((item) => shortText(item, 400));

function isFinding(value: unknown): value is Finding {
  if (!value || typeof value !== "object") return false;
  const { severity, path, line, problem, fix } = value as Partial<Finding>;
  return (severity === "blocker" || severity === "should-fix" || severity === "nit")
    && (path === null || shortText(path, 240))
    && (line === null || (path !== null && typeof line === "number" && Number.isSafeInteger(line) && line > 0))
    && shortText(problem, 600) && shortText(fix, 600);
}

const priority = { blocker: 0, "should-fix": 1, nit: 2 };

export function parseReview(response: string) {
  const invalid = "Reviewer did not return a valid review report";
  if (response.length > 24_000) throw new Error(invalid);
  let report: { findings?: unknown; inspected?: unknown; notChecked?: unknown } | null;
  try {
    report = JSON.parse(response);
  } catch {
    throw new Error(invalid);
  }
  if (!report || !Array.isArray(report.findings) || report.findings.length > 8 || !report.findings.every(isFinding)
      || !notes(report.inspected) || report.inspected.length === 0 || !notes(report.notChecked)) {
    throw new Error(invalid);
  }
  const findings = report.findings
    .map(({ severity, path, line, problem, fix }: Finding) => ({ severity, path, line, problem, fix }))
    .sort((a, b) => priority[a.severity] - priority[b.severity]);
  return { approved: !findings.some(({ severity }) => severity === "blocker"), findings,
    inspected: report.inspected, notChecked: report.notChecked };
}
