# Toolverse Download Page

Standalone static landing page for https://downloadtoolverse.dpdns.org/ (no build step).

## Deploy from GitHub via Netlify

1. In Netlify, open your site for `downloadtoolverse.dpdns.org` (or **Add new site → Import an existing project**).
2. Connect GitHub repository: `Surya-1301/Toolverse`, branch `main`.
3. Under **Build settings**:
   - **Base directory**: `download-page`
   - **Build command**: *(leave empty)*
   - **Publish directory**: `download-page` (Netlify auto-resolves `.` inside `download-page/netlify.toml`)
4. Under **Domain management**, keep `downloadtoolverse.dpdns.org` linked as the custom domain.

Every push affecting `download-page/**` will redeploy automatically, and the page always pulls the latest Android APK dynamically from GitHub Releases.
