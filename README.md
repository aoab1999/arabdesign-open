# ArabDesign Open

[العربية](README.ar.md)

Create Arabic certificates in your browser from a CSV roster. Use the neutral design with one centered logo, a logo beside organization text, or two logos aligned to opposite sides. Personalize the title, introduction, award text and signatory. Logos and recipient data stay in the browser session.

## Run locally

Open [docs/index.html](docs/index.html) in a modern browser. If your browser restricts loading files from disk, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory docs` from this folder, then open [localhost:8000](http://127.0.0.1:8000). The app has no build step, external fonts, analytics, accounts, or third-party libraries. It uses your device’s Arabic fonts.

## Create and export

1. Select the logo layout. Optionally choose PNG, JPEG or WebP files up to 8 MB each.
2. Import a UTF-8 CSV up to 2 MB using the [sample roster](docs/sample.csv). Use a required `name` or `الاسم` header and an optional `subtitle` or `الوصف` header. Comma and semicolon separators and standard double-quoted fields are supported. Each batch can have 1 to 500 recipients. Names can have up to 120 characters and subtitles up to 150.
3. Edit the common text and select a recipient to preview their certificate.
4. Download the selected certificate as a 2100 × 1485 PNG. Use **طباعة الكل / PDF** to open the browser print dialog with one landscape A4 page per recipient. Choose Save as PDF and disable headers and footers if your browser enables them. PDF pages contain raster certificates.

The sample roster and placeholder branding are fictional. Refreshing clears the session. Use only logos you have permission to use and review exported files before sharing.

## GitHub Pages

Push this folder’s contents to a GitHub repository with `main` as the publishing branch. In **Settings → Pages**, choose **Deploy from a branch**, then select **main** and **/docs** and save. The deployable directory includes `.nojekyll` and uses relative URLs for a project site. See the [GitHub Pages publishing guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

Keep private rosters, client files and official branding outside the repository. Project files are available under the [MIT license](LICENSE).
