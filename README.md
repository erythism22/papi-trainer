# Papi Trainer

Offline-capable PWA: workout log, plate-photo food log, "Send to Grok" nutrition estimates, calendar reminders. Plain HTML/CSS/JS, **no build step**. All data stays in the phone's IndexedDB.

## Run locally
    cd papi-trainer-app && python3 -m http.server 8000    # then open http://localhost:8000

## Put it online (HTTPS is required for offline install on iPhone)
Upload the *contents* of this folder (index.html, app.js, sw.js, style.css, manifest.json, icons/) to any static host:
- GitHub Pages (free, needs a GitHub account + public repo), or
- Cloudflare Pages / Netlify / Vercel (free accounts), or the ship.page / Netlify Drop uploaders.
Everything uses relative paths, so it works at a sub-path like https://user.github.io/papi-trainer/.

## Install on iPhone
Open the HTTPS link in **Safari** → Share → **Add to Home Screen**. Do this in Safari (not inside another app's browser). Open it once online; after that it works offline.

## Updating
Edit files, bump `VERSION` in sw.js (e.g. papi-shell-v2), re-upload. Phones pick up the new version next launch (stale-while-revalidate).
Data is per phone; use Me → Export / Import to back up or move it.
