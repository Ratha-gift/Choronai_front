import test from "node:test";
import assert from "node:assert/strict";
import {
  agentIssues,
  isUsablePrinter,
  readAgentReport,
  samePrinter,
  type AgentPrinter,
  type AgentReport,
} from "../src/features/settings/print-agent-status";

const queue = (overrides: Partial<AgentPrinter> = {}): AgentPrinter => ({
  name: "XP-80C(copy2)",
  port: "USB003",
  offline: false,
  pendingDelete: false,
  isDefault: true,
  ...overrides,
});

const report = (overrides: Partial<AgentReport> = {}): AgentReport => ({
  configured: "XP-80C(copy2)",
  resolved: "XP-80C(copy2)",
  resolvedVia: "configured",
  defaultPrinter: "XP-80C(copy2)",
  printers: [queue()],
  ...overrides,
});

test("treats a queue Windows re-spaced as the same printer", () => {
  assert.equal(samePrinter("XP-80C (copy 2)", "XP-80C(copy2)"), true);
  assert.equal(samePrinter("XP-80C", "XP-80C (copy 1)"), false);
  assert.equal(samePrinter("", ""), false);
});

test("a healthy agent reports no issue", () => {
  assert.deepEqual(agentIssues(report()), []);
});

test("flags the renamed queue so the shop can save the new name", () => {
  assert.deepEqual(
    agentIssues(
      report({
        configured: "XP-80C (copy 2)",
        resolved: "XP-80C(copy2)",
        resolvedVia: "renamed",
      }),
    ),
    ["renamed"],
  );
});

test("flags a deleted queue that fell back to the default printer", () => {
  assert.deepEqual(
    agentIssues(
      report({
        configured: "XP-80C (copy 9)",
        resolved: "XP-80C(copy2)",
        resolvedVia: "default",
      }),
    ),
    ["gone"],
  );
});

test("flags an offline or pending-deletion queue as unusable", () => {
  const offline = report({
    configured: "XP-80C",
    resolved: "XP-80C",
    printers: [queue({ name: "XP-80C", offline: true, isDefault: false })],
  });
  assert.deepEqual(agentIssues(offline), ["unusable"]);
  assert.equal(isUsablePrinter(offline.printers[0]), false);
  assert.equal(isUsablePrinter(queue({ pendingDelete: true })), false);
});

test("reads the plain-name answer of an older agent", () => {
  const read = readAgentReport({
    configured: "XP-80C",
    printers: ["XP-80C", "iR2630"],
  });
  assert.equal(read.resolved, "XP-80C");
  assert.deepEqual(
    read.printers.map((printer) => printer.name),
    ["XP-80C", "iR2630"],
  );
  assert.deepEqual(agentIssues(read), []);
});
