import { expect, it } from "vitest";
import { publicPage, pageMeta } from "./link-preview";

it("only fetches ordinary public HTTPS pages", () => {
  for (const raw of ["data:text/html,test","http://example.org","https://127.0.0.1","https://[::1]","https://db.local","https://a:pw@a.org","https://my.org/?token=secret","https://a.org/reset","https://a.org:8080"]) expect(publicPage(raw)).toBeNull();
});
it("extracts titles and resolves relative thumbnails, ignoring unsafe image sources", () => {
  const base = new URL("https://campus.edu.ng/news/story");
  const meta = pageMeta('<title>Fallback</title><meta content="Exam &amp; lecture" property="og:title"><meta property="og:image" content="/image.jpg">',base);
  expect(meta.title).toBe("Exam & lecture");
  expect(meta.image?.href).toBe("https://campus.edu.ng/image.jpg");
  expect(pageMeta('<meta property="og:image" content="file:///tmp/x">',base).image).toBeNull();
});
