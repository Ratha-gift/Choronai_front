"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Box } from "@/components/ui/box";
import { Field, Fieldset, FormGrid } from "@/components/ui/fields";
import { useLanguage } from "@/i18n";
import { notify } from "@/lib/toast";
import { usesLaravel } from "@/lib/sync";
import { FieldControl } from "@/features/resources/resource-form";
import { useProducts } from "@/features/products/store";
import { SCALE_SECTIONS } from "./definitions";
import { saveSettings, useSettings } from "./store";

type ScaleDevice = {
  id: string;
  name: string;
  branch: string;
  protocol: "tcp" | "rs232" | "jhma";
  host: string;
  port: number | null;
  comPort: string;
  baud: number;
  enabled: boolean;
  paired: boolean;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  lastSeenAt: string | null;
  lastError: string | null;
};

type Draft = {
  id?: string;
  name: string;
  branch: string;
  protocol: "tcp" | "rs232" | "jhma";
  host: string;
  port: string;
  comPort: string;
  baud: string;
  enabled: boolean;
};

const blankDraft = (): Draft => ({
  name: "",
  branch: "",
  protocol: "tcp",
  host: "",
  port: "9100",
  comPort: "COM1",
  baud: "9600",
  enabled: true,
});

const draftOf = (device: ScaleDevice): Draft => ({
  id: device.id,
  name: device.name,
  branch: device.branch,
  protocol: device.protocol,
  host: device.host,
  port: device.port === null ? "" : String(device.port),
  comPort: device.comPort,
  baud: String(device.baud),
  enabled: device.enabled,
});

/** EAN-13 check digit of 12 data digits. */
function ean13CheckDigit(data: string): string {
  const digits = data.padStart(12, "0").slice(-12);
  let sum = 0;
  for (let index = 0; index < 12; index++) {
    sum += Number(digits[index]) * (index % 2 === 0 ? 1 : 3);
  }
  return String((10 - (sum % 10)) % 10);
}

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`/api/backend${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      String(body?.message || `Request failed (${response.status})`),
    );
  }
  return body;
}

export function ScaleSettingsPage() {
  const { l, t } = useLanguage();
  const [saved] = useSettings("scale");
  const [values, setValues] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { products } = useProducts();
  const laravel = usesLaravel();

  const [devices, setDevices] = useState<ScaleDevice[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const pluCount = products.filter((product) =>
    /^\d+$/.test(String(product.pluCode ?? "").trim()),
  ).length;

  const loadDevices = useCallback(async () => {
    try {
      const data = await request("/scale/devices");
      setDevices(Array.isArray(data?.rows) ? data.rows : []);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    if (laravel) void loadDevices();
  }, [laravel, loadDevices]);

  // What a label looks like with the rule below.
  const example = useMemo(() => {
    const prefix = String(values.barcodePrefix ?? "").replace(/\D/g, "") || "20";
    const pluDigits = Number(values.pluDigits) || 5;
    const weightDigits = Number(values.weightDigits) || 5;
    const decimals = Number(values.weightDecimals) || 3;
    const plu = "7".padStart(pluDigits, "0");
    const raw = "1250".padStart(weightDigits, "0");
    const data = prefix + plu + raw;
    const code = data.length === 12 ? data + ean13CheckDigit(data) : data;
    const weight = (Number(raw) / 10 ** decimals).toFixed(decimals);

    return { code, plu: Number(plu), weight, data };
  }, [values]);

  async function saveRule() {
    const prefix = String(values.barcodePrefix ?? "").trim();
    if (!/^\d{1,3}$/.test(prefix)) {
      setError(
        l([
          "The barcode prefix must be 1-3 digits.",
          "បុព្វបទបារកូដត្រូវមាន 1-3 ខ្ទង់។",
        ]),
      );
      return;
    }
    const dataLength =
      prefix.length +
      Number(values.pluDigits) +
      Number(values.weightDigits);
    if (dataLength > 12) {
      setError(
        l([
          "Prefix + PLU + weight must be at most 12 digits (EAN-13).",
          "បុព្វបទ + PLU + ទម្ងន់ ត្រូវមានមិនលើស 12 ខ្ទង់ (EAN-13)។",
        ]),
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      saveSettings("scale", values);
      notify(t.settingsSaved);
    } catch (saveError) {
      notify(
        saveError instanceof Error
          ? saveError.message
          : l(["Could not save.", "មិនអាចរក្សាទុកបានទេ។"]),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveDevice() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      setError(l(["Write a device name.", "សូមសរសេរឈ្មោះឧបករណ៍។"]));
      return;
    }
    const host = draft.host.trim();
    if (draft.protocol === "jhma") {
      if (!host) {
        setError(
          l([
            "Write the JHMA folder on this PC (for example C:\\JHMA). Without it the bridge cannot send PLUs to the scale.",
            "សរសេរថត JHMA លើកុំព្យូទ័រនេះ (ឧទាហរណ៍ C:\\JHMA)។ បើគ្មានវា Bridge មិនអាចផ្ញើ PLU ទៅជញ្ជីងបានទេ។",
          ]),
        );
        return;
      }
      if (!/^([A-Za-z]:[\\/]|\\\\|[\\/])/.test(host)) {
        setError(
          l([
            "The JHMA folder must be a Windows path on this PC, for example C:\\JHMA (not an IP address).",
            "ថត JHMA ត្រូវជាផ្លូវ Windows លើកុំព្យូទ័រនេះ ឧទាហរណ៍ C:\\JHMA (មិនមែនអាសយដ្ឋាន IP)។",
          ]),
        );
        return;
      }
    }
    if (draft.protocol === "tcp") {
      if (!host) {
        setError(
          l([
            "Write the scale IP address (for example 192.168.1.50).",
            "សរសេរ IP របស់ជញ្ជីង (ឧទាហរណ៍ 192.168.1.50)។",
          ]),
        );
        return;
      }
      const port = Number(draft.port.trim());
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        setError(
          l([
            "The scale port must be a number between 1 and 65535.",
            "ច្រករបស់ជញ្ជីងត្រូវជាលេខចន្លោះ 1 ដល់ 65535។",
          ]),
        );
        return;
      }
    }
    if (draft.protocol === "rs232" && !draft.comPort.trim()) {
      setError(
        l([
          "Write the COM port (for example COM3).",
          "សរសេរច្រក COM (ឧទាហរណ៍ COM3)។",
        ]),
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      await request(
        draft.id ? `/scale/devices/${draft.id}` : "/scale/devices",
        {
          method: draft.id ? "PATCH" : "POST",
          body: JSON.stringify({
            name,
            branch: draft.branch.trim(),
            protocol: draft.protocol,
            host,
            port:
              draft.protocol === "tcp" && draft.port.trim()
                ? Number(draft.port)
                : null,
            comPort: draft.comPort.trim(),
            baud: draft.baud.trim() ? Number(draft.baud) : 9600,
            enabled: draft.enabled,
          }),
        },
      );
      setDraft(null);
      await loadDevices();
      notify(t.settingsSaved);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : l(["Could not save the device.", "មិនអាចរក្សាទុកឧបករណ៍បានទេ។"]),
      );
    } finally {
      setBusy(false);
    }
  }

  async function deleteDevice(device: ScaleDevice) {
    if (
      !window.confirm(
        l([
          `Delete the scale "${device.name}"?`,
          `លុបជញ្ជីង "${device.name}"?`,
        ]),
      )
    )
      return;
    try {
      await request(`/scale/devices/${device.id}`, { method: "DELETE" });
      await loadDevices();
    } catch (deleteError) {
      notify(
        deleteError instanceof Error
          ? deleteError.message
          : l(["Could not delete.", "មិនអាចលុបបានទេ។"]),
        "error",
      );
    }
  }

  async function pairDevice(device: ScaleDevice) {
    try {
      await request(`/scale/devices/${device.id}/pair`, { method: "POST" });
      await loadDevices();
      notify(
        l([
          "Pairing code created: type it in the Choronai Bridge on the branch PC within 15 minutes.",
          "បានបង្កើតលេខកូដភ្ជាប់៖ វាយវានៅ Choronai Bridge លើកុំព្យូទ័រសាខា ក្នុងរយៈពេល 15 នាទី។",
        ]),
        "success",
      );
    } catch (pairError) {
      notify(
        pairError instanceof Error
          ? pairError.message
          : l(["Could not create a code.", "មិនអាចបង្កើតកូដបានទេ។"]),
        "error",
      );
    }
  }

  async function sendPlus() {
    const ids = devices
      .filter((device) => device.enabled && (selected[device.id] ?? false))
      .map((device) => device.id);
    const target = ids.length
      ? ids
      : devices.filter((device) => device.enabled).map((device) => device.id);
    if (target.length === 0) {
      setError(
        l([
          "Add or enable a scale first.",
          "សូមបន្ថែម ឬបើកជញ្ជីងជាមុន។",
        ]),
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await request("/scale/queue", {
        method: "POST",
        body: JSON.stringify({ deviceIds: target }),
      });
      const assigned = Number(result?.assigned ?? 0);
      notify(
        l([
          `Queued ${result?.items ?? 0} product(s) for ${result?.queued ?? 0} scale(s). The bridge sends only what changed since the last send.` +
            (assigned ? ` ${assigned} product(s) got a new PLU.` : ""),
          `បានដាក់ជួរទំនិញ ${result?.items ?? 0} សម្រាប់ជញ្ជីង ${result?.queued ?? 0}។ Bridge ផ្ញើតែទំនិញដែលបានផ្លាស់ប្តូរតាំងពីផ្ញើចុងក្រោយ។` +
            (assigned ? ` ទំនិញ ${assigned} បានទទួល PLU ថ្មី។` : ""),
        ]),
        "success",
      );
      await loadDevices();
    } catch (queueError) {
      setError(
        queueError instanceof Error
          ? queueError.message
          : l(["Could not queue the PLUs.", "មិនអាចដាក់ជួរ PLU បានទេ។"]),
      );
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const rows = products.filter(
      (product) => String(product.pluCode ?? "").trim() !== "",
    );
    if (rows.length === 0) {
      notify(
        l([
          "No product has a PLU yet. Open a product and fill in its PLU.",
          "មិនមានទំនិញមាន PLU នៅឡើយ។ បើកទំនិញ ហើយបំពេញ PLU។",
        ]),
        "error",
      );
      return;
    }
    const header = ["PLU", "Name", "Price", "Unit", "SKU"];
    const lines = rows.map((product) => [
      String(product.pluCode ?? ""),
      product.name,
      String(product.price ?? 0),
      product.unit ?? "",
      product.sku,
    ]);
    const csv = [header, ...lines]
      .map((row) =>
        row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","),
      )
      .join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], {
      type: "text/csv;charset=utf-8",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "choronai-plu.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const allSelected =
    devices.length > 0 && devices.every((device) => selected[device.id]);

  return (
    <Box
      icon="barcode"
      title={l(["Scale / Labels", "ជញ្ជីង / Label"])}
      intro={l([
        "Price and PLU labels from a label scale (Rongta RLS1000/RLS1100, JingHan via JHMA and similar). Give every weighed product a PLU; the POS reads the printed barcode and weighs the line.",
        "Label តម្លៃ និង PLU ពីជញ្ជីង (Rongta RLS1000/RLS1100, JingHan តាម JHMA និងស្រដៀង)។ ដាក់ PLU ឲ្យទំនិញដែលថ្លឹង; POS អានបារកូដដែលបោះពុម្ព ហើយយកទម្ងន់ជាបរិមាណ។",
      ])}
    >
      {error && <p className="text-danger">{error}</p>}
      {loadFailed && (
        <p className="text-danger">
          {l([
            "Cannot load the devices. Check the server and try again.",
            "មិនអាចផ្ទុកឧបករណ៍បានទេ។ សូមពិនិត្យម៉ាស៊ីនមេ ហើយព្យាយាមម្តងទៀត។",
          ])}
        </p>
      )}

      <form
        className="settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          void saveRule();
        }}
      >
        {SCALE_SECTIONS.map((section) => (
          <Fieldset key={section.id} legend={l(section.legend)}>
            {section.note && <p className="help-note">{l(section.note)}</p>}
            <FormGrid columns={3}>
              {section.fields.map((field) => (
                <FieldControl
                  key={field.key}
                  field={field}
                  value={values[field.key]}
                  onChange={(value) =>
                    setValues((old) => ({ ...old, [field.key]: value }))
                  }
                />
              ))}
            </FormGrid>
            <p className="help-note">
              {l([
                `Example label: ${example.code} → PLU ${example.plu}, weight ${example.weight}`,
                `ឧទាហរណ៍ Label៖ ${example.code} → PLU ${example.plu}, ទម្ងន់ ${example.weight}`,
              ])}
            </p>
          </Fieldset>
        ))}
        <div className="form-actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "…" : t.updateSettings}
          </button>
          <button
            className="btn btn-default"
            type="button"
            onClick={exportCsv}
          >
            {l(["Export PLU list (CSV)", "នាំចេញបញ្ជី PLU (CSV)"])}
          </button>
        </div>
        <p className="help-note">
          {l([
            `${pluCount} product(s) have a PLU. The CSV opens in the scale's PC software (PLU import over USB).`,
            `មានទំនិញ ${pluCount} មាន PLU។ CSV បើកបាននៅកម្មវិធីកុំព្យូទ័ររបស់ជញ្ជីង (នាំចូល PLU តាម USB)។`,
          ])}
        </p>
      </form>

      <Fieldset legend={l(["Scales", "ជញ្ជីង"])}>
        {!laravel ? (
          <p className="help-note">
            {l([
              "The device list needs the server version. In demo mode, use the CSV export.",
              "បញ្ជីឧបករណ៍ត្រូវការជំនាន់ម៉ាស៊ីនមេ។ នៅ demo mode សូមប្រើការនាំចេញ CSV។",
            ])}
          </p>
        ) : (
          <>
            <p className="help-note">
              {l([
                "Automatic updates need the free Choronai Bridge on one PC in the branch (it talks to the scale on the shop network). Without it, export the CSV and import it with the scale's own software.",
                "ការធ្វើបច្ចុប្បន្នភាពស្វ័យប្រវត្តិត្រូវការ Choronai Bridge (ឥតគិតថ្លៃ) លើកុំព្យូទ័រមួយក្នុងសាខា (វាទាក់ទងជញ្ជីងក្នុងបណ្តាញហាង)។ បើគ្មានទេ នាំចេញ CSV ហើយនាំចូលដោយកម្មវិធីរបស់ជញ្ជីង។",
              ])}
            </p>
            <div className="table-responsive">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label={l(["Select all", "ជ្រើសទាំងអស់"])}
                        checked={allSelected}
                        onChange={(event) =>
                          setSelected(
                            Object.fromEntries(
                              devices.map((device) => [
                                device.id,
                                event.target.checked,
                              ]),
                            ),
                          )
                        }
                      />
                    </th>
                    <th>{l(["Name", "ឈ្មោះ"])}</th>
                    <th>{l(["Branch", "សាខា"])}</th>
                    <th>{l(["Connection", "ការភ្ជាប់"])}</th>
                    <th>{l(["Status", "ស្ថានភាព"])}</th>
                    <th>{l(["Last seen", "ឃើញចុងក្រោយ"])}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {devices.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        {l(["No scale yet.", "មិនមានជញ្ជីងនៅឡើយ។"])}
                      </td>
                    </tr>
                  )}
                  {devices.map((device) => (
                    <tr key={device.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={device.name}
                          disabled={!device.enabled}
                          checked={selected[device.id] ?? false}
                          onChange={(event) =>
                            setSelected((old) => ({
                              ...old,
                              [device.id]: event.target.checked,
                            }))
                          }
                        />
                      </td>
                      <td>{device.name}</td>
                      <td>{device.branch || "—"}</td>
                      <td>
                        {device.protocol === "tcp"
                          ? `${device.host || "?"}:${device.port ?? ""}`
                          : device.protocol === "jhma"
                            ? `JHMA · ${device.host || "?"}`
                            : `${device.comPort || "?"} · ${device.baud}`}
                      </td>
                      <td>
                        {!device.enabled
                          ? l(["Disabled", "បិទ"])
                          : device.pairingCode
                            ? l([
                                `Code ${device.pairingCode}`,
                                `កូដ ${device.pairingCode}`,
                              ])
                            : device.paired
                              ? l(["Paired", "បានភ្ជាប់"])
                              : l(["Not paired", "មិនបានភ្ជាប់"])}
                        {device.lastError && (
                          <small className="text-danger">
                            {" "}
                            {device.lastError}
                          </small>
                        )}
                      </td>
                      <td>
                        {device.lastSeenAt
                          ? new Date(device.lastSeenAt).toLocaleString()
                          : "—"}
                      </td>
                      <td>
                        <div className="button-row">
                          <button
                            className="btn btn-default"
                            type="button"
                            disabled={!device.enabled || busy}
                            onClick={() => void pairDevice(device)}
                          >
                            {device.paired
                              ? l(["New code", "កូដថ្មី"])
                              : l(["Pair", "ភ្ជាប់"])}
                          </button>
                          <button
                            className="btn btn-default"
                            type="button"
                            onClick={() => {
                              setError("");
                              setDraft(draftOf(device));
                            }}
                          >
                            {l(["Edit", "កែ"])}
                          </button>
                          <button
                            className="btn btn-warning"
                            type="button"
                            onClick={() => void deleteDevice(device)}
                          >
                            {l(["Delete", "លុប"])}
                          </button>
                        </div>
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
                disabled={busy}
                onClick={() => void sendPlus()}
              >
                {l(["Send PLUs to scales", "ផ្ញើ PLU ទៅជញ្ជីង"])}
              </button>
              <button
                className="btn btn-default"
                type="button"
                onClick={() => {
                  setError("");
                  setDraft(blankDraft());
                }}
              >
                {l(["Add scale", "បន្ថែមជញ្ជីង"])}
              </button>
            </div>
            {draft && (
              <form
                className="settings-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveDevice();
                }}
              >
                <FormGrid columns={3}>
                  <Field label={l(["Name", "ឈ្មោះ"])} required>
                    <input
                      className="form-control"
                      value={draft.name}
                      onChange={(event) =>
                        setDraft({ ...draft, name: event.target.value })
                      }
                    />
                  </Field>
                  <Field label={l(["Branch", "សាខា"])}>
                    <input
                      className="form-control"
                      value={draft.branch}
                      onChange={(event) =>
                        setDraft({ ...draft, branch: event.target.value })
                      }
                    />
                  </Field>
                  <Field label={l(["Connection", "ការភ្ជាប់"])}>
                    <select
                      className="form-control"
                      value={draft.protocol}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          protocol: event.target.value as
                            | "tcp"
                            | "rs232"
                            | "jhma",
                        })
                      }
                    >
                      <option value="tcp">
                        {l(["Ethernet (TCP/IP)", "Ethernet (TCP/IP)"])}
                      </option>
                      <option value="rs232">RS232</option>
                      <option value="jhma">
                        {l(["JingHan (JHMA)", "JingHan (JHMA)"])}
                      </option>
                    </select>
                  </Field>
                  {draft.protocol === "tcp" ? (
                    <>
                      <Field label="IP">
                        <input
                          className="form-control"
                          placeholder="192.168.1.50"
                          value={draft.host}
                          onChange={(event) =>
                            setDraft({ ...draft, host: event.target.value })
                          }
                        />
                      </Field>
                      <Field label={l(["Port", "ច្រក"])}>
                        <input
                          className="form-control"
                          value={draft.port}
                          onChange={(event) =>
                            setDraft({ ...draft, port: event.target.value })
                          }
                        />
                      </Field>
                    </>
                  ) : draft.protocol === "jhma" ? (
                    <Field
                      label={l([
                        "JHMA folder on this PC",
                        "ថត JHMA លើកុំព្យូទ័រនេះ",
                      ])}
                    >
                      <input
                        className="form-control"
                        placeholder={"C:\\JHMA"}
                        value={draft.host}
                        onChange={(event) =>
                          setDraft({ ...draft, host: event.target.value })
                        }
                      />
                    </Field>
                  ) : (
                    <>
                      <Field label={l(["COM port", "ច្រក COM"])}>
                        <input
                          className="form-control"
                          placeholder="COM3"
                          value={draft.comPort}
                          onChange={(event) =>
                            setDraft({ ...draft, comPort: event.target.value })
                          }
                        />
                      </Field>
                      <Field label="Baud">
                        <input
                          className="form-control"
                          value={draft.baud}
                          onChange={(event) =>
                            setDraft({ ...draft, baud: event.target.value })
                          }
                        />
                      </Field>
                    </>
                  )}
                  <Field label={l(["Enabled", "បើក"])}>
                    <select
                      className="form-control"
                      value={draft.enabled ? "yes" : "no"}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          enabled: event.target.value === "yes",
                        })
                      }
                    >
                      <option value="yes">{l(["Yes", "បាទ/ចាស"])}</option>
                      <option value="no">{l(["No", "ទេ"])}</option>
                    </select>
                  </Field>
                </FormGrid>
                {draft.protocol === "jhma" && (
                  <p className="help-note">
                    {l([
                      "Run JHMA.exe from that folder on the same PC as Choronai Bridge. Updates are written to JHMA_PLU.txt and sent to every online JingHan scale.",
                      "ដំណើរការ JHMA.exe ពីថតនោះ លើកុំព្យូទ័រតែមួយជាមួយ Choronai Bridge។ ការធ្វើបច្ចុប្បន្នភាពត្រូវសរសេរទៅ JHMA_PLU.txt ហើយផ្ញើទៅជញ្ជីង JingHan ទាំងអស់ដែលភ្ជាប់។",
                    ])}
                  </p>
                )}
                {error && <p className="text-danger">{error}</p>}
                <div className="form-actions">
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={busy}
                  >
                    {l(["Save scale", "រក្សាទុកជញ្ជីង"])}
                  </button>
                  <button
                    className="btn btn-default"
                    type="button"
                    onClick={() => setDraft(null)}
                  >
                    {l(["Cancel", "បោះបង់"])}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </Fieldset>
    </Box>
  );
}