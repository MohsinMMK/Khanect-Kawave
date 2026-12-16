import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vite-plus/test"

/**
 * DESIGN.md guard for feature code (`src/features`, `src/routes`): visual
 * decisions belong to `components/ui/` primitives and shared compositions in
 * `components/`, so feature class names may set layout but not typography,
 * radius, shadow, off-scale spacing or raw colors. Rules marked `shared` also
 * hold in `components/`, the `components/ui` primitives included: every screen
 * reads right to left in Arabic, so no class names a physical side. Radius,
 * shadow and type are not shared rules: a shared composition or primitive
 * picks them on purpose, preset-drift holds the primitives to coss, and code
 * review holds the rest to DESIGN.md.
 *
 * Every string literal is split into class tokens; variant prefixes
 * (`md:`, `hover:`, `data-[x=y]:`) and `!`/`-` are removed before matching.
 * Test files never count. A deliberate exception goes in EXCEPTIONS with its
 * reason; an exception that no longer matches fails, so the list stays true.
 * An exception may also name the exact `token` as written (variants included)
 * when only that spelling is deliberate, as for a primitive's side variants.
 */

const RULES: readonly {
  name: string
  test: (utility: string) => boolean
  shared?: boolean
}[] = [
  {
    name: "physical direction (use ms/me/ps/pe, start/end, text-start/end)",
    shared: true,
    test: (u) =>
      // A value is required so ids such as `pr-origin` are not read as classes.
      /^(ml|mr|pl|pr|scroll-m[lr]|scroll-p[lr]|left|right)-(\d+(\.\d+)?|\d+\/\d+|px|auto|full|\[.+\]|\(.+\))$/.test(
        u
      ) ||
      /^(text|float|clear)-(left|right)$/.test(u) ||
      /^(rounded|border)-([lr]|[tb][lr])(-|$)/.test(u),
  },
  {
    name: "weight (DESIGN.md: 400 and 500 only)",
    test: (u) => /^font-(semibold|bold|extrabold|black)$/.test(u),
  },
  {
    name: "heading font (use WorkspaceTitle, SectionTitle or CardTitle)",
    test: (u) => u === "font-heading",
  },
  {
    name: "text size above lg (use WorkspaceTitle or AmountFigure)",
    test: (u) => /^text-(xl|[2-9]xl|\[)/.test(u),
  },
  {
    name: "letter spacing or line height (owned by components)",
    test: (u) => /^(tracking|leading)-/.test(u),
  },
  {
    name: "radius (inherit it; rounded-full and rounded-none only)",
    test: (u) => /^rounded(-|$)/.test(u) && !/^rounded-(full|none)$/.test(u),
  },
  {
    name: "shadow (elevation comes from the component)",
    test: (u) => /^shadow(-|$)/.test(u) && u !== "shadow-none",
  },
  {
    name: "spacing off the 1/2/3/4/6 scale",
    test: (u) => {
      const match =
        /^(gap-x|gap-y|space-x|space-y|gap|px|py|pt|pb|ps|pe|pl|pr|p|mx|my|mt|mb|ms|me|ml|mr|m)-(.+)$/.exec(
          u
        )
      if (!match) return false
      const [, property, step] = match
      // Ids and words such as `p-name` are not spacing utilities.
      if (!/^(\d+(\.\d+)?|px|auto|\[.+\])$/.test(step!)) return false
      if (["0", "px", "1", "2", "3", "4", "6", "auto"].includes(step!))
        return false
      // Optical alignment of an icon with the first line of text.
      return !(property === "mt" && step === "0.5")
    },
  },
  {
    name: "motion timing (use the DESIGN.md motion tokens)",
    test: (u) =>
      /^(duration|ease)-/.test(u) &&
      !/^(duration|ease)-\(--(duration|ease)-/.test(u) &&
      !["duration-0", "ease-none"].includes(u),
  },
  {
    name: "raw color (use semantic variables)",
    test: (u) =>
      /^(bg|text|border|ring|outline|fill|stroke|divide|from|via|to)-(white|black|(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d+)(\/\d+)?$/.test(
        u
      ) ||
      /^(bg|text|border|ring|outline|fill|stroke)-\[(#|rgb|hsl|oklch)/.test(u),
  },
]

/**
 * A primitive whose `side` prop already names a physical edge: callers flip it
 * for Arabic (the app shell and FormSheet pick it from the direction), so a
 * class keyed to that side must name the same physical edge.
 */
function sideKeyed(file: string, utility: string, token: string) {
  return {
    file: `components/ui/${file}`,
    utility,
    token,
    reason:
      "Keyed to the primitive's physical `side` prop, flipped for Arabic.",
  }
}

/**
 * `file` is relative to `src/`; `utility` is the token without variants and
 * `token`, when given, the class exactly as written.
 */
const EXCEPTIONS: readonly {
  file: string
  utility: string
  token?: string
  reason: string
}[] = [
  {
    file: "features/console/console-overview.tsx",
    utility: "rounded-t-sm",
    reason: "Chart bars round their data end only, as chart marks do.",
  },
  {
    file: "features/sell/identifier-camera-scanner.tsx",
    utility: "bg-black",
    reason: "Letterbox behind the live camera video, not a themed surface.",
  },
  {
    file: "features/sell/identifier-camera-scanner.tsx",
    utility: "border-white/80",
    reason: "Aiming frame drawn over live video in either theme.",
  },
  {
    file: "features/sell/identifier-camera-scanner.tsx",
    utility: "rounded-lg",
    reason: "Video frame and aiming frame match the receipt-code chip radius.",
  },
  {
    file: "features/settings/profile-two-factor.tsx",
    utility: "bg-white",
    reason:
      "The QR code stays black on white in every theme so phones read it.",
  },
  {
    file: "features/settings/profile-two-factor.tsx",
    utility: "rounded-lg",
    reason:
      "QR frame, setup key and recovery codes match the receipt-code chip radius.",
  },
  // 8px from the window, or from the agent docked on that side.
  sideKeyed(
    "sheet.tsx",
    "left-[calc(0.5rem+var(--sheet-inset-left,0px))]",
    "data-[side=left]:left-[calc(0.5rem+var(--sheet-inset-left,0px))]"
  ),
  sideKeyed(
    "sheet.tsx",
    "right-[calc(0.5rem+var(--sheet-inset-right,0px))]",
    "data-[side=right]:right-[calc(0.5rem+var(--sheet-inset-right,0px))]"
  ),
  sideKeyed("sidebar.tsx", "left-0", "data-[side=left]:left-0"),
  sideKeyed(
    "sidebar.tsx",
    "left-[calc(var(--sidebar-width)*-1)]",
    "data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)]"
  ),
  sideKeyed("sidebar.tsx", "right-0", "data-[side=right]:right-0"),
  sideKeyed(
    "sidebar.tsx",
    "right-[calc(var(--sidebar-width)*-1)]",
    "data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)]"
  ),
  sideKeyed("sidebar.tsx", "border-r", "group-data-[side=left]:border-r"),
  sideKeyed("sidebar.tsx", "border-l", "group-data-[side=right]:border-l"),
  // The rail's two side classes are coss's own (preset baseline).
  sideKeyed("sidebar.tsx", "right-4", "group-data-[side=left]:-right-4"),
  sideKeyed("sidebar.tsx", "left-0", "group-data-[side=right]:left-0"),
  {
    file: "components/ui/tabs.tsx",
    utility: "left-0",
    token: "left-0",
    reason:
      "The active-tab indicator starts at the physical left because Base UI measures --active-tab-left from that edge in both directions.",
  },
]

const SOURCE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
)

function sourceFiles(directory: string): string[] {
  const files: string[] = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(fullPath))
    else if (
      /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\./.test(entry.name) &&
      !entry.name.endsWith(".gen.ts")
    )
      files.push(fullPath)
  }
  return files
}

/** Drops variant prefixes (outside brackets), `!` and a leading `-`. */
function baseUtility(token: string): string {
  let depth = 0
  let start = 0
  for (let index = 0; index < token.length; index += 1) {
    const character = token[index]
    if (character === "[") depth += 1
    else if (character === "]") depth -= 1
    else if (character === ":" && depth === 0) start = index + 1
  }
  return token.slice(start).replace(/^!/, "").replace(/^-/, "")
}

/** Class lists only: a literal with a capitalised word is copy, not classes. */
function classTokens(source: string): string[] {
  const literals = source.match(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g) ?? []
  return literals.flatMap((literal) => {
    const tokens = literal
      .slice(1, -1)
      .replace(/\$\{[^}]*\}/g, " ")
      .split(/\s+/)
      .filter(Boolean)
    return tokens.some((token) => /^[A-Z]/.test(token)) ? [] : tokens
  })
}

/**
 * The end of the JSX or expression starting at `start`: the first `stop`
 * outside strings and `{…}`, so an arrow such as `(value) => …` inside an
 * attribute does not end a tag early.
 */
function balancedEnd(source: string, start: number, stop: ">" | "}"): number {
  let depth = 0
  let quote: string | undefined
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]
    if (quote) {
      if (character === "\\") index += 1
      else if (character === quote) quote = undefined
    } else if (character === '"' || character === "'" || character === "`")
      quote = character
    else if (character === "{") depth += 1
    else if (character === "}") {
      depth -= 1
      if (stop === "}" && depth === 0) return index
    } else if (character === ">" && stop === ">" && depth === 0) return index
  }
  return source.length
}

/** Every `<Name …>` opening tag, attributes in any order, over many lines. */
function openingTags(source: string, name: string): string[] {
  return [...source.matchAll(new RegExp(`<${name}\\b`, "g"))].map((match) =>
    source.slice(
      match.index,
      balancedEnd(source, match.index + match[0].length, ">") + 1
    )
  )
}

/** The class tokens of a tag's `className`, written as a string or `cn(…)`. */
function classAttribute(tag: string): string[] {
  const match = /\sclassName=(["{])/.exec(tag)
  if (!match) return []
  const start = match.index + match[0].length - 1
  const end =
    match[1] === '"'
      ? tag.indexOf('"', start + 1)
      : balancedEnd(tag, start, "}")
  return classTokens(tag.slice(start, end + 1))
}

/**
 * RadioGroups known to give columns without `grid`, each a real bug left for
 * its feature's owner; listed as `file: utilities` exactly as reported.
 */
const STACKED_RADIO_GROUPS: ReadonlySet<string> = new Set([
  // Shop type cards: `@md/field-group:grid-cols-2` has no effect on coss's
  // flex column, so the cards always stack. Fix belongs to Settings
  // (add `grid` or `@md/field-group:grid`), not to this guard.
  "features/settings/settings-capabilities.tsx: grid-cols-2",
])

describe("DESIGN.md rules in feature code", () => {
  const files = ["features", "routes", "components"].flatMap((directory) =>
    sourceFiles(path.join(SOURCE_ROOT, directory))
  )
  const violations: {
    file: string
    utility: string
    token: string
    rule: string
  }[] = []
  for (const fullPath of files) {
    const file = path.relative(SOURCE_ROOT, fullPath).split(path.sep).join("/")
    // Vendored kloq calendar (shadcn registry, MIT): kept as delivered with
    // its own UI kit, and LTR-only by owner decision (3 Nov 2026).
    if (file.startsWith("components/kloq/")) continue
    const rules = file.startsWith("components/")
      ? RULES.filter((rule) => rule.shared)
      : RULES
    for (const token of classTokens(fs.readFileSync(fullPath, "utf8"))) {
      const utility = baseUtility(token)
      const rule = rules.find((candidate) => candidate.test(utility))
      if (rule) violations.push({ file, utility, token, rule: rule.name })
    }
  }

  const matches = (
    exception: (typeof EXCEPTIONS)[number],
    violation: (typeof violations)[number]
  ) =>
    exception.file === violation.file &&
    exception.utility === violation.utility &&
    (exception.token === undefined || exception.token === violation.token)

  const isExcepted = (violation: (typeof violations)[number]) =>
    EXCEPTIONS.some((exception) => matches(exception, violation))

  it("uses only design-system typography, radius, spacing, color and logical sides", () => {
    const unexpected = violations
      .filter((violation) => !isExcepted(violation))
      .map(({ file, token, rule }) => `${file}: ${token} — ${rule}`)
    expect([...new Set(unexpected)]).toEqual([])
  })

  it("lists only exceptions that are still needed", () => {
    const stale = EXCEPTIONS.filter(
      (exception) =>
        !violations.some((violation) => matches(exception, violation))
    ).map(({ file, utility, token }) => `${file}: ${token ?? utility}`)
    expect(stale).toEqual([])
  })

  it("makes a RadioGroup a grid before giving it columns", () => {
    // coss's RadioGroup is a flex column, so `grid-cols-*` alone does nothing
    // and choice cards fall back to a full-width stack without any error.
    const stacked = files.flatMap((fullPath) => {
      const file = path
        .relative(SOURCE_ROOT, fullPath)
        .split(path.sep)
        .join("/")
      return openingTags(fs.readFileSync(fullPath, "utf8"), "RadioGroup")
        .map((tag) => classAttribute(tag).map(baseUtility))
        .filter(
          (utilities) =>
            utilities.some((utility) => utility.startsWith("grid-cols-")) &&
            !utilities.includes("grid")
        )
        .map((utilities) => `${file}: ${utilities.join(" ")}`)
    })
    expect(stacked.filter((use) => !STACKED_RADIO_GROUPS.has(use))).toEqual([])
    // An exception that no longer matches fails, so the list stays true.
    expect(
      [...STACKED_RADIO_GROUPS].filter((use) => !stacked.includes(use))
    ).toEqual([])
  })
})

/**
 * One text scale, the sizes in coss's own component source (DESIGN.md
 * Typography). coss has no 24px or 30px, changes size at one breakpoint, `sm`,
 * and shows 16px on phones only. The public marketing site and the vendored
 * Calendar keep their own sizes.
 */
describe("tabs", () => {
  const lists = ["features", "routes", "components"]
    .flatMap((directory) => sourceFiles(path.join(SOURCE_ROOT, directory)))
    .filter((fullPath) => !fullPath.includes(`${path.sep}ui${path.sep}`))
    .flatMap((fullPath) =>
      (fs.readFileSync(fullPath, "utf8").match(/<TabsList\b[^>]*>/g) ?? []).map(
        (list) => `${path.relative(SOURCE_ROOT, fullPath)}: ${list}`
      )
    )

  it("never underlines a tab list", () => {
    expect(lists.filter((list) => /variant="underline"/.test(list))).toEqual([])
  })

  it("never stretches a tab list or its tabs", () => {
    expect(
      lists.filter((list) => /\b(w-full|flex-1)\b|:grow\b/.test(list))
    ).toEqual([])
  })
})

const LANDING_FILES = new Set([
  "components/marketing.tsx",
  "components/marketing-bento.tsx",
  "components/marketing-showcase.tsx",
  "components/gradient-ascii.tsx",
])

describe("text scale", () => {
  const files = ["features", "routes", "components"]
    .flatMap((directory) => sourceFiles(path.join(SOURCE_ROOT, directory)))
    .map((fullPath) =>
      path.relative(SOURCE_ROOT, fullPath).split(path.sep).join("/")
    )
    // The landing page's own type scale (DESIGN.md, landing page exception).
    .filter(
      (file) => !file.startsWith("components/kloq/") && !LANDING_FILES.has(file)
    )
  const offScale = files.flatMap((file) =>
    classTokens(fs.readFileSync(path.join(SOURCE_ROOT, file), "utf8"))
      .filter((token) =>
        /^(?:[a-z-]+:)*text-([2-9]xl|2xs|\[\d)|^(md|lg|xl|2xl):text-(3xs|xs|sm|base|lg|xl)$/.test(
          token
        )
      )
      .map((token) => `${file}: ${token}`)
  )
  // coss's small badge is its one 10px size, spelled as coss spells it.
  const allowed = ["components/ui/badge.tsx: sm:text-[.625rem]"]

  it("uses only coss's sizes and its one breakpoint", () => {
    expect(offScale.filter((use) => !allowed.includes(use))).toEqual([])
  })

  it("keeps typed fields 16px on every touch screen, so iOS does not zoom", () => {
    for (const file of [
      "components/ui/input.tsx",
      "components/ui/textarea.tsx",
      "components/ui/input-group.tsx",
      "components/ui/combobox.tsx",
      "components/ui/otp-field.tsx",
      "components/kloq/ui/input.tsx",
      "components/kloq/ui/textarea.tsx",
      "components/kloq/ui/input-group.tsx",
      "components/kloq/ui/number-field.tsx",
      "components/kloq/calendar/event-panel.tsx",
      "components/kloq/calendar/move-to-input.tsx",
      "components/kloq/calendar/quick-add-input.tsx",
    ]) {
      const source = fs.readFileSync(path.join(SOURCE_ROOT, file), "utf8")
      expect.soft(source, file).toContain("pointer-coarse:text-base")
    }
  })

  it("keeps 16px on phones in feature code", () => {
    const desktop16 = files
      .filter((file) => !file.startsWith("components/ui/"))
      .flatMap((file) =>
        (
          fs
            .readFileSync(path.join(SOURCE_ROOT, file), "utf8")
            .match(/"[^"\n]*\btext-base\b[^"\n]*"/g) ?? []
        )
          .filter((literal) => !literal.includes("sm:text-sm"))
          .map((literal) => `${file}: ${literal}`)
      )
    expect(desktop16).toEqual([])
  })
})

/**
 * Screens use the coss controls: a menu, select, date picker or table written
 * as a browser element skips the shared look, sizes and keyboard behavior. Each
 * pattern is searched in feature code, without test helpers; a deliberate use
 * goes in NATIVE_EXCEPTIONS with its reason, and an exception that no longer
 * matches fails.
 */
const NATIVE_CONTROLS: readonly { name: string; pattern: RegExp }[] = [
  { name: "NativeSelect", pattern: /<NativeSelect\b/ },
  { name: "select", pattern: /<select\b/ },
  { name: "textarea", pattern: /<textarea\b/ },
  { name: "table", pattern: /<table\b/ },
  { name: "date input", pattern: /type="(date|datetime-local)"/ },
  // A button handed to a primitive's `render` keeps that primitive's look.
  {
    name: "button",
    pattern: /(?<!render=\{\s*(?:\S+ \? <Link[^>]*> : )?)<button\b/,
  },
]

const NATIVE_EXCEPTIONS: readonly {
  file: string
  control: string
  reason: string
}[] = [
  {
    file: "features/console/console-overview.tsx",
    control: "table",
    reason: "Screen-reader version of the chart beside it; never shown.",
  },
  {
    file: "features/sales-documents/paper-parts.tsx",
    control: "table",
    reason: "Printed document lines, styled by the paper's own stylesheet.",
  },
  {
    file: "features/sales-documents/look-paper.tsx",
    control: "table",
    reason:
      "Printed document lines of template v2, styled by look-paper.css like the PDF.",
  },
  {
    file: "features/sell/sell-item-card.tsx",
    control: "button",
    reason:
      "The photo cover: a larger tap target for Add, hidden from screen readers and Tab, with no look of its own.",
  },
]

describe("coss controls in feature code", () => {
  const found = ["features", "routes"]
    .flatMap((directory) => sourceFiles(path.join(SOURCE_ROOT, directory)))
    .filter((fullPath) => !/\.test-/.test(fullPath))
    .flatMap((fullPath) => {
      const file = path
        .relative(SOURCE_ROOT, fullPath)
        .split(path.sep)
        .join("/")
      const source = fs.readFileSync(fullPath, "utf8")
      return NATIVE_CONTROLS.filter(({ pattern }) => pattern.test(source)).map(
        ({ name }) => ({ file, control: name })
      )
    })

  const isExcepted = (use: { file: string; control: string }) =>
    NATIVE_EXCEPTIONS.some(
      (exception) =>
        exception.file === use.file && exception.control === use.control
    )

  it("writes no browser control where a coss one exists", () => {
    expect(found.filter((use) => !isExcepted(use))).toEqual([])
  })

  it("lists only exceptions that are still needed", () => {
    const stale = NATIVE_EXCEPTIONS.filter(
      (exception) =>
        !found.some(
          (use) =>
            use.file === exception.file && use.control === exception.control
        )
    )
    expect(stale).toEqual([])
  })
})

describe("register height", () => {
  it("lets coss's horizontal Tabs pass the height down to the table", () => {
    // coss Tabs carry `flex-row` in a data-orientation variant, and the rule
    // that fills a page with its table skips flex rows. Without this exception
    // registers shrink to their content and the pager floats up the screen.
    const stylesheet = fs.readFileSync(
      path.join(SOURCE_ROOT, "index.css"),
      "utf8"
    )
    expect(stylesheet.replace(/\s+/g, " ")).toContain(
      '[class*="flex-row"]:not([data-slot="tabs"][data-orientation="horizontal"])'
    )
  })
})

describe("contrast", () => {
  it("adds no opacity to the sidebar text, already muted to the contrast limit", () => {
    const dimmed = fs
      .readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        /sidebar-foreground\/\d/.test(
          fs.readFileSync(path.join(SOURCE_ROOT, file), "utf8")
        )
      )
    expect(dimmed).toEqual([])
  })

  it("gives the dock an opaque surface when it can't blur the page", () => {
    const stylesheet = fs.readFileSync(
      path.join(SOURCE_ROOT, "index.css"),
      "utf8"
    )
    const dock = /@utility dock-surface \{(?<body>[\s\S]*?)\n\}/.exec(
      stylesheet
    )?.groups?.body
    // `bg-muted` is only 4% ink, so it would leave the page showing through.
    const fallbacks = dock?.match(/\n {4}@apply [^;]+;/g)
    expect(fallbacks).toHaveLength(2)
    for (const fallback of fallbacks ?? []) {
      expect(fallback).toContain("bg-popover")
    }
  })
})
