import { describe, expect, it, vi } from "vitest";
import { importProjectIconFromUrl } from "./import-project-icon";
import type { PrepareProjectIcon } from "./prepare-project-icon.shared";

const IMAGE = new Uint8Array([1, 2, 3, 4]);
const UPLOAD = { type: "upload", data: "AQIDBA==" } as const;
const prepareIcon: PrepareProjectIcon = async () => UPLOAD;

function response(body: BodyInit, contentType: string): Response {
  return new Response(body, { headers: { "content-type": contentType } });
}

describe("project icon URL import", () => {
  it("accepts a source image over 512 KB for preparation", async () => {
    const bytes = new Uint8Array(512 * 1024 + 1);
    const prepare = vi.fn(prepareIcon);
    await expect(
      importProjectIconFromUrl("https://example.com/large.png", prepare, async () =>
        response(bytes.buffer, "image/png"),
      ),
    ).resolves.toEqual(UPLOAD);
    expect(prepare).toHaveBeenCalledWith(bytes, "image/png");
  });

  it("turns a direct image URL into an upload payload", async () => {
    const source = await importProjectIconFromUrl(
      "https://example.com/icon.png",
      prepareIcon,
      async () => response(IMAGE.buffer, "image/png"),
    );

    expect(source).toEqual(UPLOAD);
  });

  it("fetches a website icon on the client and returns an upload payload", async () => {
    const requested: string[] = [];
    const source = await importProjectIconFromUrl(
      "https://example.com",
      prepareIcon,
      async (input) => {
        const url = input.toString();
        requested.push(url);
        if (url === "https://example.com/") {
          return response('<link rel="icon" href="/brand.png">', "text/html");
        }
        return response(IMAGE.buffer, "image/png");
      },
    );

    expect(requested).toEqual(["https://example.com/", "https://example.com/brand.png"]);
    expect(source.type).toBe("upload");
  });

  it("tries the next website icon when preparation fails", async () => {
    const prepare = vi.fn(prepareIcon).mockRejectedValueOnce(new Error("Unreadable image"));
    const requested: string[] = [];
    const source = await importProjectIconFromUrl("https://example.com", prepare, async (input) => {
      const url = input.toString();
      requested.push(url);
      return url === "https://example.com/"
        ? response('<link rel="icon" href="/broken.png">', "text/html")
        : response(IMAGE.buffer, "image/png");
    });

    expect(requested).toEqual([
      "https://example.com/",
      "https://example.com/broken.png",
      "https://example.com/favicon.ico",
    ]);
    expect(source).toEqual(UPLOAD);
  });

  it("keeps the existing 512 KB limit for website HTML", async () => {
    await expect(
      importProjectIconFromUrl("https://example.com", prepareIcon, async () =>
        response("a".repeat(512 * 1024 + 1), "text/html"),
      ),
    ).rejects.toThrow("Website HTML must be 512 KB or smaller");
  });

  it("rejects non-HTTP URLs without fetching", async () => {
    let fetched = false;

    await expect(
      importProjectIconFromUrl("file:///etc/passwd", prepareIcon, async () => {
        fetched = true;
        return response(IMAGE.buffer, "image/png");
      }),
    ).rejects.toThrow("URL must use HTTP or HTTPS without credentials");
    expect(fetched).toBe(false);
  });
});
