# Deploying the BeamBox Custom TV Receiver (2-Minute Setup)

The `receiver/` folder contains your complete Google Cast Web Receiver:
- **Animated BeamBox TV Splash Screen** (shown on connect & when idle)
- **Custom On-TV Dual Timeline & Buffer Bar** (played coral + buffered mint + chapters + auto-hides in 4s)
- **Pause X-Ray Cast Strip** (actor portraits + IMDb rating when paused)
- **Seamless Hot-Swap Banner** (smooth GPU stream upgrades)

> **Preview it right now in your browser:** open `http://localhost:3845/receiver?demo=1`!

---

## Step 1 — Host `receiver/` Over HTTPS (Free, 60 seconds)
Google Cast requires the Receiver URL to be HTTPS. All video still streams **100% locally** over your home Wi-Fi — only these 3 tiny static files (~15 KB) are hosted online.

**Option A — Cloudflare Pages (easiest, drag-and-drop, free):**
1. Go to [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Pages → Direct Upload**.
2. Drag and drop the `receiver/` folder (`index.html`, `receiver.css`, `receiver.js`) and click **Deploy**.
3. Copy your HTTPS URL (e.g., `https://beambox-tv.pages.dev/index.html`).

**Option B — GitHub Pages (free):**
1. Push `receiver/` to a public GitHub repo → **Settings → Pages → Deploy from branch**.
2. Copy your URL (e.g., `https://<username>.github.io/<repo>/index.html`).

---

## Step 2 — Register Your App ID in Google Cast Console
1. In the **Google Cast SDK Developer Console**, click **ADD NEW APPLICATION → Custom Receiver**.
2. Name: **BeamBox**
3. Receiver Application URL: paste your HTTPS URL from Step 1 (e.g. `https://beambox-tv.pages.dev/index.html`).
4. Click **Save** — Google immediately gives you an **8-character Application ID** (e.g., `A1B2C3D4`).
5. *(For testing before clicking Publish)*: Under **Cast Receiver Devices**, click **ADD NEW DEVICE** and add your TV's Cast serial number, then wait ~15 minutes and reboot/reconnect the TV.
   - Or click **Publish** (free!) so every TV in your house and every future customer works automatically with no serial numbers needed!

---

## Step 3 — Paste the App ID into BeamBox
1. Open **BeamBox → Settings → Advanced Overrides & Custom TV Receiver**.
2. Paste your 8-character **Application ID** into **Custom Cast Receiver App ID** and click **Save**.
3. Disconnect and reconnect your TV — BeamBox will launch your branded TV Splash Screen and custom timeline!
