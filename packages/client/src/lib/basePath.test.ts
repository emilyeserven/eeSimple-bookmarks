// @vitest-environment node
import { apiUrlReviver, withBase } from "./basePath";

describe("withBase", () => {
  it("leaves root-relative paths alone at the root", () => {
    expect(withBase("/api/healthz", "/")).toBe("/api/healthz");
  });

  it("prefixes the sub-path", () => {
    expect(withBase("/api/healthz", "/bookmarks/")).toBe("/bookmarks/api/healthz");
  });
});

describe("apiUrlReviver", () => {
  it("skips the walk at the root", () => {
    expect(apiUrlReviver("/")).toBeUndefined();
  });

  it("prefixes server-issued /api/ URLs at any depth, and nothing else", () => {
    const body = JSON.stringify({
      imageUrl: "/api/websites/1/image?v=2",
      website: {
        imageUrl: "/api/websites/2/image",
      },
      images: [{
        url: "/api/bookmarks/3/images/4",
      }],
      url: "https://example.com/api/x",
      title: "/apiary",
    });
    expect(JSON.parse(body, apiUrlReviver("/bookmarks/"))).toEqual({
      imageUrl: "/bookmarks/api/websites/1/image?v=2",
      website: {
        imageUrl: "/bookmarks/api/websites/2/image",
      },
      images: [{
        url: "/bookmarks/api/bookmarks/3/images/4",
      }],
      url: "https://example.com/api/x",
      title: "/apiary",
    });
  });
});
