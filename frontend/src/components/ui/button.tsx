"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import type * as React from "react"
import { cn } from "@/lib/utils"
import { Spinner } from "@/components/ui/spinner"

/**
 * An invisible 44px box centred on a control that is smaller than that on
 * phones. Coss does the same for coarse pointers; this also covers a narrow
 * desktop window.
 */
const touchTarget =
  "max-md:after:absolute max-md:after:size-full max-md:after:min-h-11 max-md:after:min-w-11"

/** The raised, bordered surface of an outline button and of a text field. */
const outlineSurface =
  "border-input bg-popover not-dark:bg-clip-padding shadow-xs/5 not-disabled:not-active:not-data-pressed:before:shadow-[0_1px_--theme(--color-black/4%)] dark:bg-input/32 dark:not-disabled:before:shadow-[0_-1px_--theme(--color-white/2%)] dark:not-disabled:not-active:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/6%)] [:disabled,:active,[data-pressed]]:shadow-none"

export const buttonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border text-sm font-medium whitespace-nowrap transition-shadow outline-none before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 data-loading:text-transparent data-loading:select-none pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        // Coss's two densities: its phone ladder (36px default, 32 small, 40
        // large) below 768px and its 32px desktop controls above (DESIGN.md).
        default: "h-9 px-[calc(--spacing(3)-1px)] md:h-8",
        icon: "size-9 md:size-8",
        "icon-lg": "size-10 md:size-9",
        "icon-sm": "size-8 md:size-7",
        "icon-xl": "size-11 md:size-10 [&_svg:not([class*='size-'])]:size-4.5",
        // Keeps its small look on phones; an invisible 44px hit area (owner N1).
        "icon-xs": `size-7 rounded-md before:rounded-[calc(var(--radius-md)-1px)] md:size-6 ${touchTarget} not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3.5`,
        lg: "h-10 px-[calc(--spacing(3.5)-1px)] md:h-9",
        sm: "h-8 gap-1.5 px-[calc(--spacing(2.5)-1px)] md:h-7",
        xl: "h-11 px-[calc(--spacing(4)-1px)] text-base md:h-10 [&_svg:not([class*='size-'])]:size-4.5",
        xs: `h-7 gap-1 rounded-md px-[calc(--spacing(2)-1px)] text-xs before:rounded-[calc(var(--radius-md)-1px)] md:h-6 ${touchTarget} [&_svg:not([class*='size-'])]:size-3.5`,
        // The cart's bottom row (owner direction, 11 Dec 2026): two equal 48px
        // buttons with 12px corners, at every width.
        bar: "h-12 rounded-xl px-[calc(--spacing(4)-1px)] before:rounded-[calc(var(--radius-xl)-1px)]",
        // The cart's 18px title, a button that opens its choices.
        "cart-title":
          "-ms-2 h-auto min-h-8 max-w-full gap-1.5 px-2 py-1 text-lg max-md:min-h-9",
        // A 36px icon button at every width (the cart header's ⋯).
        "icon-header": "size-9",
        // The app's named sizes, each paired with the variant of the same name.
        "receipt-code": "size-20 p-2",
        "receipt-code-responsive":
          "aspect-square h-auto w-full p-2 print:size-20",
        // A labelled view-row button (the reports Period): an icon alone only when
        // the row's labels would not fit on one line (useFitLabels marks the
        // row; the label span carries `in-data-[labels=icons]:hidden`); 36px
        // on phones, like the view chips beside it.
        "fit-label":
          "h-8 gap-1.5 px-[calc(--spacing(3)-1px)] in-data-[labels=icons]:size-8 in-data-[labels=icons]:px-0 max-md:h-9 max-md:in-data-[labels=icons]:size-9",
        "header-action":
          "gap-2 px-[calc(--spacing(2.5)-1px)] max-md:h-9 max-md:min-w-9 md:h-8 md:min-w-8 md:px-[calc(--spacing(3)-1px)]",
        "text-link": "h-auto gap-1 px-0",
        // A link inside a sentence (an error line's Retry): the sentence's
        // own type size, on its baseline, always underlined so it is not
        // told apart by colour alone.
        "inline-link":
          "h-auto gap-1 px-0 align-baseline text-[length:inherit] underline sm:text-[length:inherit]",
        "menu-row": "min-h-10 w-full gap-2.5 px-2.5",
        "summary-card":
          "h-auto min-h-16 w-full gap-1 p-3 max-sm:gap-0.5 max-sm:p-2",
        // A sortable column heading button: a 28px header button; an
        // invisible 44px-tall hit area on phones.
        "column-sort":
          "-mx-1 h-7 gap-1 px-1 max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2 [&_svg:not([class*='size-'])]:size-3.5",
        "inline-edit-start":
          "-ms-2 h-auto min-h-8 gap-1.5 px-2 py-1 max-md:min-h-9",
        // Matches a register view tab in the 44px view row; 36px on phones
        // (coss's phone height).
        "view-chip":
          "gap-2 px-[calc(--spacing(2.5)-1px)] max-md:h-9 max-md:px-[calc(--spacing(3.5)-1px)] md:h-8",
        // The phone dock: a tab is an icon over a 10px label in the dock's
        // segmented pill; the create button is a 60px circle beside it.
        "dock-tab":
          "h-auto gap-0.5 px-1 text-3xs leading-tight sm:text-3xs [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-5",
        "dock-create":
          "size-15 p-0 [&_svg:not([class*='size-'])]:size-6 sm:[&_svg:not([class*='size-'])]:size-6",
        // Matches Avatar `default`, the record header's picture.
        avatar: "size-8",
        // Matches Avatar `hero`, the picture under a full record page's header.
        "avatar-hero": "size-16",
      },
      variant: {
        default:
          "border-primary bg-primary text-primary-foreground shadow-xs shadow-primary/24 not-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] hover:bg-primary/90 data-pressed:bg-primary/90 *:data-[slot=button-loading-indicator]:text-primary-foreground [:active,[data-pressed]]:inset-shadow-[0_1px_--theme(--color-black/8%)] [:disabled,:active,[data-pressed]]:shadow-none",
        destructive:
          "border-destructive bg-destructive text-white shadow-xs shadow-destructive/24 not-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] hover:bg-destructive/90 data-pressed:bg-destructive/90 *:data-[slot=button-loading-indicator]:text-white [:active,[data-pressed]]:inset-shadow-[0_1px_--theme(--color-black/8%)] [:disabled,:active,[data-pressed]]:shadow-none",
        "destructive-outline":
          "border-input bg-popover text-destructive-foreground shadow-xs/5 not-dark:bg-clip-padding not-disabled:not-active:not-data-pressed:before:shadow-[0_1px_--theme(--color-black/4%)] hover:border-destructive/32 hover:bg-destructive/4 data-pressed:border-destructive/32 data-pressed:bg-destructive/4 *:data-[slot=button-loading-indicator]:text-foreground dark:bg-input/32 dark:not-disabled:before:shadow-[0_-1px_--theme(--color-white/2%)] dark:not-disabled:not-active:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/6%)] [:disabled,:active,[data-pressed]]:shadow-none",
        ghost:
          "border-transparent text-foreground hover:bg-accent data-pressed:bg-accent *:data-[slot=button-loading-indicator]:text-foreground",
        link: "border-transparent text-foreground underline-offset-4 hover:underline data-pressed:underline *:data-[slot=button-loading-indicator]:text-foreground",
        outline:
          "border-input bg-popover text-foreground shadow-xs/5 not-dark:bg-clip-padding not-disabled:not-active:not-data-pressed:before:shadow-[0_1px_--theme(--color-black/4%)] hover:bg-accent/50 data-pressed:bg-accent/50 *:data-[slot=button-loading-indicator]:text-foreground dark:bg-input/32 dark:not-disabled:before:shadow-[0_-1px_--theme(--color-white/2%)] dark:not-disabled:not-active:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/6%)] dark:hover:bg-input/64 dark:data-pressed:bg-input/64 [:disabled,:active,[data-pressed]]:shadow-none",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/90 data-pressed:bg-secondary/90 *:data-[slot=button-loading-indicator]:text-secondary-foreground [:active,[data-pressed]]:bg-secondary/80",
        // The app's named variants, restyled in coss's radius, border and
        // hover treatment. Each is used with the size of the same name.
        "receipt-code":
          "border-input bg-white text-black shadow-xs/5 hover:bg-white print:focus-visible:ring-0",
        // Removable applied-filter chip; fades in when the filter is applied.
        "filter-chip":
          "animate-in border-transparent bg-secondary text-secondary-foreground duration-(--duration-moderate) ease-(--ease-enter) fade-in-0 zoom-in-95 hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] data-pressed:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] *:data-[slot=button-loading-indicator]:text-secondary-foreground",
        // A collapsed field (header search) with the field's own surface, so it
        // reads as the field it opens.
        field: `${outlineSurface} text-muted-foreground hover:text-foreground aria-expanded:text-foreground data-pressed:text-foreground *:data-[slot=button-loading-indicator]:text-foreground`,
        // Inline field help: a small control with a 44px target on phones.
        "field-help":
          "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground data-pressed:bg-accent data-pressed:text-foreground *:data-[slot=button-loading-indicator]:text-foreground",
        // Solid light button on a primary-coloured panel (landing hero).
        "on-primary":
          "border-transparent bg-primary-foreground text-primary shadow-xs hover:bg-[color-mix(in_oklch,var(--primary-foreground),var(--primary)_8%)] data-pressed:bg-[color-mix(in_oklch,var(--primary-foreground),var(--primary)_8%)] *:data-[slot=button-loading-indicator]:text-primary [:disabled,:active,[data-pressed]]:shadow-none",
        "menu-row":
          "justify-start border-transparent text-foreground hover:bg-accent focus-visible:bg-accent aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground data-pressed:bg-accent *:data-[slot=button-loading-indicator]:text-foreground",
        // One of a few answers to press (the checkout's quick cash amounts).
        choice: `${outlineSurface} text-foreground hover:bg-accent/50 aria-pressed:border-primary aria-pressed:bg-primary/10 *:data-[slot=button-loading-indicator]:text-foreground dark:hover:bg-input/64 dark:aria-pressed:bg-primary/25`,
        // A colour to pick (an agent's colour): a filled circle from the
        // `--swatch` and `--swatch-ink` the caller sets; the pressed one is ringed.
        swatch:
          "rounded-full bg-(--swatch) text-(--swatch-ink) before:rounded-full aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-background",
        // Register summary card that doubles as a pressed filter (aria-pressed).
        "summary-card": `${outlineSurface} flex-col items-stretch justify-start rounded-xl text-start whitespace-normal text-foreground before:rounded-[calc(var(--radius-xl)-1px)] hover:bg-accent/50 aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:ring-1 aria-pressed:ring-primary *:data-[slot=button-loading-indicator]:text-foreground dark:hover:bg-input/64 dark:aria-pressed:bg-primary/15`,
        // A sortable column heading: keeps the heading's own type and colour,
        // with no fill on hover (headings are labels, not records).
        "column-sort":
          "border-transparent font-[inherit] text-[length:inherit] text-inherit *:data-[slot=button-loading-indicator]:text-foreground sm:text-[length:inherit]",
        // A read value in a label and value row that turns into its field on
        // click (record side sheets).
        "inline-edit-start":
          "max-w-full min-w-0 shrink justify-start border-transparent text-start font-normal [overflow-wrap:anywhere] whitespace-pre-line text-foreground hover:bg-accent data-pressed:bg-accent *:data-[slot=button-loading-indicator]:text-foreground",
        // A one-tap action in a record header's chip row (Sale, Invoice,
        // Call on the customer sheet): the open register view tab's fill, so
        // the row reads like the Customers page's List and Board.
        "view-chip":
          "border-transparent bg-secondary text-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_6%)] aria-expanded:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_6%)] data-pressed:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_6%)] *:data-[slot=button-loading-indicator]:text-foreground",
        // A tab in the phone dock's segmented pill, coss's Tabs look: quiet
        // until it is the current page, then the page-coloured segment.
        "dock-tab":
          "min-w-0 flex-1 flex-col rounded-full border-transparent text-muted-foreground hover:text-foreground aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-sm/5 *:data-[slot=button-loading-indicator]:text-foreground dark:aria-[current=page]:bg-input/30",
        // The phone dock's round create button on the dock's own surface.
        "dock-create":
          "rounded-full dock-surface text-foreground *:data-[slot=button-loading-indicator]:text-foreground",
        // A record's profile picture that opens its profile editor (the
        // customer sheet header): a ring on hover or while open, no fill; a
        // 44px pointer target around the 32px picture on phones.
        "avatar-trigger": `rounded-full border-transparent bg-transparent p-0 before:rounded-full after:rounded-full hover:ring-2 hover:ring-border aria-expanded:ring-2 aria-expanded:ring-ring/50 ${touchTarget}`,
      },
    },
  }
)

export interface ButtonProps extends useRender.ComponentProps<"button"> {
  variant?: VariantProps<typeof buttonVariants>["variant"]
  size?: VariantProps<typeof buttonVariants>["size"]
  loading?: boolean
  /**
   * Base UI's flag for a button rendered as a non-button element (a link).
   * Accepted so call sites keep compiling; the element's own semantics apply.
   */
  nativeButton?: boolean
}

export function Button({
  className,
  variant,
  size,
  render,
  children,
  loading = false,
  disabled: disabledProp,
  nativeButton: _nativeButton,
  ...props
}: ButtonProps): React.ReactElement {
  const isDisabled: boolean = Boolean(loading || disabledProp)
  const typeValue: React.ButtonHTMLAttributes<HTMLButtonElement>["type"] =
    render ? undefined : "button"

  const defaultProps = {
    children: (
      <>
        {children}
        {loading && (
          <Spinner
            className="pointer-events-none absolute"
            data-slot="button-loading-indicator"
          />
        )}
      </>
    ),
    className: cn(buttonVariants({ className, size, variant })),
    "aria-disabled": loading || undefined,
    "data-loading": loading ? "" : undefined,
    "data-size": size ?? "default",
    "data-slot": "button",
    "data-variant": variant ?? "default",
    disabled: isDisabled,
    type: typeValue,
  }

  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  })
}
