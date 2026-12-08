import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { buildUserText } from "../site/claude.js";
import { DISHES } from "../site/dishes.js";
import {
  ANCHOR_CARDS,
  DECK_SIZE,
  createSorter,
  currentFavorites,
  favoriteCandidates,
  sorterAnswer,
  sorterQuestion,
  sorterResult,
  RATING_KEYS,
  learnRatings,
  nextDish,
  leftOut,
  openness,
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

test("the ingredients left out are listed most often first, for the hard no list", () => {
  const votes = { a: { kind: "like", without: ["bacon", "cheese"] }, d: { kind: "like", without: ["cheese"] } };
  assert.deepEqual(leftOut(votes), ["cheese", "bacon"]);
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

test("every dish says how familiar it is", () => {
  for (const dish of DISHES) assert.ok([1, 2, 3].includes(dish.familiar), dish.id);
});

test("the next card covers new taste items, not ones already seen", () => {
  const pool = [
    { id: "p1", familiar: 3, cuisine: "A", tags: ["pasta", "pork"] },
    { id: "p2", familiar: 3, cuisine: "B", tags: ["pasta", "pork"] },
    { id: "s1", familiar: 3, cuisine: "C", tags: ["sushi", "fish"] },
  ];
  assert.equal(nextDish([pool[0]], { p1: { kind: "like" } }, new Set(), pool, fixed).id, "s1");
});

test("a skipped card counts as only half seen", () => {
  const pool = [
    { id: "p1", familiar: 3, cuisine: "A", tags: ["pasta", "pork"] },
    { id: "s1", familiar: 3, cuisine: "C", tags: ["sushi"] },
    { id: "p2", familiar: 3, cuisine: "B", tags: ["pasta", "pork"] },
  ];
  // Voted: pasta and pork are each worth 1/2, so p2 (1) ties with s1 (1) and the first one wins.
  assert.equal(nextDish([pool[0]], { p1: { kind: "like" } }, new Set(), pool, fixed).id, "s1");
  // Skipped: they are each worth 1/1.5, so p2 (1.33) beats s1 (1).
  assert.equal(nextDish([pool[0]], {}, new Set(["p1"]), pool, fixed).id, "p2");
});

test("the game opens with everyday dishes", () => {
  const shown = [];
  const votes = {};
  while (shown.length < ANCHOR_CARDS) {
    const dish = nextDish(shown, votes, new Set(), DISHES, fixed);
    shown.push(dish);
    votes[dish.id] = { kind: "like" };
  }
  assert.deepEqual(shown.filter((dish) => dish.familiar !== 3).map((dish) => dish.id), []);
});

test("mixed votes on an item make the game ask about it again", () => {
  const shown = [
    { id: "a", familiar: 3, cuisine: "A", tags: ["pasta"] },
    { id: "b", familiar: 3, cuisine: "B", tags: ["pasta"] },
    { id: "c", familiar: 3, cuisine: "C", tags: ["steak"] },
    { id: "d", familiar: 3, cuisine: "D", tags: ["steak"] },
  ];
  const pool = [...shown, { id: "pasta3", familiar: 3, cuisine: "E", tags: ["pasta"] }, { id: "steak3", familiar: 3, cuisine: "F", tags: ["steak"] }];
  const votes = { a: { kind: "love" }, b: { kind: "nope" }, c: { kind: "like" }, d: { kind: "like" } };
  assert.equal(nextDish(shown, votes, new Set(), pool, fixed).id, "pasta3");
});

test("'never tried' makes the game more careful with adventurous dishes; liking them opens it up", () => {
  const unusual = [
    { id: "x", familiar: 2, tags: [] },
    { id: "y", familiar: 1, tags: [] },
  ];
  assert.equal(openness([], {}, new Set()), 0.5);
  assert.ok(openness(unusual, {}, new Set(["x", "y"])) < 0.5);
  assert.ok(openness(unusual, { x: { kind: "like" }, y: { kind: "love" } }, new Set()) > 0.5);
});

test("a diner who likes everything sees every taste item in one game of 30 cards", () => {
  const shown = [];
  const votes = {};
  while (shown.length < DECK_SIZE) {
    const dish = nextDish(shown, votes, new Set(), DISHES, fixed);
    shown.push(dish);
    votes[dish.id] = { kind: "like" };
  }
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

// Answers every question like a diner whose true order is `truth`, best first. Returns the questions.
function runSorter(items, ratings, truth) {
  const sorter = createSorter(items, ratings);
  const asked = [];
  for (let question = sorterQuestion(sorter); question; question = sorterQuestion(sorter)) {
    asked.push(question);
    sorterAnswer(sorter, truth.indexOf(question[0]) < truth.indexOf(question[1]));
  }
  return { asked, order: sorterResult(sorter) };
}

test("favorites: per group, the items rated 4 or 5, best first, at most 3", () => {
  const ratings = { chicken: 5, beef: 5, pork: 4, duck: 4, fish: 4, lamb: 2, Thai: 5 };
  assert.deepEqual(favoriteCandidates(ratings), [{ title: "Proteins", items: ["beef", "chicken", "pork"] }]);
});

test("chicken and beef both 5: one question puts them in the diner's order", () => {
  const ratings = { chicken: 5, beef: 5 };
  const { asked, order } = runSorter(["beef", "chicken"], ratings, ["chicken", "beef"]);
  assert.deepEqual(asked, [["chicken", "beef"]]);
  assert.deepEqual(order, ["chicken", "beef"]);
});

test("items with different ratings are ordered without a question", () => {
  const ratings = { chicken: 5, beef: 4, pork: 4 };
  const { asked, order } = runSorter(["chicken", "beef", "pork"], ratings, ["chicken", "pork", "beef"]);
  assert.deepEqual(asked, [["pork", "beef"]]);
  assert.deepEqual(order, ["chicken", "pork", "beef"]);
});

test("4 tied items take at most 5 questions and end in the diner's order", () => {
  const items = ["beef", "chicken", "pork", "duck"];
  const ratings = { beef: 5, chicken: 5, pork: 5, duck: 5 };
  const truth = ["duck", "chicken", "beef", "pork"];
  const { asked, order } = runSorter(items, ratings, truth);
  assert.ok(asked.length <= 5, String(asked.length));
  assert.deepEqual(order, truth);
});

test("skipping the rest keeps the order so far, then the others by rating", () => {
  const sorter = createSorter(["beef", "chicken", "pork"], { beef: 5, chicken: 5, pork: 5 });
  sorterQuestion(sorter);
  assert.deepEqual(sorterResult(sorter), ["beef", "chicken", "pork"]);
});

test("a favorite rated down to 3 drops out of the order", () => {
  const favorites = { Proteins: ["chicken", "beef", "pork"], Cuisines: ["Thai", "Italian"] };
  const ratings = { chicken: 5, beef: 5, pork: 3, Thai: 4, Italian: 2 };
  assert.deepEqual(currentFavorites(favorites, ratings), { Proteins: ["chicken", "beef"] });
});

test("Claude gets the favorites order", () => {
  const text = buildUserText({ favorites: { Proteins: ["chicken", "beef"] } }, {});
  assert.match(text, /Favorites, best first:\n- Proteins: chicken > beef/);
});
