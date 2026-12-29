// Second half of `pnpm run build`. Vite writes one empty page that every
// address shares; this turns it into:
//
// - `index.html`, `privacy.html`, `terms.html`: the public pages with their
//   text, title, description, link preview and structured data already in the
//   HTML, for search engines, AI assistants and a faster first paint;
// - `app-shell.html`: the empty page, marked `noindex`, for every address of
//   the app itself;
// - `robots.txt`, `sitemap.xml` and `llms.txt`.
//
// It fails when a page would ship without its text. The web server picks the
// file (docs/operations.md "Public pages and the app shell").
import { createHash } from "node:crypto"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { build } from "vite-plus"

const frontend = new URL("../", import.meta.url)
const dist = new URL("dist/", frontend)
const rendererDir = new URL("node_modules/.prerender/", frontend)

type Page = { path: string; title: string; description: string }

/** What `src/prerender/render.ts` exports; its types need the app's config. */
type Renderer = {
  APP_TITLE: string
  SITE_URL: string
  PUBLIC_PAGES: readonly Page[]
  renderPage: (path: string) => Promise<string>
  structuredData: (page: Page) => object
  requiredText: (path: string) => string[]
  llmsText: () => string
}

await build({
  root: fileURLToPath(frontend),
  logLevel: "warn",
  build: {
    ssr: "src/prerender/render.ts",
    outDir: fileURLToPath(rendererDir),
    emptyOutDir: true,
    copyPublicDir: false,
  },
})

// The pages read the theme and register listeners while they load. Nothing
// here runs an effect, so these answers are all they need.
const listeners = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  window: {
    ...listeners,
    matchMedia: () => ({ matches: false, ...listeners }),
    localStorage: { getItem: () => null },
  },
})

const {
  APP_TITLE,
  PUBLIC_PAGES,
  SITE_URL,
  llmsText,
  renderPage,
  requiredText,
  structuredData,
} = (await import(new URL("render.js", rendererDir).href)) as Renderer

const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

/** Replaces exactly one place in the built page, or stops the build. */
function swap(html: string, from: RegExp, to: string): string {
  if (html.match(new RegExp(from, "g"))?.length !== 1)
    throw new Error(`The built page should have exactly one ${from}`)
  return html.replace(from, () => to)
}

const TITLE = /<title>[^<]*<\/title>/
const DESCRIPTION = /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/
const ROOT = /<div id="root"><\/div>/
const template = readFileSync(new URL("index.html", dist), "utf8")

// Named after its content, like every other asset, so browsers may keep it.
const start = readFileSync(new URL("src/prerender/start.js", frontend))
const startName = `assets/start-${createHash("sha256").update(start).digest("hex").slice(0, 8)}.js`
writeFileSync(new URL(startName, dist), start)

writeFileSync(
  new URL("app-shell.html", dist),
  swap(
    template,
    TITLE,
    `<title>${APP_TITLE}</title>\n    <meta name="robots" content="noindex" />`
  )
)

for (const page of PUBLIC_PAGES) {
  const body = await renderPage(page.path)
  const text = body.replaceAll("<!-- -->", "")
  const missing = requiredText(page.path).filter(
    (phrase) => !text.includes(escape(phrase).replaceAll("'", "&#x27;"))
  )
  if (!/<h1[\s>]/.test(body)) missing.push("its h1")
  if (missing.length > 0)
    throw new Error(`${page.path} was drawn without: ${missing.join(" | ")}`)

  const url = SITE_URL + page.path
  const meta = (key: "name" | "property", name: string, content: string) =>
    `<meta ${key}="${name}" content="${escape(content)}" />`
  const head = [
    `<title>${escape(page.title)}</title>`,
    `<link rel="canonical" href="${url}" />`,
    meta("name", "robots", "index, follow, max-image-preview:large"),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", APP_TITLE),
    meta("property", "og:title", page.title),
    meta("property", "og:description", page.description),
    meta("property", "og:url", url),
    meta("property", "og:image", `${SITE_URL}/share.png`),
    meta("property", "og:image:width", "1200"),
    meta("property", "og:image:height", "630"),
    meta(
      "property",
      "og:image:alt",
      "Khanect Kawave: run your phone shop from one screen."
    ),
    meta("name", "twitter:card", "summary_large_image"),
    `<script type="application/ld+json">${JSON.stringify(structuredData(page)).replaceAll("<", "\\u003c")}</script>`,
    `<script src="/${startName}"></script>`,
  ].join("\n    ")
  let html = swap(template, TITLE, head)
  html = swap(html, DESCRIPTION, meta("name", "description", page.description))
  html = swap(
    html,
    /<html lang="en" dir="ltr">/,
    `<html lang="en" dir="ltr" data-prerendered="${page.path}">`
  )
  html = swap(
    html,
    ROOT,
    `<div id="prerendered">${body}</div>\n    <div id="root"></div>`
  )
  const file = page.path === "/" ? "index.html" : `${page.path.slice(1)}.html`
  writeFileSync(new URL(file, dist), html)
  console.log(`${page.path} → ${file} (${(html.length / 1024).toFixed(0)} KB)`)
}

// The app's own pages stay open to crawlers, which must read `noindex` to obey
// it, and so does /api/: the landing page asks it who is signed in, and a
// crawler refused that answer would draw an error instead of the page.
writeFileSync(
  new URL("robots.txt", dist),
  `# Everyone may read the public pages, AI assistants included.\nUser-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`
)
writeFileSync(
  new URL("sitemap.xml", dist),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PUBLIC_PAGES.map((page) => `  <url><loc>${SITE_URL}${page.path}</loc></url>`).join("\n")}\n</urlset>\n`
)
writeFileSync(new URL("llms.txt", dist), llmsText())
rmSync(rendererDir, { recursive: true, force: true })
