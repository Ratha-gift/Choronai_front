"use client";
import { useState } from "react";
import type { IconName } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { Fieldset, FormGrid } from "@/components/ui/fields";
import { useLanguage, type Label } from "@/i18n";
import { hashPin } from "@/lib/pin";
import { usesLaravel } from "@/lib/sync";
import { notify } from "@/lib/toast";
import { FieldControl } from "@/features/resources/resource-form";
import type { SettingSection } from "./definitions";
import { saveSettings, useSettings, type SettingsName } from "./store";

export function SettingsPage({
  name,
  sections,
  title,
  icon,
}: {
  name: SettingsName;
  sections: SettingSection[];
  title: Label;
  icon: IconName;
}) {
  const { l, t, setLanguage } = useLanguage();
  const [saved] = useSettings(name);
  const [values, setValues] = useState(saved);
  const [busy, setBusy] = useState(false);

  /**
   * A typed POS PIN never reaches storage in clear: with the Laravel server
   * it is sent once and hashed there; locally it is hashed in the browser and
   * only the hash is kept.
   */
  async function savePin(pin: string) {
    if (usesLaravel()) {
      const response = await fetch("/api/backend/settings/pos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinCode: pin }),
      });
      if (!response.ok) throw new Error(String(response.status));
      return { hasPin: true };
    }
    return hashPin(pin);
  }

  async function submit() {
    const next: Record<string, string | number> = { ...values };
    const pin = String(next.pinCode ?? "").trim();
    if (name === "pos" && pin) {
      setBusy(true);
      try {
        Object.assign(next, await savePin(pin));
        next.pinCode = "";
      } catch {
        notify(
          l([
            "Could not save the PIN. Check your connection and try again.",
            "មិនអាចរក្សាទុក PIN បានទេ។ សូមពិនិត្យអ៊ីនធឺណិត ហើយព្យាយាមម្តងទៀត។",
          ]),
          "error",
        );
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    saveSettings(name, next);
    setValues(next);
    if (
      name === "system" &&
      (values.language === "en" || values.language === "km")
    )
      setLanguage(values.language);
    notify(t.settingsSaved);
  }

  async function clearPin() {
    if (
      !window.confirm(
        l([
          "Remove the POS PIN? Deleting an order will be refused until a new PIN is set.",
          "លុប PIN POS? ការលុបការលក់នឹងត្រូវបដិសេធ រហូតកំណត់ PIN ថ្មី។",
        ]),
      )
    )
      return;
    setBusy(true);
    try {
      if (usesLaravel()) {
        const response = await fetch("/api/backend/settings/pos", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ removePin: true }),
        });
        if (!response.ok) throw new Error(String(response.status));
      }
    } catch {
      setBusy(false);
      notify(
        l([
          "Could not remove the PIN. Check your connection and try again.",
          "មិនអាចលុប PIN បានទេ។ សូមពិនិត្យអ៊ីនធឺណិត ហើយព្យាយាមម្តងទៀត។",
        ]),
        "error",
      );
      return;
    }
    setBusy(false);
    const next = { ...values, pinCode: "", hasPin: "", pinHash: "", pinSalt: "" };
    setValues(next);
    saveSettings(name, next);
    notify(t.settingsSaved);
  }

  return (
    <Box icon={icon} title={l(title)} intro={t.formIntro}>
      <form
        className="settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {sections.map((section) => (
          <Fieldset key={section.id} legend={l(section.legend)}>
            {section.note && <p className="help-note">{l(section.note)}</p>}
            <FormGrid columns={3}>
              {section.fields.map((field) => (
                <FieldControl
                  key={field.key}
                  field={{ ...field, required: field.required }}
                  value={values[field.key]}
                  onChange={(value) =>
                    setValues((old) => ({ ...old, [field.key]: value }))
                  }
                />
              ))}
            </FormGrid>
          </Fieldset>
        ))}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "…" : t.updateSettings}
        </button>
        {name === "pos" &&
          Boolean(values.pinCode || values.hasPin || values.pinHash) && (
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={clearPin}
            >
              {l(["Remove PIN", "លុប PIN"])}
            </button>
          )}
      </form>
    </Box>
  );
}
