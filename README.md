# Forkcast

Snap a restaurant menu. Get what to order, ranked for your taste.

1. **Swipe 30 dishes.** Right if you would order it, left if not, up if you love it, down if it's
   just OK, or "never tried". **Yes, but…** likes a dish without some of its parts (pizza, no
   cheese). Each card is picked from a pool of 60 to cover the taste items you have not rated yet,
   so 30 cards cover all 52 items. Forkcast turns the swipes into 0–5 ratings for proteins, dishes,
   five kinds of dessert, cuisines and flavors, plus an "I usually ask without" list, then shows
   them so you can fix anything and add allergies and hard no's. Claude also gets the dishes by
   name ("likes pizza margherita, without cheese").
2. **Snap the menu.** Up to 4 photos (one per page). Optional: a max price per dish, things to
   avoid today, and your mood ("something light").
3. **Get the verdict.** Claude reads every dish and scores it for you. You get a one-line
   "order this", your top picks, the dishes you must not miss, and the whole menu ranked.
   Change the budget, the course or today's exclusions and the list updates at once, with no new
   API call. Hidden dishes go to "Filtered out" with the reason, so you never miss one by surprise.
4. **Ask for it without.** When a hard no, today's exclusion or an "ask without" item can be left
   out of a dish (cheese on a pizza, egg on a ramen), the dish stays on the list with what to tell
   the waiter, for example "Order it: No mozzarella". Only dishes where a hard no is core (cheese
   in cacio e pepe) are hidden. An "ask without" item never hides a dish; it only lowers the score.
5. **Rate what you ate.** Tap "I'll order this" on a dish. Next time you open the app, it asks how
   it was. Rated meals go to Claude first: they are the strongest evidence of your taste, stronger
   than swipes on stock photos.

## Run it locally

```bash
npm start     # serves site/ at http://localhost:8000 (python3 http.server)
npm test      # unit tests, Node's built-in runner, no dependencies
```

Open the app, set your taste, then add your Anthropic API key in Settings (the gear icon).
No key yet? Tap **Try a sample menu**: it shows a sample Italian menu, with no API call.

**On your phone:** connect the phone to the same Wi-Fi as the Mac and open
`http://<mac-ip>:8000`. Get the IP with `ipconfig getifaddr en0`. In Safari, use
Share → Add to Home Screen for a full-screen app.

## Your API key

Forkcast has no server. The phone calls the Anthropic API directly with your own key.

- The key is stored in `localStorage`, in this browser on this phone only. It is sent only to
  `api.anthropic.com`. It is never in the repo.
- The page loads no third-party scripts, so no outside code runs next to the key.
- Each person who opens the site needs their own key. Nobody can use yours.
- Set a monthly spend limit on the key at platform.claude.com, in case the phone is lost.

## Which model, and what it costs

Choose the model in Settings. One scan is one API call: the photos plus your profile go in, a JSON
ranking of every dish comes out. **Output tokens drive the cost and the wait**, because Claude
writes a line for every dish. So each dish carries only what the app shows or filters on (no
printed description, no menu section), the reason is at most 12 words, and thinking is off where
the model allows it. Effort is always `low`.

Estimates for a typical scan, not measured yet. Each photo is shrunk to 2048 px on the phone,
about 4k input tokens per page. Each dish is about 70 output tokens.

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
```

- [site/claude.js](site/claude.js): the prompt, the JSON schema, the request and the cost
  estimate. Claude returns every dish with a price, ingredients, tags from a fixed list, a 0–100
  score, a short reason and a "don't miss" flag. The fixed tags let the phone filter (dairy, pork,
  spicy…) without a new call. It uses `fetch`, not the Anthropic SDK, so the page needs no build
  step and no CDN script.
- [site/filters.js](site/filters.js): which dishes to hide (hard no's, today's exclusions, budget),
  and when to show "ask for it without" instead.
- [site/dishes.js](site/dishes.js) and [site/taste.js](site/taste.js): the 60 swipe dishes, each
  tagged with the taste items it stands for and the parts you may leave out. The next card is the
  one that covers the most taste items not seen yet. A taste item's rating is the average of the
  votes on its dishes (love 5, like 4, meh 3, nope 1); "without cheese" counts as a 1 for cheesy.
  Items no swiped dish carries stay at 3.
- [site/dish-photos.json](site/dish-photos.json): one photo per dish, the lead image of its
  Wikipedia article, free licenses only, with the author and license shown on each card.
  [scripts/dish-photos.mjs](scripts/dish-photos.mjs) rebuilds it: run
  `node scripts/dish-photos.mjs` after you change the dish list.
- [site/app.js](site/app.js): the screens (taste, settings, scan, loading, results) and the
  filters. The taste profile, settings, last result, orders and spend total live in
  `localStorage`. Photos are shrunk on the phone before upload.
- [tests/](tests/): prompt, request, headers, error, schema, cost, filter, learning and deck tests,
  with a fake `fetch`.

## Deploy

Live at **https://louisbensard.com/forkcast/**.

[.github/workflows/pages.yml](.github/workflows/pages.yml) runs the tests and publishes `site/` to
GitHub Pages on every push to `main`. It stamps the commit id into asset URLs (`?v=__V__`), so
phones never mix cached old files with new ones. The repo is public and holds no secrets: each
user's key stays on their own phone.
