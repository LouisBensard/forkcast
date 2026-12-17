// Forkcast phone UI. No framework: seven views, state in localStorage.

import { COURSE_TAGS, DEFAULT_MODEL, MODELS, PROXY_URL, addToTally, scanMenu } from "./claude.js?v=__V__";
import { activeAsk, hiddenReason, rankItems } from "./filters.js?v=__V__";
import {
  DECK_SIZE,
  MIN_SWIPES_TO_FINISH,
  RATING_GROUPS,
  RATING_KEYS,
  createSorter,
  currentFavorites,
  favoriteCandidates,
  learnRatings,
  neutralRatings,
  nextDish,
  leftOut,
  sorterAnswer,
  sorterQuestion,
  sorterResult,
  swipeSummary,
} from "./taste.js?v=__V__";

const DIETS = ["none", "vegetarian", "pescatarian", "vegan"];
const HARD_NO_OPTIONS = [
  "peanuts", "tree nuts", "shellfish", "fish", "dairy", "gluten", "eggs", "soy", "sesame",
  "pork", "beef", "alcohol", "mushrooms", "cilantro", "olives", "offal",
];
const AVOID_OPTIONS = ["meat", "pork", "beef", "fish", "shellfish", "dairy", "gluten", "fried", "spicy", "raw", "sweet", "eggs"];
const COURSES = [
  { value: "all", label: "All" },
  { value: "starter", label: "Starters" },
  { value: "main", label: "Mains" },
  { value: "side", label: "Sides" },
  { value: "dessert", label: "Desserts" },
];
const RATE_CHOICES = [
  ["love", "Loved it", "😍"],
  ["like", "Liked it", "👍"],
  ["meh", "It was OK", "😐"],
  ["nope", "Did not like it", "👎"],
];

const KEYS = {
  profile: "forkcast.profile",
  result: "forkcast.result",
  today: "forkcast.today",
  settings: "forkcast.settings",
  orders: "forkcast.orders",
  spend: "forkcast.spend",
};
// Version 1 saved Opus as the model. Version 2 moves everyone to the faster, cheaper default once.
const SETTINGS_VERSION = 2;
const MAX_ORDERS = 100;
const MAX_PHOTOS = 4;
// Photo size. 2048 px reads small print well. The invite-code server takes at most 4.5 MB per scan,
// so each photo must stay under PHOTO_BUDGET: 4 photos are about 4 MB once base64-encoded.
// A photo over budget is encoded again at the next smaller edge.
const PHOTO_EDGES = [2048, 1792, 1568, 1280, 1024]; // px, long edge
const PHOTO_BUDGET = 750_000; // bytes of JPEG per photo

// ---------- storage (never throws) ----------
function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: the app still works for this visit */
  }
}

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child != null) node.append(child);
  return node;
};

function showView(name) {
  document.activeElement?.blur(); // close the keyboard before its field disappears
  for (const view of document.querySelectorAll(".view")) view.hidden = view.id !== `view-${name}`;
  $("edit-taste").hidden = name === "profile" || !load(KEYS.profile);
  $("open-settings").hidden = name === "settings";
  document.body.dataset.view = name;
  $(`view-${name}`).scrollTop = 0;
}

// iOS moves the page up for the keyboard and can leave it there. The page never scrolls (see
// styles.css), so put it back once no field has the focus.
document.addEventListener("focusout", () => {
  setTimeout(() => {
    if (!document.activeElement?.matches("input, textarea, select")) window.scrollTo(0, 0);
  }, 100);
});

function defaultProfile() {
  return { diet: "none", hard_no: [], ratings: neutralRatings(), notes: "" };
}

// The saved profile. A test build had a second "ask without" list: its items join the hard no list.
function loadProfile() {
  const profile = load(KEYS.profile);
  if (!profile?.prefer_without) return profile;
  const { prefer_without: without, ...rest } = profile;
  return { ...rest, hard_no: [...new Set([...(rest.hard_no ?? []), ...without])] };
}

function renderChips(container, options, selected, onChange) {
  container.replaceChildren(
    ...options.map((option) => {
      const chip = el("button", { type: "button", className: "chip", textContent: option });
      chip.setAttribute("aria-pressed", String(selected.has(option)));
      chip.addEventListener("click", () => {
        if (selected.has(option)) selected.delete(option);
        else selected.add(option);
        chip.setAttribute("aria-pressed", String(selected.has(option)));
        onChange?.();
      });
      return chip;
    }),
  );
}

// Chips plus an "Add another" form. onChange gets the selected list.
function chipEditor(container, form, options, list, onChange) {
  const selected = new Set(list);
  const draw = () => renderChips(container, [...new Set([...options, ...selected])], selected, () => onChange([...selected]));
  draw();
  form.onsubmit = (event) => {
    event.preventDefault();
    const input = form.querySelector("input");
    const value = input.value.trim().toLowerCase();
    if (value) {
      selected.add(value);
      onChange([...selected]);
      draw();
    }
    input.value = "";
  };
}

function renderSegmented(container, options, current, onChange) {
  container.replaceChildren(
    ...options.map(({ value, label }) => {
      const button = el("button", { type: "button", textContent: label });
      button.setAttribute("aria-pressed", String(value === current));
      button.addEventListener("click", () => {
        for (const b of container.children) b.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        onChange(value);
      });
      return button;
    }),
  );
}

// $0.0018, $0.123, $1.23
function money(usd) {
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

// ---------- 0. swipe game: learn the taste from 30 dishes ----------
const PHOTOS = await fetch("dish-photos.json?v=__V__")
  .then((response) => response.json())
  .catch(() => ({}));
const SWIPE_OUT = { nope: [-1, 0], like: [1, 0], love: [0, -1], meh: [0, 1], skip: [0, 1] };
const STAMPS = { nope: "NOPE", like: "LIKE", love: "LOVE", meh: "MEH" };
let shown = []; // the cards in the order the game picked them
let position = 0;
let votes = {}; // { [dishId]: { kind, without } }
let skipped = new Set();
let busy = false;

function openIntro() {
  const preview = ["margherita", "sushi", "cheeseburger"];
  $("intro-photos").replaceChildren(
    ...preview.filter((id) => PHOTOS[id]).map((id) => el("img", { src: PHOTOS[id].src, alt: "" })),
  );
  $("intro-count").textContent = String(DECK_SIZE);
  showView("intro");
}

function startSwipes() {
  shown = [];
  position = 0;
  votes = {};
  skipped = new Set();
  busy = false;
  closeBut();
  drawDeck();
  showView("swipe");
}

function swipeCard(dish) {
  const photo = PHOTOS[dish.id];
  const credit = photo
    ? el("a", {
        className: "credit",
        href: photo.page,
        target: "_blank",
        rel: "noopener",
        textContent: `Photo: ${photo.author} · ${photo.license}`,
      })
    : null;
  return el(
    "article",
    { className: "swipe-card" },
    photo ? el("img", { src: photo.src, alt: dish.name, draggable: false }) : null,
    ...Object.entries(STAMPS).map(([kind, text]) => el("span", { className: `stamp ${kind}`, textContent: text })),
    el(
      "div",
      { className: "swipe-info" },
      el("h2", { textContent: dish.name }),
      el("p", { textContent: dish.cuisine }),
      credit,
    ),
  );
}

// Picks cards as the game goes: the current one, the one under it, and one to preload.
function fillDeck() {
  while (shown.length < Math.min(DECK_SIZE, position + 3)) {
    const dish = nextDish(shown, votes, skipped);
    if (!dish) break;
    shown.push(dish);
  }
}

function drawDeck() {
  fillDeck();
  if (position >= shown.length) return finishSwipes();
  const cards = shown.slice(position, position + 2).map(swipeCard);
  $("deck").replaceChildren(...cards.reverse()); // the top card is last in the DOM
  const next = shown[position + 2] && PHOTOS[shown[position + 2].id];
  if (next) new Image().src = next.src; // preload
  $("swipe-count").textContent = `${position + 1} / ${DECK_SIZE}`;
  $("swipe-bar").style.width = `${(position / DECK_SIZE) * 100}%`;
  $("swipe-undo").disabled = position === 0;
  $("swipe-finish").hidden = Object.keys(votes).length < MIN_SWIPES_TO_FINISH;
  dragTopCard($("deck").lastElementChild);
}

function vote(kind, without = []) {
  const card = $("deck").lastElementChild;
  if (busy || !card) return;
  busy = true;
  const [x, y] = SWIPE_OUT[kind];
  card.style.transition = "transform 0.28s ease-in, opacity 0.28s ease-in";
  card.style.transform = `translate(${x * 140}vw, ${y * 120}vh) rotate(${x * 24}deg)`;
  card.style.opacity = "0";
  const dish = shown[position];
  if (kind === "skip") {
    skipped.add(dish.id);
    delete votes[dish.id];
  } else {
    skipped.delete(dish.id);
    votes[dish.id] = { kind, without };
  }
  setTimeout(() => {
    position += 1;
    busy = false;
    drawDeck();
  }, 280);
}

function undoSwipe() {
  if (busy || position === 0) return;
  position -= 1;
  delete votes[shown[position].id];
  skipped.delete(shown[position].id);
  drawDeck();
}

// Drag the top card: right = like, left = nope, up = love, down = meh.
function dragTopCard(card) {
  let start = null;
  const stamp = (kind, value) => {
    const node = card.querySelector(`.stamp.${kind}`);
    if (node) node.style.opacity = String(Math.min(1, Math.max(0, value)));
  };
  card.addEventListener("pointerdown", (event) => {
    if (busy || event.target.closest("a")) return;
    start = { x: event.clientX, y: event.clientY };
    card.setPointerCapture(event.pointerId);
    card.style.transition = "none";
  });
  card.addEventListener("pointermove", (event) => {
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    const vertical = Math.abs(dy) > Math.abs(dx);
    stamp("like", vertical ? 0 : dx / 100);
    stamp("nope", vertical ? 0 : -dx / 100);
    stamp("love", vertical ? -dy / 100 : 0);
    stamp("meh", vertical ? dy / 100 : 0);
  });
  const release = (event) => {
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    start = null;
    const vertical = Math.abs(dy) > Math.abs(dx);
    if (vertical && dy < -100) return vote("love");
    if (vertical && dy > 100) return vote("meh");
    if (dx > 100) return vote("like");
    if (dx < -100) return vote("nope");
    card.style.transition = "transform 0.2s ease-out";
    card.style.transform = "";
    for (const kind of Object.keys(STAMPS)) stamp(kind, 0);
  };
  card.addEventListener("pointerup", release);
  card.addEventListener("pointercancel", release);
}

// "Yes, but…": like the dish, without some of its parts.
const butPicked = new Set();

function openBut() {
  if (busy || !shown[position]) return;
  butPicked.clear();
  $("but-dish").textContent = shown[position].name;
  drawBut();
  $("but-sheet").hidden = false;
}

function drawBut() {
  const options = [...new Set([...shown[position].ingredients, ...butPicked])];
  renderChips($("but-chips"), options, butPicked, drawButDone);
  drawButDone();
}

function drawButDone() {
  $("but-done").textContent = butPicked.size ? `Like it without ${[...butPicked].join(", ")}` : "Pick what to leave out";
  $("but-done").disabled = butPicked.size === 0;
}

function closeBut() {
  $("but-sheet").hidden = true;
}

$("swipe-but").addEventListener("click", openBut);
$("but-cancel").addEventListener("click", closeBut);
$("but-done").addEventListener("click", () => {
  closeBut();
  vote("like", [...butPicked]);
});
$("but-add").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = event.target.querySelector("input");
  const value = input.value.trim().toLowerCase();
  if (value) butPicked.add(value);
  input.value = "";
  drawBut();
});

function finishSwipes() {
  closeBut();
  const base = loadProfile() ?? defaultProfile();
  const learned = {
    ...base,
    ratings: learnRatings(votes),
    swipes: swipeSummary(votes),
    hard_no: [...new Set([...(base.hard_no ?? []), ...leftOut(votes)])],
  };
  const count = Object.keys(votes).length;
  startDuels(learned, () => openProfile(learned, count));
}

$("start-swipes").addEventListener("click", startSwipes);
$("skip-swipes").addEventListener("click", () => openProfile());
$("redo-swipes").addEventListener("click", startSwipes);
$("swipe-undo").addEventListener("click", undoSwipe);
$("swipe-finish").addEventListener("click", finishSwipes);
for (const kind of Object.keys(SWIPE_OUT)) $(`swipe-${kind}`).addEventListener("click", () => vote(kind));
document.addEventListener("keydown", (event) => {
  if ($("view-swipe").hidden || !$("but-sheet").hidden) return;
  if (event.key === "b") return openBut();
  const kind = { ArrowLeft: "nope", ArrowRight: "like", ArrowUp: "love", ArrowDown: "meh", n: "skip" }[event.key];
  if (kind) {
    event.preventDefault();
    vote(kind);
  }
});

// ---------- 0c. this or that: puts tied favorites in order ----------
const MAX_DUEL_QUESTIONS = 6; // about 15 seconds. Groups left after that keep their rating order.
let duel = null; // { profile, groups, index, sorter, question, asked, then }

// Asks the questions for every group, saves the order in profile.favorites, then calls then().
function startDuels(profile, then) {
  profile.favorites = {};
  duel = { profile, groups: favoriteCandidates(profile.ratings), index: 0, sorter: null, question: null, asked: 0, then };
  nextDuel();
}

function nextDuel() {
  while (duel.index < duel.groups.length) {
    const group = duel.groups[duel.index];
    duel.sorter ??= createSorter(group.items, duel.profile.ratings);
    duel.question = sorterQuestion(duel.sorter);
    if (duel.question && duel.asked >= MAX_DUEL_QUESTIONS) return skipDuels();
    if (duel.question) {
      duel.asked += 1;
      return showDuel(group.title, duel.question);
    }
    duel.profile.favorites[group.title] = sorterResult(duel.sorter);
    duel.index += 1;
    duel.sorter = null;
  }
  endDuels();
}

function endDuels() {
  const { then } = duel;
  duel = null;
  then();
}

const capitalize = (text) => text[0].toUpperCase() + text.slice(1);

function showDuel(title, pair) {
  $("duel-group").textContent = title;
  // Random sides, so tapping the top button every time does not decide the order.
  const [first, second] = Math.random() < 0.5 ? pair : [pair[1], pair[0]];
  for (const [id, item] of [["duel-a", first], ["duel-b", second]]) {
    $(id).textContent = capitalize(item);
    $(id).dataset.item = item;
  }
  showView("duel");
}

for (const id of ["duel-a", "duel-b"]) {
  $(id).addEventListener("click", () => {
    if (!duel?.question) return;
    sorterAnswer(duel.sorter, $(id).dataset.item === duel.question[0]);
    nextDuel();
  });
}
$("duel-same").addEventListener("click", () => {
  if (!duel?.question) return;
  sorterAnswer(duel.sorter, false); // a tie keeps the item already placed first
  nextDuel();
});
// The order so far for the current group; the groups after it keep their rating order.
function skipDuels() {
  for (const [index, group] of duel.groups.entries()) {
    if (index < duel.index) continue;
    duel.profile.favorites[group.title] = index === duel.index && duel.sorter ? sorterResult(duel.sorter) : group.items;
  }
  endDuels();
}

$("duel-skip").addEventListener("click", () => duel && skipDuels());

// ---------- 1. taste profile ----------
let profileDraft;
let profileLearnedFrom = 0;

// draft: a profile to edit instead of the saved one (after the swipe game). learnedFrom: number of swipes.
function openProfile(draft = null, learnedFrom = 0) {
  profileDraft = { ...defaultProfile(), ...structuredClone(draft ?? loadProfile() ?? {}) };
  profileLearnedFrom = learnedFrom;
  // Keep only today's rating items: new ones start at 3, retired ones ("desserts") go away.
  profileDraft.ratings = Object.fromEntries(RATING_KEYS.map((item) => [item, profileDraft.ratings[item] ?? 3]));

  $("profile-title").textContent = learnedFrom ? "Here's your taste" : "What do you like to eat?";
  $("profile-lead").textContent = learnedFrom
    ? `Learned from your ${learnedFrom} swipes. Fix anything that looks off, and add allergies and hard no's. You can change all of this later.`
    : "Rate what you know. Skip the rest: everything starts at 3 (neutral).";
  const swipes = profileDraft.swipes;
  $("swipe-summary").hidden = !swipes;
  if (swipes) {
    const okay = swipes.okay ?? [];
    $("swipe-summary-title").textContent =
      `From your swipes: ${swipes.loved.length} loved, ${swipes.liked.length} liked, ${okay.length} OK, ${swipes.disliked.length} not for you`;
    $("swipe-loved").textContent = swipes.loved.join(", ") || "—";
    $("swipe-liked").textContent = swipes.liked.join(", ") || "—";
    $("swipe-okay").textContent = okay.join(", ") || "—";
    $("swipe-disliked").textContent = swipes.disliked.join(", ") || "—";
  }

  renderSegmented(
    $("diet"),
    DIETS.map((d) => ({ value: d, label: d === "none" ? "Anything" : d[0].toUpperCase() + d.slice(1) })),
    profileDraft.diet,
    (value) => (profileDraft.diet = value),
  );
  chipEditor($("hard-no"), $("hard-no-add"), HARD_NO_OPTIONS, profileDraft.hard_no, (list) => (profileDraft.hard_no = list));

  $("rating-groups").replaceChildren(
    ...RATING_GROUPS.map((group) =>
      el(
        "section",
        { className: "card" },
        el("h2", { textContent: group.title }),
        ...group.items.map((item) => ratingRow(item)),
      ),
    ),
  );
  $("notes").value = profileDraft.notes;
  drawFavorites();
  showView("profile");
}

function drawFavorites() {
  const favorites = currentFavorites(profileDraft.favorites, profileDraft.ratings);
  const rows = Object.entries(favorites).map(([title, items]) =>
    el("p", { className: "favorite-row" }, el("strong", { textContent: title }), items.map(capitalize).join(" › ")),
  );
  const empty = el("p", {
    className: "hint",
    textContent: "None yet. When two things in a group are both 4 or 5, a few quick questions put them in order.",
  });
  $("favorites-list").replaceChildren(...(rows.length ? rows : [empty]));
  $("rank-favorites").hidden = favoriteCandidates(profileDraft.ratings).length === 0;
  $("rank-favorites").textContent = rows.length ? "Ask me again" : "Put my favorites in order";
}

$("rank-favorites").addEventListener("click", () => {
  profileDraft.notes = $("notes").value.trim();
  const draft = profileDraft;
  startDuels(draft, () => openProfile(draft, profileLearnedFrom));
});

function ratingRow(item) {
  const dots = el("div", { className: "dots", role: "radiogroup" });
  dots.setAttribute("aria-label", item);
  const draw = () => {
    for (const dot of dots.children) {
      const value = Number(dot.dataset.value);
      dot.setAttribute("aria-checked", String(value === profileDraft.ratings[item]));
      dot.classList.toggle("on", value <= profileDraft.ratings[item]);
    }
  };
  for (let value = 0; value <= 5; value++) {
    const dot = el("button", { type: "button", className: "dot", textContent: String(value) });
    dot.dataset.value = value;
    dot.setAttribute("role", "radio");
    dot.addEventListener("click", () => {
      profileDraft.ratings[item] = value;
      draw();
      drawFavorites();
    });
    dots.append(dot);
  }
  draw();
  return el("div", { className: "rating-row" }, el("span", { textContent: item }), dots);
}

$("save-profile").addEventListener("click", () => {
  profileDraft.notes = $("notes").value.trim();
  save(KEYS.profile, profileDraft);
  if (canScan()) openScan();
  else openSettings();
});

// ---------- settings: invite code or API key, model, spend ----------
function settings() {
  const saved = load(KEYS.settings) ?? {};
  const model = saved.v === SETTINGS_VERSION && MODELS[saved.model] ? saved.model : DEFAULT_MODEL;
  return { apiKey: saved.apiKey ?? "", invite: saved.invite ?? "", model };
}

// An own API key, or an invite code for the Forkcast server once it is deployed.
function canScan() {
  const { apiKey, invite } = settings();
  return Boolean(apiKey || (PROXY_URL && invite));
}

function spendText() {
  const tally = load(KEYS.spend);
  if (!tally?.scans) return "nothing yet";
  const since = new Date(tally.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return `${money(tally.usd)} on ${tally.scans} scan${tally.scans === 1 ? "" : "s"}, since ${since}`;
}

function recordSpend(usage) {
  save(KEYS.spend, addToTally(load(KEYS.spend), usage));
}

function openSettings() {
  const current = settings();
  $("invite-card").hidden = !PROXY_URL;
  $("settings-lead").textContent = PROXY_URL
    ? "Scan with an invite code, or with your own Anthropic API key."
    : "Forkcast calls Claude straight from your phone, with your own Anthropic API key.";
  $("invite-code").value = current.invite;
  $("api-key").value = current.apiKey;
  $("api-key").type = "password";
  $("model").replaceChildren(
    ...Object.entries(MODELS).map(([id, model]) => el("option", { value: id, textContent: model.label })),
  );
  $("model").value = current.model;
  $("spend-total").textContent = spendText();
  showView("settings");
}

$("show-key").addEventListener("click", () => {
  $("api-key").type = $("api-key").type === "password" ? "text" : "password";
});

$("reset-spend").addEventListener("click", () => {
  if (!confirm("Start the spend total from $0?")) return;
  save(KEYS.spend, null);
  $("spend-total").textContent = spendText();
});

$("save-settings").addEventListener("click", () => {
  save(KEYS.settings, {
    v: SETTINGS_VERSION,
    invite: $("invite-code").value.trim(),
    apiKey: $("api-key").value.trim(),
    model: $("model").value,
  });
  if (load(KEYS.profile)) openScan();
  else openIntro();
});

// ---------- orders: what the diner ate, and how it was ----------
function orders() {
  return load(KEYS.orders) ?? [];
}

function drawRateCard() {
  const pending = orders().filter((order) => !order.rating).slice(0, 3);
  $("rate-card").hidden = pending.length === 0;
  $("rate-list").replaceChildren(...pending.map(rateRow));
}

function rateRow(order) {
  const setRating = (rating) => {
    const list = orders();
    const index = list.findIndex((o) => o.key === order.key);
    if (index < 0) return;
    if (rating) list[index].rating = rating;
    else list.splice(index, 1); // did not order it after all
    save(KEYS.orders, list);
    drawRateCard();
  };
  const buttons = RATE_CHOICES.map(([rating, label, emoji]) => {
    const button = el("button", { type: "button", className: "rate", textContent: emoji });
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => setRating(rating));
    return button;
  });
  const drop = el("button", { type: "button", className: "link small", textContent: "Didn't order" });
  drop.addEventListener("click", () => setRating(null));
  return el(
    "li",
    { className: "rate-row" },
    el(
      "div",
      { className: "rate-dish" },
      el("strong", { textContent: order.name }),
      el("span", { className: "hint", textContent: [order.restaurant, order.cuisine].filter(Boolean).join(" · ") }),
    ),
    el("div", { className: "rate-buttons" }, ...buttons, drop),
  );
}

// ---------- 2. scan ----------
const photos = []; // { blob, url }
const todayAvoid = new Set();

function openScan() {
  const today = load(KEYS.today) ?? {};
  $("today-max").value = today.max_price ?? "";
  $("today-mood").value = today.mood ?? "";
  todayAvoid.clear();
  for (const term of today.avoid ?? []) todayAvoid.add(term);
  renderChips($("today-avoid"), AVOID_OPTIONS, todayAvoid);
  drawPhotos();
  drawRateCard();
  $("scan-error").hidden = true;
  $("last-results").hidden = !load(KEYS.result);
  $("no-key").hidden = canScan();
  $("no-key-text").textContent = PROXY_URL
    ? "Add an invite code or your Anthropic API key to scan a menu."
    : "Add your Anthropic API key to scan a menu.";
  $("spend-line").textContent = `Spent on Claude so far: ${spendText()}`;
  showView("scan");
}

function drawPhotos() {
  $("photos").replaceChildren(
    ...photos.map((photo, index) => {
      const remove = el("button", { type: "button", className: "remove", textContent: "×" });
      remove.setAttribute("aria-label", `Remove page ${index + 1}`);
      remove.addEventListener("click", () => {
        URL.revokeObjectURL(photo.url);
        photos.splice(index, 1);
        drawPhotos();
      });
      return el("figure", {}, el("img", { src: photo.url, alt: `Menu page ${index + 1}` }), remove);
    }),
  );
  $("go").disabled = photos.length === 0 || !canScan();
  $("camera-text").textContent = photos.length ? "Add a page" : "Take photo";
  $("camera-label").classList.toggle("disabled", photos.length >= MAX_PHOTOS);
}

// Phone photos are 3–6 MB. Shrink to the largest edge in PHOTO_EDGES that fits PHOTO_BUDGET.
async function shrink(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    let blob;
    for (const edge of PHOTO_EDGES) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = el("canvas", {
        width: Math.round(bitmap.width * scale),
        height: Math.round(bitmap.height * scale),
      });
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      if (blob.size <= PHOTO_BUDGET) break;
    }
    return blob;
  } finally {
    bitmap.close();
  }
}

async function addFiles(fileList) {
  for (const file of fileList) {
    if (photos.length >= MAX_PHOTOS) break;
    try {
      const blob = await shrink(file);
      photos.push({ blob, url: URL.createObjectURL(blob) });
    } catch {
      showScanError("Could not open that photo. Try another one.");
    }
  }
  drawPhotos();
}

for (const id of ["camera-input", "library-input"]) {
  $(id).addEventListener("change", async (event) => {
    await addFiles(event.target.files);
    event.target.value = "";
  });
}

function showScanError(message) {
  $("scan-error").textContent = message;
  $("scan-error").hidden = false;
}

function readToday() {
  const max = parseFloat($("today-max").value);
  return {
    avoid: [...todayAvoid],
    max_price: Number.isFinite(max) && max > 0 ? max : null,
    mood: $("today-mood").value.trim(),
  };
}

const LOADING_STEPS = ["Reading the menu…", "Checking your taste…", "Scoring every dish…", "Picking your top dishes…"];

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]); // drop the "data:...;base64," prefix
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

$("go").addEventListener("click", async () => {
  const today = readToday();
  save(KEYS.today, today);
  const { apiKey, invite, model } = settings();

  showView("loading");
  const started = Date.now();
  const timer = setInterval(() => {
    const seconds = Math.round((Date.now() - started) / 1000);
    $("loading-time").textContent = `${seconds} s`;
    $("loading-text").textContent = LOADING_STEPS[Math.min(LOADING_STEPS.length - 1, Math.floor(seconds / 3))];
  }, 500);

  try {
    const images = await Promise.all(
      photos.map(async (photo) => ({ mediaType: "image/jpeg", data: await toBase64(photo.blob) })),
    );
    const saved = loadProfile();
    const profile = { ...saved, favorites: currentFavorites(saved.favorites, saved.ratings), orders: orders() };
    const body = await scanMenu({ apiKey, invite, images, profile, today, model });
    recordSpend(body.usage);
    const result = {
      ...body,
      scanned_with: today,
      scanned_at: Date.now(),
      seconds: Math.round((Date.now() - started) / 1000),
    };
    save(KEYS.result, result);
    openResults(result);
  } catch (error) {
    if (error.usage) recordSpend(error.usage);
    openScan();
    showScanError(error.message || "Something went wrong. Try again.");
  } finally {
    clearInterval(timer);
  }
});

// Demo: a sample Italian menu, no API call.
$("demo").addEventListener("click", async () => {
  const sample = await (await fetch("sample.json?v=__V__")).json();
  openResults({ ...sample, scanned_with: readToday() });
});

// ---------- 3. results ----------
let current; // the result being shown
const filters = { sort: "match", max: null, course: "all", avoid: new Set() };

function openResults(result) {
  current = result;
  const today = result.scanned_with ?? {};
  filters.sort = "match";
  filters.max = today.max_price ?? null;
  filters.course = "all";
  filters.avoid = new Set(today.avoid ?? []);

  $("r-place").textContent = [result.restaurant, result.cuisine].filter(Boolean).join(" · ");
  $("filters").open = false;
  $("f-sort").value = filters.sort;
  $("f-max").value = filters.max ?? "";
  renderSegmented($("f-course"), COURSES, filters.course, (value) => {
    filters.course = value;
    drawResults();
  });
  renderChips($("f-avoid"), [...new Set([...AVOID_OPTIONS, ...filters.avoid])], filters.avoid, drawResults);

  const usage = result.usage ?? {};
  const parts = [usage.model, `${usage.input_tokens ?? 0} in / ${usage.output_tokens ?? 0} out tokens`];
  if (usage.est_cost_usd != null) parts.push(`~${money(usage.est_cost_usd)}`);
  if (result.seconds != null) parts.push(`${result.seconds} s`);
  if (result.scanned_at) parts.push(`total so far ${money(load(KEYS.spend)?.usd ?? 0)}`);
  $("r-usage").textContent = parts.join(" · ");

  drawResults();
  showView("results");
}

$("f-sort").addEventListener("change", (event) => {
  filters.sort = event.target.value;
  drawResults();
});
$("f-max").addEventListener("input", (event) => {
  const max = parseFloat(event.target.value);
  filters.max = Number.isFinite(max) && max > 0 ? max : null;
  drawResults();
});

function sortItems(items) {
  // Dishes without a price go last in both price orders.
  const byPrice = (direction) => (a, b) => {
    if (a.price == null || b.price == null) return (a.price == null) - (b.price == null);
    return (a.price - b.price) * direction;
  };
  const order = {
    "price-asc": byPrice(1),
    "price-desc": byPrice(-1),
    menu: () => 0,
  };
  if (filters.sort === "match") return rankItems(items);
  return [...items].sort(order[filters.sort]);
}

function drawResults() {
  const profile = loadProfile() ?? {};
  const rules = {
    hardNo: profile.hard_no ?? [],
    avoid: [...filters.avoid],
    maxPrice: filters.max,
  };
  const visible = [];
  const hidden = [];
  for (const item of current.items) {
    const reason = hiddenReason(item, rules);
    if (reason) hidden.push({ item, reason });
    else visible.push(item);
  }
  const inCourse = visible.filter((item) => filters.course === "all" || item.tags.includes(filters.course));

  // Top picks: the 3 best scores that pass the filters, best first.
  const top = rankItems(inCourse)
    .filter((item) => item.score >= 50)
    .slice(0, 3);

  $("r-top").replaceChildren(...(top.length ? top.map((item) => dishCard(item, true, { ask: activeAsk(item, rules) })) : [emptyNote()]));
  $("r-all").replaceChildren(
    ...(inCourse.length ? sortItems(inCourse).map((item) => dishCard(item, false, { ask: activeAsk(item, rules) })) : [emptyNote()]),
  );
  $("r-count").textContent = `(${inCourse.length})`;
  $("r-excluded").replaceChildren(...hidden.map(({ item, reason }) => dishCard(item, false, { hidden: reason })));
  $("r-excluded-count").textContent = `(${hidden.length})`;
  $("r-excluded-wrap").hidden = hidden.length === 0;

  $("f-state").textContent = filterState();
}

// One line for the closed "Sort & filter" box, so active filters are never a surprise.
function filterState() {
  const parts = [$("f-sort").selectedOptions[0].textContent];
  if (filters.course !== "all") parts.push(COURSES.find((course) => course.value === filters.course).label);
  if (filters.max != null) parts.push(`max ${current.currency ?? ""}${filters.max}`);
  if (filters.avoid.size) parts.push(`no ${[...filters.avoid].join(", ")}`);
  return parts.join(" · ");
}

function emptyNote() {
  const text = current.items.length
    ? "Nothing passes these filters. Loosen them in Sort & filter."
    : "No dishes found on these photos. Try a sharper photo of the whole page.";
  return el("li", { className: "empty", textContent: text });
}

function scoreLabel(score) {
  if (score >= 80) return ["great", "Great match"];
  if (score >= 60) return ["good", "Good"];
  if (score >= 40) return ["ok", "OK"];
  return ["skip", "Skip"];
}

function priceText(item) {
  if (item.price == null) return "";
  return `${current.currency ?? ""}${Number.isInteger(item.price) ? item.price : item.price.toFixed(2)}`;
}

function courseText(item) {
  const course = COURSE_TAGS.find((tag) => item.tags.includes(tag));
  return course ? course[0].toUpperCase() + course.slice(1) : "";
}

// Orders are kept per scan, so the same dish at two restaurants is two orders.
const orderKey = (item) => `${current.scanned_at}:${item.id}`;

function orderButton(item, ask) {
  const button = el("button", { type: "button", className: "order" });
  const draw = () => {
    const ordered = orders().some((order) => order.key === orderKey(item));
    button.textContent = ordered ? "✓ Ordering this" : "I'll order this";
    button.setAttribute("aria-pressed", String(ordered));
  };
  button.addEventListener("click", () => {
    const list = orders();
    const index = list.findIndex((order) => order.key === orderKey(item));
    if (index >= 0) list.splice(index, 1);
    else {
      list.unshift({
        key: orderKey(item),
        name: item.english_name ? `${item.name} (${item.english_name})` : item.name,
        restaurant: current.restaurant,
        cuisine: current.cuisine,
        ask,
        date: Date.now(),
        rating: null,
      });
    }
    save(KEYS.orders, list.slice(0, MAX_ORDERS));
    draw();
  });
  draw();
  return button;
}

function dishCard(item, isTop, { ask = null, hidden = null } = {}) {
  const [level, label] = scoreLabel(item.score);
  const head = el(
    "div",
    { className: "dish-head" },
    el(
      "div",
      { className: "dish-name" },
      el("strong", { textContent: item.name }),
      item.english_name ? el("span", { className: "translation", textContent: item.english_name }) : null,
    ),
    el("span", { className: "price", textContent: priceText(item) }),
  );
  const meta = el(
    "div",
    { className: "dish-meta" },
    el("span", { className: `score ${level}`, textContent: `${item.score} · ${label}` }),
    item.standout ? el("span", { className: "badge", textContent: "Don't miss" }) : null,
    el("span", { className: "section", textContent: courseText(item) }),
  );
  const askLine = ask ? el("p", { className: "ask", textContent: `Order it: ${ask}` }) : null;
  const reason = el("p", { className: "reason", textContent: hidden ?? item.reason });
  const ingredients = item.ingredients.length ? el("p", { className: "hint", textContent: item.ingredients.join(", ") }) : null;
  // The sample menu has no scan time: its dishes can't be ordered.
  const order = current.scanned_at && !hidden ? orderButton(item, ask) : null;
  const foot = ingredients || order ? el("div", { className: "dish-foot" }, ingredients, order) : null;
  return el("li", { className: `dish ${isTop ? "is-top" : ""}` }, head, meta, askLine, reason, foot);
}

$("rescan").addEventListener("click", () => {
  for (const photo of photos) URL.revokeObjectURL(photo.url);
  photos.length = 0;
  openScan();
});
$("edit-taste").addEventListener("click", () => openProfile());
$("open-settings").addEventListener("click", openSettings);
$("no-key-link").addEventListener("click", openSettings);
$("last-results").addEventListener("click", () => openResults(load(KEYS.result)));
$("brand").addEventListener("click", () => (load(KEYS.profile) ? openScan() : openIntro()));

// ---------- start ----------
if (load(KEYS.profile)) openScan();
else openIntro();
