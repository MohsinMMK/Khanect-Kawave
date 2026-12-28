import { Fragment, useEffect, useRef } from "react"
import type {
  ComponentProps,
  CSSProperties,
  ReactNode,
  Ref,
  RefObject,
} from "react"
import { cn } from "cn"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  ArrowTurnBackwardIcon,
  Calendar03Icon,
  FileDollarIcon,
  FilterHorizontalIcon,
  Home01Icon,
  Invoice01Icon,
  KanbanIcon,
  LayoutTable01Icon,
  LeftToRightListBulletIcon,
  Money01Icon,
  Moon02Icon,
  MoreHorizontalIcon,
  NoteEditIcon,
  Package01Icon,
  Search01Icon,
  Settings01Icon,
  Shield01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SidebarLeftIcon,
  Sorting05Icon,
  Sun01Icon,
  UnfoldMoreIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"

import { GradientAscii } from "@/components/gradient-ascii"
import { KawaveMark } from "@/components/kawave-mark"
import { DatabaseStatusChip } from "@/components/database/database-cells"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"
import type { StatusTone } from "@/lib/status-tones"

/**
 * Shared composition for the public landing page (`/` when signed out).
 * It is a marketing page family, not a staff workspace: display headings,
 * roomy sections and rounded panels live here so feature code only arranges
 * content (docs/workspaces.md "Public landing page"). Colors, fonts and the
 * base radius are the app's own tokens, set on the coss ui preset.
 */

/**
 * Top bar: brand at the start, section links centred from `md`, account
 * actions at the end. There is no edge: behind it, three stacked blurs fade
 * from strong at the top to nothing a little below the bar, with a tint that
 * fades the same way, so the bar never reads as a separate band. With
 * `overHero` the bar sits on the landing hero instead: its text, hover fill
 * and focus ring switch to the hero's primary-foreground tokens, and the
 * primary tint is lighter at the top of the page (enough to dim the
 * backdrop's bright glow behind the links while it still shows through) and
 * full once scrolled, so the bar stays legible over the app preview.
 */
export function MarketingHeader({
  brand,
  nav,
  actions,
  overHero,
}: {
  brand: ReactNode
  /** Centred links; account pages leave it out and keep the empty column. */
  nav?: ReactNode
  actions: ReactNode
  /** Set while the bar lies over the full-bleed landing hero. */
  overHero?: "clear" | "tinted"
}) {
  return (
    <header
      data-over-hero={overHero}
      className={cn(
        "sticky top-0 z-20",
        overHero &&
          "text-foreground [--accent:color-mix(in_oklch,var(--primary-foreground)_15%,transparent)] [--foreground:var(--primary-foreground)] [--ring:var(--primary-foreground)]"
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -bottom-6 -z-10"
      >
        <div className="absolute inset-0 mask-b-from-25% mask-b-to-55% backdrop-blur-xl" />
        <div className="absolute inset-0 mask-b-from-45% mask-b-to-80% backdrop-blur-md" />
        <div className="absolute inset-0 mask-b-from-65% mask-b-to-100% backdrop-blur-xs" />
        <div
          className={cn(
            "absolute inset-0 bg-linear-to-b to-transparent transition-opacity duration-(--duration-moderate) ease-(--ease-standard)",
            overHero
              ? "from-primary/90 via-primary/55"
              : "from-background/95 via-background/70",
            overHero === "clear" && "opacity-70"
          )}
        />
      </div>
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-4 px-4 sm:px-6 md:grid md:h-20 md:grid-cols-[1fr_auto_1fr] lg:px-12">
        <div className="min-w-0">{brand}</div>
        {nav ?? <div className="max-md:hidden" />}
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
      <span dir="ltr" className="truncate">
        Khanect Kawave
      </span>
    </span>
  )
}

/** Icon-only light/dark switch for the public and account headers. */
export function MarketingThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === "dark"
  const t = useT()
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t(dark ? "shell.lightMode" : "shell.darkMode")}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      <HugeiconsIcon icon={dark ? Sun01Icon : Moon02Icon} aria-hidden="true" />
    </Button>
  )
}

/**
 * Full-bleed primary hero that fills the first screen. It starts under the
 * sticky header (the negative margin matches the header's height) so its
 * ASCII backdrop also fills the bar. The copy is centred, and the app
 * preview is centred below it; from lg the preview fills the header's
 * container, on smaller screens it runs off the end.
 *
 * As the page opens, the copy arrives one step at a time (each word of the
 * title, the lead, the action) and the preview rises after it (`hero-rise`
 * and `hero-screen-rise` in index.css), so the title is a plain string the
 * hero splits into words. A soft primary pool behind the copy keeps it
 * readable over the backdrop, and a selection frame follows the pointer
 * across the title's words (`useWordSelection`).
 */
export function MarketingHero({
  title,
  lead,
  action,
  preview,
  ref,
}: {
  title: string
  lead: ReactNode
  action: ReactNode
  preview: ReactNode
  ref?: Ref<HTMLElement>
}) {
  const previewRef = useRef<HTMLDivElement>(null)
  useGrowOnScroll(previewRef)
  const { frameRef, selectWord, hideSelection } = useWordSelection()
  const words = title.split(" ")
  return (
    <section
      ref={ref}
      className="relative isolate -mt-16 flex min-h-svh flex-col overflow-hidden bg-primary text-primary-foreground [--ring:var(--primary-foreground)] md:-mt-20"
    >
      {/* The landing page's one decorative exception (DESIGN.md): an ASCII
          gradient drawn in the hero's own primary colours. */}
      <GradientAscii
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
      />
      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-col gap-12 px-4 pt-32 pb-16 sm:px-6 md:pt-40 lg:gap-16 lg:px-12 lg:pb-24">
        <div className="relative isolate mx-auto flex max-w-4xl flex-col items-center gap-8 text-center">
          {/* Soft pool of the hero's own primary behind the copy: the ASCII
              dims under the words and stays bright everywhere else. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-16 -inset-y-12 -z-10 bg-radial from-primary/90 from-30% to-transparent to-70% sm:-inset-x-32"
          />
          <div className="relative">
            {/* Each word is its own box, so the line follows its own language. */}
            <MarketingDisplay
              dir="auto"
              onPointerOver={(event) => selectWord(event.target)}
              onPointerLeave={hideSelection}
            >
              {words.map((word, index) => (
                <Fragment key={index}>
                  {index > 0 ? " " : null}
                  <span
                    data-hero-rise
                    data-hero-word
                    style={{ "--hero-step": index } as CSSProperties}
                    className="inline-block"
                  >
                    {word}
                  </span>
                </Fragment>
              ))}
            </MarketingDisplay>
            <SelectionFrame ref={frameRef} />
          </div>
          <MarketingLead
            dir="auto"
            data-hero-rise
            style={{ "--hero-step": words.length } as CSSProperties}
          >
            {lead}
          </MarketingLead>
          <div
            data-hero-rise
            style={{ "--hero-step": words.length + 1 } as CSSProperties}
            className="flex w-full justify-center"
          >
            {action}
          </div>
        </div>
        <div
          ref={previewRef}
          className="origin-top-left will-change-transform lg:origin-top"
        >
          <div data-hero-screen className="origin-bottom-left lg:origin-bottom">
            {preview}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * Decorative selection frame for the hero title, like a design tool's: a thin
 * outline with a square handle at each corner that sits on the word under the
 * pointer and slides from word to word, so it travels in the direction the
 * pointer moved. It appears in place (only its opacity fades) and hides when
 * the pointer leaves the title. Its tint keeps the selected word on a calm
 * primary ground. Reduced motion drops the slide (index.css).
 */
const SELECTION_PADDING = 6

function useWordSelection() {
  const frameRef = useRef<HTMLSpanElement>(null)
  const selectWord = (target: EventTarget) => {
    const frame = frameRef.current
    const area = frame?.parentElement
    if (!frame || !area || !(target instanceof Element)) return
    const word = target.closest("[data-hero-word]")
    if (!word) return
    const areaBox = area.getBoundingClientRect()
    const wordBox = word.getBoundingClientRect()
    const shown = frame.dataset.shown !== undefined
    if (!shown) frame.dataset.instant = ""
    // Measured from the inline start, so right-to-left pages place it too.
    const fromStart =
      getComputedStyle(area).direction === "rtl"
        ? areaBox.right - wordBox.right
        : wordBox.left - areaBox.left
    frame.style.setProperty(
      "--selection-x",
      `${fromStart - SELECTION_PADDING}px`
    )
    frame.style.setProperty(
      "--selection-y",
      `${wordBox.top - areaBox.top - SELECTION_PADDING}px`
    )
    frame.style.setProperty(
      "--selection-w",
      `${wordBox.width + SELECTION_PADDING * 2}px`
    )
    frame.style.setProperty(
      "--selection-h",
      `${wordBox.height + SELECTION_PADDING * 2}px`
    )
    if (!shown) {
      frame.dataset.shown = ""
      requestAnimationFrame(() => delete frame.dataset.instant)
    }
  }
  const hideSelection = () => {
    const frame = frameRef.current
    if (frame) delete frame.dataset.shown
  }
  return { frameRef, selectWord, hideSelection }
}

const SELECTION_HANDLE =
  "absolute size-1.5 bg-primary-foreground ring-1 ring-primary"

function SelectionFrame({ ref }: { ref: Ref<HTMLSpanElement> }) {
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute start-(--selection-x) top-(--selection-y) -z-10 h-(--selection-h) w-(--selection-w) rounded-xs border border-primary-foreground/80 bg-primary/70 opacity-0 transition-all duration-(--duration-moderate) ease-(--ease-standard) data-instant:transition-opacity data-shown:opacity-100"
    >
      <span className={cn(SELECTION_HANDLE, "-start-0.75 -top-0.75")} />
      <span className={cn(SELECTION_HANDLE, "-end-0.75 -top-0.75")} />
      <span className={cn(SELECTION_HANDLE, "-start-0.75 -bottom-0.75")} />
      <span className={cn(SELECTION_HANDLE, "-end-0.75 -bottom-0.75")} />
    </span>
  )
}

/**
 * Scroll-linked entrance for the hero preview: it starts tipped back and a
 * little smaller, grows to full size over the first half screen of scrolling,
 * then scrolls away with the page. Under reduced motion it stays at full size.
 */
function useGrowOnScroll(elementRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = elementRef.current
    if (!element) return
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let frame = 0
    const apply = () => {
      frame = 0
      if (reducedMotion.matches) {
        element.style.transform = ""
        return
      }
      const progress = Math.min(
        Math.max(window.scrollY / (window.innerHeight * 0.5), 0),
        1
      )
      const scale = 0.88 + 0.12 * progress
      const tilt = 12 * (1 - progress)
      element.style.transform = `perspective(1600px) rotateX(${tilt}deg) scale(${scale})`
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(apply)
    }
    apply()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    reducedMotion.addEventListener("change", schedule)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      reducedMotion.removeEventListener("change", schedule)
      element.style.transform = ""
    }
  }, [elementRef])
}

/** The page's only h1, set on the hero panel. */
function MarketingDisplay(props: ComponentProps<"h1">) {
  return (
    <h1
      className="font-heading text-5xl leading-none font-medium tracking-tight text-balance sm:text-6xl xl:text-7xl"
      {...props}
    />
  )
}

function MarketingLead(props: ComponentProps<"p">) {
  return (
    <p
      className="max-w-xl text-base text-pretty text-primary-foreground sm:text-lg"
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

/** One Open / Overdue / Paid card above the drawn invoice table. */
export type MarketingPreviewTotal = {
  label: string
  amount: string
  count: string
  caption: string
}

export type MarketingPreviewInvoice = {
  number: string
  customer: string
  date: string
  due?: string
  payment: { label: string; tone: StatusTone }
  owed: string
  total: string
}

const previewRail = [
  { icon: Home01Icon, label: "Home" },
  { icon: Calendar03Icon, label: "Calendar" },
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

const previewViews = [
  { icon: LayoutTable01Icon, label: "Table", active: true },
  { icon: LeftToRightListBulletIcon, label: "List" },
  { icon: KanbanIcon, label: "Board" },
  { icon: NoteEditIcon, label: "Drafts" },
  { icon: ArrowTurnBackwardIcon, label: "Returns" },
] as const

const previewTools = [Search01Icon, FilterHorizontalIcon, Sorting05Icon]

const previewColumns = [
  { label: "Invoice" },
  { label: "Customer" },
  { label: "Date" },
  { label: "Due" },
  { label: "Payment" },
  { label: "Still owed", numeric: true },
  { label: "Total", numeric: true },
] as const

const RAIL_ITEM =
  "flex h-11 w-14 flex-col items-center justify-center gap-0.5 rounded-lg text-3xs leading-tight"

/**
 * Picture of the staff app's Invoices register in its Table view, the way
 * the shell draws it today: the labelled icon rail, the Sales panel with the
 * shop switcher and the signed-in person, and the inset page with its 45px
 * title band, view row and database toolbar, each ruled edge to edge, and the
 * bordered register with its pager (app-sidebar.tsx, invoices-page.tsx,
 * database-table.tsx). The Open / Overdue / Paid cards stand for the
 * register's payment board lanes, drawn above the table so one picture
 * carries both. It is a drawing with made-up rows, never a real shop's data,
 * and is hidden from assistive tech behind one label.
 */
export function MarketingAppPreview({
  label,
  totals,
  invoices,
}: {
  label: string
  totals: readonly MarketingPreviewTotal[]
  invoices: readonly MarketingPreviewInvoice[]
}) {
  return (
    <figure
      aria-label={label}
      className="pointer-events-none flex h-[42rem] w-full min-w-[60rem] overflow-hidden rounded-2xl bg-sidebar text-start text-foreground shadow-2xl ring-1 ring-primary-foreground/20 select-none lg:h-[48rem]"
    >
      <div aria-hidden="true" className="contents">
        <div
          data-hero-fade
          style={{ "--hero-step": 0 } as CSSProperties}
          className="flex w-16 shrink-0 flex-col items-center gap-1 py-3 text-sidebar-foreground [&_svg]:size-4"
        >
          <span className="mb-1 grid size-8 place-items-center rounded-lg">
            <HugeiconsIcon icon={SidebarLeftIcon} />
          </span>
          {previewRail.map((item) => (
            <span
              key={item.label}
              className={cn(
                RAIL_ITEM,
                // The chosen item reads in the stronger colour, as in the app.
                "active" in item &&
                  "bg-sidebar-accent text-sidebar-accent-foreground"
              )}
            >
              <HugeiconsIcon icon={item.icon} />
              {item.label}
            </span>
          ))}
          <span className={cn(RAIL_ITEM, "mt-auto")}>
            <HugeiconsIcon icon={Settings01Icon} />
            Settings
          </span>
        </div>
        <div
          data-hero-fade
          style={{ "--hero-step": 1 } as CSSProperties}
          className="flex w-56 shrink-0 flex-col gap-1 py-2 pe-2 text-sm text-sidebar-foreground [&_svg]:size-4"
        >
          <div className="flex h-12 items-center gap-2 px-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-accent font-medium text-sidebar-accent-foreground">
              S
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">Sky Mobile</span>
              <span className="truncate text-xs">Owner</span>
            </span>
            <HugeiconsIcon icon={UnfoldMoreIcon} />
          </div>
          <div className="mt-2 flex h-8 items-center justify-between ps-2 pe-1">
            <span className="font-heading text-sm font-medium">Sales</span>
            <HugeiconsIcon icon={Search01Icon} />
          </div>
          <span className="flex h-8 items-center gap-2 px-2">
            <HugeiconsIcon icon={Add01Icon} />
            New sale
          </span>
          <ul className="flex flex-col gap-1">
            {previewPanel.map((item) => (
              <li
                key={item.label}
                className={cn(
                  "flex h-8 items-center gap-2 rounded-lg px-2",
                  "active" in item &&
                    "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                )}
              >
                <HugeiconsIcon icon={item.icon} />
                {item.label}
              </li>
            ))}
          </ul>
          <div className="mt-auto flex h-12 items-center gap-2 px-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
              ES
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">Emma Stone</span>
              <span className="truncate text-xs">emma@skymobile.shop</span>
            </span>
            <HugeiconsIcon icon={UnfoldMoreIcon} />
          </div>
        </div>
        <div className="my-2 me-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-background">
          <div
            data-hero-fade
            style={{ "--hero-step": 2 } as CSSProperties}
            className="flex flex-col text-sm [&_svg]:size-4"
          >
            {/* The app's desktop title band, fixed at 45px: the picture is
                always drawn at desktop size, so it ignores the phone band. */}
            <div className="flex h-[45px] shrink-0 items-center justify-between gap-4 border-b border-sidebar px-6 dark:border-border">
              <span className="flex items-center gap-2 font-heading font-medium">
                <HugeiconsIcon icon={Invoice01Icon} />
                Invoices
                <HugeiconsIcon
                  icon={MoreHorizontalIcon}
                  className="ms-1 text-muted-foreground"
                />
              </span>
              <span className="flex h-8 items-center rounded-lg bg-primary px-3 font-medium text-primary-foreground">
                New invoice
              </span>
            </div>
            <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-sidebar px-6 dark:border-border">
              <span className="flex items-center gap-1">
                <span className="flex h-8 items-center gap-0.5 rounded-lg bg-muted p-0.5">
                  {previewViews.map((view) => (
                    <span
                      key={view.label}
                      className={cn(
                        "flex h-7 items-center gap-1.5 rounded-md px-2",
                        "active" in view
                          ? "bg-background font-medium shadow-xs"
                          : "text-muted-foreground"
                      )}
                    >
                      <HugeiconsIcon icon={view.icon} />
                      {view.label}
                    </span>
                  ))}
                </span>
                <span className="ms-1 flex h-7 items-center gap-1 rounded-md border border-border px-2 font-medium">
                  <HugeiconsIcon icon={Add01Icon} />
                  View
                </span>
              </span>
              <span className="flex items-center gap-2">
                {previewTools.map((icon, index) => (
                  <span
                    key={index}
                    className="grid size-8 place-items-center rounded-lg border border-border"
                  >
                    <HugeiconsIcon icon={icon} />
                  </span>
                ))}
              </span>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
            <div
              data-hero-fade
              style={{ "--hero-step": 3 } as CSSProperties}
              className="grid shrink-0 grid-cols-3 gap-3"
            >
              {totals.map((total) => (
                <span
                  key={total.label}
                  className="flex flex-col gap-1 rounded-xl border border-input bg-popover p-3 shadow-xs/5 dark:bg-input/32"
                >
                  <span className="text-sm font-medium">{total.label}</span>
                  <span className="text-sm tabular-nums">{total.amount}</span>
                  <span className="text-xs text-muted-foreground">
                    {total.count} · {total.caption}
                  </span>
                </span>
              ))}
            </div>
            <div className="min-h-0 overflow-hidden rounded-xl border border-border shadow-xs">
              <table className="w-full text-sm">
                <thead>
                  <tr
                    data-hero-fade
                    style={{ "--hero-step": 4 } as CSSProperties}
                    className="border-b border-border bg-muted/50 text-xs font-medium [&>th]:h-9 [&>th]:border-e [&>th]:border-border [&>th]:px-3 [&>th:last-child]:border-e-0"
                  >
                    {previewColumns.map((column) => (
                      <th
                        key={column.label}
                        className={
                          "numeric" in column ? "text-end" : "text-start"
                        }
                      >
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice, index) => (
                    <tr
                      key={invoice.number}
                      data-hero-fade
                      style={{ "--hero-step": 5 + index } as CSSProperties}
                      className="border-b border-border whitespace-nowrap last:border-0 [&>td]:h-11 [&>td]:border-e [&>td]:border-border [&>td]:px-3 [&>td:last-child]:border-e-0"
                    >
                      <td>
                        <span className="flex items-center gap-2">
                          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5">
                            <HugeiconsIcon icon={Invoice01Icon} />
                          </span>
                          <span className="font-medium text-primary">
                            {invoice.number}
                          </span>
                        </span>
                      </td>
                      <td>{invoice.customer}</td>
                      <td>{invoice.date}</td>
                      <td>{invoice.due ?? "—"}</td>
                      <td>
                        <DatabaseStatusChip tone={invoice.payment.tone}>
                          {invoice.payment.label}
                        </DatabaseStatusChip>
                      </td>
                      <td className="text-end tabular-nums">{invoice.owed}</td>
                      <td className="text-end tabular-nums">{invoice.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div
              data-hero-fade
              style={{ "--hero-step": 5 + invoices.length } as CSSProperties}
              className="flex items-center justify-between text-sm text-muted-foreground"
            >
              <span>1–{invoices.length} of 128</span>
              <span className="flex items-center gap-1 text-foreground">
                {["1", "2", "3"].map((page, index) => (
                  <span
                    key={page}
                    className={cn(
                      "grid size-7 place-items-center rounded-md",
                      index === 0 && "border border-border font-medium"
                    )}
                  >
                    {page}
                  </span>
                ))}
              </span>
            </div>
          </div>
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
 * `${id}-title` and labels the section. `split` puts the heading in a start
 * column that stays in view (with `aside` under it) beside the content; on a
 * phone or tablet it stacks, with `aside` after the content.
 */
export function MarketingSection({
  id,
  eyebrow,
  title,
  description,
  tone = "default",
  width = "default",
  layout = "stacked",
  aside,
  children,
}: {
  id: string
  eyebrow: string
  title: string
  description: string
  tone?: "default" | "muted"
  width?: keyof typeof sectionWidths
  layout?: "stacked" | "split"
  aside?: ReactNode
  children: ReactNode
}) {
  const split = layout === "split"
  const heading = (
    <div
      className={cn(
        "flex flex-col gap-3",
        !split && "mx-auto max-w-2xl items-center text-center"
      )}
    >
      <p className="text-sm font-medium text-primary">{eyebrow}</p>
      <h2
        id={`${id}-title`}
        className="font-heading text-3xl font-medium tracking-tight text-balance sm:text-4xl"
      >
        {title}
      </h2>
      <p className="text-base text-muted-foreground">{description}</p>
    </div>
  )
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
          "mx-auto grid w-full grid-cols-1 gap-10 px-4 sm:px-6 md:gap-12",
          split && "lg:grid-cols-5 lg:gap-16",
          sectionWidths[width]
        )}
      >
        {split ? (
          <>
            {/* On a phone or tablet the aside follows the content. */}
            <div className="contents lg:sticky lg:top-24 lg:col-span-2 lg:flex lg:flex-col lg:gap-7 lg:self-start">
              {heading}
              {aside ? <div className="max-lg:order-last">{aside}</div> : null}
            </div>
            <div className="min-w-0 lg:col-span-3">{children}</div>
          </>
        ) : (
          <>
            {heading}
            {aside}
            {children}
          </>
        )}
      </div>
    </section>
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
