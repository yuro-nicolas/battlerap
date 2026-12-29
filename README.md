# Battlerap

A database of Philippine battle rap. This is Phase 1, part 1: the database and the YouTube collector.
The collector stages videos for review and never publishes anything by itself.

## Setup

1. **Database.** Create a Neon project and copy its connection string.
2. **API key.** In Google Cloud Console, enable *YouTube Data API v3*, create an API key and restrict it to that API.
3. **Env.** `cp .env.example .env` and fill in both values.
4. **Install and create tables:**
   ```bash
   npm install
   npm run migrate
   npm run seed        # FlipTop, Motus, Sunugan
   ```

## Add the league channels

Check how the parser reads a channel's latest 20 titles first, without saving anything:

```bash
npm run add-source -- fliptop https://www.youtube.com/@<handle> --test
```

If most titles parse, save it by running the same command without `--test`.
If a league uses an unusual format, pass its own regex with named groups `a` and `b`:

```bash
npm run add-source -- motus @<handle> --pattern "^(?<a>.+?) x (?<b>.+?) \|" --test
```

Do the same for `sunugan`. Check each channel's handle on YouTube.

## Run the collector

```bash
npm run collect
```

- The first run for a channel backfills up to 5,000 uploads (about 100 quota units).
- Later runs stop at the first video already in the database (1–2 units per channel).
- Each run also refreshes view counts for up to 500 videos older than 7 days.

Each video lands in `videos` with a `parse_status`:

| Status | Meaning |
| --- | --- |
| `parsed` | Emcee names read from the title. `parsed_json.unknown` lists names not yet in `emcee_aliases` |
| `needs_review` | Title couldn't be read. Fill it in by hand |
| `not_battle` | Looks like a trailer, highlights or promo |

## Automatic approval

New videos whose emcee names are read go live automatically when they're collected (scheduled job, `npm run collect` or **Collect now**). Unreadable titles stay hidden under **Needs review**, and non-battles under **Not battles**, so nothing needs reviewing unless you want to.

- Fix a misread name afterwards in admin → **Emcees** (rename or merge), or undo the battle from the **Approved** tab.
- To go back to reviewing everything by hand, set `AUTO_APPROVE=false` in `.env` (and as an Actions secret or variable for the scheduled job).
- Videos already waiting in **To approve** from before: use **Approve all** once.

## YouTube Shorts

Videos of 3 minutes or less (YouTube's Shorts limit), or titled with #shorts, are never treated as battles. The collector stores each video's length. To measure your existing videos and take Shorts off the site:

```bash
npm run migrate                # once, adds the video length column
npm run remove-shorts          # measures videos, then shows what it would remove
npm run remove-shorts -- --yes # removes them
```

## Sound Check and beatbox videos

Titles with "Sound Check" (also "Soundcheck", "Sound-check") or "beatbox" are never treated as battles, even with "vs" in them. To take any you already approved off the site:

```bash
npm run remove-non-battles          # shows what it would remove
npm run remove-non-battles -- --yes # removes them
```

## Fix battles approved with misread names

When the parser gets better, re-read already-approved battles and repair names that had an ending glued on (e.g. "Poison13 @ Isabuhay 2019 Semi-Finals" → "Poison13"). Names you corrected by hand are never touched.

```bash
npm run fix-approved          # shows what it would fix
npm run fix-approved -- --yes # fixes them
```

## Re-run the parser

After the parser or a league's title pattern changes, re-read every video you haven't approved or rejected yet:

```bash
npm run reparse
```

It costs no YouTube quota and prints how the counts changed.

## Schedule it

`.github/workflows/collect.yml` runs the collector every hour on GitHub Actions (each run takes under a minute and uses a few dozen of the 10,000 daily YouTube quota units).
Add `DATABASE_URL` and `YOUTUBE_API_KEY` under **Settings → Secrets and variables → Actions** in your repo.
You can also start it by hand from the Actions tab.

## Tests

```bash
npm test                                             # parser tests
TEST_DATABASE_URL=postgresql://... npm test          # plus the end-to-end collector test
```

The end-to-end test uses a fake YouTube API and **wipes the database you point it at**. Use a throwaway local database, never Neon production.

## Rules built into the schema

- A battle result can't be saved without `result_source_url` (database constraint `result_needs_source`).
- Videos are embedded, never re-hosted. Stored view counts are refreshed on a cycle.

## Admin panel

One-time setup:

```bash
npm install
npm --prefix web install
npm run migrate
```

**Login.** While no admin password is set, the admin opens without a login, but only on your own computer (localhost) and never in production. Before putting the site online, run `npm run set-admin-password`; from then on the login is required everywhere.

Then run the API and the web app in two terminals:

```bash
npm run api    # http://localhost:3001
npm run web    # http://localhost:5173
```

- Public site: **http://localhost:5173**
- Admin panel: **http://localhost:5173/admin**

- **Review queue.** *To approve* holds battles whose names were read. Fix a name in the box if needed, then press Approve or Enter. Tick rows and use **Approve as read** to approve many at once, or **Approve all** to approve everything matching the current filters (league, search, "no new names"). *Needs review* has titles the parser couldn't read: type the names (`A vs B`, `A & B vs C & D`) or mark it not a battle.
- Approving creates the battle and any emcee profiles that don't exist yet. Names are matched loosely, so `SURHENYO` joins `Sur Henyo`.
- **Undo** on an approved battle removes it, plus any emcee left with no battles.
- **Emcees.** Rename a profile (the old spelling stays as an alias), or tick two profiles to merge a duplicate. Two emcees who battled each other can't be merged.
- **Activity** lists your last 100 changes.

## Adding a league

Everything happens in the admin panel under **Leagues**, no command line needed:

1. Type the name in **New league name** and click **Add league**.
2. Under **YouTube channels**, paste the channel link and click **Preview titles**. It shows how the latest 20 titles are read. Add a title pattern only if names come out wrong.
3. Click **Add to …**, then **Collect now**. The first run pulls the channel's whole history; the videos land in the review queue.
4. Fill in the description, banner and champions further down the same page.

Active channels are also collected every hour by the scheduled job. **Pause** stops collecting a channel without deleting anything.

## League pages

Each league page shows a banner, a description and one swipeable row of champions per tournament. Edit them in the admin panel under **Leagues**.

- Fill in FlipTop (Isabuhay, Dos por Dos), Motus (Pedestal) and Sunugan (its tournaments): `npm run seed:leagues`
- Each champion has a tournament (one row on the page each), an optional edition (shown on the card, e.g. "Pedestal 4"), a year and a name. Write teams as `A & B`: each member links to their profile.
- Banner images: put a file in `web/public/banners/` and set the link to `/banners/<file>`, or paste any `https://` image link. With no banner, the newest battle's thumbnail is used.
- Champion names link to emcee profiles automatically when a profile with visible battles exists under that name or any alias.

## Tournaments and brackets

Each league page has two tabs in the gold band: **Champions** (one row per tournament) and **Tournaments** (every tournament, newest first). Clicking a champion or a tournament opens its bracket page at `/tournaments/<slug>`: a short winner card at the top, then the bracket.

- Create FlipTop's tournaments (Isabuhay 2013–2026, Dos Por Dos 2012/2013/2017, Dos Por Dos² 2024, Langit Lupa 2026) and fill in every Isabuhay final: `npm run seed:tournaments`. Safe to re-run; it never touches a bracket you've started.
- Fill in brackets in the admin panel under **Tournaments**: type the first-round names, then click **Won** on each match. The winner moves to the next round on its own.
- Rounds count back from the final, so changing the bracket size keeps the final and later rounds.
- Each box finds its battle video by itself: the league's battle with exactly those emcees, closest to the tournament year.
- A tournament links to its champion entry when its "Champions row" (and edition, if any) and year match.

## Public site

Only approved battles appear. Pages:

| Page | Address |
| --- | --- |
| Home: latest battle, recent battles, most battles, leagues | `/` |
| Battle archive, filter by league, year and name | `/battles` |
| Battle: video, league, date, rematches | `/battles/:id` |
| Emcees, by most battles or by name | `/emcees` |
| Emcee: full history by year, leagues, frequent opponents | `/emcees/:slug` |
| Leagues and league pages | `/leagues`, `/leagues/:slug` |
| Search across emcees and battles | `/search?q=` |

Design: a dark, streaming-style archive. Full-bleed hero for the newest battle, thumbnail rows per league, a Top 10 with outlined ranks, and a tab bar on phones. Archivo (self-hosted) in extra-condensed black for names; magenta for side A, cyan for side B; yellow only for keyboard focus. Emcee cards use the thumbnail of their latest battle.

## Results and records

Admin, **Results** tab: click the emcee who won. The proof link defaults to the battle video (where the judges announce the result); click "change" to use another link, such as a league's results post. Every result is in the Activity log and can be cleared.

Records (shown as wins–losses on emcee pages, with W/L on each battle) count **one-on-one battles only**; Royal Rumbles and Dos por Dos don't count. The record follows the league filter on the profile.

## Live updates

New battles reach the site within a minute or two of being uploaded. Each league channel is subscribed to YouTube's upload messages through Google's free PubSubHubbub hub ([YouTube's guide](https://developers.google.com/youtube/v3/guides/push_notifications)). When a channel uploads, the hub sends a message to `/api/youtube/push`; the site checks the message's signature with that channel's secret, looks the video up (1 quota unit), reads the names from the title and puts the battle live. A corrected title on a video that isn't live yet is read again.

- Subscriptions last about 9.5 days and are renewed automatically: when the server starts, and by the hourly GitHub job (`npm run push:renew`). Pausing a channel unsubscribes it; resuming subscribes it again.
- The admin's channel list shows each channel's **Live updates** status and when it last sent a message, with a **Turn on live updates** button.
- It needs the site's public address: Render provides it automatically (`RENDER_EXTERNAL_URL`); elsewhere set `PUBLIC_URL`. The GitHub job uses the repository variable `PUBLIC_URL` if set, else `https://battlerap.onrender.com`. On your own computer live updates stay off; channels are still checked hourly or with Collect now.
- The hourly check stays on as a backup for any message that's missed (for example while the free Render plan is waking up).

**Feed checks (the safety net).** YouTube's live updates often stay silent for the big leagues' uploads (premieres in particular), and GitHub sometimes skips hours of its timer. So whenever someone uses the site, it checks every active channel's public upload feed (`youtube.com/feeds/videos.xml`, the latest 15 videos) in the background, at most once every 10 minutes (`FEED_CHECK_MINUTES`). Feeds cost no API quota; only a new video costs 1 unit to fetch. Premieres and streams go on the site once they've aired. Run one by hand with `npm run check:feeds`; turn it off with `FEED_CHECKS=off`.

## Music

**/music** lists crews, groups and labels and their releases. Crew pages show the members (battle emcees link to their profiles and show their battle count), the crew's releases and releases from its members. Release pages show the cover with the record sliding out of its sleeve, the credits and the tracklist. Emcee profiles get a Music section: crews they're in, their releases, and tracks they're featured on.

Admin, **Music** tab:
- **Crews and labels**: name, kind, founded, hometown, description, links, a logo or photo, and the members (name, role, years). Write names as they're known; any name that matches an emcee's spelling links to their profile by itself, including names added later.
- **Releases**: paste the Spotify album link and click **Fill from Spotify** for the title and cover, set who it's by ("Crew", or "A & B"), then the tracks. Each track can have a Spotify track link and/or a YouTube video; **Paste a tracklist** adds titles in one go ("Title - feat. Someone" fills the featuring column). Covers come from an upload, else Spotify, else the first track's YouTube thumbnail. No lyrics.

**Collaborations**: everyone credited on a track (plus the release's main artist) counts as working together. Emcee profiles list who they've **worked with** (with a note when they've also battled), head-to-head pages show tracks they're **on record together**, and the Music page has **Rivals on record**: emcees who battled each other and share a track. Crew credits aren't spread to every member.

**Import from MusicBrainz** (Music tab, Releases): search an artist, tick their albums, EPs and singles, and import them with titles, years, tracklists, featured artists and covers from the Cover Art Archive. MusicBrainz is open data; the import keeps to its one-request-a-second limit and won't import the same release twice. Add Spotify or YouTube links afterwards to make tracks playable.

**Fans can suggest music** from /submit (Music tab): a record (title, artist, year, Spotify or YouTube link) or a crew (name, members). Suggestions land in the Inbox; accepting creates the release or crew, which you can then fill in from the Music tab.

**The vinyl player** sits in the bottom-right corner and keeps playing while visitors browse. The record spins with the music, with the cover as its label and the tonearm dropping onto it. Tracks with a YouTube video play in YouTube's player inside the card, so everyone hears the full song, with an "Open in Spotify" link underneath when the track has one. Tracks only on Spotify play in Spotify's player; Spotify gives full songs only to Premium listeners logged in on that browser on a computer, and 30-second previews to everyone else (the card says so when that happens). The site's Play buttons and the record play and pause either player. Play a whole release, a single track, or a crew's releases; the queue moves on by itself when a track ends. Tap the record to play or pause. Its little tonearm swings onto the record when a song starts and travels toward the label as the song plays; the card pops up when you press Play, and on close the arm lifts back before the card drops away. The expand button opens the **turntable view**: a full-screen deck where the record spins at 33⅓ with the cover as its label, the tonearm drops onto the outer groove and creeps toward the label as the song plays, and the queue, controls and player sit beside it. Escape or the shrink button goes back to the small card without stopping the music.

**Full songs from YouTube, found automatically.** The hourly job looks up YouTube videos for tracks that have none (`npm run match:youtube`, `src/ytmatch.js`). It only takes a video it's sure about: the song title and artist must match, the official "Artist - Topic" upload wins, the length must be within a few seconds of the track's length from MusicBrainz, it must allow embedding, and live versions, covers, remixes, sped-up, slowed, karaoke and instrumental uploads are skipped (unless the track title says so). Tracks with no match are tried again after 30 days. YouTube search costs 100 of the 10,000 free daily quota units, so matching keeps to its own budget, `YT_MATCH_DAILY_UNITS` (default 3000 units, about 29 searches a day), and battle collection keeps the rest. In admin, **Find on YouTube** on a release searches its empty tracks right away; videos found this way carry an **auto** tag (click it to check the video) until you paste a different link. MusicBrainz imports also bring in the release's Spotify album link and each track's length.

## Emcee profiles

Admin, **Emcees** tab, **Profile** on any row: add a photo (drag and zoom to crop it square; it's resized to 600 × 600 in the browser and stored in the database, about 30–60 KB each), a photo credit, a bio, a hometown, the year they started battling, and links to their Facebook, Instagram, YouTube, Spotify, TikTok and X. Profiles show the photo on the emcee page, on emcee cards, in head to head and in link previews. Merging a duplicate keeps whichever profile details only the duplicate had.

Use photos you're allowed to share (a league's promo photo, or one the emcee sent) and credit them.

## Launch checklist

The site already has: gzip compression, security headers, real 404 pages (so search engines drop dead links), `robots.txt`, a `sitemap.xml` of every battle, emcee, league, tournament and event, an icon for browser tabs and phone home screens, and an About page with a removal-request form (requests land in the Inbox).

Things only you can do:

1. **Admin password online**: make sure `ADMIN_PASSWORD_HASH` (and `JWT_SECRET`) are set on Render, then log in at `/admin` on the live site to confirm.
2. **GitHub Actions secrets**: `DATABASE_URL` and `YOUTUBE_API_KEY`, so new battles keep arriving every hour.
3. **Fill in the basics**: league hometowns (Leagues tab), a few events, and photos and bios for the best-known emcees.
4. **Search engines**: add the site to Google Search Console and submit `https://<your site>/sitemap.xml`.
5. **Optional**: a custom domain (set `PUBLIC_URL` to it on Render), and Render's paid plan if the free plan's sleep (about 30–60 seconds to wake after 15 idle minutes) gets in the way.

## Leagues map

The Leagues page opens with an interactive map of the Philippines: each league sits on its hometown. Scroll the mouse wheel or trackpad over the map, pinch, double-click or use + and − to zoom, and drag to move (with a little momentum), or jump to Luzon, Central Luzon & Manila, Visayas or Mindanao. Tap a pin (or a league in the list beside it) to see the leagues based there.

Set a league's hometown in the admin, Leagues tab, under **Hometown**: pick a suggestion like "Mabalacat, Pampanga", or type any town and fill in **Exact map spot** (latitude, longitude, province) for towns that aren't suggested. The outline is drawn from Natural Earth (public domain) by `scripts/make-ph-map.mjs`, so it needs no map service.

## Events and the map

- **Admin, Events tab**: add a show with its date, time, league, venue, city, the league's post and poster links, notes, and the card (one matchup per line, "A vs B", & for teams). Visitors can also send events from /submit; they arrive in the Inbox.
- **Event pages** (/events/…) show the card. Once a league uploads a battle from it (same emcees, same league, from 3 days before to 8 months after the show), the matchup links to the video by itself.
- **/events** lists what's coming up and past events by year; the home page and league pages get a "Coming up" row.
- **/map** puts leagues (set a league's **Home city** in the Leagues tab) and events on a map of the Philippines. Cities come from a built-in list (`src/places.js`) so no paid map service is needed; type exact coordinates on an event if the city center isn't close enough. Map tiles are CARTO's dark style over OpenStreetMap, free with credit for a site this size.

## Discovery

(The server and the collector apply the schema on start, so new tables arrive with a deploy; `npm run migrate` still works by hand.)


- **Head to head** (/compare): two emcees side by side (battles, 1v1 record, win rate, views, years, leagues), every time they met, and the opponents they both faced with each one's results. Linked from emcee pages ("Compare with another emcee") and one-on-one battle pages ("Head to head").
- **Trending this week** on the home page: battles ranked by views gained a day over the last week. The collector saves each video's view count once a day (`video_view_history`) and checks battles from the last 45 days daily; older ones weekly. Brand-new battles without two days of history use their average views a day since upload.
- **Most viewed** order on the Battles page.
- **Typo-tolerant search**: close spellings still find the emcee ("lhipkrm" finds Lhipkram) using Postgres trigram matching, with a "Did you mean" heading.

## Submissions from visitors

Visitors can send things without an account:

- **Missing battle** (/submit): a YouTube link, optionally the names and league.
- **Who won**: "Know who won?" on a battle page without a result.
- **Name fix**: "Fix this name" on an emcee page.
- **Anything else**: "Report a problem" on a battle page, or the link in the footer.

They land in the admin **Inbox** tab (the number shows how many are waiting). You can edit before accepting; accepting applies it right away:

- a missing battle is fetched from YouTube and added (the league comes from the channel when it's one of your sources, otherwise from what you pick)
- a result sets the winner, a name fix renames the emcee (their page address stays the same)
- a message is just marked done

Spam guards: a hidden field that only bots fill in, and a limit of 8 per hour and 30 per day per visitor. Visitors' IP addresses are never stored, only a one-way hash used for the limit.

## Link previews

When a link is shared on Facebook, Messenger, Discord or X, the server fills in that page's title, description and picture (`server/meta.js`): battles show their thumbnail and matchup, emcees their battle count and leagues, leagues their description and banner, tournaments their champion. Pages without their own picture use `web/public/og.png`. Check a link with Facebook's Sharing Debugger (developers.facebook.com/tools/debug), which also refreshes Facebook's cached preview. Previews only work on the built site (`npm run build`, online), not in `npm run web`.

## Put it online (Render, free)

One Render web service runs the API and serves the site (`npm run build` then `npm start`). `render.yaml` sets it up.

1. On your computer: `npm run set-admin-password`, then copy `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` from `.env` (without the quotes). Delete those two lines from `.env` afterwards if you want to keep using the admin without a login locally.
2. render.com → **New → Blueprint** → pick this repo. Fill in `DATABASE_URL`, `YOUTUBE_API_KEY`, `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH`. `JWT_SECRET` is generated for you.
3. Render builds and deploys on every push to `main`. The free plan sleeps after 15 minutes without visits; the first visit after that takes about a minute.

Online, the admin always needs the login.

## Next

Deploy (Neon + Render + Vercel), then Phase 2: community submissions.

## Transcripts

`npm run transcribe` (started by `.github/workflows/transcribe.yml`, up to four hours a run, until the day's budget is used) writes a transcript for each battle, the 20 battles gaining the most views a day first (at least 100), then most viewed down to least viewed. Gemini opens the public YouTube link itself; nothing is downloaded. It needs `GEMINI_API_KEY`, locally in `.env` and as a GitHub Actions secret.

- **Checks:** a transcript is held back when lines are missing, one side is absent, a line repeats too often, or a second listen to a three-minute sample matches less than `TRANSCRIBE_MIN_AGREEMENT` (default 0.6). Held ones are retried twice, a day apart.
- **Fan fixes:** each line has a Fix button. The next run listens to that moment again and applies the fix when it hears the fan's wording; unclear ones stay in the Inbox. Words from accepted fixes are given to Gemini for later battles.
- **Endings:** a text-only check finds where the last round ends, so judging and outros are their own part (rounds 99 and 98).
- **Models:** the free tier allows about 20 requests per model per day, resetting at midnight Pacific. Listening uses `GEMINI_MODEL` and text questions `GEMINI_TEXT_MODEL`, each a comma-separated list worked through in order.
- **Budget:** `TRANSCRIBE_DAILY_MINUTES` of video a day (default 420).
- **Admin:** the Transcripts tab shows progress and can hide one.

## Automatic facts and music

After each transcript, `npm run transcribe` also reads it (`src/facts.js`):

- **Winner:** read from the judging text, then confirmed by listening to the announcement again with the names swapped. Both agree: saved, with a link to that moment. Otherwise it goes to the Inbox. An existing result is never replaced.
- **Summary** of two or three sentences, and **name-drops** of emcees, crews and releases.
- **Events:** created when at least three battles of a league state the same event date in their titles or descriptions. Names and dates must appear in the text. Deleted events stay deleted.

`npm run music` (`src/discography.js`, `.github/workflows/music.yml`) builds discographies: MusicBrainz first, then the songs distributors put on YouTube ("Artist - Topic" channels), whose descriptions state title, artists, album, year and producer. Same-named artists are only used when they are clearly the Philippine act. Confirmed channels, and YouTube links on emcee and crew pages, are re-read daily for new songs. YouTube searches stay within `YT_DISCOGRAPHY_DAILY_UNITS` (default 2500). Deleted releases stay deleted.

New releases come from Apple's public catalog (`src/applemusic.js`, iTunes Search API, no key, about 20 calls a minute): each emcee and crew is looked up once by name and confirmed by AI, then all confirmed artists are checked daily for new records with exact dates and full tracklists. Apple's artwork may only be used to promote the music, next to a link to it, so release pages keep their "Listen on Apple Music" button.
