// Fails when what every visit downloads before the app can start has grown
// past its limit. Run after `pnpm run build`; see docs/development.md,
// "Speed checks". Sizes are gzip-compressed, close to what a browser fetches.
//
// A limit sits about a fifth above the size when it was set. When a change
// passes one on purpose, raise that limit in the same change and say why in
// the commit; otherwise load the new code on demand instead.
//
// Also fails when the built page lost its content policy: this is the only
// check of the built page that CI runs.
import { readFileSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { CONTENT_POLICY } from "./content-policy.ts"

const limits: ReadonlyArray<
  readonly [name: string, file: RegExp, kilobytes: number]
> = [
  ["the app's own start-up script", /^\/assets\/index-[\w-]+\.js$/, 125],
  ["the libraries script", /^\/assets\/vendor-[\w-]+\.js$/, 265],
  ["the stylesheet", /^\/assets\/index-[\w-]+\.css$/, 75],
]
const totalLimit = 450

const dist = new URL("../dist/", import.meta.url)
const page = readFileSync(new URL("index.html", dist), "utf8")
// Everything the page itself names: its script, the scripts it preloads and
// its stylesheet. Code loaded on demand is not named there.
const startUp = [
  ...page.matchAll(
    /<(?:script|link)\b[^>]*\b(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g
  ),
].map((match) => match[1]!)

const sizes = new Map<string, number>()
for (const path of startUp) {
  const file = readFileSync(new URL(path.slice(1), dist))
  sizes.set(path, gzipSync(file, { level: 9 }).byteLength / 1024)
}

const failures: string[] = []
const policy = `http-equiv="Content-Security-Policy" content="${CONTENT_POLICY}"`
// Every page `qa/prerender.ts` writes is a document of its own.
for (const file of [
  "index.html",
  "privacy.html",
  "terms.html",
  "app-shell.html",
]) {
  const built = readFileSync(new URL(file, dist), "utf8")
  if (!built.replaceAll("&#39;", "'").includes(policy)) {
    failures.push(`${file} does not carry the content policy.`)
  }
}
const named = new Set<string>()
for (const [name, file, kilobytes] of limits) {
  const paths = startUp.filter((path) => file.test(path))
  if (paths.length !== 1) {
    failures.push(`Expected one file for ${name}, found ${paths.length}.`)
    continue
  }
  const size = sizes.get(paths[0]!)!
  named.add(paths[0]!)
  console.log(`${name}: ${size.toFixed(0)} KB (limit ${kilobytes} KB)`)
  if (size > kilobytes) {
    failures.push(
      `${name} is ${size.toFixed(0)} KB, over its ${kilobytes} KB limit.`
    )
  }
}
const total = [...sizes.values()].reduce((sum, size) => sum + size, 0)
console.log(
  `everything at start-up: ${total.toFixed(0)} KB (limit ${totalLimit} KB)`
)
const others = startUp.filter((path) => !named.has(path))
if (others.length > 0)
  console.log(`also loaded at start-up: ${others.join(", ")}`)
if (total > totalLimit) {
  failures.push(
    `Start-up downloads ${total.toFixed(0)} KB in all, over the ${totalLimit} KB limit.`
  )
}

if (failures.length > 0) {
  console.error(`\nStart-up check failed:\n  ${failures.join("\n  ")}`)
  process.exit(1)
}
