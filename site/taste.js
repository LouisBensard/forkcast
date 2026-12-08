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

// The next card: the dish that teaches the most about this diner.
// - The first ANCHOR_CARDS cards are everyday dishes (familiar 3): easy to answer, and they set the base.
// - Then each taste item is worth more when the game is unsure about it: an item seen on k cards is
//   worth 1 / (1 + k), plus a bonus when the votes on it disagree (loved one pasta, disliked another).
//   Proteins, dishes and desserts count more than cuisines and flavors.
// - Less familiar dishes count less, by the diner's openness (see openness below).
// - A card the diner skipped ("never tried") taught little: its items count as half seen.
// - A small random part keeps every game different; a repeat of the last card's cuisine costs a bit.
export const ANCHOR_CARDS = 8;
const LIGHT_GROUPS = new Set(["Cuisines", "Flavors"]);
const ITEM_WEIGHT = Object.fromEntries(
  RATING_GROUPS.flatMap((group) => group.items.map((item) => [item, LIGHT_GROUPS.has(group.title) ? 0.6 : 1])),
);

// How unsure the game is about one taste item. seen: cards that showed it. points: the votes on them.
function uncertainty(seen, points) {
  const spread = points.length > 1 ? (Math.max(...points) - Math.min(...points)) / 4 : 0; // 0 to 1
  return 1 / (1 + seen) + 0.5 * spread;
}

// How open the diner is to dishes they may not know, from 0.15 to 1. It starts at 0.5. A liked or
// loved dish that is not an everyday one raises it; a disliked one lowers it, "never tried" more.
export function openness(shown, votes, skipped) {
  let open = 0.5;
  for (const dish of shown) {
    if (skipped.has(dish.id)) open -= 0.15;
    const kind = votes[dish.id]?.kind;
    if (!kind || dish.familiar === 3) continue;
    if (kind === "love" || kind === "like") open += 0.1;
    if (kind === "nope") open -= 0.1;
  }
  return Math.min(1, Math.max(0.15, open));
}

// What a card is worth, by how familiar the dish is.
function familiarFactor(familiar, open) {
  if (familiar === 3) return 1;
  if (familiar === 2) return 0.6 + 0.4 * open;
  return open;
}

// shown: the cards so far, in order. votes: { [dishId]: { kind } }. Cards in shown with no vote yet
// (the preloaded ones) count as seen.
export function nextDish(shown, votes = {}, skipped = new Set(), dishes = DISHES, random = Math.random) {
  const seen = {};
  const points = {};
  for (const dish of shown) {
    const vote = votes[dish.id];
    for (const tag of dish.tags) {
      seen[tag] = (seen[tag] ?? 0) + (skipped.has(dish.id) ? 0.5 : 1);
      if (vote) (points[tag] ??= []).push(VOTE_POINTS[vote.kind]);
    }
  }
  const open = openness(shown, votes, skipped);
  const anchorsOnly = shown.length < ANCHOR_CARDS;
  const shownIds = new Set(shown.map((dish) => dish.id));
  const last = shown.at(-1);
  let best = null;
  let bestScore = -Infinity;
  for (const dish of dishes) {
    if (shownIds.has(dish.id)) continue;
    if (anchorsOnly && dish.familiar !== 3) continue;
    let score = dish.tags.reduce(
      (sum, tag) => sum + (ITEM_WEIGHT[tag] ?? 1) * uncertainty(seen[tag] ?? 0, points[tag] ?? []),
      0,
    );
    score *= familiarFactor(dish.familiar, open);
    if (last && dish.cuisine === last.cuisine) score -= 0.5;
    score += random() * 0.3;
    if (score > bestScore) [best, bestScore] = [dish, score];
  }
  return best;
}

// ---------- favorites order ----------
// Two items rated 5 say nothing about which one the diner picks. "This or that?" questions put the
// top items of each group in order: chicken before beef.
export const FAVORITE_GROUPS = ["Proteins", "Dishes", "Desserts", "Cuisines"];
export const FAVORITES_PER_GROUP = 3;

// The items to put in order: per group, the items rated 4 or 5, best rating first, at most 3.
export function favoriteCandidates(ratings) {
  return RATING_GROUPS.filter((group) => FAVORITE_GROUPS.includes(group.title))
    .map((group) => ({
      title: group.title,
      items: group.items
        .filter((item) => (ratings[item] ?? 3) >= 4)
        .sort((a, b) => ratings[b] - ratings[a])
        .slice(0, FAVORITES_PER_GROUP),
    }))
    .filter((group) => group.items.length >= 2);
}

// Binary insertion: the ordered list grows one item at a time, so 3 items need at most 3 questions.
// Two items with different ratings are ordered by rating, without a question.
// items: best rating first, as favoriteCandidates gives them.
export function createSorter(items, ratings) {
  return { items, ratings, sorted: items.slice(0, 1), next: 1, lo: 0, hi: 1 };
}

// The next question, [new item, placed item], or null when the order is complete.
export function sorterQuestion(sorter) {
  while (sorter.next < sorter.items.length) {
    if (sorter.lo >= sorter.hi) {
      sorter.sorted.splice(sorter.lo, 0, sorter.items[sorter.next]);
      sorter.next += 1;
      sorter.lo = 0;
      sorter.hi = sorter.sorted.length;
      continue;
    }
    const candidate = sorter.items[sorter.next];
    const placed = sorter.sorted[Math.floor((sorter.lo + sorter.hi) / 2)];
    const diff = sorter.ratings[candidate] - sorter.ratings[placed];
    if (diff === 0) return [candidate, placed];
    sorterAnswer(sorter, diff > 0);
  }
  return null;
}

// preferNew: the diner picked the new item over the placed one.
export function sorterAnswer(sorter, preferNew) {
  const mid = Math.floor((sorter.lo + sorter.hi) / 2);
  if (preferNew) sorter.hi = mid;
  else sorter.lo = mid + 1;
}

// The order so far. Items not asked about yet follow, by rating.
export function sorterResult(sorter) {
  return [...sorter.sorted, ...sorter.items.slice(sorter.next)];
}

// favorites: { [group title]: [item, …] }, best first. Items no longer rated 4 or 5 drop out.
export function currentFavorites(favorites = {}, ratings = {}) {
  const result = {};
  for (const title of FAVORITE_GROUPS) {
    const items = (favorites[title] ?? []).filter((item) => (ratings[item] ?? 3) >= 4);
    if (items.length >= 2) result[title] = items;
  }
  return result;
}
