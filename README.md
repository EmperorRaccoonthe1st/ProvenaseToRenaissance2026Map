# ItalyMap — SCAD Lacoste & Florence 2026

Interactive 16-day art-history itinerary map and offline-capable Progressive Web App (PWA) for SCAD Lacoste and Florence.

## Live App (GitHub Pages)

Once deployed from `main` via `.github/workflows/deploy-pages.yml`:

`https://emperorraccoonthe1st.github.io/ProvenaseToRenaissance2026Map/`

### Installing on iPhone (iOS Safari)

1. Open the GitHub Pages URL above in **Safari** on iPhone.
2. Tap **Share** and choose **Add to Home Screen**.
3. Launch **ItalyMap** from your Home Screen while online and visit Lacoste and Florence views once so the offline service worker (`Src/web/sw.js`) caches both the app shell and visited map tiles.

## Local Development & macOS App Bundle

Serve the web app locally:

```bash
python3 -m http.server 8765 --directory Src/web
```

Then open `http://127.0.0.1:8765/`.

Rebuild the standalone macOS `.app` bundle (`Dist/ItalyMap.app`):

```bash
python3 Src/scripts/build_app.py
```
