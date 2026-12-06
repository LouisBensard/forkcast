// The taste profile: what the diner rates, and how swipes turn into ratings.

import { DISHES } from "./dishes.js?v=__V__";

export const RATING_GROUPS = [
  { title: "Proteins", items: ["beef", "pork", "chicken", "lamb", "duck", "fish", "shellfish", "tofu", "eggs"] },
  {
    title: "Dishes",
    items: [
      "pasta", "pizza", "burgers", "steak", "salads", "soups", "curries", "noodles & ramen",
      "sushi", "tacos", "sandwiches", "rice dishes", "stews & braises", "dumplings",
      "grilled dishes", "fried food", "raw dishes (tartare, crudo)", "desserts",
    ],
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

// What one swipe says about every taste item the dish stands for (0–5 scale, 3 = neutral).
export const VOTE_POINTS = { love: 5, like: 4, nope: 1 };

export function neutralRatings() {
  const ratings = {};
  for (const group of RATING_GROUPS) for (const item of group.items) ratings[item] = 3;
  return ratings;
}

// votes: { [dishId]: "love" | "like" | "nope" }. Skipped dishes ("never tried") are not in it.
// Each taste item gets the average of the votes on the dishes that carry it, rounded.
// Items no swiped dish carries stay neutral (3).
export function learnRatings(votes, dishes = DISHES) {
  const points = {};
  for (const dish of dishes) {
    const value = VOTE_POINTS[votes[dish.id]];
    if (value == null) continue;
    for (const tag of dish.tags) (points[tag] ??= []).push(value);
  }
  const ratings = neutralRatings();
  for (const [tag, values] of Object.entries(points)) {
    ratings[tag] = Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  }
  return ratings;
}

// Dish names by vote, for Claude: "loves carbonara" says more than "pasta 5/5".
export function swipeSummary(votes, dishes = DISHES) {
  const byVote = { love: [], like: [], nope: [] };
  for (const dish of dishes) if (votes[dish.id]) byVote[votes[dish.id]].push(dish.name);
  return { loved: byVote.love, liked: byVote.like, disliked: byVote.nope };
}
