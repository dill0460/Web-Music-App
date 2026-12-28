# Wavelength

Endless radio built from the artists you like. Songs play from YouTube inside the page, so in **Brave** there are no ads. It is a personal app for family and friends, not a public service.

You do not need to write any code. Everything below is clicking and pasting.

## Open it

Open your GitHub Pages address in **Brave** (for example `https://yourname.github.io/Web-Music-App/`) and bookmark it.

## First-time setup (about 5 minutes)

1. **Sign in.** Tap the gear, type an email and a password, then **Create account** (or **Sign in** on your other devices). Your playlists, stations, favorite artists and keys then follow you to every device.
   If creating an account is refused, new accounts are switched off in Supabase (Authentication > Sign In / Providers). Switch them on for a minute, create the account, and switch them off again.
2. **Add a YouTube key** (gear > **Song look-ups**). See "Get your free YouTube key" below. Press **Test connections**: the lines should be green; the "Piped" line may be red, which is fine.
3. **Start listening.** Home > **New station**, tap a few artists, **Start station**.

When you are signed in, the key is copied to your other devices by itself. Without an account, use gear > Song look-ups > **Copy phone setup link**, send it to yourself only (it contains your key), and paste it into Brave's address bar on the other device.

## Using it

- **Home** has a Music side and a Podcasts side. **Collection** holds your stations, playlists and favorite artists. **Search** finds artists, songs and albums. **Playing** shows the current song.
- **Stations:** the heart likes a song and plays more like it; thumbs-down skips it and never plays it again. **Edit station** changes its artists.
- **Tapping a single song** plays it and then carries on with similar music. That radio is not saved by itself; **Edit station** then **Save** keeps it.
- **Playlists:** gear > **Add a playlist** takes a file (a CSV from tunemymusic.com, a text file, or JSON) or pasted lines like `Radiohead - Creep`. Gear > **Export my playlists** downloads a CSV other services can read.
- **Variety** (gear > Music & playback): Familiar plays your artists often; Adventurous wanders further.
- **Partner** (gear > Partner): link one other person to get a shared Blend and to send each other songs. Both of you must link each other.

## iPhone

- Use **Brave**. For a Home Screen icon, the car shortcut and "Hey Siri, what is playing", use gear > **Shortcuts (iPhone)**; those open the app in Brave.
- Safari's own "Add to Home Screen" runs the app outside Brave, with separate saved data and without Brave's ad blocking.
- Playing with the screen locked is not verified. **Keep the screen on while playing** (gear > Music & playback) is the workaround.

## Get your free YouTube key (once)

Google's menus move around a little. If a button name differs slightly, pick the closest one.

1. Go to **console.cloud.google.com** and sign in with a Google account.
2. Top project picker > **New Project**, give it any name, **Create**, and make sure it is selected.
3. Menu > **APIs & Services** > **Library**. Search **YouTube Data API v3**, open it, **Enable**.
4. **APIs & Services** > **Credentials** > **Create credentials** > **API key**. Copy it.
5. **Edit API key** to lock it: **Application restrictions** > **Websites** > add `https://yourname.github.io/*`. **API restrictions** > **Restrict key** > tick **YouTube Data API v3**. **Save**.

A free key allows about **100 new song look-ups per day** (it resets at midnight Pacific time). A song anyone on your accounts has already played is remembered and costs nothing.

## Pandora helper (computer only, optional)

The `extension` folder is a Brave helper that copies a Pandora playlist into Wavelength. It never goes on GitHub.

1. In Brave open `brave://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the `extension` folder.
2. Open a Pandora playlist page and wait for the songs to show. Click the amber button at the bottom left, then **Grab all songs on this page**, then **Save**. With Wavelength open in another tab, the playlist appears under Collection > Playlists.

The helper still calls itself "Seed Radio" (the app's old name). Its "Live" section no longer does anything: following a playing Pandora tab was removed from the app. Pandora's genres and moods are already built in under **Browse genres** and **Moods & activities**.

## Run it from the folder (computer, optional)

Double-click `start-windows.bat` (or `start-mac.command`) and open `http://localhost:8765/`. Leave that window open while you listen. The `localhost` address keeps its own saved data, separate from your GitHub address, so the first time you sign in or paste your key again.

## Known limits

- **Look-up limit:** about 100 new songs a day per key. Songs already heard keep playing.
- **Some songs will not play:** some videos refuse to play inside other pages. The app tries a backup upload, remembers the broken one, and otherwise skips.
- **Matching is automatic:** now and then the wrong version (a cover or a live take) is picked.
- **Ads:** the player is YouTube's own; Brave's Shields remove its ads. If one slips through, the app mutes it.

## If something is wrong

| What you see | What to do |
|---|---|
| "To find songs I need a free YouTube key" | Gear > Song look-ups > paste the key. |
| Red mark next to **YouTube key** in Test connections | `keyInvalid` = mistyped; `quotaExceeded` = today's look-ups are used up; `referrerNotAllowed` = add your address to the key's website restriction. |
| Nothing plays, or "Tap the play button" | Your browser blocked auto-start. Tap play once. |
| "Could not load the YouTube player" | A blocker is stopping youtube.com on this page. Lower Brave Shields for this site. |
| "This device is out of room" | Gear > Advanced > **Free up space**. |

## For whoever maintains it

- **App files (these go on GitHub):** `index.html`, `style.css`, `app.js`, `radio-core.js` (station logic), `playlist-io.js` (import and export), `sync.js` and `sync-config.js` (accounts), `partner.js`, `sw.js` and `manifest.webmanifest` (opening fast and offline), the `.json` data files, and `icons/`.
- **Never on GitHub:** `extension/`, `nightly/`, `YOUTUBE API.txt`.
- **Supabase:** run `supabase-setup.sql` to `supabase-setup-7.sql` once each in the SQL Editor. The three `.ts` files are Edge Functions named `music`, `nowplaying` and `chapters` (Verify JWT off).
- **Nightly top-up (`nightly/`, your computer only):** `node nightly.js setup` once, then `register-task.ps1` schedules it for 11:55 pm Pacific. `node usage.js` shows how many look-ups each person used.
- **Tests:** `node tests/sync.test.js`, `node tests/sync-live.test.js`, `node tests/station.test.js`, `node tests/playlist.test.js`.
- **Where the data comes from:** artists from MusicBrainz, similar artists from ListenBrainz, song lists and artwork from Apple's iTunes Search, lyrics from lrclib.net, descriptions from Wikipedia, video from YouTube.
