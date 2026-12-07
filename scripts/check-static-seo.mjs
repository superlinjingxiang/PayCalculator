import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const mode = process.argv[2];
const out = process.argv[3] ?? "out";
assert(mode, "Usage: npm run test:seo -- preview|https://production-origin [export-dir]");
const preview = mode === "preview";
const origin = preview ? null : new URL(mode).origin;
if (!preview) assert(mode === origin && origin.startsWith("https://"), "Pass a bare HTTPS origin, without a trailing slash");

const entryPages = new Map([
  ["/", { topic: "税后工资计算器", question: "税前月薪 3 万，到手多少？" }],
  ["/salary-calculator/", { topic: "累计预扣个税计算器" }],
  ["/shanghai-salary-calculator/", { topic: "上海五险一金计算器" }],
]);
const robots = await readFile(`${out}/robots.txt`, "utf8");
const directives = robots.trim().split(/\r?\n/).map((line) => line.trim().toLowerCase());
assert(directives.includes("user-agent: *"), "robots.txt must cover all crawlers");
const sitemap = await readFile(`${out}/sitemap.xml`, "utf8");
const { window: xmlWindow } = new JSDOM(sitemap, { contentType: "text/xml" });
const listed = [...xmlWindow.document.querySelectorAll("urlset > url > loc")].map((el) => el.textContent.trim());
xmlWindow.close();
assert.equal(new Set(listed).size, listed.length, "No duplicate sitemap entries");

if (preview) {
  assert(directives.includes("disallow: /"), "Preview robots.txt must block crawling");
  assert(!directives.some((line) => line.startsWith("sitemap:")), "Never advertise a preview sitemap");
  assert.deepEqual(listed, [], "Preview sitemap must be empty");
} else {
  assert(directives.includes("allow: /") && !directives.includes("disallow: /"), "Production robots.txt must permit crawling");
  assert(robots.split(/\r?\n/).includes(`Sitemap: ${origin}/sitemap.xml`), "robots.txt must advertise the production sitemap");
  for (const url of listed) assert(url.startsWith(`${origin}/`), `Unexpected sitemap origin: ${url}`);
}

const titles = new Set();
for (const [path, expected] of entryPages) {
  const html = await readFile(`${out}${path}index.html`, "utf8");
  const { window } = new JSDOM(html);
  const { document } = window;
  assert(document.title.includes(expected.topic), `${path}: title must describe its search intent`);
  assert(!titles.has(document.title), `${path}: duplicate title`);
  titles.add(document.title);
  assert(document.head.querySelector('meta[name="description"]')?.content.trim(), `${path}: missing description`);
  assert.equal(document.documentElement.lang, "zh-CN", `${path}: language`);
  assert.equal(document.querySelectorAll("h1").length, 1, `${path}: expected a single main heading`);
  if (expected.question) {
    assert([...document.querySelectorAll("main h3")].some((heading) => heading.textContent === expected.question),
      `${path}: the example must appear as an HTML heading without JavaScript`);
  }
  const robotsMeta = document.head.querySelector('meta[name="robots"]')?.content.toLowerCase() ?? "";
  const canonicals = [...document.head.querySelectorAll('link[rel="canonical"]')].map((el) => el.getAttribute("href"));
  if (preview) {
    assert(robotsMeta.includes("noindex"), `${path}: preview must not be indexed`);
    assert.deepEqual(canonicals, [], `${path}: preview must not declare a canonical`);
  } else {
    const address = `${origin}${path}`;
    assert(!robotsMeta.includes("noindex"), `${path}: production declares noindex`);
    assert.deepEqual(canonicals, [address], `${path}: expected one self-canonical`);
    assert(listed.includes(address), `${path}: missing from sitemap`);
  }
  window.close();
}

console.log(`Static SEO checks passed for ${preview ? "preview" : origin} (${entryPages.size} entry pages).`);
