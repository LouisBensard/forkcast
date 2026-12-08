// The invite-code server: scans a menu with the owner's Anthropic key, for diners without a key.
// The key is the ANTHROPIC_API_KEY environment variable on Vercel. It never leaves the server.
// The server builds the Claude request itself, so a caller can only scan menus, not use the key
// for anything else.
//
// Environment variables:
//   ANTHROPIC_API_KEY  the owner's key (mark it "Sensitive" on Vercel)
//   INVITE_CODES       codes that may scan, comma-separated, for example "anna-7f3k,ben-q9x2"
//   ALLOWED_ORIGINS    sites that may call the server, comma-separated (default: the live app)

import { API_URL, API_VERSION, DEFAULT_MODEL, MODELS, buildRequest } from "../site/claude.js";

const DEFAULT_ORIGINS = "https://louisbensard.com";
const MAX_PHOTOS = 4;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const list = (value) => (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);

function corsHeaders(origin, env) {
  if (!list(env.ALLOWED_ORIGINS ?? DEFAULT_ORIGINS).includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

// Errors the app shows as they are. type "forkcast" tells the app the text is for the diner.
function fail(status, message, headers) {
  return Response.json({ type: "error", error: { type: "forkcast", message } }, { status, headers });
}

function validImages(images) {
  return (
    Array.isArray(images) &&
    images.length >= 1 &&
    images.length <= MAX_PHOTOS &&
    images.every((image) => IMAGE_TYPES.includes(image?.mediaType) && typeof image.data === "string")
  );
}

export async function handleScan(request, env = process.env, fetchFn = fetch) {
  const cors = corsHeaders(request.headers.get("origin"), env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return fail(405, "Use POST.", cors);
  if (!cors["access-control-allow-origin"]) return fail(403, "This site may not use the Forkcast server.", cors);
  if (!env.ANTHROPIC_API_KEY) return fail(500, "The Forkcast server has no API key yet.", cors);

  let input;
  try {
    input = await request.json();
  } catch {
    return fail(400, "The scan request was not valid. Try again.", cors);
  }
  const invite = String(input?.invite ?? "").trim();
  if (!invite || !list(env.INVITE_CODES).includes(invite)) {
    return fail(401, "This invite code does not work. Check it in Settings.", cors);
  }
  if (!validImages(input.images)) return fail(400, `Send 1 to ${MAX_PHOTOS} menu photos.`, cors);

  const model = MODELS[input.model] ? input.model : DEFAULT_MODEL;
  const { body, betas } = buildRequest({
    images: input.images,
    profile: input.profile ?? {},
    today: input.today ?? {},
    model,
  });
  const headers = {
    "content-type": "application/json",
    "x-api-key": env.ANTHROPIC_API_KEY,
    "anthropic-version": API_VERSION,
  };
  if (betas.length) headers["anthropic-beta"] = betas.join(",");

  let response;
  try {
    response = await fetchFn(API_URL, { method: "POST", headers, body: JSON.stringify(body) });
  } catch (error) {
    console.error("Anthropic fetch failed", error);
    return fail(502, "The Forkcast server could not reach Anthropic. Try again.", cors);
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.warn("Anthropic API error", response.status, response.headers.get("request-id"), json);
    // The owner's key or account has a problem: the diner cannot fix it.
    if (response.status === 401 || response.status === 403) {
      return fail(502, "The Forkcast server key does not work. Tell the person who invited you.", cors);
    }
  }
  return Response.json(json, { status: response.status, headers: cors });
}
