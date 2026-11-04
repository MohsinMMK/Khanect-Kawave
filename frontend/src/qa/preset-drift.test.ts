import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vite-plus/test"

import {
  classesByDeclaration,
  declarationNames,
  tokensByDeclaration,
} from "./preset-classes.ts"

// The classes coss ui installed are the baseline (docs/development.md, Preset
// drift check). A component adapted to the app lists how many of them it left
// out and why, so nothing drifts unnoticed: more or fewer fails this test, and
// DESIGN.md (Component fidelity) describes the differences for people.

/** Official classes each adapted component leaves out, and the reason. */
const adaptedClasses: Record<string, { count: number; reason: string }> = {
  "alert-dialog.tsx": {
    count: 1,
    reason: "shared motion tokens and titles use the app's medium weight",
  },
  "autocomplete.tsx": {
    count: 1,
    reason: "menus open at once (DESIGN.md Motion)",
  },
  "badge.tsx": {
    count: 2,
    reason:
      "destructive stays a soft tint; the app's money and status colors read it",
  },
  "button.tsx": {
    count: 24,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm, plus the app's named variants",
  },
  "calendar.tsx": {
    count: 8,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm; the day button keeps data-day for tests and focus",
  },
  "card.tsx": {
    count: 5,
    reason: "card padding and titles use the app's medium weight",
  },
  "collapsible.tsx": {
    count: 1,
    reason: "shared motion tokens",
  },
  "combobox.tsx": {
    count: 25,
    reason:
      "menus open at once and 44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "context-menu.tsx": {
    count: 10,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "dialog.tsx": {
    count: 8,
    reason:
      "keeps the app's names (DialogContent, DialogOverlay) and its data-slot dialog-content, which the print styles select, so the header, footer and panel read that slot; titles use the app's size and medium weight",
  },
  "drawer.tsx": {
    count: 37,
    reason: "keeps the app's stacked drawers (photo-first and stacked sheets)",
  },
  "empty.tsx": {
    count: 1,
    reason: "titles use the app's medium weight",
  },
  "field.tsx": {
    count: 11,
    reason:
      "plain elements, not Base UI's Field: no validation on leaving a field",
  },
  "fieldset.tsx": {
    count: 1,
    reason: "titles use the app's medium weight",
  },
  "frame.tsx": {
    count: 1,
    reason: "titles use the app's medium weight",
  },
  "input-group.tsx": {
    count: 11,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm; the error border needs aria-invalid=true, since coss's bare [aria-invalid] also turns valid fields red",
  },
  "input.tsx": {
    count: 13,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "menu.tsx": {
    count: 10,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "number-field.tsx": {
    count: 14,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "otp-field.tsx": {
    count: 2,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "popover.tsx": {
    count: 1,
    reason: "titles use the app's medium weight",
  },
  "radio-group.tsx": {
    count: 1,
    reason: "no custom keyframe utility",
  },
  "segmented-control.tsx": {
    count: 6,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "select.tsx": {
    count: 15,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm; long options wrap",
  },
  "sheet.tsx": {
    count: 19,
    reason: "keeps the app's stacked sheets and floating side sheets",
  },
  "sidebar.tsx": {
    count: 51,
    reason: "keeps the app's frame, account row and 44px navigation rows",
  },
  "table.tsx": {
    count: 1,
    reason: "cells keep the app's line height for wrapped text",
  },
  "tabs.tsx": {
    count: 9,
    reason:
      "the app's bar, views and toolbar tab styles; in right to left the indicator reads --active-tab-right, since coss's --active-tab-left puts it on the wrong tab",
  },
  "textarea.tsx": {
    count: 4,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "toast.tsx": {
    count: 2,
    reason:
      "no replaying shake or pulse when a toast updates (DESIGN.md Motion); the top edge reads --toast-top so toasts start below an open sheet's header",
  },
  "toggle-group.tsx": {
    count: 1,
    reason: "the app's spacing prop sets the gap",
  },
  "toggle.tsx": {
    count: 12,
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
}

const SOURCE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
)
const official = (
  JSON.parse(
    readFileSync(path.join(SOURCE_ROOT, "qa/preset-baseline.json"), "utf8")
  ) as { files: Record<string, Record<string, string[]>> }
).files

function uiSource(file: string): string {
  return readFileSync(path.join(SOURCE_ROOT, "components/ui", file), "utf8")
}

// Motion tokens (DESIGN.md Motion): an official duration or easing may give
// way to the shared motion token of the same kind under the same variants,
// as `duration-100` to `duration-(--duration-quick)`.
const MOTION_CLASS = /^((?:[^:]+:)*)(duration|ease)-/

function usesMotionToken(token: string, present: Set<string> | undefined) {
  const match = MOTION_CLASS.exec(token)
  if (!match || !present) return false
  const [, variants, kind] = match
  return [...present].some(
    (candidate) =>
      candidate.startsWith(`${variants}${kind}-`) &&
      candidate.slice(variants!.length).includes(`--${kind}-`)
  )
}

function missingClasses(file: string): string[] {
  const source = uiSource(file)
  const declared = declarationNames(source)
  const present = tokensByDeclaration(source)
  const missing: string[] = []
  for (const [name, tokens] of Object.entries(official[file]!)) {
    if (name !== "(module)" && !declared.has(name)) {
      missing.push(`${name} (part removed)`)
      continue
    }
    for (const token of tokens)
      if (!present[name]?.has(token) && !usesMotionToken(token, present[name]))
        missing.push(`${name}: ${token}`)
  }
  return missing
}

describe("preset fidelity", () => {
  it("leaves out only the recorded official classes", () => {
    // Soft expectations report every drifted component, each by its file name.
    for (const file of Object.keys(official)) {
      const adapted = adaptedClasses[file]
      const missing = missingClasses(file)
      if (adapted) expect.soft(missing.length, file).toBe(adapted.count)
      else expect.soft(missing, file).toEqual([])
    }
  })

  it("records only components in the baseline", () => {
    const unknown = Object.keys(adaptedClasses).filter(
      (file) => !(file in official)
    )
    expect(unknown).toEqual([])
  })

  it("adds no custom variant beyond dark mode", () => {
    const stylesheet = readFileSync(path.join(SOURCE_ROOT, "index.css"), "utf8")
    const variants = [...stylesheet.matchAll(/@custom-variant\s+([\w-]+)/g)]
    expect(variants.map((match) => match[1])).toEqual(["dark"])
  })

  it("keeps the declarations the baseline reads", () => {
    expect(classesByDeclaration('function A() { return "a b c" }').A).toEqual([
      "a",
      "b",
      "c",
    ])
  })
})
