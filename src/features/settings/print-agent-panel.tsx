"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Box } from "@/components/ui/box";
import { Fieldset } from "@/components/ui/fields";
import { useLanguage } from "@/i18n";
import { printElementViaAgent } from "@/lib/print-agent";
import { notify } from "@/lib/toast";
import {
  agentIssues,
  isUsablePrinter,
  readAgentReport,
  type AgentPrinter,
  type AgentReport,
} from "./print-agent-status";

const AGENT_URL = "http://127.0.0.1:9123";

type AgentAnswer<T> = { ok: boolean; data: T | null; error: string };

async function agentRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<AgentAnswer<T>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`${AGENT_URL}${path}`, {
      mode: "cors",
      cache: "no-store",
      signal: controller.signal,
      ...init,
    });
    const body = (await response.json().catch(() => null)) as
      (T & { error?: string }) | null;
    if (!response.ok)
      return {
        ok: false,
        data: null,
        error: String(body?.error ?? `Request failed (${response.status})`),
      };
    return { ok: true, data: body, error: "" };
  } catch {
    return { ok: false, data: null, error: "" };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * The thermal printer on this PC is reached through the local Print Agent, so
 * this page only ever describes the computer it is opened on — every till that
 * prints slips needs its own agent set up.
 */
export function PrintAgentSettingsPage() {
  const { l } = useLanguage();
  const [report, setReport] = useState<AgentReport | null>(null);
  const [version, setVersion] = useState("");
  const [unreachable, setUnreachable] = useState(false);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const testRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const printers = await agentRequest<unknown>("/printers");
    if (!printers.ok || !printers.data) {
      setUnreachable(true);
      setReport(null);
      return;
    }
    const health = await agentRequest<{ version?: string }>("/health");
    const read = readAgentReport(printers.data);
    setUnreachable(false);
    setVersion(health.ok ? String(health.data?.version ?? "") : "");
    setReport(read);
    setSelected(read.resolved || read.configured);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!selected || selected === report?.configured) {
      notify(l(["Pick a printer first.", "សូមជ្រើសរើសម៉ាស៊ីនជាមុន។"]));
      return;
    }
    setBusy(true);
    const saved = await agentRequest<{ printer: string }>("/printer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: selected }),
    });
    if (!saved.ok) {
      setBusy(false);
      notify(
        saved.error ||
          l(["The agent refused the printer.", "Agent បដិសេធម៉ាស៊ីននេះ។"]),
        "error",
      );
      return;
    }
    notify(
      l([
        `Saving ${saved.data?.printer ?? selected} on this PC…`,
        `កំពុងរក្សាទុក ${saved.data?.printer ?? selected} លើកុំព្យូទ័រនេះ…`,
      ]),
      "info",
    );
    await load();
    setBusy(false);
  }

  async function printTest() {
    const target = testRef.current;
    if (!target) return;
    setBusy(true);
    const ok = await printElementViaAgent(target);
    setBusy(false);
    notify(
      ok
        ? l([
            "Test slip sent to the printer.",
            "បានផ្ញើសន្លឹកតេស្តទៅម៉ាស៊ីនបោះពុម្ព។",
          ])
        : l([
            "Nothing printed — the agent is not running or the queue is offline.",
            "មិនបានបោះពុម្ពទេ — Agent មិនដំណើរការ ឬ queue នៅ offline។",
          ]),
      ok ? "success" : "error",
    );
  }

  const issues = report ? agentIssues(report) : [];
  const chosen = report?.printers.find((row) => row.name === selected);

  return (
    <Box
      icon="print"
      title={l(["Print Agent", "ម៉ាស៊ីនបោះពុម្ព (Agent)"])}
      intro={l([
        "Order slips print without a dialog through a small program on this PC (Choronai Print Agent, port 9123). This page reads that PC only — open it on the till that has the printer.",
        "សន្លឹកកម្មង់បោះពុម្ពដោយគ្មាន dialog តាមកម្មវិធីតូចមួយលើកុំព្យូទ័រនេះ (Choronai Print Agent, ច្រក 9123)។ ទំព័រនេះអានតែកុំព្យូទ័របច្ចុប្បន្ន — សូមបើកវាលើតុដែលមានម៉ាស៊ីនបោះពុម្ព។",
      ])}
    >
      {unreachable && (
        <p className="text-danger">
          {l([
            "Print Agent is not running on this computer. Start it from AppData\\Local\\Choronai\\PrintAgent (it also starts by itself at Windows login once its shortcut is in the Startup folder), then press Reload.",
            "Print Agent មិនបានដំណើរការលើកុំព្យូទ័រនេះទេ។ សូមដំណើរការវាពី AppData\\Local\\Choronai\\PrintAgent (វាដំណើរការឯងពេល Windows ចាប់ផ្តើម បើមាន shortcut នៅក្នុង Startup) រួចចុច ផ្ទុកឡើងវិញ។",
          ])}
        </p>
      )}
      {issues.includes("renamed") && (
        <p className="text-danger">
          {l([
            "Windows renamed the saved printer, so the agent follows the new name. Press Save to store it.",
            "Windows បានប្តូរឈ្មោះម៉ាស៊ីនដែលបានរក្សាទុក ដូច្នេះ agent តាមឈ្មោះថ្មី។ សូមចុច រក្សាទុក ដើម្បីទុកឈ្មោះថ្មី។",
          ])}
        </p>
      )}
      {issues.includes("gone") && (
        <p className="text-danger">
          {l([
            "The saved printer no longer exists on this PC, so the agent prints on the Windows default printer. Pick the right queue and press Save.",
            "ម៉ាស៊ីនដែលបានរក្សាទុកមិនមានលើកុំព្យូទ័រនេះទៀតទេ ដូច្នេះ agent បោះពុម្ពលើម៉ាស៊ីន default។ សូមជ្រើស queue ត្រូវ ហើយចុច រក្សាទុក។",
          ])}
        </p>
      )}
      {issues.includes("unusable") && (
        <p className="text-danger">
          {l([
            "This queue is offline or being deleted — printing will fail. Reconnect the printer or choose another queue.",
            "Queue នេះ offline ឬកំពុងត្រូវលុប — ការបោះពុម្ពនឹងបរាជ័យ។ សូមភ្ជាប់ម៉ាស៊ីនឡើងវិញ ឬជ្រើស queue ផ្សេង។",
          ])}
        </p>
      )}

      <Fieldset legend={l(["Agent status", "ស្ថានភាព Agent"])}>
        <table className="data-table compact">
          <tbody>
            <tr>
              <th>{l(["Running", "ដំណើរការ"])}</th>
              <td>
                {unreachable
                  ? l(["No", "ទេ"])
                  : `${l(["Yes", "បាទ/ចាស"])}${version ? ` · v${version}` : ""}`}
              </td>
            </tr>
            <tr>
              <th>{l(["Saved printer", "ម៉ាស៊ីនដែលបានរក្សាទុក"])}</th>
              <td>{report?.configured ?? "—"}</td>
            </tr>
            <tr>
              <th>{l(["Printer used now", "ម៉ាស៊ីនដែលប្រើឥឡូវ"])}</th>
              <td>
                {report?.resolved ?? "—"}
                {report?.resolvedVia === "default" &&
                  ` · ${l(["Windows default", "default របស់ Windows"])}`}
              </td>
            </tr>
          </tbody>
        </table>
      </Fieldset>

      {report && (
        <Fieldset legend={l(["Printers on this PC", "ម៉ាស៊ីនលើកុំព្យូទ័រនេះ"])}>
          <div className="table-responsive">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th />
                  <th>{l(["Name", "ឈ្មោះ"])}</th>
                  <th>{l(["Port", "ច្រក"])}</th>
                  <th>{l(["Status", "ស្ថានភាព"])}</th>
                </tr>
              </thead>
              <tbody>
                {report.printers.map((printer: AgentPrinter) => (
                  <tr key={printer.name}>
                    <td>
                      <input
                        type="radio"
                        name="print-agent-printer"
                        aria-label={printer.name}
                        checked={selected === printer.name}
                        onChange={() => setSelected(printer.name)}
                      />
                    </td>
                    <td>{printer.name}</td>
                    <td>{printer.port || "—"}</td>
                    <td>
                      {printer.name === report.resolved
                        ? l(["In use", "កំពុងប្រើ"])
                        : ""}
                      {printer.isDefault &&
                        ` ${l(["default", "default"])}`.trim()}
                      {!isUsablePrinter(printer) && (
                        <span className="text-danger">
                          {" "}
                          {printer.pendingDelete
                            ? l(["being deleted", "កំពុងលុប"])
                            : l(["offline", "offline"])}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-actions">
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy || !chosen}
              onClick={() => void save()}
            >
              {l(["Save printer", "រក្សាទុកម៉ាស៊ីន"])}
            </button>
            <button
              className="btn btn-default"
              type="button"
              disabled={busy || unreachable}
              onClick={() => void printTest()}
            >
              {l(["Print a test slip", "បោះពុម្ពសន្លឹកតេស្ត"])}
            </button>
            <button
              className="btn btn-default"
              type="button"
              disabled={busy}
              onClick={() => void load()}
            >
              {l(["Reload", "ផ្ទុកឡើងវិញ"])}
            </button>
          </div>
          <p className="help-note">
            {l([
              "Saving writes the printer name into print-agent.json on this PC, so a renamed queue stops breaking auto-print.",
              "ការរក្សាទុកនឹងសរសេរឈ្មោះម៉ាស៊ីនចូល print-agent.json លើកុំព្យូទ័រនេះ ដូច្នេះការប្តូរឈ្មោះ queue នឹងមិនធ្វើឱ្យ auto-print ដួលទៀតទេ។",
            ])}
          </p>
        </Fieldset>
      )}

      {/* Rasterized as-is by the agent, so the preview is what comes out. */}
      <div
        ref={testRef}
        style={{
          width: "72mm",
          boxSizing: "border-box",
          padding: "4mm",
          background: "#fff",
          color: "#000",
          fontFamily: '"Noto Sans Khmer", Inter, sans-serif',
          fontSize: "13px",
          border: "1px dashed #999",
        }}
      >
        <div style={{ textAlign: "center", fontWeight: 700 }}>
          {l(["CHORONAI — PRINT TEST", "CHORONAI — តេស្តបោះពុម្ព"])}
        </div>
        <div style={{ textAlign: "center" }}>{new Date().toLocaleString()}</div>
        <div style={{ textAlign: "center" }}>
          {l([
            "Khmer កខគឃច ៛1,000 · ABC abc 123",
            "Khmer កខគឃច ៛1,000 · ABC abc 123",
          ])}
        </div>
      </div>
    </Box>
  );
}
