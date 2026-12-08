import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  API_VERSION,
  RESULT_SCHEMA,
  ScanError,
  TAGS,
  addToTally,
  buildRequest,
  buildUserText,
  estimateCostUsd,
  ordersText,
  parseMessage,
  ratingsText,
  scanMenu,
} from "../site/claude.js";

const SAMPLE = JSON.parse(readFileSync(new URL("../site/sample.json", import.meta.url)));
const PROFILE = {
  diet: "none",
  hard_no: ["shellfish"],
  ratings: { pasta: 5, steak: 4, chicken: 3, salads: 1, olives: 0 },
  notes: "I love truffle",
};
const TODAY = { avoid: ["dairy"], max_price: 30, mood: "light lunch" };
const IMAGES = [{ mediaType: "image/jpeg", data: "aGVsbG8=" }];

function apiMessage(stopReason = "end_turn") {
  const { usage, ...result } = SAMPLE;
  return {
    model: "claude-opus-5-5",
    stop_reason: stopReason,
    content: [
      { type: "thinking", thinking: "" },
      { type: "text", text: JSON.stringify(result) },
    ],
    usage: { input_tokens: 5000, output_tokens: 4000 },
  };
}

function fakeFetch(status, body) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return { ok: status < 400, status, json: async () => body, headers: new Map() };
  };
  return { fetchFn, calls };
}

test("user text lists hard no, budget, exclusions and mood", () => {
  const text = buildUserText(PROFILE, TODAY);
  assert.match(text, /Never eat \(allergies or hard no\): shellfish/);
  assert.match(text, /Avoid today: dairy/);
  assert.match(text, /Budget per dish: 30/);
  assert.match(text, /Mood: light lunch/);
  assert.match(text, /I love truffle/);
});

test("ratings are grouped by level and neutral is left out", () => {
  const text = ratingsText(PROFILE.ratings);
  assert.match(text, /- Loves \(5\/5\): pasta/);
  assert.match(text, /- Hates \(0\/5\): olives/);
  assert.doesNotMatch(text, /chicken/);
});

test("cost estimate uses each model's prices", () => {
  assert.equal(estimateCostUsd("claude-opus-5-5", 5000, 4000), 0.1);
  assert.equal(estimateCostUsd("claude-haiku-5-5", 5000, 4000), 0.0025);
  assert.equal(estimateCostUsd("unknown", 5000, 4000), null);
});

test("by default the request uses Haiku, low effort, no thinking and no fallback", () => {
  const { body, betas } = buildRequest({ images: IMAGES, profile: PROFILE, today: TODAY });
  const content = body.messages[0].content;
  assert.equal(content[0].type, "image");
  assert.equal(content.at(-1).type, "text");
  assert.equal(body.model, "claude-haiku-5-5");
  assert.equal(body.output_config.effort, "low");
  assert.equal(body.output_config.format.schema, RESULT_SCHEMA);
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(body.fallbacks, undefined);
  assert.deepEqual(betas, []);
});

test("Sonnet turns thinking off its own way and gets the fallback", () => {
  const { body, betas } = buildRequest({ images: IMAGES, profile: PROFILE, today: TODAY, model: "claude-sonnet-5-5" });
  assert.deepEqual(body.thinking, { type: "between_tools" });
  assert.equal(body.fallbacks, "default");
  assert.deepEqual(betas, ["server-side-fallback-2026-07-01"]);
});

test("Opus sends no thinking setting, because it cannot turn thinking off", () => {
  const { body } = buildRequest({ images: IMAGES, profile: PROFILE, today: TODAY, model: "claude-opus-5-5" });
  assert.equal(body.thinking, undefined);
  assert.equal(body.fallbacks, "default");
});

test("dishes carry no printed description or menu section, to keep output short", () => {
  const itemKeys = RESULT_SCHEMA.properties.items.items.required;
  for (const key of ["description", "section", "price_text"]) assert.ok(!itemKeys.includes(key), key);
});

test("Claude gets rated past orders, not unrated ones", () => {
  const orders = [
    { name: "Cacio e pepe", restaurant: "Luigi", cuisine: "Italian", rating: "love" },
    { name: "Tiramisu", restaurant: "Luigi", cuisine: "Italian", rating: null },
  ];
  const text = buildUserText({ ...PROFILE, orders }, TODAY);
  assert.match(text, /- Cacio e pepe \(Luigi, Italian\): loved it/);
  assert.doesNotMatch(text, /Tiramisu/);
  assert.equal(ordersText([]), "");
});

test("scanMenu sends the key and browser headers and returns the ranking", async () => {
  const { fetchFn, calls } = fakeFetch(200, apiMessage());
  const result = await scanMenu({
    apiKey: "sk-test",
    images: IMAGES,
    profile: PROFILE,
    today: TODAY,
    model: "claude-opus-5-5",
    fetchFn,
  });
  const { url, init } = calls[0];
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(init.headers["x-api-key"], "sk-test");
  assert.equal(init.headers["anthropic-version"], API_VERSION);
  assert.equal(init.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(init.headers["anthropic-beta"], "server-side-fallback-2026-07-01");
  assert.equal(result.items.length, SAMPLE.items.length);
  assert.equal(result.usage.est_cost_usd, 0.1);
});

test("scanMenu explains a rejected key", async () => {
  const { fetchFn } = fakeFetch(401, { error: { message: "invalid x-api-key" } });
  await assert.rejects(
    scanMenu({ apiKey: "bad", images: IMAGES, profile: PROFILE, today: TODAY, fetchFn }),
    (error) => error instanceof ScanError && /API key/.test(error.message),
  );
});

for (const stopReason of ["refusal", "max_tokens"]) {
  test(`parseMessage fails on stop reason ${stopReason}, and the error still carries the cost`, () => {
    assert.throws(
      () => parseMessage(apiMessage(stopReason), "claude-opus-5-5"),
      (error) => error instanceof ScanError && error.usage.est_cost_usd === 0.1,
    );
  });
}

test("the cost uses the model that answered, not the one asked for", () => {
  const message = { ...apiMessage(), model: "claude-haiku-5-5" };
  assert.equal(parseMessage(message, "claude-opus-5-5").usage.est_cost_usd, 0.0025);
});

test("the spend tally adds each scan and keeps its start date", () => {
  const first = addToTally(null, { est_cost_usd: 0.002 }, 1000);
  const second = addToTally(first, { est_cost_usd: 0.003 }, 2000);
  assert.equal(second.scans, 2);
  assert.equal(Math.round(second.usd * 10_000), 50);
  assert.equal(second.since, 1000);
});

test("schema asks for a modification on every dish, and the prompt explains it", () => {
  assert.ok(RESULT_SCHEMA.properties.items.items.required.includes("modification"));
  const { body } = buildRequest({ images: IMAGES, profile: PROFILE, today: TODAY });
  assert.match(body.system, /leave that part out/);
});

test("sample menu fits the schema", () => {
  const itemKeys = RESULT_SCHEMA.properties.items.items.required;
  for (const key of RESULT_SCHEMA.required) assert.ok(key in SAMPLE, key);
  for (const item of SAMPLE.items) {
    assert.deepEqual(Object.keys(item).sort(), [...itemKeys].sort());
    for (const tag of item.tags) assert.ok(TAGS.includes(tag), tag);
  }
});

test("scanMenu without a key sends the invite code and photos to the Forkcast server, no key", async () => {
  const { fetchFn, calls } = fakeFetch(200, apiMessage());
  const result = await scanMenu({ invite: "anna-7f3k", images: IMAGES, profile: PROFILE, today: TODAY, fetchFn });
  const { init } = calls[0];
  const sent = JSON.parse(init.body);
  assert.equal(sent.invite, "anna-7f3k");
  assert.deepEqual(sent.images, IMAGES);
  assert.equal(init.headers["x-api-key"], undefined);
  assert.equal(result.items.length, SAMPLE.items.length);
});

test("scanMenu shows the Forkcast server's own error text", async () => {
  const { fetchFn } = fakeFetch(401, { error: { type: "forkcast", message: "This invite code does not work." } });
  await assert.rejects(
    scanMenu({ invite: "nope", images: IMAGES, profile: PROFILE, today: TODAY, fetchFn }),
    (error) => error.message === "This invite code does not work.",
  );
});
