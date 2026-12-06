import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { buildUserText } from "../site/claude.js";
import { DISHES } from "../site/dishes.js";
import {
  DECK_SIZE,
  RATING_KEYS,
  learnRatings,
  nextDish,
  preferWithout,
  swipeSummary,
} from "../site/taste.js";

const PHOTOS = JSON.parse(readFileSync(new URL("../site/dish-photos.json", import.meta.url)));

const D = [
  { id: "a", name: "Carbonara", cuisine: "Italian", tags: ["pasta", "pork"], ingredients: ["bacon", "cheese"] },
  { id: "b", name: "Lasagna", cuisine: "Italian", tags: ["pasta", "beef"], ingredients: [] },
  { id: "c", name: "Ribs", cuisine: "American", tags: ["pork"], ingredients: [] },
  { id: "d", name: "Pizza", cuisine: "Italian", tags: ["pizza", "cheesy"], ingredients: ["cheese"] },
];
const fixed = () => 0; // no randomness in tests

test("the pool has more dishes than one game, with unique ids", () => {
  assert.ok(DISHES.length > DECK_SIZE);
  assert.equal(new Set(DISHES.map((dish) => dish.id)).size, DISHES.length);
});

test("every dish tag is a taste item, and every taste item has a dish", () => {
  for (const dish of DISHES) for (const tag of dish.tags) assert.ok(RATING_KEYS.includes(tag), `${dish.id}: ${tag}`);
  const covered = new Set(DISHES.flatMap((dish) => dish.tags));
  assert.deepEqual(RATING_KEYS.filter((key) => !covered.has(key)), []);
});

test("every dish has parts to leave out for the 'Yes, but…' button", () => {
  for (const dish of DISHES) assert.ok(dish.ingredients.length > 0, dish.id);
});

test("every dish has a free Wikimedia photo with a credit", () => {
  for (const dish of DISHES) {
    const photo = PHOTOS[dish.id];
    assert.ok(photo, dish.id);
    assert.match(photo.src, /^https:\/\/[a-z.]*wikimedia\.org\//);
    assert.ok(photo.author && photo.license && photo.page, dish.id);
  }
});

test("liked dishes raise their items to 4, untouched items stay 3", () => {
  const ratings = learnRatings({ a: { kind: "like" } }, D);
  assert.equal(ratings.pasta, 4);
  assert.equal(ratings.pork, 4);
  assert.equal(ratings.beef, 3);
});

test("ratings average the votes on every dish that carries the item", () => {
  const ratings = learnRatings({ a: { kind: "love" }, b: { kind: "nope" }, c: { kind: "nope" } }, D);
  assert.equal(ratings.pasta, 3); // (5 + 1) / 2
  assert.equal(ratings.pork, 3); // (5 + 1) / 2
  assert.equal(ratings.beef, 1);
});

test("a 'meh' pulls items toward neutral", () => {
  const ratings = learnRatings({ a: { kind: "love" }, b: { kind: "meh" } }, D);
  assert.equal(ratings.pasta, 4); // (5 + 3) / 2
});

test("pizza without cheese: pizza is liked, cheesy is not", () => {
  const ratings = learnRatings({ d: { kind: "like", without: ["cheese"] } }, D);
  assert.equal(ratings.pizza, 4);
  assert.equal(ratings.cheesy, 1);
});

test("the ingredients left out become 'prefers without', most often first", () => {
  const votes = { a: { kind: "like", without: ["bacon", "cheese"] }, d: { kind: "like", without: ["cheese"] } };
  assert.deepEqual(preferWithout(votes), ["cheese", "bacon"]);
});

test("all taste items are in the learned ratings", () => {
  assert.deepEqual(Object.keys(learnRatings({}, D)).sort(), [...RATING_KEYS].sort());
});

test("swipe summary lists dish names by vote, with what to leave out", () => {
  const votes = { a: { kind: "love" }, b: { kind: "meh" }, c: { kind: "nope" }, d: { kind: "like", without: ["cheese"] } };
  assert.deepEqual(swipeSummary(votes, D), {
    loved: ["Carbonara"],
    liked: ["Pizza (without cheese)"],
    okay: ["Lasagna"],
    disliked: ["Ribs"],
  });
});

test("the next card covers new taste items, not ones already seen", () => {
  const pool = [
    { id: "p1", cuisine: "A", tags: ["pasta", "pork"] },
    { id: "p2", cuisine: "B", tags: ["pasta", "pork"] },
    { id: "s1", cuisine: "C", tags: ["sushi", "fish"] },
  ];
  assert.equal(nextDish([pool[0]], new Set(), pool, fixed).id, "s1");
});

test("a skipped card does not count as seen", () => {
  const pool = [
    { id: "p1", cuisine: "A", tags: ["pasta", "pork"] },
    { id: "p2", cuisine: "B", tags: ["pasta", "pork", "spicy"] },
    { id: "s1", cuisine: "C", tags: ["sushi", "fish"] },
  ];
  assert.equal(nextDish([pool[0]], new Set(["p1"]), pool, fixed).id, "p2");
});

test("one game of 30 cards covers every taste item", () => {
  const shown = [];
  while (shown.length < DECK_SIZE) shown.push(nextDish(shown, new Set(), DISHES, fixed));
  const covered = new Set(shown.flatMap((dish) => dish.tags));
  assert.deepEqual(RATING_KEYS.filter((key) => !covered.has(key)), []);
  assert.equal(new Set(shown.map((dish) => dish.id)).size, DECK_SIZE);
});

test("Claude gets the swiped dishes", () => {
  const swipes = { loved: ["Carbonara"], liked: ["Pizza (without cheese)"], okay: ["Lasagna"], disliked: ["Ribs"] };
  const text = buildUserText({ swipes }, {});
  assert.match(text, /Dishes they love: Carbonara/);
  assert.match(text, /Dishes they like: Pizza \(without cheese\)/);
  assert.match(text, /Dishes they find just OK: Lasagna/);
  assert.match(text, /Dishes they dislike: Ribs/);
});
