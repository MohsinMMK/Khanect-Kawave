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
// drift check). A component adapted to the app lists exactly which of them it
// left out and why, so nothing drifts unnoticed: any other difference fails
// this test, and DESIGN.md (Component fidelity) describes them for people.

/** Official classes each adapted component leaves out, and the reason. */
const adaptedClasses: Record<string, { missing: string[]; reason: string }> = {
  "alert-dialog.tsx": {
    missing: ["AlertDialogTitle: font-bold"],
    reason: "shared motion tokens and titles use the app's medium weight",
  },
  "autocomplete.tsx": {
    missing: ["AutocompletePopup: transition-[scale,opacity]"],
    reason: "menus open at once (DESIGN.md Motion)",
  },
  "badge.tsx": {
    missing: [
      "badgeVariants: [button&,a&]:hover:bg-destructive/90",
      "badgeVariants: text-white",
    ],
    reason:
      "destructive stays a soft tint; the app's money and status colors read it",
  },
  "button.tsx": {
    missing: [
      "buttonVariants: [&_svg:not([class*='size-'])]:size-4",
      "buttonVariants: before:rounded-[calc(var(--radius-md)-1px)]",
      "buttonVariants: h-10",
      "buttonVariants: h-9",
      "buttonVariants: not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-4",
      "buttonVariants: px-[calc(--spacing(2)-1px)]",
      "buttonVariants: rounded-md",
      "buttonVariants: size-10",
      "buttonVariants: size-7",
      "buttonVariants: size-9",
      "buttonVariants: sm:[&_svg:not([class*='size-'])]:size-3.5",
      "buttonVariants: sm:h-10",
      "buttonVariants: sm:h-6",
      "buttonVariants: sm:h-7",
      "buttonVariants: sm:h-8",
      "buttonVariants: sm:h-9",
      "buttonVariants: sm:not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3.5",
      "buttonVariants: sm:size-10",
      "buttonVariants: sm:size-6",
      "buttonVariants: sm:size-7",
      "buttonVariants: sm:size-8",
      "buttonVariants: sm:size-9",
      "buttonVariants: sm:text-xs",
      "buttonVariants: text-sm",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm, plus the app's named variants",
  },
  "calendar.tsx": {
    missing: [
      "Calendar: h-9",
      "Calendar: rtl:rotate-180",
      "Calendar: sm:[&_svg:not([class*='size-'])]:size-4",
      "Calendar: sm:[--cell-size:--spacing(9)]",
      "Calendar: sm:h-8",
      "Calendar: sm:text-sm",
      "buttonClassNames: sm:[&_svg:not([class*='size-'])]:size-4",
      "buttonClassNames: sm:text-sm",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm; the day button keeps data-day for tests and focus",
  },
  "card.tsx": {
    missing: [
      "CardFooter: p-6",
      "CardFrameTitle: font-semibold",
      "CardHeader: p-6",
      "CardPanel: p-6",
      "CardTitle: font-semibold",
    ],
    reason: "card padding and titles use the app's medium weight",
  },
  "collapsible.tsx": {
    missing: ["CollapsiblePanel: collapsible-panel"],
    reason: "shared motion tokens",
  },
  "combobox.tsx": {
    missing: [
      "ComboboxChip: sm:[&_svg:not([class*='size-'])]:size-3.5",
      "ComboboxChip: sm:text-xs/(--text-xs--line-height)",
      "ComboboxChipRemove: sm:[&_svg:not([class*='size-'])]:size-3.5",
      "ComboboxChips: min-h-9",
      "ComboboxChips: sm:*:min-h-6",
      "ComboboxChips: sm:[&_svg:not([class*='size-'])]:size-4",
      "ComboboxChips: sm:has-data-[size=lg]:*:min-h-7",
      "ComboboxChips: sm:has-data-[size=lg]:min-h-9",
      "ComboboxChips: sm:has-data-[size=sm]:*:min-h-5",
      "ComboboxChips: sm:has-data-[size=sm]:min-h-7",
      "ComboboxChips: sm:min-h-8",
      "ComboboxChips: sm:text-sm",
      "ComboboxChipsInput: sm:text-sm",
      "ComboboxEmpty: sm:text-sm",
      "ComboboxInput: size-8",
      "ComboboxInput: sm:*:data-[slot=combobox-input]:ps-[calc(--spacing(8)-1px)]",
      "ComboboxInput: sm:[&_svg:not([class*='size-'])]:size-4",
      "ComboboxInput: sm:data-[size=sm]:*:data-[slot=combobox-input]:ps-[calc(--spacing(7)-1px)]",
      "ComboboxInput: sm:size-7",
      "ComboboxItem: http://www.w3.org/2000/svg",
      "ComboboxItem: min-h-8",
      "ComboboxItem: sm:[&_svg:not([class*='size-'])]:size-4",
      "ComboboxItem: sm:min-h-7",
      "ComboboxItem: sm:text-sm",
      "ComboboxPopup: transition-[scale,opacity]",
    ],
    reason:
      "menus open at once and 44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "context-menu.tsx": {
    missing: [
      "ContextMenuCheckboxItem: min-h-8",
      "ContextMenuCheckboxItem: sm:min-h-7",
      "ContextMenuItem: min-h-8",
      "ContextMenuItem: sm:min-h-7",
      "ContextMenuLinkItem: min-h-8",
      "ContextMenuLinkItem: sm:min-h-7",
      "ContextMenuRadioItem: min-h-8",
      "ContextMenuRadioItem: sm:min-h-7",
      "ContextMenuSubTrigger: min-h-8",
      "ContextMenuSubTrigger: sm:min-h-7",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "dialog.tsx": {
    missing: [
      "DialogBackdrop (part removed)",
      "DialogFooter: in-[[data-slot=dialog-popup]:has([data-slot=dialog-panel])]:pt-3",
      "DialogHeader: in-[[data-slot=dialog-popup]:has([data-slot=dialog-panel])]:pb-3",
      "DialogPanel: in-[[data-slot=dialog-popup]:has([data-slot=dialog-footer]:not(.border-t))]:pb-1",
      "DialogPanel: in-[[data-slot=dialog-popup]:has([data-slot=dialog-header])]:pt-1",
      "DialogPopup (part removed)",
      "DialogTitle: font-bold",
      "DialogTitle: text-xl",
    ],
    reason:
      "keeps the app's names (DialogContent, DialogOverlay) and its data-slot dialog-content, which the print styles select, so the header, footer and panel read that slot; titles use the app's size and medium weight",
  },
  "drawer.tsx": {
    missing: [
      "DrawerBackdrop (part removed)",
      "DrawerBar (part removed)",
      "DrawerFooter: bg-muted/72",
      "DrawerFooter: border-t",
      "DrawerFooter: cursor-default",
      "DrawerFooter: data-slot",
      "DrawerFooter: flex-col-reverse",
      "DrawerFooter: in-[[data-slot=drawer-popup]:has([data-slot=drawer-panel])]:pt-3",
      "DrawerFooter: pb-(--safe-area-inset-bottom,0px)",
      "DrawerFooter: pb-[calc(env(safe-area-inset-bottom,0px)+--spacing(4))]",
      "DrawerFooter: pb-[calc(env(safe-area-inset-bottom,0px)+--spacing(6))]",
      "DrawerFooter: pt-4",
      "DrawerFooter: px-6",
      "DrawerFooter: sm:flex-row",
      "DrawerFooter: sm:justify-end",
      "DrawerHeader: cursor-default",
      "DrawerHeader: data-slot",
      "DrawerHeader: gap-2",
      "DrawerHeader: in-[[data-slot=drawer-popup]:has([data-slot=drawer-panel])]:pb-3",
      "DrawerHeader: max-sm:pb-4",
      "DrawerHeader: p-6",
      "DrawerMenu (part removed)",
      "DrawerMenuCheckboxItem (part removed)",
      "DrawerMenuGroup (part removed)",
      "DrawerMenuGroupLabel (part removed)",
      "DrawerMenuItem (part removed)",
      "DrawerMenuRadioGroup (part removed)",
      "DrawerMenuRadioItem (part removed)",
      "DrawerMenuSeparator (part removed)",
      "DrawerMenuTrigger (part removed)",
      "DrawerPanel (part removed)",
      "DrawerPopup (part removed)",
      "DrawerSwipeArea (part removed)",
      "DrawerTitle: font-bold",
      "DrawerTitle: leading-none",
      "DrawerTitle: text-xl",
      "DrawerViewport (part removed)",
    ],
    reason: "keeps the app's stacked drawers (photo-first and stacked sheets)",
  },
  "empty.tsx": {
    missing: ["EmptyTitle: font-bold"],
    reason: "titles use the app's medium weight",
  },
  "field.tsx": {
    missing: [
      "Field: flex",
      "Field: flex-col",
      "Field: gap-2",
      "Field: items-start",
      "FieldLabel: data-disabled:opacity-64",
      "FieldLabel: font-medium",
      "FieldLabel: inline-flex",
      "FieldLabel: items-center",
      "FieldLabel: sm:text-sm/4",
      "FieldLabel: text-base/4.5",
      "FieldLabel: text-foreground",
    ],
    reason:
      "plain elements, not Base UI's Field: no validation on leaving a field",
  },
  "fieldset.tsx": {
    missing: ["FieldsetLegend: font-semibold"],
    reason: "titles use the app's medium weight",
  },
  "frame.tsx": {
    missing: ["FrameTitle: font-semibold"],
    reason: "titles use the app's medium weight",
  },
  "input-group.tsx": {
    missing: [
      "InputGroup: **:[textarea]:max-sm:min-h-23.5",
      "InputGroup: dark:has-[input[aria-invalid],textarea[aria-invalid]]:ring-destructive/24",
      "InputGroup: dark:not-has-[input:disabled,textarea:disabled]:not-has-[input:focus-visible,textarea:focus-visible]:not-has-[input[aria-invalid],textarea[aria-invalid]]:before:shadow-[0_-1px_--theme(--color-white/6%)]",
      "InputGroup: has-[input:disabled,textarea:disabled,input:focus-visible,textarea:focus-visible,input[aria-invalid],textarea[aria-invalid]]:shadow-none",
      "InputGroup: has-[input:focus-visible,textarea:focus-visible]:has-[input[aria-invalid],textarea[aria-invalid]]:border-destructive/64",
      "InputGroup: has-[input:focus-visible,textarea:focus-visible]:has-[input[aria-invalid],textarea[aria-invalid]]:ring-destructive/16",
      "InputGroup: has-[input[aria-invalid],textarea[aria-invalid]]:border-destructive/36",
      "InputGroup: not-has-[input:disabled,textarea:disabled]:not-has-[input:focus-visible,textarea:focus-visible]:not-has-[input[aria-invalid],textarea[aria-invalid]]:before:shadow-[0_1px_--theme(--color-black/4%)]",
      "InputGroup: sm:text-sm",
      "InputGroupText: sm:in-[[data-slot=input-group]:has([data-slot=input-control],[data-slot=textarea-control])]:[&_svg:not([class*='size-'])]:size-4",
      "inputGroupAddonVariants: sm:in-[[data-slot=input-group]:has([data-slot=input-control],[data-slot=textarea-control])]:[&_svg:not([class*='size-'])]:size-4",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm; the error border needs aria-invalid=true, since coss's bare [aria-invalid] also turns valid fields red",
  },
  "input.tsx": {
    missing: [
      "Input: h-7.5",
      "Input: h-8.5",
      "Input: h-9.5",
      "Input: leading-7.5",
      "Input: leading-8.5",
      "Input: leading-9.5",
      "Input: sm:h-6.5",
      "Input: sm:h-7.5",
      "Input: sm:h-8.5",
      "Input: sm:leading-6.5",
      "Input: sm:leading-7.5",
      "Input: sm:leading-8.5",
      "Input: sm:text-sm",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "menu.tsx": {
    missing: [
      "MenuCheckboxItem: min-h-8",
      "MenuCheckboxItem: sm:min-h-7",
      "MenuItem: min-h-8",
      "MenuItem: sm:min-h-7",
      "MenuLinkItem: min-h-8",
      "MenuLinkItem: sm:min-h-7",
      "MenuRadioItem: min-h-8",
      "MenuRadioItem: sm:min-h-7",
      "MenuSubTrigger: min-h-8",
      "MenuSubTrigger: sm:min-h-7",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "number-field.tsx": {
    missing: [
      "NumberFieldGroup: sm:text-sm",
      "NumberFieldInput: h-8.5",
      "NumberFieldInput: in-data-[size=lg]:h-9.5",
      "NumberFieldInput: in-data-[size=lg]:leading-9.5",
      "NumberFieldInput: in-data-[size=sm]:h-7.5",
      "NumberFieldInput: in-data-[size=sm]:leading-7.5",
      "NumberFieldInput: leading-8.5",
      "NumberFieldInput: sm:h-7.5",
      "NumberFieldInput: sm:in-data-[size=lg]:h-8.5",
      "NumberFieldInput: sm:in-data-[size=lg]:leading-8.5",
      "NumberFieldInput: sm:in-data-[size=sm]:h-6.5",
      "NumberFieldInput: sm:in-data-[size=sm]:leading-8.5",
      "NumberFieldInput: sm:leading-7.5",
      "NumberFieldScrubArea: drop-shadow-[0_1px_1px_#0008]",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "otp-field.tsx": {
    missing: [
      "OTPFieldInput: in-[[data-slot=otp-field][data-size=lg]]:size-10",
      "OTPFieldInput: size-9",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "popover.tsx": {
    missing: ["PopoverTitle: font-semibold"],
    reason: "titles use the app's medium weight",
  },
  "radio-group.tsx": {
    missing: ["Radio: radio-indicator"],
    reason: "no custom keyframe utility",
  },
  "segmented-control.tsx": {
    missing: [
      "segmentedControlItemSizeClassNames: h-7.5",
      "segmentedControlItemSizeClassNames: h-8.5",
      "segmentedControlItemSizeClassNames: h-9.5",
      "segmentedControlItemSizeClassNames: sm:h-6.5",
      "segmentedControlItemSizeClassNames: sm:h-7.5",
      "segmentedControlItemSizeClassNames: sm:h-8.5",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "select.tsx": {
    missing: [
      "SelectItem: http://www.w3.org/2000/svg",
      "SelectItem: min-h-8",
      "SelectItem: sm:[&_svg:not([class*='size-'])]:size-4",
      "SelectItem: sm:min-h-7",
      "SelectItem: sm:text-sm",
      "SelectLabel: sm:text-sm/4",
      "SelectPopup: sm:size-4",
      "selectTriggerIconClassName: sm:size-4",
      "selectTriggerVariants: min-h-10",
      "selectTriggerVariants: min-h-9",
      "selectTriggerVariants: sm:[&_svg:not([class*='size-'])]:size-4",
      "selectTriggerVariants: sm:min-h-7",
      "selectTriggerVariants: sm:min-h-8",
      "selectTriggerVariants: sm:min-h-9",
      "selectTriggerVariants: sm:text-sm",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm; long options wrap",
  },
  "sheet.tsx": {
    missing: [
      "SheetBackdrop (part removed)",
      "SheetFooter: bg-muted/72",
      "SheetFooter: data-slot",
      "SheetFooter: flex-col-reverse",
      "SheetFooter: in-[[data-slot=sheet-popup]:has([data-slot=sheet-panel])]:pt-3",
      "SheetFooter: pb-6",
      "SheetFooter: pt-4",
      "SheetFooter: px-6",
      "SheetFooter: sm:flex-row",
      "SheetFooter: sm:justify-end",
      "SheetHeader: data-slot",
      "SheetHeader: in-[[data-slot=sheet-popup]:has([data-slot=sheet-panel])]:pb-3",
      "SheetHeader: max-sm:pb-4",
      "SheetPanel (part removed)",
      "SheetPopup (part removed)",
      "SheetTitle: font-bold",
      "SheetTitle: leading-none",
      "SheetTitle: text-xl",
      "SheetViewport (part removed)",
    ],
    reason: "keeps the app's stacked sheets and floating side sheets",
  },
  "sidebar.tsx": {
    missing: [
      "Sidebar: [&>button]:hidden",
      "Sidebar: end-0",
      "Sidebar: group-data-[collapsible=offcanvas]:end-[calc(var(--sidebar-width)*-1)]",
      "Sidebar: group-data-[collapsible=offcanvas]:start-[calc(var(--sidebar-width)*-1)]",
      "Sidebar: group-data-[side=left]:border-e",
      "Sidebar: group-data-[side=right]:border-s",
      "Sidebar: start-0",
      "SidebarContent: h-full",
      "SidebarGroupAction (part removed)",
      "SidebarGroupLabel: data-sidebar",
      "SidebarGroupLabel: data-slot",
      "SidebarGroupLabel: px-2",
      "SidebarInput (part removed)",
      "SidebarMenuAction: [&>svg:not([class*='size-'])]:size-4",
      "SidebarMenuAction: after:-inset-2",
      "SidebarMenuAction: data-[state=open]:opacity-100",
      "SidebarMenuAction: data-sidebar",
      "SidebarMenuAction: data-slot",
      "SidebarMenuAction: peer-data-[active=true]/menu-button:text-sidebar-accent-foreground",
      "SidebarMenuAction: peer-data-[size=default]/menu-button:top-1.5",
      "SidebarMenuAction: peer-data-[size=lg]/menu-button:top-2.5",
      "SidebarMenuAction: peer-data-[size=sm]/menu-button:top-1",
      "SidebarMenuAction: right-1",
      "SidebarMenuAction: top-1.5",
      "SidebarMenuBadge (part removed)",
      "SidebarMenuButton: data-active",
      "SidebarMenuButton: data-sidebar",
      "SidebarMenuButton: data-size",
      "SidebarMenuButton: data-slot",
      "SidebarMenuSkeleton (part removed)",
      "SidebarMenuSub (part removed)",
      "SidebarMenuSubButton (part removed)",
      "SidebarMenuSubItem (part removed)",
      "SidebarProvider: max-md",
      "SidebarRail: -translate-x-1/2",
      "SidebarRail: rtl:translate-x-1/2",
      "SidebarSeparator (part removed)",
      "SidebarTrigger: size-7",
      "sidebarMenuButtonVariants: [&>svg:not([class*='size-'])]:size-4",
      "sidebarMenuButtonVariants: [&>svg]:shrink-0",
      "sidebarMenuButtonVariants: data-[active=true]:bg-sidebar-accent",
      "sidebarMenuButtonVariants: data-[active=true]:font-medium",
      "sidebarMenuButtonVariants: data-[active=true]:text-sidebar-accent-foreground",
      "sidebarMenuButtonVariants: data-[state=open]:hover:bg-sidebar-accent",
      "sidebarMenuButtonVariants: data-[state=open]:hover:text-sidebar-accent-foreground",
      "sidebarMenuButtonVariants: h-12",
      "sidebarMenuButtonVariants: h-7",
      "sidebarMenuButtonVariants: hover:shadow-[0_0_0_1px_hsl(var(--sidebar-accent))]",
      "sidebarMenuButtonVariants: p-2",
      "sidebarMenuButtonVariants: shadow-[0_0_0_1px_hsl(var(--sidebar-border))]",
    ],
    reason: "keeps the app's frame, account row and 44px navigation rows",
  },
  "table.tsx": {
    missing: ["TableCell: leading-none"],
    reason: "cells keep the app's line height for wrapped text",
  },
  "tabs.tsx": {
    missing: [
      "TabsList: *:data-[slot=tabs-tab]:hover:bg-accent",
      "TabsList: data-[orientation=horizontal]:py-1",
      "TabsList: data-[orientation=vertical]:px-1",
      "TabsList: p-0.5",
      "TabsList: rounded-lg",
      "TabsList: rtl:-translate-x-(--active-tab-left)",
      "TabsList: tab-indicator",
      "TabsList: text-muted-foreground/72",
      "TabsTab: tabs-tab",
    ],
    reason:
      "the app's bar, views and toolbar tab styles; in right to left the indicator reads --active-tab-right, since coss's --active-tab-left puts it on the wrong tab",
  },
  "textarea.tsx": {
    missing: [
      "Textarea: max-sm:min-h-19.5",
      "Textarea: max-sm:min-h-20.5",
      "Textarea: max-sm:min-h-21.5",
      "Textarea: sm:text-sm",
    ],
    reason:
      "44px phone targets and 32px desktop controls at the app's md breakpoint, not coss's sm",
  },
  "toast.tsx": {
    missing: [
      "Toasts: data-[position*=top]:top-(--toast-inset)",
      "upsertReplayClassName (part removed)",
    ],
    reason:
      "no replaying shake or pulse when a toast updates (DESIGN.md Motion); the top edge reads --toast-top so toasts start below an open sheet's header",
  },
  "toggle-group.tsx": {
    missing: ["ToggleGroup: gap-0.5"],
    reason: "the app's spacing prop sets the gap",
  },
  "toggle.tsx": {
    missing: [
      "toggleVariants: h-10",
      "toggleVariants: h-8",
      "toggleVariants: h-9",
      "toggleVariants: min-w-10",
      "toggleVariants: min-w-8",
      "toggleVariants: min-w-9",
      "toggleVariants: sm:h-7",
      "toggleVariants: sm:h-8",
      "toggleVariants: sm:h-9",
      "toggleVariants: sm:min-w-7",
      "toggleVariants: sm:min-w-8",
      "toggleVariants: sm:min-w-9",
    ],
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

/**
 * `dropdown-menu.tsx`, the menu nearly every screen imports, follows coss's
 * `menu.tsx` part by part under the app's own names. Each part lists the
 * official classes it leaves out. Its checkbox item leaves out the most: coss
 * draws both the tick and the switch there, and the app's switch is a separate
 * part with a tick at the end of the plain item.
 */
const menuWrapperParts: Record<
  string,
  { official: string; missing: string[] }
> = {
  DropdownMenuTrigger: { official: "MenuTrigger", missing: [] },
  DropdownMenuContent: {
    official: "MenuPopup",
    missing: ["not-[class*='w-']:min-w-32"],
  },
  DropdownMenuGroup: { official: "MenuGroup", missing: [] },
  DropdownMenuItem: {
    official: "MenuItem",
    missing: [
      "[&>svg:not([class*='size-'])]:size-4.5",
      "[&>svg]:pointer-events-none",
      "[&>svg]:shrink-0",
      "min-h-8",
      "sm:[&>svg:not([class*='size-'])]:size-4",
      "sm:min-h-7",
    ],
  },
  DropdownMenuCheckboxItem: {
    official: "MenuCheckboxItem",
    missing: [
      "-ms-0.5",
      "[--thumb-size:--spacing(4)]",
      "[transition:translate_.15s,border-radius_.15s,scale_.1s_.1s,transform-origin_.15s]",
      "aspect-square",
      "bg-background",
      "block",
      "col-start-1",
      "col-start-2",
      "data-checked:bg-primary",
      "data-unchecked:bg-input",
      "duration-200",
      "focus-visible:ring-2",
      "focus-visible:ring-offset-1",
      "focus-visible:ring-offset-background",
      "focus-visible:ring-ring",
      "gap-4",
      "grid",
      "grid-cols-[.75rem_1fr]",
      "grid-cols-[1fr_auto]",
      "h-[calc(var(--thumb-size)+2px)]",
      "h-full",
      "in-[[data-slot=menu-checkbox-item]:active]:not-data-disabled:scale-x-110",
      "in-[[data-slot=menu-checkbox-item]:active]:rounded-[var(--thumb-size)/calc(var(--thumb-size)*1.10)]",
      "in-[[data-slot=menu-checkbox-item][data-checked]]:origin-[var(--thumb-size)_50%]",
      "in-[[data-slot=menu-checkbox-item][data-checked]]:translate-x-[calc(var(--thumb-size)-4px)]",
      "in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)]",
      "inline-flex",
      "inset-shadow-[0_1px_--theme(--color-black/4%)]",
      "min-h-8",
      "origin-start",
      "outline-none",
      "p-px",
      "pe-1.5",
      "pe-4",
      "rounded-(--thumb-size)",
      "rounded-full",
      "rtl:in-[[data-slot=menu-checkbox-item][data-checked]]:-translate-x-[calc(var(--thumb-size)-4px)]",
      "rtl:in-[[data-slot=menu-checkbox-item][data-checked]]:origin-left",
      "rtl:origin-right",
      "shadow-sm/5",
      "shrink-0",
      "sm:[--thumb-size:--spacing(3)]",
      "sm:min-h-7",
      "transition-[background-color,box-shadow]",
      "w-[calc(var(--thumb-size)*2-2px)]",
      "will-change-transform",
    ],
  },
  DropdownMenuRadioGroup: { official: "MenuRadioGroup", missing: [] },
  DropdownMenuRadioItem: {
    official: "MenuRadioItem",
    missing: [
      "-ms-0.5",
      "col-start-1",
      "col-start-2",
      "grid",
      "grid-cols-[.75rem_1fr]",
      "in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)]",
      "min-h-8",
      "outline-none",
      "pe-4",
      "sm:min-h-7",
    ],
  },
  DropdownMenuLabel: { official: "MenuGroupLabel", missing: [] },
  DropdownMenuSeparator: { official: "MenuSeparator", missing: [] },
  DropdownMenuShortcut: { official: "MenuShortcut", missing: [] },
  DropdownMenuSub: { official: "MenuSub", missing: [] },
  DropdownMenuSubTrigger: {
    official: "MenuSubTrigger",
    missing: ["min-h-8", "outline-none", "sm:min-h-7"],
  },
  DropdownMenuSubContent: { official: "MenuSubPopup", missing: [] },
}

/** Rows a finger presses: the wrapper must keep their 44px phone height. */
const menuWrapperRows = [
  "DropdownMenuItem",
  "DropdownMenuSubTrigger",
  "DropdownMenuCheckboxItem",
  "DropdownMenuSwitchItem",
  "DropdownMenuRadioItem",
]

/** Baseline tokens that are not classes: `data-slot` values and the svg namespace. */
const NOT_A_CLASS = /^(menu-|http:)/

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
      expect.soft(missing.sort(), file).toEqual(adapted?.missing ?? [])
    }
  })

  it("keeps the menu wrapper on coss's menu classes", () => {
    const present = tokensByDeclaration(uiSource("dropdown-menu.tsx"))
    for (const [part, { official: name, missing }] of Object.entries(
      menuWrapperParts
    )) {
      const left = official["menu.tsx"]![name]!.filter(
        (token) =>
          !NOT_A_CLASS.test(token) &&
          !present[part]?.has(token) &&
          !usesMotionToken(token, present[part])
      )
      expect.soft(left, part).toEqual(missing)
    }
  })

  it("keeps the menu wrapper's rows 44px tall on phones", () => {
    const present = tokensByDeclaration(uiSource("dropdown-menu.tsx"))
    for (const part of menuWrapperRows) {
      expect.soft(present[part]?.has("max-md:min-h-11"), part).toBe(true)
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
