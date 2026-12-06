// The taste profile: what the diner rates, how the swipe game picks its cards, and how swipes
// turn into ratings.

import { DISHES } from "./dishes.js?v=__V__";

export const RATING_GROUPS = [
  { title: "Proteins", items: ["beef", "pork", "chicken", "lamb", "duck", "fish", "shellfish", "tofu", "eggs"] },
  {
    title: "Dishes",
    items: [
      "pasta", "pizza", "burgers", "steak", "salads", "soups", "curries", "noodles & ramen",
      "sushi", "tacos", "sandwiches", "rice dishes", "stews & braises", "dumplings",
      "grilled dishes", "fried food", "raw dishes (tartare, crudo)",
    ],
  },
  {
    title: "Desserts",
    items: ["chocolate", "fruit desserts", "creamy desserts", "pastries & cakes", "ice cream & sorbet"],
  },
  {
    title: "Cuisines",
    items: [
      "Italian", "French", "Japanese", "Chinese", "Thai", "Indian", "Mexican", "Korean",
      "Vietnamese", "Middle Eastern", "Spanish", "American",
    ],
  },
  {
    title: "Flavors",
    items: ["spicy", "rich & creamy", "fresh & light", "sweet", "sour & tangy", "smoky", "cheesy", "garlicky", "herby"],
  },
];

export const RATING_KEYS = RATING_GROUPS.flatMap((group) => group.items);

export const DECK_SIZE = 30;
export const MIN_SWIPES_TO_FINISH = 12;

// What one swipe says about every taste item the dish stands for (0–5 scale, 3 = neutral).
export const VOTE_POINTS = { love: 5, like: 4, meh: 3, nope: 1 };

// "Yes, but without cheese" says the diner does not want the taste item that ingredient brings.
export const INGREDIENT_TAGS = {
  cheese: ["cheesy"],
  cream: ["rich & creamy"],
  "sour cream": ["rich & creamy"],
  chili: ["spicy"],
  "chili paste": ["spicy"],
  "hot sauce": ["spicy"],
  garlic: ["garlicky"],
  cilantro: ["herby"],
  basil: ["herby"],
  mint: ["herby"],
  egg: ["eggs"],
  "raw egg": ["eggs"],
  bacon: ["pork"],
  pork: ["pork"],
  chorizo: ["pork"],
  shrimp: ["shellfish"],
  mussels: ["shellfish"],
  "raw fish": ["raw dishes (tartare, crudo)"],
};

export function neutralRatings() {
  return Object.fromEntries(RATING_KEYS.map((item) => [item, 3]));
}

// votes: { [dishId]: { kind: "love" | "like" | "meh" | "nope", without: ["cheese", …] } }.
// Skipped dishes ("never tried") are not in it.
// Each taste item gets the average of the votes on the dishes that carry it, rounded. A dish liked
// "without cheese" counts as a 1 for "cheesy". Items no swiped dish carries stay neutral (3).
export function learnRatings(votes, dishes = DISHES) {
  const points = {};
  for (const dish of dishes) {
    const vote = votes[dish.id];
    if (!vote) continue;
    const unwanted = new Set((vote.without ?? []).flatMap((ingredient) => INGREDIENT_TAGS[ingredient] ?? []));
    for (const tag of new Set([...dish.tags, ...unwanted])) {
      (points[tag] ??= []).push(unwanted.has(tag) ? 1 : VOTE_POINTS[vote.kind]);
    }
  }
  const ratings = neutralRatings();
  for (const [tag, values] of Object.entries(points)) {
    if (tag in ratings) ratings[tag] = Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  }
  return ratings;
}

// Every ingredient the diner asked to leave out, most often first. They join the hard no list.
export function leftOut(votes) {
  const counts = {};
  for (const vote of Object.values(votes)) for (const item of vote.without ?? []) counts[item] = (counts[item] ?? 0) + 1;
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
}

// Dish names by vote, for Claude: "likes pizza margherita without cheese" says more than "pizza 4/5".
export function swipeSummary(votes, dishes = DISHES) {
  const byKind = { love: [], like: [], meh: [], nope: [] };
  for (const dish of dishes) {
    const vote = votes[dish.id];
    if (!vote) continue;
    const without = vote.without?.length ? ` (without ${vote.without.join(", ")})` : "";
    byKind[vote.kind].push(dish.name + without);
  }
  return { loved: byKind.love, liked: byKind.like, okay: byKind.meh, disliked: byKind.nope };
}

// The next card: the dish that tells us the most new things. A taste item seen on k earlier cards
// is worth 1 / (1 + k), so the deck covers every item fast instead of showing ten pastas.
// Cards the diner skipped ("never tried") taught nothing, so their items still count as unseen.
// A small random part keeps every game different; a repeat of the last card's cuisine costs a bit.
export function nextDish(shown, skipped = new Set(), dishes = DISHES, random = Math.random) {
  const seen = {};
  for (const dish of shown) {
    if (skipped.has(dish.id)) continue;
    for (const tag of dish.tags) seen[tag] = (seen[tag] ?? 0) + 1;
  }
  const shownIds = new Set(shown.map((dish) => dish.id));
  const last = shown.at(-1);
  let best = null;
  let bestScore = -Infinity;
  for (const dish of dishes) {
    if (shownIds.has(dish.id)) continue;
    let score = dish.tags.reduce((sum, tag) => sum + 1 / (1 + (seen[tag] ?? 0)), 0);
    if (last && dish.cuisine === last.cuisine) score -= 0.5;
    score += random() * 0.3;
    if (score > bestScore) [best, bestScore] = [dish, score];
  }
  return best;
}
