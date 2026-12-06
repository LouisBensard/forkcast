import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { buildUserText } from "../site/claude.js";
import { DISHES } from "../site/dishes.js";
import { RATING_GROUPS, learnRatings, swipeSummary } from "../site/taste.js";

const PHOTOS = JSON.parse(readFileSync(new URL("../site/dish-photos.json", import.meta.url)));
const KEYS = RATING_GROUPS.flatMap((group) => group.items);

const D = [
  { id: "a", name: "Carbonara", tags: ["pasta", "pork"] },
  { id: "b", name: "Lasagna", tags: ["pasta", "beef"] },
  { id: "c", name: "Ribs", tags: ["pork"] },
];

test("the deck has 50 dishes with unique ids", () => {
  assert.equal(DISHES.length, 50);
  assert.equal(new Set(DISHES.map((dish) => dish.id)).size, 50);
});

test("every dish tag is a taste item, and every taste item has a dish", () => {
  for (const dish of DISHES) for (const tag of dish.tags) assert.ok(KEYS.includes(tag), `${dish.id}: ${tag}`);
  const covered = new Set(DISHES.flatMap((dish) => dish.tags));
  assert.deepEqual(KEYS.filter((key) => !covered.has(key)), []);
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
  const ratings = learnRatings({ a: "like" }, D);
  assert.equal(ratings.pasta, 4);
  assert.equal(ratings.pork, 4);
  assert.equal(ratings.beef, 3);
});

test("ratings average the votes on every dish that carries the item", () => {
  const ratings = learnRatings({ a: "love", b: "nope", c: "nope" }, D);
  assert.equal(ratings.pasta, 3); // (5 + 1) / 2
  assert.equal(ratings.pork, 3); // (5 + 1) / 2
  assert.equal(ratings.beef, 1);
});

test("all taste items are in the learned ratings", () => {
  assert.deepEqual(Object.keys(learnRatings({}, D)).sort(), [...KEYS].sort());
});

test("swipe summary lists dish names by vote and leaves out skipped dishes", () => {
  assert.deepEqual(swipeSummary({ a: "love", c: "nope" }, D), { loved: ["Carbonara"], liked: [], disliked: ["Ribs"] });
});

test("Claude gets the swiped dishes", () => {
  const text = buildUserText({ swipes: { loved: ["Carbonara"], liked: ["Sushi"], disliked: ["Ribs"] } }, {});
  assert.match(text, /Dishes they love: Carbonara/);
  assert.match(text, /Dishes they like: Sushi/);
  assert.match(text, /Dishes they dislike: Ribs/);
});
