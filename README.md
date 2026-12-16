# Seed Radio

Type a band, or bring in your Pandora playlists and stations. Songs play from YouTube inside the app, so in **Brave** there are no Pandora ads.

You do not need to write any code. Everything below is clicking and pasting.

---

# START HERE (on your computer)

## 0. Check you are in the right folder

Put the unzipped folder somewhere easy: **`Documents\seed-radio`** (Windows) or **`Documents/seed-radio`** (Mac).

Open that folder. You must see all of these **directly inside it** (not inside another folder):

`index.html` · `app.js` · `radio-core.js` · `playlist-io.js` · `style.css` · `sw.js` · `README.md` · a folder called **`extension`** · a folder called **`icons`** · and `start-windows.bat` or `start-mac.command`.

If you only see one folder called `seed-radio` inside it, open that one: that is the real folder. Move its contents up one level.

## 1. Run Seed Radio on your computer

Two ways. **Pick one.**

### Way A (no install, recommended): use your GitHub address
If you already put Seed Radio on GitHub Pages, your app is at an address like `https://yourname.github.io/seed-radio/`. Open it in Brave. Done. (Not set up yet? See "Put the app on GitHub" further down.)

> This update changed the app files. Upload the new files to GitHub again (same steps as before; GitHub asks to replace). Then refresh your address twice. The `extension` folder does **not** go on GitHub; it goes into Brave (step 3).

### Way B: run it from the folder (works without GitHub)
**Windows**
1. Open the `seed-radio` folder.
2. Double-click **`start-windows.bat`**.
3. If Windows says "Windows protected your PC", click **More info**, then **Run anyway**.
4. A black window opens and Brave opens at `http://localhost:8765/`. **Leave the black window open** while you listen. Close it to stop.

**Mac**
1. Open the `seed-radio` folder.
2. **Right-click** `start-mac.command` → **Open** → **Open** (only needed the first time).
3. A Terminal window opens and Brave opens at `http://localhost:8765/`. **Leave it open** while you listen. Close it to stop.
4. If it says "permission denied": open Terminal, type `chmod +x ` (with a space after), drag `start-mac.command` into the Terminal window, press Enter, then try again.

> The key you saved on the GitHub address is **not** shared with the `localhost` address (browsers keep them separate). The first time on `localhost`, open Settings and paste your YouTube key again.

## 2. Test it (2 minutes)
1. In Brave, click the **gear** (top right of Seed Radio). Paste your YouTube key. Click **Save**, then **Test connections**.
   The first four lines should be green ✓. The "Piped" line may be red; that is fine.
2. Type a band (for example `Radiohead`), click **Start**. Music should begin within a few seconds.

## 3. Install the Pandora helper (the Brave extension)

This reads your Pandora playlists and stations while you are logged in to Pandora in Brave.

1. In Brave, type `brave://extensions` in the address bar and press Enter.
2. Turn on **Developer mode** (switch at the top right).
3. Click **Load unpacked**.
4. Choose the **`extension`** folder inside your `seed-radio` folder (click it once, then **Select Folder**). It is the folder that contains `manifest.json`.
5. You should see **"Seed Radio – Pandora Bridge"** in the list, switched on. You do not need to click it; it works on its own.
6. Open **pandora.com** in Brave and log in as usual. At the bottom left you will see an amber button **● Seed Radio**.

> Seed Radio must be open in another Brave tab for the two to talk (your GitHub address or `http://localhost:8765/`). The extension only works with `localhost`, `127.0.0.1`, and `something.github.io` addresses.

If Pandora behaves oddly (songs will not start): on pandora.com click the Brave **lion icon** in the address bar and lower Shields for that site. Pandora's page contains settings that suggest it checks for ad blockers; I could not confirm how it reacts to Brave.

---

# Mode A: Grab a Pandora playlist (saved or built-in)

1. In Brave, open any Pandora playlist page (one of your saved ones, a Pandora mood / genre / activity playlist, or a "This Is …" playlist). Wait until songs are listed.
2. Click the amber **● Seed Radio** button (bottom left).
3. Click **Grab all songs on this page**. The page scrolls by itself while the helper reads it. Long lists load in pieces, so up to a minute for 900 songs. **Stop** is there if you need it.
4. When it says *Done. Found N songs*, check the list. Click **×** by anything you do not want. You can rename the playlist.
5. Click **Save to Seed Radio**. Switch to your Seed Radio tab: it is under **Your playlists**.
   (If Seed Radio is not open, the playlist waits safely and appears next time you open it.)
6. Tap the playlist name to play in order, or **Shuffle**. **Radio** starts an endless station from the five artists that appear most in that playlist.

If it finds fewer songs than Pandora says: scroll the list to the very bottom yourself, then press **Grab** again (it keeps what it found). It may also offer "Add N extra songs Pandora sent". Those can include a few songs that are not in the list, so review them.

**Other ways in** (Seed Radio home → *Add a playlist*): paste lines like `Radiohead - Creep`, or choose a `.txt`, `.csv` or `.json` file.

## Get a playlist onto your iPhone

Brave on iPhone has no extensions, so grab on the computer and send the finished playlist.

1. In Seed Radio on the computer click **Share** on the playlist (or **Copy phone link** in the helper panel).
2. First time only: type the web address you use on the phone (your GitHub address). Click **Copy phone link**.
3. Send the link to yourself (email, notes, message).
4. On the iPhone: **copy the link**, open **Brave**, **paste it in the address bar**, go. The playlist is added and the link wipes itself from the address bar.

> **Do not just tap the link in Messages or Mail.** That opens Safari, which keeps its own separate saved data, so the playlist would land in the wrong place. Always paste into Brave.
> Very long playlists may not fit in a link; the app tells you, and you can use *Save as file* instead.
> Playlist links hold only song names, no key or password.

---

# Mode B: Play your live Pandora station without the ads

1. In Brave open **pandora.com**, pick a station (a multi-artist "band" station works too), press play.
2. Open Seed Radio in another tab. The home screen card **"Pandora, without the ads"** should say *Pandora tab found: playing …*.
3. Click **Play my Pandora station here**.

What happens:
- The helper **mutes the Pandora tab** (only while Seed Radio runs the bridge; leaving the bridge or closing Seed Radio unmutes it).
- It notes every song Pandora plays plus the few songs Pandora has lined up next, **ignores ad breaks**, and plays each song from YouTube.
- Seed Radio keeps its own queue, so Pandora's ad gaps do not make gaps in your music.
- **"Keep in step with Pandora"**: if you skip ahead in the Pandora tab, Seed Radio jumps to match.
- Under the song: **"Start a radio from this artist"**.
- If Pandora asks "Are you still listening?", the helper tries to click yes. (I could not verify the exact wording; best effort.)

Leave the Pandora tab open (background is fine). **Do not** also play Pandora anywhere else on the same account: Pandora allows one stream at a time.

Limits:
- The bridge cannot play a song **before** Pandora picks it. It can run a few songs ahead using Pandora's own look-ahead, so after a long ad break it may wait a moment for the next song.
- Browsers slow down hidden tabs. If the bridge lags, drag the Pandora tab into its own small window.
- Each new song costs one YouTube look-up (about 100/day free). Songs heard before are remembered.

---

# If something does not work (the 2-minute fix)

Pandora can change its page at any time, and I could only test against pages that mimic Pandora's public structure, **not your logged-in account**. If the helper finds no songs or no "now playing":

1. On the Pandora page click **● Seed Radio** → open **"Trouble? Copy page report"** → **Copy page report**.
2. Paste it into your chat with Claude. It contains page structure only: **no password, cookie, token or account details**.

---

# Put the app on GitHub (only if you want Way A / the phone link)

1. Go to **github.com** and sign in (or create a free account).
2. Click the **+** at the top right, then **New repository**.
3. Name it `seed-radio`. Choose **Public**. Click **Create repository**.
   (Public is required for free GitHub Pages. The app contains no passwords or keys.)
4. On the next page click **uploading an existing file**.
5. Open your `seed-radio` folder, select **everything except the `extension` folder**, and drag it into the GitHub page. Make sure the **icons** folder goes up too.
6. Wait for the uploads, scroll down, click **Commit changes**.
7. **Settings** (top row) → **Pages** (left menu). Under **Branch** choose **main** and **/ (root)**, **Save**.
8. Wait 1–2 minutes and refresh. A box says **"Your site is live at …"**. Bookmark that address.

# Get your free YouTube key (about 5 minutes, once)

Google's menus move around a little. If a button name differs slightly, pick the closest one.

1. Go to **console.cloud.google.com** and sign in with a Google account.
2. Top project picker → **New Project**. Name it `seed-radio`, **Create**, make sure it is selected.
3. Menu (three lines, top left) → **APIs & Services** → **Library**.
4. Search **YouTube Data API v3**, click it, click **Enable**.
5. **APIs & Services** → **Credentials** → **Create credentials** → **API key**. Click **Copy**.
6. Click **Edit API key** to lock it:
   - **Application restrictions** → **Websites** → **Add** → `https://yourname.github.io/*` (your real GitHub name). If you also use Way B, add `http://localhost:8765/*` too.
   - **API restrictions** → **Restrict key** → tick **YouTube Data API v3**.
   - **Save.**
   - If the app says "referrer blocked", set Application restrictions to **None**. The API restriction alone still limits what the key can do.

The free key allows roughly **100 song look-ups per day**. A song you have heard before is remembered and costs nothing. Settings shows today's count (resets at midnight Pacific time).

---

# Phone (iPhone with Brave) and Android

**Copy your key to the phone:** in Seed Radio on the computer open Settings → **Copy phone setup link**. Send it to yourself and open it **in Brave on the phone** (paste into the address bar; do not tap it in Messages). The link contains your key, so only send it to yourself.

### iPhone (Brave)
1. Open your GitHub address **in a Brave tab** and bookmark it. Open it from the bookmark each time.
2. Do **not** use "Add to Home Screen": Apple runs that as a separate mini-browser outside Brave, so Brave's ad blocking does not apply, and it has its own empty storage.
3. Lock-screen / background playback is **not verified** for YouTube embedded in a Brave tab on iPhone. The *Keep the screen on* switch (on by default) is the workaround. Please test and report what happens.
4. The phone plays **saved playlists, Radio and artist stations**. The live Pandora bridge (Mode B) and the grabber (Mode A) are computer-only.

### Android (Brave)
1. Open your address in Brave → three dots → **Add to Home screen**. It opens in Brave.
2. Brave → three dots → **Settings** → **Media** → **Background play** (may not cover embedded YouTube).

---

# Using it

- **👍 / 👎** (artist stations): thumbs-up plays more like that artist; thumbs-down skips and never plays that song again.
- **⏭** skip. **Add another artist** blends a second band into a station.
- **Variety** (Settings): Familiar plays your band often; Adventurous wanders further.
- Stations and playlists are saved on that device and browser address.

## Known limits (please read)
- **Screen off on phones.** Browsers often pause embedded YouTube when the screen turns off.
- **Look-up limit.** About 100 new songs per day on a free Google key.
- **Some songs will not play.** Some videos refuse to play in other pages. The app tries an alternate upload, then skips.
- **Matching is automatic.** Rarely the wrong version (a cover or live take) is picked.
- **Ads.** The player is YouTube's own embedded player; Brave's Shields should remove its ads. Not yet tested on your devices.
- **Pandora can change its page.** The extension reads the visible page and the data Pandora's page already received. It never calls Pandora's servers itself.

## Troubleshooting

| What you see | What to do |
|---|---|
| "To find songs I need a free YouTube key" | Settings → paste key → Save. |
| Red ✗ next to **YouTube key** | `keyInvalid` = mistyped; `quotaExceeded` = used today's 100; `referrerNotAllowed` = add your address to the website restriction. |
| Red ✗ next to **Similar artists** | The app falls back to a rougher method automatically. |
| Nothing plays, or "Tap ▶" | Your browser blocks auto-start. Tap ▶ once. |
| "Could not load the YouTube player" | A blocker is stopping youtube.com on this page. Click the Brave lion icon and lower Shields for this site. |
| Card says "Pandora bridge not detected" | The extension is not loaded, or Seed Radio is at an address it does not know (only `localhost`, `127.0.0.1`, `*.github.io`). Check `brave://extensions`, then reload Seed Radio. |
| Grab finds 0 songs | Use "Copy page report" (see above). |

## What is inside
`index.html`, `style.css`, `app.js`, `radio-core.js` (station logic), `playlist-io.js` (playlist import/export), `sw.js` and `manifest.webmanifest` (install support), `icons/`, `start-windows.bat` + `serve.ps1`, `start-mac.command`, and `extension/` (the Brave helper).

Artist lookup: MusicBrainz. Similar artists: ListenBrainz. Song lists: iTunes Search. Video: YouTube. Playlist and station data: your own logged-in Pandora page.

## Siri "what is playing" (optional)
Run `supabase-setup-5.sql` in the Supabase SQL Editor, then add `supabase-nowplaying.ts` as an Edge Function named `nowplaying` (Verify JWT off). In the app: Settings > Advanced > Ask Siri what is playing.
