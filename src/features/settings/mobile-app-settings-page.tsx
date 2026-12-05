"use client";
import { useState } from "react";
import { Box } from "@/components/ui/box";
import { Field, Fieldset, FormGrid } from "@/components/ui/fields";
import { useLanguage } from "@/i18n";
import { makeId } from "@/lib/format";
import { useStored } from "@/lib/store";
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

function normalize(settings: MobileSettings): MobileSettings {
  return {
    ...settings,
    shopName: text(settings.shopName),
    announcement: text(settings.announcement),
    telegramUrl: text(settings.telegramUrl),
    facebookUrl: text(settings.facebookUrl),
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

  const set = (patch: Partial<MobileSettings>) =>
    setValues((old) => ({ ...old, ...patch }));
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
          l([
            "Choose an image smaller than 2 MB",
            "សូមជ្រើសរូបភាពតូចជាង 2 MB",
          ]),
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
    setBusy(true);
    try {
      // New pictures are still data URLs; send them to the image bucket once.
      const banners = await Promise.all(
        values.banners.map(async (banner) =>
          banner.image.startsWith("data:")
            ? {
                ...banner,
                image: (
                  await uploadOrKeep(banner.image, "business-images")
                ).url,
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
      setSaved({ ...values, banners, catalogAlbums });
      setValues((old) => ({ ...old, banners, catalogAlbums }));
      notify(t.settingsSaved);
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
        <Fieldset legend={l(["App", "App"])}>
          <FormGrid columns={3}>
            <Field label={l(["Shop name", "ឈ្មោះហាង"])}>
              <input
                className="form-control"
                value={values.shopName}
                onChange={(event) => set({ shopName: event.target.value })}
              />
            </Field>
            <Field label="Telegram">
              <input
                className="form-control"
                placeholder="https://t.me/..."
                value={values.telegramUrl}
                onChange={(event) => set({ telegramUrl: event.target.value })}
              />
            </Field>
            <Field label="Facebook">
              <input
                className="form-control"
                placeholder="https://facebook.com/..."
                value={values.facebookUrl}
                onChange={(event) => set({ facebookUrl: event.target.value })}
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
                        action: event.target
                          .value as MobileBanner["action"],
                      })
                    }
                  >
                    <option value="none">{l(["Nothing", "គ្មាន"])}</option>
                    <option value="category">
                      {l(["Category", "ប្រភេទ"])}
                    </option>
                    <option value="product">
                      {l(["Product", "ទំនិញ"])}
                    </option>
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
            onClick={() =>
              set({ banners: [...values.banners, blankBanner()] })
            }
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

        <button className="btn btn-primary" type="submit" disabled={busy}>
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
