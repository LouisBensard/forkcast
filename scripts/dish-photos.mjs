// Finds a free photo for every swipe dish: the lead image of its Wikipedia article, free licenses only.
// Writes site/dish-photos.json with the image URL, its Commons page, author and license (for credits).
// Run: node scripts/dish-photos.mjs

import { writeFileSync } from "node:fs";

import { DISHES } from "../site/dishes.js";

const API = "https://en.wikipedia.org/w/api.php";
const HEADERS = { "user-agent": "forkcast-dev-script/0.1" };
const WIDTH = 500;

async function query(params) {
  const url = `${API}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params })}`;
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response.json();
}

const stripHtml = (html = "") => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

// 1. Article title → lead image file name (free images only).
const fileByTitle = new Map();
for (let i = 0; i < DISHES.length; i += 50) {
  const batch = DISHES.slice(i, i + 50);
  const data = await query({
    titles: batch.map((dish) => dish.wiki).join("|"),
    prop: "pageimages",
    piprop: "name",
    pilicense: "free",
    redirects: "1",
  });
  const finalTitle = new Map(batch.map((dish) => [dish.wiki, dish.wiki]));
  for (const { from, to } of [...(data.query.normalized ?? []), ...(data.query.redirects ?? [])]) {
    for (const [wiki, current] of finalTitle) if (current === from) finalTitle.set(wiki, to);
  }
  const imageByPage = new Map(data.query.pages.map((page) => [page.title, page.pageimage]));
  for (const dish of batch) fileByTitle.set(dish.wiki, imageByPage.get(finalTitle.get(dish.wiki)));
}

// 2. File name → thumbnail URL, page, author, license.
const files = [...new Set([...fileByTitle.values()].filter(Boolean))];
const infoByFile = new Map();
for (let i = 0; i < files.length; i += 50) {
  const data = await query({
    titles: files.slice(i, i + 50).map((file) => `File:${file}`).join("|"),
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: String(WIDTH),
  });
  for (const page of data.query.pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const meta = info.extmetadata ?? {};
    infoByFile.set(page.title.replace(/^File:/, "").replaceAll(" ", "_"), {
      src: (info.thumburl ?? info.url).split("?")[0],
      page: info.descriptionurl,
      author: stripHtml(meta.Artist?.value) || "Unknown",
      license: stripHtml(meta.LicenseShortName?.value) || "see page",
    });
  }
}

const photos = {};
const missing = [];
for (const dish of DISHES) {
  const file = fileByTitle.get(dish.wiki);
  const info = file && infoByFile.get(file.replaceAll(" ", "_"));
  if (info) photos[dish.id] = info;
  else missing.push(dish.id);
}

writeFileSync(new URL("../site/dish-photos.json", import.meta.url), `${JSON.stringify(photos, null, 1)}\n`);
console.log(`Dishes: ${DISHES.length}. With a free photo: ${Object.keys(photos).length}.`);
if (missing.length) console.log(`No free photo: ${missing.join(", ")}`);
