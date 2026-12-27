import test from "node:test";
import assert from "node:assert/strict";

test("uploadImage decodes a data URL without fetching it", async () => {
  const { uploadImage } = await import("../src/lib/upload");
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(input));
    assert.equal(String(input), "/api/backend/uploads/images");
    const form = init?.body as FormData;
    const image = form.get("image") as File;
    assert.equal(form.get("folder"), "products");
    assert.equal(image.type, "image/png");
    assert.equal(image.size, 4);
    return Response.json({ url: "images/products/test.png" }, { status: 201 });
  }) as typeof fetch;
  try {
    const url = await uploadImage(
      "data:image/png;base64,iVBORw==",
      "products",
    );
    assert.equal(url, "/api/backend/images/products/test.png");
    assert.deepEqual(calls, ["/api/backend/uploads/images"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
