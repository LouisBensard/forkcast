// Reads menu photos with Claude and scores every dish against one diner's taste profile.
// The phone calls the Anthropic API directly with the diner's own key. No server.

export const API_URL = "https://api.anthropic.com/v1/messages";
export const API_VERSION = "2026-10-21";
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

// USD per 1M tokens. Source: Anthropic price list, 2026-11.
export const MODELS = {
  "claude-opus-5-5": { label: "Opus 5.5 · best reader", input: 4, output: 20, fallback: true },
  "claude-sonnet-5-5": { label: "Sonnet 5.5 · faster, half the price", input: 2, output: 10, fallback: true },
  "claude-haiku-5-5": { label: "Haiku 5.5 · almost free, less accurate", input: 0.1, output: 0.5, fallback: false },
};
export const DEFAULT_MODEL = "claude-opus-5-5";
export const EFFORTS = ["low", "medium", "high"];
export const DEFAULT_EFFORT = "low";

// Fixed vocabulary, so the phone can filter dishes without another API call.
export const TAGS = [
  "beef", "pork", "chicken", "lamb", "duck", "fish", "shellfish", "egg", "tofu",
  "vegetarian", "vegan",
  "dairy", "gluten", "nuts", "peanuts", "soy", "sesame",
  "spicy", "fried", "raw", "sweet",
  "starter", "main", "side", "dessert", "to_share",
];

const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] };

const ITEM_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    english_name: NULLABLE_STRING,
    section: { type: "string" },
    description: { type: "string" },
    price: { anyOf: [{ type: "number" }, { type: "null" }] },
    price_text: { type: "string" },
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
    "id", "name", "english_name", "section", "description", "price", "price_text",
    "ingredients", "tags", "score", "reason", "conflict", "modification", "standout",
  ],
  additionalProperties: false,
};

export const RESULT_SCHEMA = {
  type: "object",
  properties: {
    restaurant: NULLABLE_STRING,
    cuisine: { type: "string" },
    currency: { type: "string" },
    summary: { type: "string" },
    top_pick_ids: { type: "array", items: { type: "string" } },
    items: { type: "array", items: ITEM_SCHEMA },
  },
  required: ["restaurant", "cuisine", "currency", "summary", "top_pick_ids", "items"],
  additionalProperties: false,
};

export const SYSTEM_PROMPT = `You are Forkcast, a personal menu advisor. The diner is sitting in a restaurant \
and wants to decide fast. You get photos of the menu, the diner's taste profile, and their wishes \
for today. Read the whole menu and score every dish for this diner, so that they miss nothing good.

Rules for the items list:
- Include every food item on every photo, desserts too. Leave out drinks.
- Give each item a short unique id: "1", "2", "3", and so on, in menu order.
- name: the name exactly as printed. english_name: an English translation if the menu is not in \
English, else null.
- section: the menu heading the item is under (for example "Starters"). description: the printed \
description, or "" if there is none.
- price: the price as a plain number in the menu currency. If there are several sizes, use the \
smallest. If no price is shown, null. price_text: the price as printed, or "".
- ingredients: the main ingredients, printed or strongly implied by the dish, lowercase, at most 8.
- tags: every tag from this list that applies: ${TAGS.join(", ")}. Be careful with allergen tags \
(dairy, gluten, nuts, peanuts, soy, sesame): add them when the dish usually contains them.
- score: an integer from 0 to 100 for how well the dish fits this diner. Use the ratings: 5 means \
loves, 3 neutral, 0 dislikes. Spread the scores, so the best dishes stand out.
- modification: when a dish hits a "never eat" item or an "avoid today" item, check if the kitchen \
can leave that part out and the dish still works: a topping, a garnish, a side, a sauce, cheese \
on a pizza or a burger, egg on a ramen. If yes, set modification: ask is what to tell the waiter, \
short (for example "No mozzarella" or "No egg, sauce on the side"), and resolves lists the exact \
words from the diner's lists that the change fixes. Then score the dish as the diner would get \
it, with the change. Otherwise modification is null.
- conflict: a dish that hits a "never eat" item that cannot be left out (the item is the core of \
the dish, or it is cooked into the sauce or the dough) gets a score of 0 and a conflict text that \
names the problem. Otherwise conflict is null.
- reason: one short sentence (at most 15 words) that tells this diner why the score is high or low.
- standout: true only for dishes the menu marks as a signature, house special or chef's pick, or \
dishes that are unusual for this kind of restaurant and a strong fit. These are the dishes the \
diner must not miss.

Then:
- top_pick_ids: the ids of the 3 to 5 best dishes for today, best first. Respect today's budget \
and today's exclusions here.
- summary: at most 2 sentences that tell the diner what to order. If a starter or dessert is \
worth it, say so.
- currency: the currency symbol of the menu (for example "$", "€", "£"). cuisine: a few words.
- restaurant: the restaurant name if a photo shows it, else null.

If the photos do not show a menu, return an empty items list and say so in the summary.`;

export class ScanError extends Error {}

const LEVELS = { 5: "Loves", 4: "Likes", 3: "Neutral", 2: "Not keen", 1: "Dislikes", 0: "Hates" };

// Group ratings by level and leave out neutral (3), so the prompt stays short.
export function ratingsText(ratings = {}) {
  const lines = [];
  for (const level of [5, 4, 2, 1, 0]) {
    const names = Object.keys(ratings).filter((name) => ratings[name] === level);
    if (names.length) lines.push(`- ${LEVELS[level]} (${level}/5): ${names.join(", ")}`);
  }
  return lines.join("\n") || "- No strong preferences.";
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
    "Ratings:",
    ratingsText(profile.ratings),
  ];
  const swipes = profile.swipes;
  if (swipes?.loved?.length) parts.push(`Dishes they love: ${swipes.loved.join(", ")}`);
  if (swipes?.liked?.length) parts.push(`Dishes they like: ${swipes.liked.join(", ")}`);
  if (swipes?.disliked?.length) parts.push(`Dishes they dislike: ${swipes.disliked.join(", ")}`);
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
export function buildRequest({ images, profile, today, model = DEFAULT_MODEL, effort = DEFAULT_EFFORT }) {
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
    output_config: { effort, format: { type: "json_schema", schema: RESULT_SCHEMA } },
  };
  const betas = [];
  if (MODELS[model]?.fallback) {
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

// Turn an API message into the result the UI shows.
export function parseMessage(message, model) {
  if (message.stop_reason === "refusal") throw new ScanError("Claude declined to read these photos.");
  if (message.stop_reason === "max_tokens") {
    throw new ScanError("The menu is too long for one scan. Scan fewer pages at a time.");
  }
  const text = message.content.find((block) => block.type === "text")?.text;
  if (!text) throw new ScanError("Claude sent back no answer. Try again.");
  const result = JSON.parse(text);
  const { input_tokens: inputTokens, output_tokens: outputTokens } = message.usage;
  result.usage = {
    model: message.model,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    est_cost_usd: estimateCostUsd(model, inputTokens, outputTokens),
  };
  return result;
}

function errorFor(status, apiMessage) {
  if (status === 401) return "Anthropic rejected your API key. Check it in Settings.";
  if (status === 403) return "This API key may not use this model. Check it in Settings.";
  if (status === 429) return "Rate limited by Anthropic. Wait a minute and try again.";
  if (status === 400) return `Anthropic rejected the request: ${apiMessage ?? "bad request"}`;
  if (status === 529 || status >= 500) return "Anthropic is busy right now. Try again in a moment.";
  return `Anthropic API error (${status}): ${apiMessage ?? "unknown"}`;
}

export async function scanMenu({ apiKey, images, profile, today, model, effort, fetchFn = fetch }) {
  const { body, betas } = buildRequest({ images, profile, today, model, effort });
  const headers = {
    "content-type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": API_VERSION,
    // Needed for calls from a browser. The key is the diner's own and stays on their phone.
    "anthropic-dangerous-direct-browser-access": "true",
  };
  if (betas.length) headers["anthropic-beta"] = betas.join(",");

  let response;
  try {
    response = await fetchFn(API_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    if (error.name === "TimeoutError") throw new ScanError("Claude took too long. Try again.");
    throw new ScanError("No connection to Anthropic. Check your network.");
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.warn("Anthropic API error", response.status, response.headers.get("request-id"), json);
    throw new ScanError(errorFor(response.status, json.error?.message));
  }
  return parseMessage(json, body.model);
}
