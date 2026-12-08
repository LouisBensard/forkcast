import assert from "node:assert/strict";
import { test } from "node:test";

import { handleScan } from "../server/proxy.js";

const ENV = { ANTHROPIC_API_KEY: "sk-owner", INVITE_CODES: "anna-7f3k, ben-q9x2" };
const ORIGIN = "https://louisbensard.com";
const IMAGES = [{ mediaType: "image/jpeg", data: "aGVsbG8=" }];
const MESSAGE = { model: "claude-haiku-5-5", stop_reason: "end_turn", content: [], usage: {} };

function request(body, { origin = ORIGIN, method = "POST" } = {}) {
  return new Request("https://forkcast.vercel.app/api/scan", {
    method,
    headers: { origin, "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

function fakeAnthropic(status = 200, body = MESSAGE) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  return { fetchFn, calls };
}

test("a valid invite code scans with the owner's key and returns Claude's answer", async () => {
  const { fetchFn, calls } = fakeAnthropic();
  const response = await handleScan(request({ invite: "ben-q9x2", images: IMAGES, model: "claude-haiku-5-5" }), ENV, fetchFn);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), MESSAGE);
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(calls[0].init.headers["x-api-key"], "sk-owner");
  assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
});

test("the server builds the Claude request itself: fixed prompt, known model only", async () => {
  const { fetchFn, calls } = fakeAnthropic();
  await handleScan(request({ invite: "anna-7f3k", images: IMAGES, model: "some-other-model" }), ENV, fetchFn);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, "claude-haiku-5-5");
  assert.match(body.system, /You are Forkcast/);
});

test("a wrong or missing invite code is refused before any call to Anthropic", async () => {
  for (const invite of ["wrong", "", undefined]) {
    const { fetchFn, calls } = fakeAnthropic();
    const response = await handleScan(request({ invite, images: IMAGES }), ENV, fetchFn);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.type, "forkcast");
    assert.equal(calls.length, 0);
  }
});

test("another website may not use the server", async () => {
  const { fetchFn, calls } = fakeAnthropic();
  const response = await handleScan(request({ invite: "anna-7f3k", images: IMAGES }, { origin: "https://evil.example" }), ENV, fetchFn);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test("the browser's preflight check gets the CORS headers", async () => {
  const response = await handleScan(request(null, { method: "OPTIONS" }), ENV);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
});

test("too many photos or no photos are refused", async () => {
  for (const images of [[], [...IMAGES, ...IMAGES, ...IMAGES, ...IMAGES, ...IMAGES]]) {
    const { fetchFn, calls } = fakeAnthropic();
    const response = await handleScan(request({ invite: "anna-7f3k", images }), ENV, fetchFn);
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  }
});

test("a problem with the owner's key is not blamed on the diner", async () => {
  const { fetchFn } = fakeAnthropic(401, { error: { message: "invalid x-api-key" } });
  const response = await handleScan(request({ invite: "anna-7f3k", images: IMAGES }), ENV, fetchFn);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error.message, /server key/);
});
