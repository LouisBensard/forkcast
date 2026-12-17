// Reads menu photos with Claude and scores every dish against one diner's taste profile.
// Two ways to call Claude: the phone calls the Anthropic API directly with the diner's own key, or
// it sends the photos and an invite code to the Forkcast server (server/proxy.js), which uses the
// owner's key.

export const API_URL = "https://api.anthropic.com/v1/messages";
// The Forkcast server on Vercel. When empty, the app hides the invite code.
export const PROXY_URL = "https://forkcast-sigma-eight.vercel.app/api/scan";
export const API_VERSION = "2026-10-21";
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

// USD per 1M tokens. Source: Anthropic price list, 2026-11 (Haiku: prompts up to 100K tokens).
// Speed: thinking is off where the model allows it (a menu ranking needs no long reasoning), and effort
// is low. Opus 5.5 cannot turn thinking off, so it is the slowest.
export const MODELS = {
  "claude-haiku-5-5": {
    label: "Haiku 5.5 · fastest, about $0.002 a scan",
    input: 0.1,
    output: 0.5,
    fallback: false,
    thinking: { type: "disabled" },
  },
  "claude-sonnet-5-5": {
    label: "Sonnet 5.5 · about $0.03 a scan",
    input: 2,
    output: 10,
    fallback: true,
    thinking: { type: "between_tools" }, // no tools here, so no thinking
  },
  "claude-opus-5-5": {
    label: "Opus 5.5 · best at hard-to-read menus, about $0.08",
    input: 4,
    output: 20,
    fallback: true,
  },
};
export const DEFAULT_MODEL = "claude-haiku-5-5";
export const EFFORT = "low";

// Fixed vocabulary, so the phone can filter dishes without another API call.
export const TAGS = [
  "beef", "pork", "chicken", "lamb", "duck", "fish", "shellfish", "egg", "tofu",
  "vegetarian", "vegan",
  "dairy", "gluten", "nuts", "peanuts", "soy", "sesame",
  "spicy", "fried", "raw", "sweet",
  "starter", "main", "side", "dessert", "to_share",
];
export const COURSE_TAGS = ["starter", "main", "side", "dessert"];

const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] };

// Output tokens are most of the cost and the wait, and every key repeats once per dish. So each
// dish carries only what the phone shows or filters on: no printed description, no menu section.
const ITEM_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    english_name: NULLABLE_STRING,
    price: { anyOf: [{ type: "number" }, { type: "null" }] },
    ingredients: { type: "array", items: { type: "string" } },
    tags: { type: "array", items: { type: "string", enum: TAGS } },
    score: { type: "integer" },
    reason: { type: "string" },
    conflict: NULLABLE_STRING,
    modification: {
      anyOf: [
        {
          type: "object",
          properties: {
            ask: { type: "string" },
            resolves: { type: "array", items: { type: "string" } },
          },
          required: ["ask", "resolves"],
          additionalProperties: false,
        },
        { type: "null" },
      ],
    },
    standout: { type: "boolean" },
  },
  required: [
    "id", "name", "english_name", "price", "ingredients", "tags", "score", "reason", "conflict",
    "modification", "standout",
  ],
  additionalProperties: false,
};

export const RESULT_SCHEMA = {
  type: "object",
  properties: {
    restaurant: NULLABLE_STRING,
    cuisine: { type: "string" },
    currency: { type: "string" },
    items: { type: "array", items: ITEM_SCHEMA },
  },
  required: ["restaurant", "cuisine", "currency", "items"],
  additionalProperties: false,
};

export const SYSTEM_PROMPT = `You are Forkcast, a personal menu advisor. The diner is sitting in a restaurant \
and wants to decide fast. You get photos of the menu, the diner's taste profile, and their wishes \
for today. Read the whole menu and score every dish for this diner, so that they miss nothing good.

How to judge fit, strongest evidence first:
1. Past orders and how they rated them.
2. Dishes they loved, liked, found just OK, or disliked in the swipe game. "Liked X (without \
cheese)" means they like the dish but not that ingredient.
3. Their 0–5 ratings of proteins, dishes, desserts, cuisines and flavors.
4. Their favorites, best first, within one group. When two dishes fit equally well, the one with \
the higher favorite gets the higher score: "chicken > beef" puts a chicken dish above a similar \
beef dish.
Compare each menu dish to the closest dishes in that evidence.

Rules for the items list:
- Include every food item on every photo, desserts too. Leave out drinks. Keep menu order.
- id: "1", "2", "3", and so on. name: the name exactly as printed. english_name: an English \
translation if the menu is not in English, else null.
- price: the price as a plain number in the menu currency. If there are several sizes, use the \
smallest. If no price is shown, null.
- ingredients: the main ingredients, printed or strongly implied, lowercase, at most 6. Name the \
ones that matter for taste and allergies.
- tags: every tag from this list that applies: ${TAGS.join(", ")}. Exactly one of starter, main, \
side, dessert. Be careful with allergen tags (dairy, gluten, nuts, peanuts, soy, sesame): add them \
when the dish usually contains them.
- score: an integer from 0 to 100 for how well the dish fits this diner today, mood and budget \
included. The app ranks dishes by this score alone, highest first, so a dish the diner would \
rather eat must get a higher score. Spread the scores and avoid ties.
- modification: when a dish has something from "never eat" or "avoid today", \
check if the kitchen can leave that part out and the dish still works: a topping, a garnish, a \
side, a sauce, cheese on a pizza or a burger, egg on a ramen. If yes, set modification: ask is \
what to tell the waiter, short (for example "No mozzarella"), and resolves lists the exact words \
from the diner's lists that the change fixes. Score the dish as the diner would get it, with the \
change. Otherwise modification is null.
- conflict: a dish that has a "never eat" item that cannot be left out (it is the core of the \
dish, or it is cooked into the sauce or the dough) gets a score of 0 and a short conflict text \
that names the problem. Otherwise null.
- reason: at most 12 words, for this diner. Name the evidence when you can ("like the carbonara \
you loved").
- standout: true only for dishes the menu marks as a signature, house special or chef's pick, or \
dishes that are unusual for this kind of restaurant and a strong fit.

Then:
- currency: the currency symbol of the menu (for example "$", "€", "£"). cuisine: a few words.
- restaurant: the restaurant name if a photo shows it, else null.

If the photos do not show a menu, return an empty items list.`;

export class ScanError extends Error {
  // usage: what the failed call still cost, when the API answered.
  constructor(message, usage = null) {
    super(message);
    this.usage = usage;
  }
}

const LEVELS = { 5: "Loves", 4: "Likes", 3: "Neutral", 2: "Not keen", 1: "Dislikes", 0: "Hates" };
const ORDER_WORDS = { love: "loved it", like: "liked it", meh: "it was OK", nope: "did not like it" };

// Group ratings by level and leave out neutral (3), so the prompt stays short.
export function ratingsText(ratings = {}) {
  const lines = [];
  for (const level of [5, 4, 2, 1, 0]) {
    const names = Object.keys(ratings).filter((name) => ratings[name] === level);
    if (names.length) lines.push(`- ${LEVELS[level]} (${level}/5): ${names.join(", ")}`);
  }
  return lines.join("\n") || "- No strong preferences.";
}

// profile.orders: [{ name, restaurant, cuisine, rating }], newest first. Only rated ones are used.
export function ordersText(orders = []) {
  return orders
    .filter((order) => ORDER_WORDS[order.rating])
    .slice(0, 20)
    .map((order) => {
      const place = [order.restaurant, order.cuisine].filter(Boolean).join(", ");
      return `- ${order.name}${place ? ` (${place})` : ""}: ${ORDER_WORDS[order.rating]}`;
    })
    .join("\n");
}

export function buildUserText(profile = {}, today = {}) {
  const hardNo = profile.hard_no ?? [];
  const avoid = today.avoid ?? [];
  const notes = (profile.notes ?? "").trim();
  const mood = (today.mood ?? "").trim();
  const parts = [
    "DINER TASTE PROFILE",
    `Diet: ${profile.diet || "none"}`,
    `Never eat (allergies or hard no): ${hardNo.length ? hardNo.join(", ") : "nothing"}`,
  ];
  const orders = ordersText(profile.orders);
  if (orders) parts.push("Past orders, newest first:", orders);
  const swipes = profile.swipes;
  if (swipes?.loved?.length) parts.push(`Dishes they love: ${swipes.loved.join(", ")}`);
  if (swipes?.liked?.length) parts.push(`Dishes they like: ${swipes.liked.join(", ")}`);
  if (swipes?.okay?.length) parts.push(`Dishes they find just OK: ${swipes.okay.join(", ")}`);
  if (swipes?.disliked?.length) parts.push(`Dishes they dislike: ${swipes.disliked.join(", ")}`);
  parts.push("Ratings:", ratingsText(profile.ratings));
  const favorites = Object.entries(profile.favorites ?? {}).filter(([, items]) => items.length >= 2);
  if (favorites.length) {
    parts.push("Favorites, best first:", ...favorites.map(([group, items]) => `- ${group}: ${items.join(" > ")}`));
  }
  if (notes) parts.push(`Notes from the diner: ${notes}`);
  parts.push(
    "",
    "TODAY",
    `Avoid today: ${avoid.length ? avoid.join(", ") : "nothing extra"}`,
    `Budget per dish: ${today.max_price || "no limit"}`,
  );
  if (mood) parts.push(`Mood: ${mood}`);
  parts.push("", "Read the menu photos above and return the ranking.");
  return parts.join("\n");
}

// images: [{ mediaType: "image/jpeg", data: "<base64>" }]
export function buildRequest({ images, profile, today, model = DEFAULT_MODEL }) {
  const config = MODELS[model] ?? {};
  const body = {
    model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          ...images.map((image) => ({
            type: "image",
            source: { type: "base64", media_type: image.mediaType, data: image.data },
          })),
          { type: "text", text: buildUserText(profile, today) },
        ],
      },
    ],
    output_config: { effort: EFFORT, format: { type: "json_schema", schema: RESULT_SCHEMA } },
  };
  if (config.thinking) body.thinking = config.thinking;
  const betas = [];
  if (config.fallback) {
    // On a rare safety refusal, the API retries on another model in the same call.
    body.fallbacks = "default";
    betas.push(FALLBACK_BETA);
  }
  return { body, betas };
}

export function estimateCostUsd(model, inputTokens, outputTokens) {
  const prices = MODELS[model];
  if (!prices) return null;
  const usd = (inputTokens * prices.input + outputTokens * prices.output) / 1_000_000;
  return Math.round(usd * 10_000) / 10_000;
}

// What the call cost. The answering model sets the price: a fallback can answer on another model.
export function usageOf(message, requestedModel) {
  const model = MODELS[message.model] ? message.model : requestedModel;
  const { input_tokens: inputTokens = 0, output_tokens: outputTokens = 0 } = message.usage ?? {};
  return {
    model: message.model ?? requestedModel,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    est_cost_usd: estimateCostUsd(model, inputTokens, outputTokens),
  };
}

// The running total of what the diner spent on scans. tally: { usd, scans, since } or null.
export function addToTally(tally, usage, now = Date.now()) {
  const base = tally ?? { usd: 0, scans: 0, since: now };
  return { ...base, usd: base.usd + (usage?.est_cost_usd ?? 0), scans: base.scans + 1 };
}

// Turn an API message into the result the UI shows.
export function parseMessage(message, model) {
  const usage = usageOf(message, model);
  if (message.stop_reason === "refusal") throw new ScanError("Claude declined to read these photos.", usage);
  if (message.stop_reason === "max_tokens") {
    throw new ScanError("The menu is too long for one scan. Scan fewer pages at a time.", usage);
  }
  const text = message.content.find((block) => block.type === "text")?.text;
  if (!text) throw new ScanError("Claude sent back no answer. Try again.", usage);
  return { ...JSON.parse(text), usage };
}

function errorFor(status, apiMessage) {
  if (status === 401) return "Anthropic rejected your API key. Check it in Settings.";
  if (status === 403) return "This API key may not use this model. Check it in Settings.";
  if (status === 429) return "Rate limited by Anthropic. Wait a minute and try again.";
  if (status === 400) return `Anthropic rejected the request: ${apiMessage ?? "bad request"}`;
  if (status === 413) return "The photos are too large. Remove a page and try again.";
  if (status === 529 || status >= 500) return "Anthropic is busy right now. Try again in a moment.";
  return `Anthropic API error (${status}): ${apiMessage ?? "unknown"}`;
}

// With apiKey, the phone calls Anthropic. Without it, the invite code goes to the Forkcast server.
export async function scanMenu({ apiKey, invite, images, profile, today, model, fetchFn = fetch }) {
  let url;
  let init;
  if (apiKey) {
    const { body, betas } = buildRequest({ images, profile, today, model });
    const headers = {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": API_VERSION,
      // Needed for calls from a browser. The key is the diner's own and stays on their phone.
      "anthropic-dangerous-direct-browser-access": "true",
    };
    if (betas.length) headers["anthropic-beta"] = betas.join(",");
    url = API_URL;
    init = { headers, body: JSON.stringify(body) };
  } else {
    url = PROXY_URL;
    init = {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invite, images, profile, today, model }),
    };
  }

  let response;
  try {
    response = await fetchFn(url, { method: "POST", ...init, signal: AbortSignal.timeout(180_000) });
  } catch (error) {
    if (error.name === "TimeoutError") throw new ScanError("Claude took too long. Try again.");
    throw new ScanError(apiKey ? "No connection to Anthropic. Check your network." : "No connection to Forkcast. Check your network.");
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.warn("Scan error", response.status, response.headers.get("request-id"), json);
    if (json.error?.type === "forkcast") throw new ScanError(json.error.message);
    throw new ScanError(errorFor(response.status, json.error?.message));
  }
  return parseMessage(json, model ?? DEFAULT_MODEL);
}
