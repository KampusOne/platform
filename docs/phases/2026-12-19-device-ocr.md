# Device document reader · Android 0.3.60

## What this build reads

The Android Expo plugin registers a native recognizer backed by the bundled Latin-script model in `com.google.mlkit:text-recognition:16.0.1`. A clean native build includes the model for first use offline. Other platforms and older binaries retain the existing private reading options. The separately hosted [PaddleOCR service](2026-12-19-kira-inference.md) remains optional for online scans.

| Surface | On device | Online |
| --- | --- | --- |
| Notebook sources | PDFs up to 24 MiB and JPEG, PNG or WebP photos up to 8 MiB. Notebook text is saved in the existing encrypted store. | Private upload is a separate choice for PDFs and photos. Kira receives excerpts from selected sources when the student asks a question or creates study material. |
| Plagiarism test | Draft and comparison PDFs up to 24 MiB, 120 pages and 160,000 characters each. Review uses actual page offsets. Scans and omissions require checking the text before proceeding. | “Send PDF” uses the existing 5 MiB server limit. Optional provider review still requires separate consent. |
| Kira attachments | A signed PDF already uploaded via Send uses local recognition on sparse pages when available. | Only previously uploaded resources can use the server page reader as fallback. |
| Results and timetables | The same recognizer provides editable text. Carefully verify tables, numbers, symbols, dates and grades. | The existing online readers keep their own permissions and quotas. |

The reader extracts selectable text first. It tries OCR on pages with fewer than 80 non-whitespace characters. The recognizer can miss handwriting, formulas, table layout, diagrams, non-Latin scripts and image inserts on pages with a substantial text layer. Notebook imports label excerpts and identify unreadable pages. They sample up to 150 pages on Standard or 300 on Pro. Writing review rejects oversized documents instead of silently sampling them. Skipped pages are excluded from comparisons. The review cannot establish authorship.

## Data and cancellation

The document picker provides a temporary app-cache copy. The native host passes sequential 192 KiB ranges of that one PDF to the bundled reader. The WebView has no filesystem permission and receives no path for a local read. The native photo reader validates file type, dimensions, EXIF orientation and size, downsampling to a maximum of 4.5 megapixels and 3,000 pixels on the longest side. It accepts app-cache files, picker content URIs and bounded image data. It writes no OCR image or transcript logs.

The app handles one document at a time. Stop, screen changes and account resets discard stale page or OCR callbacks. Recognition already running in the Android library can finish in the background. The result cannot attach to the next session. Page progress renews the stall timer, allowing long imports to continue. A local failure never uploads the document automatically.

## Build and verification

From the mobile directory install locked dependencies with `npm ci`, run Expo prebuild for Android and build a new native binary. Metro generates the embedded reader from `scripts/document-reader.mjs`. An update to JavaScript alone cannot add the recognition module to older installations. To revert this feature remove the plugin entry and rebuild Android. The previous server paths remain available.

From the repository root run the focused checks with mobile dependencies installed.

```sh
npm --prefix mobile run check
node --experimental-strip-types --test tests/device-ocr.test.mjs tests/photo-session-isolation.test.mjs mobile/tests/writing-review.test.mjs mobile/tests/notebooks.test.mjs
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs CHROMIUM_PATH=/path/to/chromium node tests/device-reader-browser.mjs
```

The browser check runs the actual embedded PDF reader, including canvas rendering, and supplies deterministic responses at the native OCR boundary. It covers missing pages, offsets, range order, network isolation, signed-link rejection and the 120-page writing limit. The two supplied text-layer PDFs also passed this reader offline, with 34 and 41 pages read and no skipped pages in review. Their extracted draft lengths were 55,007 and 61,248 characters respectively. These checks do not measure ML Kit accuracy.

Before rollout, run the installed Android build in airplane mode on a fresh install. Check a rotated page, a low-contrast photo, a scan mixed with typed pages, a blank page and a full results sheet. Compare every field against the original. Stop an import, switch accounts and retry. Confirm a saved notebook reopens after restarting offline. Check that a 25 MiB PDF requires an explicit private upload or smaller selection. Measure memory and scan time on a mid-range phone.
