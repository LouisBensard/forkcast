# Forkcast

Snap a restaurant menu. Get what to order, ranked for your taste.

1. **Swipe 50 dishes.** Right if you would order it, left if not, up if you love it, or "never
   tried". Forkcast turns the swipes into 0–5 ratings for proteins, dishes, cuisines and flavors,
   then shows them so you can fix anything and add allergies and hard no's. You can edit it all
   later, or play again. Claude also gets the dishes you loved, liked and disliked by name.
2. **Snap the menu.** Up to 4 photos (one per page). Optional: a max price per dish, things to
   avoid today, and your mood ("something light").
3. **Get the verdict.** Claude reads every dish and scores it for you. You get a one-line
   "order this", your top picks, the dishes you must not miss, and the whole menu ranked.
   Change the budget, the course or today's exclusions and the list updates at once, with no new
   API call. Hidden dishes go to "Filtered out" with the reason, so you never miss one by surprise.
4. **Ask for it without.** When a hard no or today's exclusion can be left out of a dish (cheese on
   a pizza, egg on a ramen), the dish stays on the list with what to tell the waiter, for example
   "Order it: No mozzarella". Only dishes where it is core (cheese in cacio e pepe) are hidden.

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

Choose the model and the thinking effort in Settings. One scan is one API call: the photos plus
your profile go in, a JSON ranking of every dish comes out. **Output tokens drive the cost**,
because Claude writes a line for every dish.

Estimates for a typical scan. Each photo is shrunk to 2048 px on the phone, which is about
2.5k–4k input tokens per page. Each dish is about 80 output tokens.

| Model | Price (in / out per 1M tokens) | 1 page, ~30 dishes | 2 pages, ~60 dishes | 20 scans a month |
|---|---|---|---|---|
| **Opus 5.5** (default) | $4 / $20 | ~$0.09 | ~$0.17 | ~$2 |
| Sonnet 5.5 | $2 / $10 | ~$0.05 | ~$0.08 | ~$1 |
| Haiku 5.5 | $0.10 / $0.50 | ~$0.002 | ~$0.004 | ~$0.05 |

These numbers are estimates. The app shows the real token count and cost under every result, so
you can measure them on real menus.

**Choice: Opus 5.5 at low effort.** Menus are hard input: small print, bad light, handwriting,
foreign languages, dishes that do not list their ingredients. Opus reads them best and infers
hidden ingredients (butter in a risotto, fish sauce in a curry) best. That matters for the
allergy filter. At about 10 cents a scan, the price difference is small for one person.
If a scan feels too slow at the table, switch to Sonnet 5.5. Use Haiku only if cost matters more
than accuracy.

Opus and Sonnet calls turn on the API's refusal fallback (`fallbacks: "default"`): if a safety
check declines a request, the API retries it on another model in the same call.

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
- [site/dishes.js](site/dishes.js) and [site/taste.js](site/taste.js): the 50 swipe dishes, each
  tagged with the taste items it stands for. A taste item's rating is the average of the votes on
  its dishes (love 5, like 4, nope 1); items no swiped dish carries stay at 3.
- [site/dish-photos.json](site/dish-photos.json): one photo per dish, the lead image of its
  Wikipedia article, free licenses only, with the author and license shown on each card.
  [scripts/dish-photos.mjs](scripts/dish-photos.mjs) rebuilds it: run
  `node scripts/dish-photos.mjs` after you change the dish list.
- [site/app.js](site/app.js): the screens (taste, settings, scan, loading, results) and the
  filters. The taste profile, settings and last result live in `localStorage`. Photos are shrunk
  on the phone before upload.
- [tests/](tests/): prompt, request, headers, error, schema and filter tests, with a fake `fetch`.

## Deploy

[.github/workflows/pages.yml](.github/workflows/pages.yml) runs the tests on every push to `main`.
It publishes `site/` to GitHub Pages only when you start it by hand: Actions → Pages → Run
workflow. It stamps the commit id into asset URLs (`?v=__V__`), so phones never mix cached old
files with new ones. In the repo settings, set Pages → Source to "GitHub Actions" once.

Pages on a private repo needs a paid GitHub plan (Pro or higher). On the free plan, make the repo
public first. The repo holds no secrets: each user's key stays on their own phone.
