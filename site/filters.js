// Decides which dishes to hide, on the phone, without a new API call.

// Words the diner uses → tags Claude returns (see TAGS in claude.js).
export const TERM_TAGS = {
  meat: ["beef", "pork", "chicken", "lamb", "duck"],
  eggs: ["egg"],
  "tree nuts": ["nuts"],
  nuts: ["nuts", "peanuts"],
};

// Ingredients whose name starts with the word but are a different food.
const NOT_THE_SAME = { olive: ["olive oil"] };

const normal = (term) => term.trim().toLowerCase();

export function matches(item, term) {
  const tags = TERM_TAGS[normal(term)] ?? [normal(term)];
  if (tags.some((tag) => item.tags.includes(tag))) return true;
  const word = normal(term).replace(/s$/, "");
  let text = [item.name, item.english_name, ...item.ingredients].join(" ").toLowerCase();
  for (const phrase of NOT_THE_SAME[word] ?? []) text = text.replaceAll(phrase, " ");
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}(e?s)?\\b`).test(text);
}

// True when Claude said the kitchen can leave this term out of the dish.
function removable(item, term) {
  return (item.modification?.resolves ?? []).map(normal).includes(normal(term));
}

// rules: { hardNo: [...], avoid: [...], maxPrice: number | null }
// Returns why the dish is hidden, or null if it passes every filter.
export function hiddenReason(item, { hardNo = [], avoid = [], maxPrice = null }) {
  if (item.conflict) return item.conflict;
  for (const term of hardNo) if (matches(item, term) && !removable(item, term)) return `Never: ${term}`;
  for (const term of avoid) if (matches(item, term) && !removable(item, term)) return `Avoiding ${term} today`;
  if (maxPrice != null && item.price != null && item.price > maxPrice) return "Over your budget";
  return null;
}

// What to tell the waiter, when the change fixes a term the diner still filters on. Else null.
export function activeAsk(item, { hardNo = [], avoid = [] }) {
  if (!item.modification) return null;
  const active = [...hardNo, ...avoid].some((term) => removable(item, term));
  return active ? item.modification.ask : null;
}

// Best match first: highest score, then a "Don't miss" dish, then menu order (the sort is stable).
export function rankItems(items) {
  return [...items].sort((a, b) => b.score - a.score || b.standout - a.standout);
}
