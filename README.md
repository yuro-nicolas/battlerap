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

## Re-run the parser

After the parser or a league's title pattern changes, re-read every video you haven't approved or rejected yet:

```bash
npm run reparse
```

It costs no YouTube quota and prints how the counts changed.

## Schedule it

`.github/workflows/collect.yml` runs the collector every 2 hours on GitHub Actions.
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

## Next

Admin login and the review queue, then the public pages (battle archive, emcee profiles, league pages, search).
