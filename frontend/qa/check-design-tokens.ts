import { readFileSync } from "node:fs"
import { lint } from "@google/design.md/linter"

const design = lint(
  readFileSync(new URL("../../DESIGN.md", import.meta.url), "utf8")
)
const stylesheet = readFileSync(
  new URL("../src/index.css", import.meta.url),
  "utf8"
)

function variablesFor(selector: string): Map<string, string> {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const block = stylesheet.match(
    new RegExp(`${escapedSelector}\\s*\\{([^}]+)\\}`)
  )?.[1]
  if (!block) throw new Error(`Missing ${selector} theme in src/index.css`)
  return new Map(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [
      match[1]!,
      match[2]!.trim(),
    ])
  )
}

const light = variablesFor(":root")
const dark = variablesFor(".dark")
const cssColors: string[] = []
const failures: string[] = []
for (const name of design.designSystem.colors.keys()) {
  const isDark = name.startsWith("dark-")
  const variable = isDark ? name.slice(5) : name
  const value = (isDark ? dark : light).get(variable)
  if (!value)
    failures.push(`colors.${name}: CSS variable --${variable} is missing`)
  else cssColors.push(`  ${name}: ${JSON.stringify(value)}`)
}

// Resolve both palettes with Google's parser, including alpha and OKLCH.
const resolvedCss = lint(`---\ncolors:\n${cssColors.join("\n")}\n---\n`)
if (resolvedCss.summary.errors)
  failures.push("CSS colors could not be resolved by Google's design parser")
for (const [name, expected] of design.designSystem.colors) {
  const actual = resolvedCss.designSystem.colors.get(name)
  if (!actual) {
    failures.push(`colors.${name}: CSS color could not be resolved`)
    continue
  }
  if (
    expected.r !== actual.r ||
    expected.g !== actual.g ||
    expected.b !== actual.b ||
    (expected.a ?? 1) !== (actual.a ?? 1)
  )
    failures.push(`colors.${name}: DESIGN.md differs from src/index.css`)
}

const baseRadius = design.designSystem.rounded.get("base")
if (
  !baseRadius ||
  light.get("radius") !== `${baseRadius.value}${baseRadius.unit}`
) {
  failures.push("rounded.base: DESIGN.md differs from CSS --radius")
}

// Overlay size presets are spacing tokens mirrored as :root variables.
const overlayPresets = [...design.designSystem.spacing].filter(([name]) =>
  /^(sheet-width|drawer-height|dialog-width)-/.test(name)
)
for (const [name, token] of overlayPresets) {
  const expected = `${token.value}${token.unit}`
  const actual = light.get(name)
  if (!actual)
    failures.push(`spacing.${name}: CSS variable --${name} is missing`)
  else if (actual !== expected)
    failures.push(
      `spacing.${name}: DESIGN.md ${expected} differs from CSS ${actual}`
    )
}

if (failures.length) {
  console.error(failures.join("\n"))
  process.exitCode = 1
} else {
  console.log(
    `Design tokens match CSS: ${design.designSystem.colors.size} colors, base radius and ${overlayPresets.length} overlay presets.`
  )
}
