import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vite-plus/test"

import {
  classesByDeclaration,
  declarationNames,
  tokensByDeclaration,
} from "./preset-classes.ts"

// Every official preset class must still be in the same part (function or
// constant) of the installed component. Named variants and phone sizes add
// classes; they never replace these. An intentional difference is listed
// below with its reason, and DESIGN.md (Component fidelity) describes it for
// people. Added classes that override an official one through class merging
// are not detected here; review them with `shadcn add <component> --diff`.

type Exceptions = Record<string, Record<string, string>>

/** Official classes a component part deliberately replaces, as "Part: class". */
const replacedClasses: Exceptions = {
  "button.tsx": {
    "buttonVariants: hover:bg-primary/80":
      "primary/80 leaves white text at 3.5:1 on cyan; the darkened hover keeps 4.5:1",
  },
  "dialog.tsx": {
    "DialogContent: sm:max-w-md":
      "the dialog-width-default token is the same 28rem",
  },
  "drawer.tsx": {
    "DrawerContent: data-[swipe-direction=left]:origin-start":
      "Tailwind has no origin-start utility, so origin-left keeps the scale origin",
    "DrawerContent: data-[swipe-direction=right]:origin-end":
      "Tailwind has no origin-end utility, so origin-right keeps the scale origin",
    "DrawerContent: data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-6rem)]":
      "the same height goes through --drawer-size-max-height so the drawer on top of a stack can stop short of the lower drawer's strip",
    "DrawerContent: data-[swipe-axis=y]:data-nested-drawer-open:h-(--stack-height)":
      "a lower drawer stays a strip taller than the drawer on top so its header shows (stacked sheets)",
    "DrawerContent: group-data-nested-drawer-open/drawer-popup:opacity-0":
      "a lower drawer's header stays readable in its strip (stacked sheets)",
    "DrawerContent: group-data-nested-drawer-swiping/drawer-popup:opacity-100":
      "a lower drawer's content no longer fades, so there is nothing to restore while swiping",
    "DrawerContent: transition-opacity":
      "a lower drawer's content no longer fades (stacked sheets)",
  },
  "dropdown-menu.tsx": {
    "DropdownMenuContent: **:data-[variant=destructive]:**:text-accent-foreground!":
      "destructive items keep their red text while highlighted",
    "DropdownMenuContent: **:data-[variant=destructive]:text-accent-foreground!":
      "destructive items keep their red text while highlighted",
    "DropdownMenuSubContent: **:data-[variant=destructive]:**:text-accent-foreground!":
      "destructive items keep their red text while highlighted",
    "DropdownMenuSubContent: **:data-[variant=destructive]:text-accent-foreground!":
      "destructive items keep their red text while highlighted",
  },
  "select.tsx": {
    "SelectItem: shrink-0":
      "a long option (a product name) wraps instead of being cut off at the field's width",
    "SelectItem: whitespace-nowrap":
      "a long option (a product name) wraps instead of being cut off at the field's width",
  },
  "sheet.tsx": {
    "SheetContent: data-[side=left]:inset-y-0":
      "side sheets float 8px from the edges",
    "SheetContent: data-[side=left]:left-0":
      "side sheets float 8px from the edges",
    "SheetContent: data-[side=left]:h-full":
      "side sheets float 8px from the edges",
    "SheetContent: data-[side=left]:border-e":
      "a floating sheet has a border on every side",
    "SheetContent: data-[side=right]:inset-y-0":
      "side sheets float 8px from the edges",
    "SheetContent: data-[side=right]:right-0":
      "side sheets float 8px from the edges",
    "SheetContent: data-[side=right]:h-full":
      "side sheets float 8px from the edges",
    "SheetContent: data-[side=right]:border-s":
      "a floating sheet has a border on every side",
  },
  "sidebar.tsx": {
    "Sidebar: group-data-[side=left]:border-e":
      "the shell passes a physical side that flips in Arabic",
    "Sidebar: group-data-[side=right]:border-s":
      "the shell passes a physical side that flips in Arabic",
    "SidebarMenu: gap-0.5": "navigation rows sit on the shell's 48px row step",
    "sidebarMenuButtonVariants: h-9":
      "navigation rows are 44px, the shell's row height (docs/workspaces.md)",
    "SidebarMenuAction: end-1":
      "the pin action is centred in the 44px navigation row",
    "SidebarMenuAction: top-1.5":
      "the pin action is centred in the 44px navigation row",
    "SidebarMenuAction: after:-inset-2":
      "the pin action has a 44px phone target",
    "SidebarMenuAction: peer-data-[size=default]/menu-button:top-2":
      "the pin action is centred in the 44px navigation row",
    "SidebarMenuAction: peer-data-[size=lg]/menu-button:top-2.5":
      "the pin action is centred in the 56px account row",
    "SidebarMenuAction: peer-data-[size=sm]/menu-button:top-1":
      "the pin action is centred in the 32px small row",
  },
  "tabs.tsx": {
    "tabsListVariants: justify-center":
      "justify-center-safe: a list wider than the screen scrolls from its first tab",
  },
}

/** Official parts the app does not install. */
const removedDeclarations: Record<string, Record<string, string>> = {
  "sidebar.tsx": {
    SidebarInput: "the shell has no sidebar search",
    SidebarSeparator: "unused",
    SidebarGroupAction: "unused",
    SidebarMenuBadge: "unused",
    SidebarMenuSkeleton: "the menu is static",
    SidebarMenuSub: "the navigation has one level",
    SidebarMenuSubItem: "the navigation has one level",
    SidebarMenuSubButton: "the navigation has one level",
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
  const replaced = replacedClasses[file] ?? {}
  const removed = removedDeclarations[file] ?? {}
  const missing: string[] = []
  for (const [name, tokens] of Object.entries(official[file]!)) {
    if (name !== "(module)" && !declared.has(name)) {
      if (!(name in removed)) missing.push(`${name} (part removed)`)
      continue
    }
    for (const token of tokens) {
      const key = `${name}: ${token}`
      if (
        !present[name]?.has(token) &&
        !(key in replaced) &&
        !usesMotionToken(token, present[name])
      )
        missing.push(key)
    }
  }
  return missing
}

describe("preset fidelity", () => {
  it("keeps the official classes in every installed component", () => {
    // Soft expectations report every drifted component, each by its file name.
    for (const file of Object.keys(official))
      expect.soft(missingClasses(file), file).toEqual([])
  })

  it("lists only exceptions that are still needed", () => {
    const stale: string[] = []
    for (const [file, keys] of Object.entries(replacedClasses)) {
      const present = tokensByDeclaration(uiSource(file))
      for (const key of Object.keys(keys)) {
        const [name, token] = key.split(": ") as [string, string]
        const isOfficial = official[file]?.[name]?.includes(token) ?? false
        if (!isOfficial || present[name]?.has(token))
          stale.push(`${file}: ${key}`)
      }
    }
    for (const [file, names] of Object.entries(removedDeclarations)) {
      const declared = declarationNames(uiSource(file))
      for (const name of Object.keys(names))
        if (declared.has(name)) stale.push(`${file}: ${name}`)
    }
    expect(stale).toEqual([])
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
