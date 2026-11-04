import type { ComponentProps, ReactNode } from "react"
import { cn } from "cn"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  FileDollarIcon,
  FilterHorizontalIcon,
  Home01Icon,
  Invoice01Icon,
  Money01Icon,
  Moon02Icon,
  MoreHorizontalIcon,
  Package01Icon,
  Search01Icon,
  SearchIcon,
  Settings01Icon,
  Shield01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SidebarLeftIcon,
  Sun01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"

import { KawaveMark } from "@/components/kawave-mark"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

/**
 * Shared composition for the public landing page (`/` when signed out).
 * It is a marketing page family, not a staff workspace: display headings,
 * roomy sections and rounded panels live here so feature code only arranges
 * content (docs/workspaces.md "Public landing page"). Colors, fonts and the
 * base radius are the app's own tokens, set on the coss ui preset.
 */

/**
 * Top bar: brand at the start, section links centred from `md`, account
 * actions at the end. There is no edge: while the page scrolls under it, a
 * background tint and blur fade from heavy at the top to nothing at the
 * bottom, so the bar never reads as a separate band.
 */
export function MarketingHeader({
  brand,
  nav,
  actions,
}: {
  brand: ReactNode
  /** Centred links; account pages leave it out and keep the empty column. */
  nav?: ReactNode
  actions: ReactNode
}) {
  return (
    <header className="sticky top-0 z-20">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-linear-to-b from-background/95 via-background/75 to-transparent mask-b-from-50% backdrop-blur-md"
      />
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-4 px-4 sm:px-6 md:grid md:h-20 md:grid-cols-[1fr_auto_1fr] lg:px-12">
        <div className="min-w-0">{brand}</div>
        {nav ?? <div />}
        <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-2 md:justify-self-end">
          {actions}
        </div>
      </div>
    </header>
  )
}

/** Kawave KW mark and product name for the public and account headers. */
export function MarketingBrand() {
  return (
    <span className="flex min-w-0 items-center gap-2.5 font-heading text-base font-medium tracking-tight sm:text-lg">
      <KawaveMark className="h-6 sm:h-7" />
      <span className="truncate">Khanect Kawave</span>
    </span>
  )
}

/** Icon-only light/dark switch for the public and account headers. */
export function MarketingThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === "dark"
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={dark ? "Light mode" : "Dark mode"}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      <HugeiconsIcon icon={dark ? Sun01Icon : Moon02Icon} aria-hidden="true" />
    </Button>
  )
}

export function MarketingHero({
  children,
  preview,
}: {
  children: ReactNode
  preview: ReactNode
}) {
  return (
    <section className="px-2 sm:px-4">
      <div className="relative isolate mx-auto max-w-[96rem] overflow-hidden rounded-4xl bg-primary text-primary-foreground [--ring:var(--primary-foreground)] lg:flex lg:min-h-[44rem] lg:items-center">
        <div className="relative z-10 flex flex-col items-start gap-8 px-6 pt-16 pb-12 sm:px-12 lg:w-1/2 lg:py-32 lg:ps-16 lg:pe-8 xl:ps-24">
          {children}
        </div>
        {/* From lg the preview is pinned to the panel's bottom-end corner and
            is wider than its slot, so it always runs off the end and bottom. */}
        <div className="ps-6 sm:ps-12 lg:absolute lg:start-1/2 lg:end-0 lg:bottom-0 lg:ps-0">
          {preview}
        </div>
      </div>
    </section>
  )
}

/** Outlined pill above the hero heading: a short line and one link. */
export function MarketingAnnouncement({
  children,
  action,
}: {
  children: ReactNode
  action: ReactNode
}) {
  return (
    <p className="inline-flex max-w-full items-center gap-3 rounded-full border border-primary-foreground/25 px-4 py-1.5 text-sm">
      <span className="truncate">{children}</span>
      <span
        aria-hidden="true"
        className="h-4 w-px shrink-0 bg-primary-foreground/25"
      />
      <span className="shrink-0 font-medium [&_a]:inline-flex [&_a]:items-center [&_a]:gap-1 [&_a]:underline-offset-4 [&_a]:hover:underline [&_svg]:size-4 [&_svg]:rtl:-scale-x-100">
        {action}
      </span>
    </p>
  )
}

/** The page's only h1, set on the hero panel. */
export function MarketingDisplay(props: ComponentProps<"h1">) {
  return (
    <h1
      className="font-heading text-5xl leading-none font-medium tracking-tight text-balance sm:text-6xl xl:text-7xl"
      {...props}
    />
  )
}

export function MarketingLead(props: ComponentProps<"p">) {
  return (
    <p
      className="max-w-xl text-base text-primary-foreground/80 sm:text-lg"
      {...props}
    />
  )
}

/** Tinted pill holding a short prompt and the hero's main button. */
export function MarketingCtaPill({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex w-full max-w-xl flex-col gap-3 rounded-3xl bg-primary-foreground/10 p-2 ring-1 ring-primary-foreground/20 sm:w-auto sm:flex-row sm:items-center sm:gap-6 sm:rounded-full sm:ps-6">
      <p className="px-4 pt-2 text-primary-foreground/80 sm:p-0">{label}</p>
      {children}
    </div>
  )
}

export type MarketingPreviewTotal = {
  label: string
  amount: string
  caption: string
}

export type MarketingPreviewInvoice = {
  number: string
  customer: string
  date: string
  payment: { label: string; variant: "success" | "warning" | "secondary" }
  due?: string
  owed: string
  total: string
}

const previewRail = [
  { icon: Home01Icon, label: "Home" },
  { icon: ShoppingCart01Icon, label: "Sales", active: true },
  { icon: ShoppingBag01Icon, label: "Purchasing" },
  { icon: Package01Icon, label: "Inventory" },
  { icon: Money01Icon, label: "Money" },
] as const

const previewPanel = [
  { icon: Invoice01Icon, label: "Invoices", active: true },
  { icon: FileDollarIcon, label: "Quotes" },
  { icon: Shield01Icon, label: "Warranties" },
  { icon: UserGroupIcon, label: "Customers" },
] as const

const previewTabs = ["Invoices", "Drafts", "Returns"] as const

/**
 * Cropped picture of the staff app's Sales → Invoices screen for the hero:
 * the icon rail, the Sales panel and the invoice register, drawn with the
 * same tokens, icons and shapes as the real shell (app-shell.tsx,
 * invoices-page.tsx). It is a drawing with made-up rows, never a real
 * shop's data, and is hidden from assistive tech behind one label.
 */
export function MarketingAppPreview({
  label,
  totals,
  invoices,
  size = "hero",
}: {
  label: string
  totals: readonly MarketingPreviewTotal[]
  invoices: readonly MarketingPreviewInvoice[]
  /** `hero` grows on large screens; `compact` stays short beside a form. */
  size?: "hero" | "compact"
}) {
  return (
    <figure
      aria-label={label}
      className={cn(
        "pointer-events-none flex h-[28rem] w-[50rem] max-w-none overflow-hidden rounded-ss-2xl bg-background text-start text-foreground select-none",
        size === "hero" && "lg:h-[36rem]"
      )}
    >
      <div aria-hidden="true" className="contents">
        <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-e border-sidebar-border bg-sidebar py-3 text-sidebar-foreground [&_svg]:size-4">
          <span className="grid size-8 place-items-center rounded-lg">
            <HugeiconsIcon icon={SidebarLeftIcon} />
          </span>
          {previewRail.map((item) => (
            <span
              key={item.label}
              className={cn(
                "grid size-8 place-items-center rounded-lg",
                "active" in item && "bg-sidebar-accent"
              )}
            >
              <HugeiconsIcon icon={item.icon} />
            </span>
          ))}
          <span className="mt-auto grid size-8 place-items-center rounded-lg">
            <HugeiconsIcon icon={Settings01Icon} />
          </span>
          <span className="grid size-7 place-items-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
            ES
          </span>
        </div>
        <div className="hidden w-44 shrink-0 flex-col gap-1 border-e border-sidebar-border bg-sidebar p-2 text-sm text-sidebar-foreground sm:flex [&_svg]:size-4">
          <div className="flex h-8 items-center justify-between ps-2">
            <span className="font-heading text-base font-medium">Sales</span>
            <span className="grid size-7 place-items-center">
              <HugeiconsIcon icon={SearchIcon} />
            </span>
          </div>
          <span className="flex h-8 items-center gap-2 px-2">
            <HugeiconsIcon icon={Add01Icon} />
            New sale
          </span>
          <ul className="mt-2 flex flex-col gap-1">
            {previewPanel.map((item) => (
              <li
                key={item.label}
                className={cn(
                  "flex h-8 items-center gap-2 rounded-lg px-2",
                  "active" in item && "bg-sidebar-accent font-medium"
                )}
              >
                <HugeiconsIcon icon={item.icon} />
                {item.label}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-6">
          <div className="flex items-center justify-between gap-4">
            <span className="font-heading text-3xl font-medium tracking-tight">
              Invoices
            </span>
            <span className="flex items-center gap-2 text-sm [&_svg]:size-4">
              <span className="grid size-9 place-items-center rounded-full border border-border">
                <HugeiconsIcon icon={Search01Icon} />
              </span>
              <span className="grid size-9 place-items-center rounded-full border border-border">
                <HugeiconsIcon icon={MoreHorizontalIcon} />
              </span>
              <span className="flex h-9 items-center rounded-full bg-primary px-4 font-medium text-primary-foreground">
                New invoice
              </span>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="grid flex-1 grid-cols-3 rounded-full bg-muted p-1 text-sm">
              {previewTabs.map((tab, index) => (
                <span
                  key={tab}
                  className={cn(
                    "rounded-full py-1 text-center",
                    index === 0
                      ? "bg-background font-medium shadow-sm"
                      : "text-muted-foreground"
                  )}
                >
                  {tab}
                </span>
              ))}
            </span>
            <span className="grid size-9 place-items-center rounded-full border border-border [&_svg]:size-4">
              <HugeiconsIcon icon={FilterHorizontalIcon} />
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {totals.map((total) => (
              <span
                key={total.label}
                className="flex flex-col gap-1 rounded-2xl border border-border p-3"
              >
                <span className="text-sm font-medium">{total.label}</span>
                <span className="font-medium tabular-nums">{total.amount}</span>
                <span className="text-xs text-muted-foreground">
                  {total.caption}
                </span>
              </span>
            ))}
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-start [&>th]:h-10 [&>th]:px-3 [&>th]:font-medium">
                <th className="text-start">Invoice</th>
                <th className="text-start">Payment</th>
                <th className="text-end">Still owed</th>
                <th className="text-end">Total</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr
                  key={invoice.number}
                  className="border-b border-border align-middle last:border-0 [&>td]:p-3"
                >
                  <td>
                    <span className="flex flex-col gap-1">
                      <span className="font-medium">{invoice.number}</span>
                      <span className="text-xs text-muted-foreground">
                        {invoice.customer} · {invoice.date}
                      </span>
                    </span>
                  </td>
                  <td>
                    <span className="flex flex-col items-start gap-1">
                      <Badge variant={invoice.payment.variant}>
                        {invoice.payment.label}
                      </Badge>
                      {invoice.due ? (
                        <span className="text-xs whitespace-nowrap text-muted-foreground">
                          Due {invoice.due}
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className="text-end font-medium whitespace-nowrap tabular-nums">
                    {invoice.owed}
                  </td>
                  <td className="text-end font-medium whitespace-nowrap tabular-nums">
                    {invoice.total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </figure>
  )
}

/** Quiet row under the hero: a caption and short items with icons. */
export function MarketingStrip({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="border-b border-border">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-12 sm:px-6 md:py-16">
        <p className="text-center text-sm text-muted-foreground">{title}</p>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4 [&_svg]:size-5 [&>li]:flex [&>li]:items-center [&>li]:justify-center [&>li]:gap-2 [&>li]:text-sm [&>li]:font-medium [&>li]:text-muted-foreground">
          {children}
        </ul>
      </div>
    </section>
  )
}

const sectionWidths = {
  default: "max-w-6xl",
  reading: "max-w-3xl",
} as const

/**
 * A titled landing section. `id` is the in-page anchor; the heading gets
 * `${id}-title` and labels the section.
 */
export function MarketingSection({
  id,
  eyebrow,
  title,
  description,
  tone = "default",
  width = "default",
  children,
}: {
  id: string
  eyebrow: string
  title: string
  description: string
  tone?: "default" | "muted"
  width?: keyof typeof sectionWidths
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn(
        "scroll-mt-16 border-b border-border py-16 md:scroll-mt-20 md:py-24",
        tone === "muted" && "bg-muted/40"
      )}
    >
      <div
        className={cn(
          "mx-auto flex w-full flex-col gap-10 px-4 sm:px-6 md:gap-12",
          sectionWidths[width]
        )}
      >
        <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 text-center">
          <p className="text-sm font-medium text-primary">{eyebrow}</p>
          <h2
            id={`${id}-title`}
            className="font-heading text-3xl font-medium tracking-tight text-balance sm:text-4xl"
          >
            {title}
          </h2>
          <p className="text-base text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </section>
  )
}

/** Grid of short feature blurbs with an icon each. */
export function MarketingFeatureGrid({ children }: { children: ReactNode }) {
  return (
    <ul className="grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
      {children}
    </ul>
  )
}

export function MarketingFeature({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <li className="flex gap-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        {icon}
      </span>
      <div className="flex flex-col gap-1">
        <h3 className="font-heading text-base font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{children}</p>
      </div>
    </li>
  )
}

/** Primary-coloured closing call to action. */
export function MarketingCallout({
  title,
  description,
  actions,
}: {
  title: string
  description: string
  actions: ReactNode
}) {
  return (
    <section aria-labelledby="callout-title" className="py-16 md:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col items-start gap-6 rounded-3xl bg-primary px-6 py-10 text-primary-foreground [--ring:var(--primary-foreground)] sm:px-12 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-2">
            <h2
              id="callout-title"
              className="font-heading text-2xl font-medium tracking-tight sm:text-3xl"
            >
              {title}
            </h2>
            <p className="opacity-80">{description}</p>
          </div>
          <div className="flex w-full flex-col items-center gap-4 sm:w-auto sm:flex-row [&_a:not([data-slot=button])]:font-medium [&_a:not([data-slot=button])]:underline-offset-4 [&_a:not([data-slot=button])]:hover:underline">
            {actions}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * Long-form reading page (privacy policy, terms): a reading-width article
 * with its own heading block. Feature code passes sections built from
 * `MarketingArticleSection` and plain paragraphs or `MarketingArticleList`.
 */
export function MarketingArticle({
  title,
  summary,
  meta,
  children,
  footnote,
}: {
  title: string
  summary: string
  /** Quiet line under the summary, such as the last-updated date. */
  meta: string
  children: ReactNode
  footnote?: ReactNode
}) {
  return (
    <article
      aria-labelledby="article-title"
      className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-4 pt-10 pb-16 sm:px-6 md:pt-16 md:pb-24"
    >
      <header className="flex flex-col gap-3 border-b border-border pb-8">
        <h1
          id="article-title"
          className="font-heading text-3xl font-medium tracking-tight text-balance sm:text-4xl"
        >
          {title}
        </h1>
        <p className="text-base text-muted-foreground">{summary}</p>
        <p className="text-sm text-muted-foreground">{meta}</p>
      </header>
      {children}
      {footnote ? (
        <p className="border-t border-border pt-8 text-sm text-muted-foreground [&_a]:font-medium [&_a]:text-foreground [&_a]:underline-offset-4 [&_a]:hover:underline">
          {footnote}
        </p>
      ) : null}
    </article>
  )
}

export function MarketingArticleSection({
  id,
  heading,
  children,
}: {
  id: string
  heading: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 text-base leading-7"
    >
      <h2
        id={`${id}-title`}
        className="font-heading text-xl font-medium tracking-tight"
      >
        {heading}
      </h2>
      {children}
    </section>
  )
}

export function MarketingArticleList({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-2 ps-6 marker:text-muted-foreground">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}

export function MarketingFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="mt-auto border-t border-border">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        {children}
      </div>
    </footer>
  )
}
