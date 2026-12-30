// Run against a local portal with Playwright available. Every API response is a fixture.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TEAM_PLAYWRIGHT_MODULE || "playwright");
const origin = "http://127.0.0.1:" + Number(process.env.TEAM_PORT || 3387);
const browser = await chromium.launch({ executablePath: process.env.TEAM_CHROMIUM, args: ["--no-sandbox"] });
try {
  for (const width of [390, 1350]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const user = { id: "00000000-0000-4000-8000-000000000001", email: "mock@example.invalid", roles: ["STUDENT"], operatorRoles: [], universityId: null };
    let revision = 1, saved = null, picture = null;
    let canManage = true;
    await page.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.includes("/v1/")) return url.origin === origin ? route.continue() : route.abort();
      const send = body => route.fulfill({
        contentType: "application/json", headers: {
          "access-control-allow-origin": origin, "access-control-allow-credentials": "true",
          "access-control-allow-headers": "Content-Type, Authorization, X-Device-Label, Cache-Control",
          "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
        }, body: JSON.stringify(body),
      });
      if (request.method() === "OPTIONS") return send({});
      if (url.pathname.endsWith("/auth/refresh")) return send({ user, accessToken: "token", refreshToken: "refresh", expiresIn: 3600 });
      if (url.pathname.endsWith("/admin/access")) return send({
        permissions: canManage ? ["content.view", "content.manage", "content.delete"] : ["content.view"],
        allUniversities: true, universities: [], universityIds: [],
      });
      if (url.pathname.endsWith("/admin/team")) {
        if (request.method() === "GET") return send({ revision: String(revision), members: saved ? [saved] : [] });
        const data = request.postDataJSON();
        assert.equal(data.revision, String(revision++));
        if (request.method() === "PUT") {
          const { revision: _revision, jpeg, ...person } = data;
          if (jpeg !== undefined) picture = jpeg;
          saved = { ...person, id: "fixture", photo: picture ? "fixture" : null };
        } else if (request.method() === "DELETE") {
          assert.equal(data.id, "fixture");
          saved = null;
        } else throw new Error("Unexpected request");
        return send({ saved: true });
      }
      if (url.pathname.endsWith("/admin/team/photo/fixture")) return send({ jpeg: picture });
      return send({});
    });
    const button = name => page.getByRole("button", { name, exact: true });
    const open = () => page.getByRole("button", { name: /^Example Person/ }).click();
    await page.goto(origin + "/admin/content/team");
    await button("Add member").click();
    await page.getByLabel("Name", { exact: true }).fill("Example Person");
    await page.getByLabel("Role", { exact: true }).fill("Product");
    await page.getByLabel(/^Short bio/).fill("Designs the app.");
    const bytes = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1040; canvas.height = 1320;
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(bytes, "base64") });
    const image = page.getByAltText("Team portrait preview");
    await image.waitFor();
    await image.evaluate(img => img.decode());
    assert.deepEqual(await image.evaluate(img => [img.naturalWidth, img.naturalHeight]), [960, 1200]);
    assert.equal(await page.locator("dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1), true);
    await button("Save draft").click();
    await page.getByText("Draft", { exact: true }).waitFor();
    assert.ok(picture.startsWith("/9j/"));
    assert.equal(saved.published, false);
    assert.equal(saved.bio, "Designs the app.");
    await open();
    await image.waitFor();
    await page.getByRole("switch", { name: /^Publish on the website/ }).check();
    await button("Publish").click();
    await page.getByText("Published", { exact: true }).waitFor();
    assert.equal(saved.published, true);
    await open();
    await button("Delete").click();
    await button("Delete profile").click();
    await page.getByText("No team profiles yet").waitFor();
    assert.equal(saved, null);
    canManage = false;
    await page.reload();
    await page.getByText("No team profiles yet").waitFor();
    assert.equal(await button("Add member").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Website team editor passed at " + width + "px");
  }
} finally { await browser.close(); }
