"use client";
import { useCallback, useEffect, useState } from "react";
import { Box } from "@/components/ui/box";
import { Field, Fieldset, FormGrid } from "@/components/ui/fields";
import { useLanguage } from "@/i18n";
import { makeId } from "@/lib/format";
import { storedLaravelMode, useStored } from "@/lib/store";
import { usesLaravel } from "@/lib/sync";
import { notify } from "@/lib/toast";
import { uploadOrKeep } from "@/lib/upload";
import {
  MOBILE_DEFAULTS,
  MOBILE_SETTINGS_KEY,
  type MobileBanner,
  type MobileCatalogAlbum,
  type MobileSettings,
} from "./mobile-defaults";

// Values arrive from the server settings, where an unset text field is null.
// Inputs need a string, and null would make them uncontrolled after a change.
const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown) =>
  Array.isArray(value) ? value.map((row) => text(row)) : [];

function normalize(settings: MobileSettings): MobileSettings {
  return {
    ...settings,
    shopName: text(settings.shopName),
    announcement: text(settings.announcement),
    telegramUrl: text(settings.telegramUrl),
    facebookUrl: text(settings.facebookUrl),
    supportPhones: list(settings.supportPhones),
    supportTelegrams: list(settings.supportTelegrams),
    banners: (settings.banners ?? []).map((banner) => ({
      ...banner,
      title: text(banner.title),
      subtitle: text(banner.subtitle),
      image: text(banner.image),
      target: text(banner.target),
      start: text(banner.start),
      end: text(banner.end),
    })),
    catalogAlbums: (settings.catalogAlbums ?? []).map((album) => ({
      ...album,
      title: text(album.title),
      images: (album.images ?? []).map(text),
      start: text(album.start),
      end: text(album.end),
    })),
  };
}

const blankBanner = (): MobileBanner => ({
  id: makeId(),
  title: "",
  subtitle: "",
  image: "",
  action: "none",
  target: "",
  active: true,
  start: "",
  end: "",
});

const blankAlbum = (): MobileCatalogAlbum => ({
  id: makeId(),
  title: "",
  images: [],
  active: true,
  start: "",
  end: "",
});

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

type PushBroadcast = {
  id: string;
  title: string;
  status: "queued" | "sending" | "sent" | "failed";
  sentCount: number;
  failedCount: number;
  createdAt: string;
};

type BroadcastFeed = { tokenCount: number; items: PushBroadcast[] };

async function fetchBroadcasts(): Promise<BroadcastFeed> {
  const response = await fetch("/api/backend/mobile/broadcasts");
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  const data = await response.json();
  return {
    tokenCount: Number(data.tokenCount ?? 0),
    items: Array.isArray(data.items) ? data.items : [],
  };
}

export function MobileAppSettingsPage() {
  const { l, t } = useLanguage();
  const [saved, setSaved] = useStored<MobileSettings>(
    MOBILE_SETTINGS_KEY,
    MOBILE_DEFAULTS,
  );
  // Merge so settings added in later versions get their defaults.
  const stored = normalize({ ...MOBILE_DEFAULTS, ...saved });
  const [values, setValues] = useState<MobileSettings>(stored);
  const [busy, setBusy] = useState(false);
  // Offline before connectWorkspace has learned the backend, the remembered
  // flag still keeps Save from pretending to store server-only settings locally.
  const laravel = usesLaravel() || storedLaravelMode();
  const [remoteReady, setRemoteReady] = useState(!laravel);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const [pushTitle, setPushTitle] = useState("");
  const [pushBody, setPushBody] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState("");
  const [tokenCount, setTokenCount] = useState(0);
  const [broadcasts, setBroadcasts] = useState<PushBroadcast[]>([]);

  const loadBroadcasts = useCallback(async () => {
    const feed = await fetchBroadcasts();
    setTokenCount(feed.tokenCount);
    setBroadcasts(feed.items);
    return feed;
  }, []);

  useEffect(() => {
    void loadBroadcasts().catch(() => undefined);
  }, [loadBroadcasts]);

  // In Laravel mode these settings (and their base64 images) are not part of
  // the workspace snapshot. Load them from their own endpoint, and never let
  // Save run from defaults before that answer has arrived.
  useEffect(() => {
    if (!laravel) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/backend/settings/mobile", {
          cache: "no-store",
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new Error(
            String(data.message || `Request failed (${response.status})`),
          );
        if (cancelled) return;
        setValues(
          normalize({
            ...MOBILE_DEFAULTS,
            ...(data as Partial<MobileSettings>),
          }),
        );
        setRemoteReady(true);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [laravel, loadAttempt]);

  const sendPush = async () => {
    const title = pushTitle.trim();
    const body = pushBody.trim();
    if (!title || !body) {
      setPushError(
        l([
          "Write a title and a message first.",
          "សូមសរសេរចំណងជើង និងសារជាមុន។",
        ]),
      );
      return;
    }

    setPushBusy(true);
    setPushError("");
    try {
      const response = await fetch("/api/backend/mobile/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(
          String(result.message || `Request failed (${response.status})`),
        );
      }
      const created = await response.json().catch(() => null);
      setPushTitle("");
      setPushBody("");

      // The queue sends in the background; follow this row until it finishes.
      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const feed = await loadBroadcasts();
        const row = feed.items.find((item) => item.id === created?.id);
        if (row && row.status !== "queued" && row.status !== "sending") {
          notify(
            row.status === "sent"
              ? l([
                  `Sent to ${row.sentCount} phone(s)`,
                  `បានផ្ញើទៅ ${row.sentCount} ទូរស័ព្ទ`,
                ])
              : l(["The send failed.", "ការផ្ញើបរាជ័យ។"]),
            row.status === "sent" ? "success" : "error",
          );
          break;
        }
      }
    } catch (error) {
      setPushError(
        error instanceof Error
          ? error.message
          : l(["Cannot send the message.", "មិនអាចផ្ញើសារបានទេ។"]),
      );
    } finally {
      setPushBusy(false);
    }
  };

  const set = (patch: Partial<MobileSettings>) =>
    setValues((old) => ({ ...old, ...patch }));
  const updatePhones = (supportPhones: string[]) => set({ supportPhones });
  const updateTelegrams = (supportTelegrams: string[]) =>
    set({ supportTelegrams });
  const setBanner = (id: string, patch: Partial<MobileBanner>) =>
    setValues((old) => ({
      ...old,
      banners: old.banners.map((banner) =>
        banner.id === id ? { ...banner, ...patch } : banner,
      ),
    }));
  const setAlbum = (id: string, patch: Partial<MobileCatalogAlbum>) =>
    setValues((old) => ({
      ...old,
      catalogAlbums: old.catalogAlbums.map((album) =>
        album.id === id ? { ...album, ...patch } : album,
      ),
    }));
  const addAlbumImages = async (id: string, files: File[]) => {
    const images: string[] = [];
    for (const file of files) {
      if (file.size > 2 * 1024 * 1024) {
        notify(
          l(["Choose an image smaller than 2 MB", "សូមជ្រើសរូបភាពតូចជាង 2 MB"]),
          "error",
        );
        continue;
      }
      images.push(await readAsDataUrl(file));
    }
    if (images.length === 0) return;
    setValues((old) => ({
      ...old,
      catalogAlbums: old.catalogAlbums.map((album) =>
        album.id === id
          ? { ...album, images: [...album.images, ...images] }
          : album,
      ),
    }));
  };

  const save = async () => {
    // Enter in a text field can submit even when the button is disabled.
    if (laravel && !remoteReady) return;
    setBusy(true);
    try {
      // New pictures are still data URLs; send them to the image bucket once.
      const banners = await Promise.all(
        values.banners.map(async (banner) =>
          banner.image.startsWith("data:")
            ? {
                ...banner,
                image: (await uploadOrKeep(banner.image, "business-images"))
                  .url,
              }
            : banner,
        ),
      );
      const catalogAlbums = await Promise.all(
        values.catalogAlbums.map(async (album) => ({
          ...album,
          images: await Promise.all(
            album.images.map(async (image) =>
              image.startsWith("data:")
                ? (await uploadOrKeep(image, "business-images")).url
                : image,
            ),
          ),
        })),
      );
      const supportPhones = values.supportPhones
        .map((row) => row.trim())
        .filter(Boolean);
      const supportTelegrams = values.supportTelegrams
        .map((row) => row.trim())
        .filter(Boolean);
      const next = {
        ...values,
        banners,
        catalogAlbums,
        supportPhones,
        supportTelegrams,
      };
      if (laravel) {
        const response = await fetch("/api/backend/settings/mobile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(
            String(data?.message || `Request failed (${response.status})`),
          );
        setValues(
          normalize({
            ...MOBILE_DEFAULTS,
            ...(data ?? next),
          }),
        );
      } else {
        setSaved(next);
        setValues(next);
      }
      notify(t.settingsSaved);
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : l([
              "Could not save the Mobile App settings.",
              "មិនអាចរក្សាទុកការកំណត់កម្មវិធីទូរស័ព្ទបានទេ។",
            ]),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box
      icon="image"
      title={l(["Mobile App", "កម្មវិធីទូរស័ព្ទ"])}
      intro={l([
        "Banners, social links and the home-screen sections of the customer app. Changes appear after the app is refreshed.",
        "បដា តំណសង្គម និងផ្នែកនៅទំព័រដើមរបស់ app។ ការផ្លាស់ប្តូរបង្ហាញក្រោយពេលធ្វើឱ្យ app ស្រស់ថ្មី។",
      ])}
    >
      <form
        className="settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {laravel && !remoteReady && !loadFailed ? (
          <p className="help-note">
            {l([
              "Loading saved settings…",
              "កំពុងផ្ទុកការកំណត់ដែលបានរក្សាទុក…",
            ])}
          </p>
        ) : null}
        {laravel && loadFailed ? (
          <div className="help-note" style={{ color: "#b3261e" }}>
            <p>
              {l([
                "Could not load the saved Mobile App settings. Saving is disabled so the current data is not overwritten.",
                "មិនអាចផ្ទុកការកំណត់កម្មវិធីទូរស័ព្ទដែលបានរក្សាទុកបានទេ។ ការរក្សាទុកត្រូវបានបិទ ដើម្បីកុំឱ្យទិន្នន័យបច្ចុប្បន្នត្រូវបានសរសេរជាន់។",
              ])}
            </p>
            <button
              type="button"
              className="btn btn-default"
              onClick={() => {
                setLoadFailed(false);
                setRemoteReady(false);
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              {l(["Try again", "ព្យាយាមម្តងទៀត"])}
            </button>
          </div>
        ) : null}
        <Fieldset legend={l(["App", "App"])}>
          <FormGrid columns={3}>
            <Field label={l(["Shop name", "ឈ្មោះហាង"])}>
              <input
                className="form-control"
                value={values.shopName}
                onChange={(event) => set({ shopName: event.target.value })}
              />
            </Field>
            <Field
              label={l(["Announcement", "សេចក្តីជូនដំណឹង"])}
              full
              hint={l([
                "Shown under the header. Leave empty to hide it.",
                "បង្ហាញក្រោមក្បាលទំព័រ។ ទុកទទេ ដើម្បីលាក់។",
              ])}
            >
              <textarea
                className="form-control"
                rows={2}
                value={values.announcement}
                onChange={(event) => set({ announcement: event.target.value })}
              />
            </Field>
          </FormGrid>
          <div className="form-grid cols-3">
            <Toggle
              label={l(["Promotions section", "ផ្នែកផ្សព្វផ្សាយ"])}
              checked={values.showPromotions}
              onChange={(showPromotions) => set({ showPromotions })}
            />
            <Toggle
              label={l(["Recommended section", "ផ្នែកណែនាំ"])}
              checked={values.showRecommended}
              onChange={(showRecommended) => set({ showRecommended })}
            />
            <Toggle
              label={l(["Latest products section", "ផ្នែកទំនិញថ្មី"])}
              checked={values.showLatest}
              onChange={(showLatest) => set({ showLatest })}
            />
            <Toggle
              label={l(["Show reward points", "បង្ហាញពិន្ទុរង្វាន់"])}
              checked={values.pointsEnabled}
              onChange={(pointsEnabled) => set({ pointsEnabled })}
            />
          </div>
        </Fieldset>

        <Fieldset legend={l(["Contact & support", "ទំនាក់ទំនង និងជំនួយ"])}>
          <p className="help-note">
            {l([
              "Shown in the app under Settings → Contact & Support. Guests can call a phone number or open a Telegram account with one tap.",
              "បង្ហាញក្នុង app នៅ Settings → Contact & Support។ ភ្ញៀវអាចហៅលេខទូរស័ព្ទ ឬបើកគណនី Telegram ដោយចុចមួយដង។",
            ])}
          </p>

          <Field label={l(["Phone numbers", "លេខទូរស័ព្ទ"])} full>
            {values.supportPhones.map((phone, index) => (
              <div
                key={`phone:${index}`}
                style={{ display: "flex", gap: 8, marginBottom: 6 }}
              >
                <input
                  className="form-control"
                  type="tel"
                  placeholder="012 345 678"
                  value={phone}
                  onChange={(event) =>
                    updatePhones(
                      values.supportPhones.map((row, rowIndex) =>
                        rowIndex === index ? event.target.value : row,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn-default"
                  onClick={() =>
                    updatePhones(
                      values.supportPhones.filter(
                        (_, rowIndex) => rowIndex !== index,
                      ),
                    )
                  }
                >
                  {l(["Remove", "លុប"])}
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-default"
              onClick={() => updatePhones([...values.supportPhones, ""])}
            >
              {l(["+ Add phone", "+ បន្ថែមលេខ"])}
            </button>
          </Field>

          <Field
            label={l(["Telegram accounts", "គណនី Telegram"])}
            full
            hint={l([
              "One link per account, for example https://t.me/choronai.",
              "តំណមួយក្នុងមួយគណនី ឧទាហរណ៍ https://t.me/choronai។",
            ])}
          >
            {values.supportTelegrams.map((url, index) => (
              <div
                key={`telegram:${index}`}
                style={{ display: "flex", gap: 8, marginBottom: 6 }}
              >
                <input
                  className="form-control"
                  placeholder="https://t.me/..."
                  value={url}
                  onChange={(event) =>
                    updateTelegrams(
                      values.supportTelegrams.map((row, rowIndex) =>
                        rowIndex === index ? event.target.value : row,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn-default"
                  onClick={() =>
                    updateTelegrams(
                      values.supportTelegrams.filter(
                        (_, rowIndex) => rowIndex !== index,
                      ),
                    )
                  }
                >
                  {l(["Remove", "លុប"])}
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-default"
              onClick={() => updateTelegrams([...values.supportTelegrams, ""])}
            >
              {l(["+ Add Telegram", "+ បន្ថែម Telegram"])}
            </button>
          </Field>

          <Field label="Facebook">
            <input
              className="form-control"
              placeholder="https://facebook.com/..."
              value={values.facebookUrl}
              onChange={(event) => set({ facebookUrl: event.target.value })}
            />
          </Field>
        </Fieldset>

        <Fieldset
          legend={l([
            `Banners (${values.banners.length})`,
            `បដា (${values.banners.length})`,
          ])}
        >
          <p className="help-note">
            {l([
              "A picture, a title and what a tap opens: a category, one product, or a web link. Empty dates = always shown.",
              "រូបភាព ចំណងជើង និងអ្វីដែលបើកពេលចុច៖ ប្រភេទ ទំនិញមួយ ឬតំណវែប។ កាលបរិច្ឆេទទទេ = បង្ហាញជានិច្ច។",
            ])}
          </p>

          {values.banners.map((banner, index) => (
            <div
              className="shop-card"
              key={banner.id}
              style={{ marginBottom: 12 }}
            >
              <header>
                <b>
                  {l(["Banner", "បដា"])} #{index + 1}
                </b>
                <button
                  type="button"
                  className="btn btn-default"
                  style={{ marginLeft: "auto" }}
                  onClick={() =>
                    set({
                      banners: values.banners.filter(
                        (row) => row.id !== banner.id,
                      ),
                    })
                  }
                >
                  {l(["Remove", "លុប"])}
                </button>
              </header>

              <FormGrid columns={3}>
                <Field label={l(["Title", "ចំណងជើង"])}>
                  <input
                    className="form-control"
                    value={banner.title}
                    onChange={(event) =>
                      setBanner(banner.id, { title: event.target.value })
                    }
                  />
                </Field>
                <Field label={l(["Subtitle", "ចំណងជើងរង"])}>
                  <input
                    className="form-control"
                    value={banner.subtitle}
                    onChange={(event) =>
                      setBanner(banner.id, { subtitle: event.target.value })
                    }
                  />
                </Field>
                <Field label={l(["Opens", "បើក"])}>
                  <select
                    className="form-control"
                    value={banner.action}
                    onChange={(event) =>
                      setBanner(banner.id, {
                        action: event.target.value as MobileBanner["action"],
                      })
                    }
                  >
                    <option value="none">{l(["Nothing", "គ្មាន"])}</option>
                    <option value="category">
                      {l(["Category", "ប្រភេទ"])}
                    </option>
                    <option value="product">{l(["Product", "ទំនិញ"])}</option>
                    <option value="link">{l(["Web link", "តំណវែប"])}</option>
                    <option value="catalog">
                      {l(["E-catalog", "E-catalog"])}
                    </option>
                  </select>
                </Field>
                <Field
                  label={l(["Target", "គោលដៅ"])}
                  hint={
                    banner.action === "category"
                      ? l(["Category code", "កូដប្រភេទ"])
                      : banner.action === "product"
                        ? l(["Product ID", "ID ទំនិញ"])
                        : banner.action === "link"
                          ? "https://…"
                          : banner.action === "catalog"
                            ? l([
                                "Opens the E-catalog albums",
                                "បើក album E-catalog",
                              ])
                            : l(["No action", "គ្មានសកម្មភាព"])
                  }
                >
                  <input
                    className="form-control"
                    value={banner.target}
                    disabled={
                      banner.action === "none" || banner.action === "catalog"
                    }
                    onChange={(event) =>
                      setBanner(banner.id, { target: event.target.value })
                    }
                  />
                </Field>
                <Field label={l(["Starts", "ចាប់ផ្តើម"])}>
                  <input
                    className="form-control"
                    type="date"
                    value={banner.start}
                    onChange={(event) =>
                      setBanner(banner.id, { start: event.target.value })
                    }
                  />
                </Field>
                <Field label={l(["Ends", "បញ្ចប់"])}>
                  <input
                    className="form-control"
                    type="date"
                    value={banner.end}
                    onChange={(event) =>
                      setBanner(banner.id, { end: event.target.value })
                    }
                  />
                </Field>
                <Field
                  label={l(["Picture", "រូបភាព"])}
                  full
                  hint={l([
                    "Wide picture (around 16:9). Max 500 KB.",
                    "រូបភាពទទឹង (ប្រហែល 16:9)។ អតិបរមា 500 KB។",
                  ])}
                >
                  <input
                    className="form-control"
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (file.size > 500 * 1024) {
                        notify(
                          l([
                            "Choose an image smaller than 500 KB",
                            "សូមជ្រើសរូបភាពតូចជាង 500 KB",
                          ]),
                          "error",
                        );
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () =>
                        setBanner(banner.id, {
                          image: String(reader.result ?? ""),
                        });
                      reader.readAsDataURL(file);
                    }}
                  />
                  {banner.image ? (
                    <img
                      src={banner.image}
                      alt=""
                      style={{
                        width: "100%",
                        maxWidth: 360,
                        marginTop: 6,
                        borderRadius: 6,
                        border: "1px solid #e3e9f2",
                      }}
                    />
                  ) : null}
                </Field>
                <Toggle
                  label={l(["Active", "ដំណើរការ"])}
                  checked={banner.active}
                  onChange={(active) => setBanner(banner.id, { active })}
                />
              </FormGrid>
            </div>
          ))}

          <button
            type="button"
            className="btn btn-default"
            onClick={() => set({ banners: [...values.banners, blankBanner()] })}
          >
            {l(["+ Add banner", "+ បន្ថែមបដា"])}
          </button>
        </Fieldset>

        <Fieldset
          legend={l([
            `E-catalog albums (${values.catalogAlbums.length})`,
            `Album E-catalog (${values.catalogAlbums.length})`,
          ])}
        >
          <p className="help-note">
            {l([
              "Pictures guests browse in the app's E-catalog. The first picture is used as the album cover. A banner with action “E-catalog” opens this page.",
              "រូបភាពដែលភ្ញៀវមើលក្នុង E-catalog របស់ app។ រូបទី១ ប្រើជារូបគម្រប album។ បដាដែលកំណត់ «E-catalog» នឹងបើកទំព័រនេះ។",
            ])}
          </p>

          {values.catalogAlbums.map((album, index) => (
            <div
              className="shop-card"
              key={album.id}
              style={{ marginBottom: 12 }}
            >
              <header>
                <b>
                  {l(["Album", "Album"])} #{index + 1}
                </b>
                <button
                  type="button"
                  className="btn btn-default"
                  style={{ marginLeft: "auto" }}
                  onClick={() =>
                    set({
                      catalogAlbums: values.catalogAlbums.filter(
                        (row) => row.id !== album.id,
                      ),
                    })
                  }
                >
                  {l(["Remove", "លុប"])}
                </button>
              </header>

              <FormGrid columns={3}>
                <Field label={l(["Title", "ចំណងជើង"])}>
                  <input
                    className="form-control"
                    value={album.title}
                    onChange={(event) =>
                      setAlbum(album.id, { title: event.target.value })
                    }
                  />
                </Field>
                <Field label={l(["Starts", "ចាប់ផ្តើម"])}>
                  <input
                    className="form-control"
                    type="date"
                    value={album.start}
                    onChange={(event) =>
                      setAlbum(album.id, { start: event.target.value })
                    }
                  />
                </Field>
                <Field label={l(["Ends", "បញ្ចប់"])}>
                  <input
                    className="form-control"
                    type="date"
                    value={album.end}
                    onChange={(event) =>
                      setAlbum(album.id, { end: event.target.value })
                    }
                  />
                </Field>
                <Field
                  label={l(["Pictures", "រូបភាព"])}
                  full
                  hint={l([
                    "Select several pictures at once. Max 2 MB each.",
                    "ជ្រើសរូបភាពច្រើនក្នុងពេលតែមួយ។ អតិបរមា 2 MB ក្នុងមួយរូប។",
                  ])}
                >
                  <input
                    className="form-control"
                    type="file"
                    multiple
                    accept="image/png,image/jpeg"
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      event.target.value = "";
                      void addAlbumImages(album.id, files);
                    }}
                  />
                  {album.images.length > 0 ? (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 8,
                        marginTop: 8,
                      }}
                    >
                      {album.images.map((image, imageIndex) => (
                        <div
                          key={`${album.id}-${imageIndex}`}
                          style={{ position: "relative" }}
                        >
                          <img
                            src={image}
                            alt=""
                            style={{
                              width: 96,
                              height: 96,
                              objectFit: "cover",
                              borderRadius: 8,
                              border: "1px solid #e3e9f2",
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn-default"
                            title={l(["Remove", "លុប"])}
                            style={{
                              position: "absolute",
                              top: -6,
                              right: -6,
                              padding: "0 7px",
                            }}
                            onClick={() =>
                              setAlbum(album.id, {
                                images: album.images.filter(
                                  (_, i) => i !== imageIndex,
                                ),
                              })
                            }
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </Field>
                <Toggle
                  label={l(["Active", "ដំណើរការ"])}
                  checked={album.active}
                  onChange={(active) => setAlbum(album.id, { active })}
                />
              </FormGrid>
            </div>
          ))}

          <button
            type="button"
            className="btn btn-default"
            onClick={() =>
              set({
                catalogAlbums: [...values.catalogAlbums, blankAlbum()],
              })
            }
          >
            {l(["+ Add album", "+ បន្ថែម album"])}
          </button>
        </Fieldset>

        <Fieldset legend={l(["Push notification", "ជូនដំណឹង Push"])}>
          <p className="help-note">
            {l([
              "Sends a message to the phones that have the app installed and notifications allowed. This is not the announcement line or a banner: it appears in the phone's notification tray.",
              "ផ្ញើសារទៅទូរស័ព្ទដែលបានដំឡើង app និងអនុញ្ញាតជូនដំណឹង។ នេះមិនមែនជាបន្ទាត់សេចក្តីជូនដំណឹង ឬបដាទេ៖ វាបង្ហាញនៅផ្ទាំងជូនដំណឹងរបស់ទូរស័ព្ទ។",
            ])}
          </p>

          <FormGrid columns={2}>
            <Field label={l(["Title", "ចំណងជើង"])}>
              <input
                className="form-control"
                maxLength={80}
                value={pushTitle}
                onChange={(event) => setPushTitle(event.target.value)}
                placeholder={l(["Today's promotion", "ការផ្សព្វផ្សាយថ្ងៃនេះ"])}
              />
            </Field>
            <Field
              label={l(["Phones reachable", "ទូរស័ព្ទអាចទទួល"])}
              hint={l([
                "Phones that opened the app and allowed notifications.",
                "ទូរស័ព្ទដែលបានបើក app និងអនុញ្ញាតជូនដំណឹង។",
              ])}
            >
              <input className="form-control" value={tokenCount} readOnly />
            </Field>
            <Field label={l(["Message", "សារ"])} full>
              <textarea
                className="form-control"
                rows={3}
                maxLength={500}
                value={pushBody}
                onChange={(event) => setPushBody(event.target.value)}
              />
            </Field>
          </FormGrid>

          {pushError ? (
            <p className="help-note" style={{ color: "#b3261e" }}>
              {pushError}
            </p>
          ) : null}

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={pushBusy || tokenCount === 0}
              onClick={() => void sendPush()}
            >
              {pushBusy
                ? l(["Sending…", "កំពុងផ្ញើ…"])
                : l(["Send to all phones", "ផ្ញើទៅទូរស័ព្ទទាំងអស់"])}
            </button>
            {tokenCount === 0 ? (
              <span className="help-note">
                {l([
                  "No phone has registered yet.",
                  "មិនទាន់មានទូរស័ព្ទចុះឈ្មោះទេ។",
                ])}
              </span>
            ) : null}
          </div>

          {broadcasts.length > 0 ? (
            <div style={{ marginTop: 14 }}>
              <b>{l(["Recent sends", "ការផ្ញើថ្មីៗ"])}</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {broadcasts.slice(0, 5).map((item) => (
                  <li key={item.id} className="help-note">
                    {new Date(item.createdAt).toLocaleString()} · {item.title} ·{" "}
                    {item.status === "failed"
                      ? l(["failed", "បរាជ័យ"])
                      : item.status === "sent"
                        ? `${item.sentCount} ✓${item.failedCount ? ` ${item.failedCount} ✗` : ""}`
                        : l(["sending…", "កំពុងផ្ញើ…"])}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Fieldset>

        <button
          className="btn btn-primary"
          type="submit"
          disabled={busy || (laravel && !remoteReady)}
        >
          {busy ? "…" : t.updateSettings}
        </button>
      </form>
    </Box>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}
