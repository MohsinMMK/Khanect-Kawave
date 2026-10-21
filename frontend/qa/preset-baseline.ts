// Records the official preset classes that src/qa/preset-drift.test.ts checks.
//
// Usage: node qa/preset-baseline.ts <ui folder of a fresh preset app>
// The folder comes from `shadcn init --preset <code>` plus `shadcn add` of
// the installed components (docs/development.md, Preset drift check).

import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { classesByDeclaration } from "../src/qa/preset-classes.ts"

const officialFolder = process.argv[2]
if (!officialFolder) {
  console.error("Usage: node qa/preset-baseline.ts <official ui folder>")
  process.exit(1)
}

const components = JSON.parse(
  readFileSync(new URL("../components.json", import.meta.url), "utf8")
) as { style: string }

const files: Record<string, Record<string, string[]>> = {}
for (const file of readdirSync(officialFolder).sort()) {
  if (!file.endsWith(".tsx")) continue
  const groups = classesByDeclaration(
    readFileSync(join(officialFolder, file), "utf8")
  )
  if (Object.keys(groups).length > 0) files[file] = groups
}

const baseline = fileURLToPath(
  new URL("../src/qa/preset-baseline.json", import.meta.url)
)
writeFileSync(
  baseline,
  `${JSON.stringify({ style: components.style, files }, null, 2)}\n`
)
// Keep the file in the repository's format so the format check passes.
execFileSync("pnpm", ["exec", "vp", "fmt", baseline], { stdio: "inherit" })
console.log(`Recorded ${Object.keys(files).length} components.`)
