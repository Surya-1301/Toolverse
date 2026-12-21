# Toolverse Download Page

Standalone static landing page for https://downloadtoolverse.dpdns.org/ (no build step).

## Files

- `index.html` — Single-file download page with dark/light theme toggle, iOS visitor banner, live GitHub Releases changelog & previous releases, copyable SHA-256 checksum (`asset.digest`), and `SoftwareApplication` JSON-LD.
- `icon.png` — App icon (copied from `public/icon-512.png`).
- `qr.min.js` — Lightweight offline QR SVG generator (20 KB) so desktop visitors can scan straight to the latest APK download.
- `netlify.toml` — Static publish config, cache/security headers, and `ignore` rule so commits outside `download-page/` skip unnecessary Netlify rebuilds.

## Deploy from GitHub via Netlify

1. In Netlify, open your site for `downloadtoolverse.dpdns.org` (or **Add new site → Import an existing project**).
2. Connect GitHub repository: `Surya-1301/Toolverse`, branch `main`.
3. Under **Build settings**:
   - **Base directory**: `download-page`
   - **Build command**: *(leave empty)*
   - **Publish directory**: `download-page` (Netlify auto-resolves `.` inside `download-page/netlify.toml`)
4. Under **Domain management**, keep `downloadtoolverse.dpdns.org` linked as the custom domain.

Every push affecting `download-page/**` will redeploy automatically, and the page always pulls the latest Android APK dynamically from GitHub Releases.
