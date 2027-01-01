/**
 * Pure reading of the local Print Agent's answer, kept out of the component so
 * it can be tested without a browser.
 */

export type AgentPrinter = {
  name: string;
  port: string;
  offline: boolean;
  pendingDelete: boolean;
  isDefault: boolean;
};

export type AgentReport = {
  configured: string;
  resolved: string;
  resolvedVia: string;
  defaultPrinter: string;
  printers: AgentPrinter[];
};

export type AgentIssue = "renamed" | "gone" | "unusable";

/** "XP-80C (copy 2)" and "XP-80C(copy2)" are the same queue renamed. */
export function normalizePrinterName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function samePrinter(a: string, b: string): boolean {
  const left = normalizePrinterName(a);
  return left !== "" && left === normalizePrinterName(b);
}

export function isUsablePrinter(printer: AgentPrinter): boolean {
  return !printer.offline && !printer.pendingDelete;
}

/**
 * Agent 1.0.0 answers /printers with plain names and no resolution fields, so
 * an older agent on a branch PC still renders a usable list.
 */
export function readAgentReport(payload: unknown): AgentReport {
  const data = (payload ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(data.printers) ? data.printers : [];
  const printers = rows
    .map((row) => {
      const item = (row ?? {}) as Record<string, unknown>;
      return typeof row === "string"
        ? {
            name: row,
            port: "",
            offline: false,
            pendingDelete: false,
            isDefault: false,
          }
        : {
            name: String(item.name ?? ""),
            port: String(item.port ?? ""),
            offline: !!item.offline,
            pendingDelete: !!item.pendingDelete,
            isDefault: !!item.isDefault,
          };
    })
    .filter((printer) => printer.name !== "");
  const configured = String(data.configured ?? "");
  return {
    configured,
    resolved: String(data.resolved ?? configured),
    resolvedVia: String(data.resolvedVia ?? "unknown"),
    defaultPrinter: String(data.defaultPrinter ?? ""),
    printers,
  };
}

export function agentIssues(report: AgentReport): AgentIssue[] {
  const issues: AgentIssue[] = [];
  if (report.resolvedVia === "renamed") issues.push("renamed");
  if (report.resolvedVia === "default" || report.resolvedVia === "missing")
    issues.push("gone");
  const chosen = report.printers.find((printer) =>
    samePrinter(printer.name, report.resolved),
  );
  if (chosen && !isUsablePrinter(chosen)) issues.push("unusable");
  return issues;
}
