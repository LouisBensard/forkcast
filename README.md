# Forkcast

Snap a restaurant menu. Get what to order, ranked for your taste.

1. **Swipe 30 dishes.** Right if you would order it, left if not, up if you love it, down if it's
   just OK, or "never tried". **Yes, but…** likes a dish without some of its parts (pizza, no
   cheese). The first 8 cards are everyday dishes. After that, each card comes from a pool of 60
   and tests what the game is least sure about: taste items not seen yet, or items with mixed
   votes. Adventurous dishes (kimchi stew, tartare) come only if you like less common food, and
   less after each "never tried". Forkcast turns the swipes into 0–5 ratings for proteins, dishes,
   five kinds of dessert, cuisines and flavors, and puts what you left out (cheese) on your
   "never put this on my plate" list. Then it shows it all so you can fix anything and add
   allergies. Claude also gets the dishes by name ("likes pizza margherita, without cheese").
   **This or that?** When two of your top items tie (chicken 5, beef 5), at most 6 quick questions
   put them in order. Claude gets "Proteins: chicken > beef" and breaks close calls with it.
2. **Snap the menu.** Up to 4 photos (one per page). Optional: a max price per dish, things to
   avoid today, and your mood ("something light").
3. **Get the ranking.** Claude reads every dish and scores it for you. Top picks are the 3 best
   scores, highest first, and the whole menu is ranked the same way. "Sort & filter" is closed by default
   and shows what is active in one line. Change the sort, budget, course or today's exclusions and
   the list updates at once, with no new API call. Hidden dishes go to "Filtered out" with the
   reason, so you never miss one by surprise.
4. **Ask for it without.** When a hard no or today's exclusion can be left out of a dish (cheese on
   a pizza, egg on a ramen), the dish stays on the list with what to tell the waiter, for example
   "Order it: No mozzarella". Only dishes where it is core (cheese in cacio e pepe) are hidden.
5. **Rate what you ate.** Tap "I'll order this" on a dish. Next time you open the app, it asks how
   it was. Rated meals go to Claude first: they are the strongest evidence of your taste, stronger
   than swipes on stock photos.

## Run it locally

```bash
npm start     # serves site/ at http://localhost:8000 (python3 http.server)
npm test      # unit tests, Node's built-in runner, no dependencies
```

Open the app, set your taste, then add your Anthropic API key or an invite code in Settings (the
gear icon).
No key yet? Tap **Try a sample menu**: it shows a sample Italian menu, with no API call.

**On your phone:** connect the phone to the same Wi-Fi as the Mac and open
`http://<mac-ip>:8000`. Get the IP with `ipconfig getifaddr en0`. In Safari, use
Share → Add to Home Screen for a full-screen app.

## API key or invite code

There are two ways to scan:

- **Your own key.** The phone calls the Anthropic API directly. The key is stored in
  `localStorage`, in this browser on this phone only, and is sent only to `api.anthropic.com`. The
  page loads no third-party scripts, so no outside code runs next to the key.
- **An invite code.** The phone sends the photos and the code to the Forkcast server, a Vercel
  Function ([api/scan.js](api/scan.js), logic in [server/proxy.js](server/proxy.js)). The server
  checks the code, builds the Claude request itself (fixed prompt, known models only) and calls
  Anthropic with the owner's key. The key is a Vercel environment variable: it never reaches a
  phone and is never in the repo. Only the live site may call the server (CORS).

The invite field shows in Settings once `PROXY_URL` in [site/claude.js](site/claude.js) is set.
Always set a monthly spend limit at platform.claude.com: it is the hard cap if a code leaks.

### Set up the Forkcast server on Vercel (free Hobby plan)

1. Sign up at vercel.com with GitHub, on the Hobby plan.
2. Add New → Project → import the `forkcast` repo. Framework preset: Other. No build command.
3. Before you deploy, add these environment variables:
   - `ANTHROPIC_API_KEY`: the key. Mark it **Sensitive**.
   - `INVITE_CODES`: the codes, comma-separated, for example `anna-7f3k,ben-q9x2`.
4. Deploy. The server is at `https://<project>.vercel.app/api/scan`. Put that URL in `PROXY_URL`.
5. To add or remove a code, change `INVITE_CODES` and redeploy.

Vercel takes at most 4.5 MB per request. The phone shrinks each photo to fit 750 KB (2048 px, or
smaller when needed), so 4 photos stay near 4 MB once encoded. The function may run 60 s
([vercel.json](vercel.json)). The Hobby plan is for non-commercial use.

## Which model, and what it costs

Choose the model in Settings. One scan is one API call: the photos plus your profile go in, a JSON
ranking of every dish comes out. **Output tokens drive the cost and the wait**, because Claude
writes a line for every dish. So each dish carries only what the app shows or filters on (no
printed description, no menu section), the reason is at most 12 words, and thinking is off where
the model allows it. Effort is always `low`.

Estimates for a typical scan, not measured yet. Each photo is shrunk to at most 2048 px on the
phone, about 4k input tokens per page. Each dish is about 70 output tokens.

| Model | Price (in / out per 1M tokens) | Thinking | 1 page, ~30 dishes | 20 scans a month |
|---|---|---|---|---|
| **Haiku 5.5** (default) | $0.10 / $0.50 | off | ~$0.002 | ~$0.04 |
| Sonnet 5.5 | $2 / $10 | off | ~$0.03 | ~$0.70 |
| Opus 5.5 | $4 / $20 | low (cannot be off) | ~$0.08 | ~$1.60 |

The app shows the real token count, cost and seconds under every result, and keeps a running total
on the scan screen and in Settings ("Spent on Claude"). The total counts failed calls that the API
still billed, for example a refusal.

**Choice: Haiku 5.5, thinking off.** Ranking 30 dishes against an explicit profile is an easy task.
The quality comes from the profile: rated meals, swipes and ratings. A bigger model adds little
there, but it costs 40× more and is slower. Switch to Opus 5.5 for handwritten, dim or
foreign-script menus, where reading is the hard part. Always confirm allergies with the waiter.

Sonnet and Opus calls turn on the API's refusal fallback (`fallbacks: "default"`): if a safety
check declines a request, the API retries it on another model in the same call. Haiku has no
fallback.

## How it works

```
phone browser  ──photos + taste profile + your key──▶  api.anthropic.com/v1/messages
      ▲                                                          │  (vision + JSON schema)
      └────────── every dish: price, tags, score, reason ◀───────┘

phone browser  ──photos + profile + invite code──▶  Vercel /api/scan  ──+ owner's key──▶  Anthropic
```

- [site/claude.js](site/claude.js): the prompt, the JSON schema, the request and the cost
  estimate. Claude returns every dish with a price, ingredients, tags from a fixed list, a 0–100
  score, a short reason and a "don't miss" flag. The fixed tags let the phone filter (dairy, pork,
  spicy…) without a new call. It uses `fetch`, not the Anthropic SDK, so the page needs no build
  step and no CDN script.
- [site/filters.js](site/filters.js): which dishes to hide (hard no's, today's exclusions, budget),
  and when to show "ask for it without" instead.
- [site/dishes.js](site/dishes.js) and [site/taste.js](site/taste.js): the 60 swipe dishes, each
  tagged with the taste items it stands for, the parts you may leave out and how familiar it is.
  The next card is the one the game learns the most from (see `nextDish`). A taste item's rating
  is the average of the
  votes on its dishes (love 5, like 4, meh 3, nope 1); "without cheese" counts as a 1 for cheesy.
  Items no swiped dish carries stay at 3. `favoriteCandidates` and the sorter order tied top items
  with the fewest "This or that?" questions.
- [site/dish-photos.json](site/dish-photos.json): one photo per dish, the lead image of its
  Wikipedia article, free licenses only, with the author and license shown on each card.
  [scripts/dish-photos.mjs](scripts/dish-photos.mjs) rebuilds it: run
  `node scripts/dish-photos.mjs` after you change the dish list.
- [site/app.js](site/app.js): the screens (taste, settings, scan, loading, results) and the
  filters. The taste profile, settings, last result, orders and spend total live in
  `localStorage`. Photos are shrunk on the phone before upload.
- [server/proxy.js](server/proxy.js): the invite-code server (see above).
- [tests/](tests/): prompt, request, headers, error, schema, cost, filter, ranking, learning, deck,
  favorites and server tests, with a fake `fetch`.

## Deploy

Live at **https://louisbensard.com/forkcast/**.

[.github/workflows/pages.yml](.github/workflows/pages.yml) runs the tests and publishes `site/` to
GitHub Pages on every push to `main`. It stamps the commit id into asset URLs (`?v=__V__`), so
phones never mix cached old files with new ones. The repo is public and holds no secrets: a user's
own key stays on their phone, and the owner's key stays in Vercel.
