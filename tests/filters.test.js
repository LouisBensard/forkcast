import assert from "node:assert/strict";
import { test } from "node:test";

import { activeAsk, hiddenReason, matches, rankItems } from "../site/filters.js";

function dish(overrides) {
  return {
    name: "Dish",
    english_name: null,
    ingredients: [],
    tags: [],
    price: 20,
    conflict: null,
    modification: null,
    ...overrides,
  };
}

const PIZZA = dish({
  name: "Pizza margherita",
  ingredients: ["dough", "tomato", "mozzarella", "basil"],
  tags: ["vegetarian", "dairy", "gluten"],
  modification: { ask: "No mozzarella", resolves: ["dairy"] },
});
const RISOTTO = dish({ name: "Risotto", ingredients: ["rice", "parmesan", "butter"], tags: ["dairy"] });

test("a dish whose hard no can be left out stays visible", () => {
  assert.equal(hiddenReason(PIZZA, { hardNo: ["dairy"] }), null);
});

test("it shows what to tell the waiter", () => {
  assert.equal(activeAsk(PIZZA, { hardNo: ["dairy"] }), "No mozzarella");
  assert.equal(activeAsk(PIZZA, { avoid: ["Dairy "] }), "No mozzarella");
});

test("no ask when the diner no longer filters on that term", () => {
  assert.equal(activeAsk(PIZZA, { hardNo: [], avoid: [] }), null);
});

test("a dish where the hard no is core is hidden", () => {
  assert.equal(hiddenReason(RISOTTO, { hardNo: ["dairy"] }), "Never: dairy");
});

test("a change that fixes one term does not fix another", () => {
  assert.equal(hiddenReason(PIZZA, { avoid: ["gluten"] }), "Avoiding gluten today");
});

test("Claude's conflict always hides the dish", () => {
  const fritto = dish({ conflict: "Contains shellfish", modification: { ask: "x", resolves: ["shellfish"] } });
  assert.equal(hiddenReason(fritto, { hardNo: ["shellfish"] }), "Contains shellfish");
});

test("budget hides pricier dishes, dishes without a price stay", () => {
  assert.equal(hiddenReason(dish({ price: 40 }), { maxPrice: 30 }), "Over your budget");
  assert.equal(hiddenReason(dish({ price: null }), { maxPrice: 30 }), null);
});

test("terms match tags, group words and plural ingredient words", () => {
  assert.ok(matches(dish({ tags: ["pork"] }), "meat"));
  assert.ok(matches(dish({ tags: ["egg"] }), "eggs"));
  assert.ok(matches(dish({ ingredients: ["button mushrooms"] }), "mushrooms"));
  assert.ok(!matches(dish({ ingredients: ["graham cracker"] }), "ham"));
});

test("olives do not match olive oil", () => {
  assert.ok(!matches(dish({ ingredients: ["sea bass", "olive oil"] }), "olives"));
  assert.ok(matches(dish({ ingredients: ["olive oil", "kalamata olives"] }), "olives"));
});

test("dishes rank by score, highest first, whatever the menu order", () => {
  const items = [
    { id: "1", score: 78, standout: false },
    { id: "2", score: 92, standout: false },
    { id: "3", score: 85, standout: false },
  ];
  assert.deepEqual(rankItems(items).map((item) => item.id), ["2", "3", "1"]);
});

test("on equal scores, a 'Don't miss' dish goes first, then menu order", () => {
  const items = [
    { id: "1", score: 80, standout: false },
    { id: "2", score: 80, standout: false },
    { id: "3", score: 80, standout: true },
  ];
  assert.deepEqual(rankItems(items).map((item) => item.id), ["3", "1", "2"]);
});
