/** Folders of the image bucket (Cloudflare R2, see the backend README). */
export type ImageFolder =
  "products" | "business-images" | "business-branch-images" | "user-profile";

/**
 * Uploads an image (a File or a data URL from readImage) to the Laravel API,
 * which stores it in R2, and returns the address to show it from.
 * Throws when the API cannot be reached or refuses the file; callers then
 * keep the data URL so the app still works offline.
 */
/** Decodes a readImage data URL without fetch(), which CSP connect-src blocks. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Invalid image data");
  const header = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  const type = /^data:([^;,]+)/i.exec(header)?.[1] || "image/jpeg";
  if (!/;base64/i.test(header))
    return new Blob([decodeURIComponent(payload)], { type });
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type });
}

export async function uploadImage(
  image: File | Blob | string,
  folder: ImageFolder,
) {
  const blob =
    typeof image === "string"
      ? image.startsWith("data:")
        ? dataUrlToBlob(image)
        : await (await fetch(image)).blob()
      : image;
  const type = blob.type || "image/jpeg";
  const extension = type.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
  const body = new FormData();
  body.set("folder", folder);
  body.set(
    "image",
    blob,
    image instanceof File ? image.name : `image.${extension}`,
  );
  const response = await fetch("/api/backend/uploads/images", {
    method: "POST",
    body,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.url !== "string")
    throw new Error(result.message || `Upload failed (${response.status})`);
  // A public bucket gives a full URL; otherwise the image comes through the API.
  return /^https?:\/\//.test(result.url)
    ? result.url
    : `/api/backend/${result.url}`;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

/** Uploads, or keeps the image locally when the API is unavailable (offline). */
export async function uploadOrKeep(image: Blob | string, folder: ImageFolder) {
  try {
    return { url: await uploadImage(image, folder), uploaded: true };
  } catch {
    const url = typeof image === "string" ? image : await blobToDataUrl(image);
    return { url, uploaded: false };
  }
}
