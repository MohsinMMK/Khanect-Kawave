import { useState, type CSSProperties, type ReactNode } from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BarCode01Icon,
  CheckmarkCircle02Icon,
  CreditCardIcon,
  LaptopIcon,
  Loading03Icon,
  PrinterIcon,
  Search01Icon,
  SmartPhone01Icon,
  Tablet01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"

import { KawaveMark } from "@/components/kawave-mark"
import {
  prefersStillMotion,
  useInViewOnce,
  useLandingLoop,
} from "@/components/marketing-motion"

/*
 * Two landing sections after the feature bento (owner request, 9 Nov 2026):
 * the screens Kawave runs on, whose example screens fill in as they come into
 * view and light up under the pointer, and three numbered steps that take
 * turns, each with a small looping picture. All pictures are decorative,
 * made-up figures, hidden from assistive tech; reduced motion shows them
 * finished and stops the steps from advancing on their own.
 */

const PANEL = "rounded-xl border border-border bg-background shadow-xs"

const SHIFT =
  "transition-all duration-(--duration-moderate) ease-(--ease-enter)"

/* ---------------------------------------------------------------------- */
/* Screens                                                                 */
/* ---------------------------------------------------------------------- */

export function MarketingDevices({ children }: { children: ReactNode }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{children}</ul>
  )
}

const deviceSpans = {
  one: "",
  wide: "md:col-span-2",
} as const

export function MarketingDeviceCard({
  title,
  description,
  illustration,
  span = "one",
}: {
  title: string
  description: string
  illustration: ReactNode
  span?: keyof typeof deviceSpans
}) {
  const ref = useInViewOnce<HTMLLIElement>()
  return (
    <li
      ref={ref}
      className={cn(
        "group/device flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground",
        deviceSpans[span]
      )}
    >
      <div
        aria-hidden="true"
        className="relative flex h-72 items-end justify-center overflow-hidden bg-muted/40 mask-b-from-85% px-6 pt-8 text-start select-none"
      >
        {illustration}
      </div>
      <div className="flex flex-col items-center gap-1 px-6 py-6 text-center">
        <h3 className="font-heading text-base font-medium">{title}</h3>
        <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      </div>
    </li>
  )
}

/** Dims an example screen until the pointer is over its card. */
function ScreenGlass() {
  return (
    <span
      className={cn(
        SHIFT,
        "pointer-events-none absolute inset-0 bg-foreground/5 group-hover/device:opacity-0"
      )}
    />
  )
}

const BEZEL = "relative overflow-hidden border-4 border-foreground/85"

export function LaptopIllustration() {
  return (
    <div
      className={cn(
        SHIFT,
        "flex w-full max-w-lg translate-y-4 flex-col items-center group-hover/device:translate-y-2"
      )}
    >
      <div className={cn(BEZEL, "w-11/12 rounded-t-xl border-b-0")}>
        <div className="flex aspect-video bg-background text-3xs">
          <div
            data-landing-fill
            style={{ "--fill-step": 0 } as CSSProperties}
            className="flex w-8 shrink-0 flex-col items-center gap-2 bg-muted py-2"
          >
            {[0, 1, 2, 3].map((dot) => (
              <span
                key={dot}
                className={cn(
                  "size-3 rounded-sm",
                  dot === 1 ? "bg-primary" : "bg-foreground/15"
                )}
              />
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
            <div
              data-landing-fill
              style={{ "--fill-step": 1 } as CSSProperties}
              className="flex items-center justify-between font-medium"
            >
              <span>New sale</span>
              <span className="text-muted-foreground">Till 1 · open</span>
            </div>
            {[
              ["iPhone 15 Pro 256 GB", "4,199.00"],
              ["USB-C cable 1 m", "35.00"],
              ["Clear case", "59.00"],
            ].map(([name, amount], index) => (
              <div
                key={name}
                data-landing-fill
                style={{ "--fill-step": 2 + index } as CSSProperties}
                className="flex justify-between border-b border-border pb-1 tabular-nums"
              >
                <span>{name}</span>
                <span>{amount}</span>
              </div>
            ))}
            <div
              data-landing-fill
              style={{ "--fill-step": 5 } as CSSProperties}
              className="mt-auto flex items-center justify-between gap-2"
            >
              <span className="font-medium tabular-nums">QAR 4,293.00</span>
              <span className="rounded-md bg-primary px-2 py-1 font-medium text-primary-foreground">
                Take payment
              </span>
            </div>
          </div>
        </div>
        <ScreenGlass />
      </div>
      <div className="h-3 w-full rounded-b-xl bg-foreground/70" />
    </div>
  )
}

const PHONE_INVOICES = [
  ["INV-1044", "Sara Mansour", "Paid"],
  ["INV-1043", "Hassan Ali", "Paid"],
  ["INV-1042", "Iman Haddad", "Open"],
  ["INV-1041", "Omar Saleh", "Overdue"],
] as const

export function PhoneIllustration() {
  return (
    <div
      className={cn(
        SHIFT,
        BEZEL,
        "w-40 translate-y-10 rounded-3xl group-hover/device:translate-y-6"
      )}
    >
      <div className="flex aspect-9/19 flex-col gap-2 rounded-2xl bg-background p-3 text-3xs">
        <span className="mx-auto mb-1 h-1.5 w-10 rounded-full bg-foreground/85" />
        <span
          data-landing-fill
          style={{ "--fill-step": 0 } as CSSProperties}
          className="text-xs font-medium"
        >
          Invoices
        </span>
        <div
          data-landing-fill
          style={{ "--fill-step": 1 } as CSSProperties}
          className="grid grid-cols-2 gap-1.5"
        >
          {[
            ["Open", "4,320"],
            ["Overdue", "1,200"],
          ].map(([label, amount]) => (
            <span
              key={label}
              className="flex flex-col rounded-md border border-border px-1.5 py-1"
            >
              <span className="text-muted-foreground">{label}</span>
              <span className="font-medium tabular-nums">{amount}</span>
            </span>
          ))}
        </div>
        {PHONE_INVOICES.map(([number, customer, status], index) => (
          <div
            key={number}
            data-landing-fill
            style={{ "--fill-step": 2 + index } as CSSProperties}
            className="flex items-center justify-between gap-1 border-b border-border pb-1"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-medium text-primary">{number}</span>
              <span className="truncate text-muted-foreground">{customer}</span>
            </span>
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                status === "Paid" && "bg-success",
                status === "Open" && "bg-foreground/30",
                status === "Overdue" && "bg-warning"
              )}
            />
          </div>
        ))}
      </div>
      <ScreenGlass />
    </div>
  )
}

const STOCK = [
  ["iPhone 15 Pro", "6 in stock"],
  ["Galaxy S24", "4 in stock"],
  ["AirPods Pro", "12 in stock"],
  ["Pixel 9", "3 in stock"],
  ["iPad Air", "2 in stock"],
  ["USB-C cable", "48 in stock"],
] as const

export function TabletIllustration() {
  return (
    <div
      className={cn(
        SHIFT,
        BEZEL,
        "w-full max-w-md translate-y-8 rounded-2xl group-hover/device:translate-y-4"
      )}
    >
      <div className="flex aspect-4/3 flex-col gap-2 bg-background p-3 text-3xs">
        <div
          data-landing-fill
          style={{ "--fill-step": 0 } as CSSProperties}
          className="flex items-center justify-between gap-2"
        >
          <span className="text-xs font-medium">Inventory</span>
          <span className="flex w-32 items-center gap-1 rounded-md border border-border px-1.5 py-1 text-muted-foreground [&_svg]:size-3">
            <HugeiconsIcon icon={Search01Icon} />
            Search items
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {STOCK.map(([name, count], index) => (
            <div
              key={name}
              data-landing-fill
              style={{ "--fill-step": 1 + index } as CSSProperties}
              className="flex flex-col gap-1 rounded-lg border border-border p-1.5"
            >
              <span className="aspect-4/3 rounded-md bg-muted" />
              <span className="truncate font-medium">{name}</span>
              <span className="text-muted-foreground">{count}</span>
            </div>
          ))}
        </div>
      </div>
      <ScreenGlass />
    </div>
  )
}

const SYNCED_SCREENS = [LaptopIcon, Tablet01Icon, SmartPhone01Icon] as const

export function SyncIllustration() {
  const { ref, step } = useLandingLoop(2, { interval: 1600, hold: 2 })
  const saved = step === 1
  return (
    <div
      ref={ref}
      className="flex h-full flex-col items-center justify-center gap-6 pb-8 text-xs"
    >
      <span
        className={cn(
          SHIFT,
          "flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium shadow-xs [&_svg]:size-3.5",
          saved
            ? "border-success/30 bg-success/10 text-success"
            : "border-border bg-background text-muted-foreground"
        )}
      >
        <HugeiconsIcon
          icon={saved ? CheckmarkCircle02Icon : Loading03Icon}
          className={cn(!saved && "animate-spin")}
        />
        {saved ? "Saved for the whole team" : "Saving the sale…"}
      </span>
      <span className="flex items-center">
        {SYNCED_SCREENS.map((icon, index) => (
          <span key={index} className="flex items-center">
            {index > 0 && (
              <span
                className={cn(
                  SHIFT,
                  "h-px w-6 sm:w-10",
                  saved ? "bg-primary" : "bg-border"
                )}
              />
            )}
            <span
              className={cn(
                SHIFT,
                "grid size-11 place-items-center rounded-xl border bg-background [&_svg]:size-5",
                saved
                  ? "border-primary/40 text-primary"
                  : "border-border text-muted-foreground"
              )}
            >
              <HugeiconsIcon icon={icon} />
            </span>
          </span>
        ))}
      </span>
    </div>
  )
}

/* ---------------------------------------------------------------------- */
/* Steps                                                                   */
/* ---------------------------------------------------------------------- */

export type MarketingStep = {
  title: string
  description: string
  illustration: ReactNode
}

/**
 * Numbered steps that take turns: the active step's heading is full strength
 * and its line fills over five seconds (`data-step-progress`), then the next
 * one takes over. Pointing at or focusing the section pauses the line; a click
 * or Enter on a step's heading picks that step. Under reduced motion the
 * line stands full and the steps only change when picked.
 */
export function MarketingSteps({ steps }: { steps: readonly MarketingStep[] }) {
  const [active, setActive] = useState(0)
  const next = () => {
    if (!prefersStillMotion())
      setActive((current) => (current + 1) % steps.length)
  }
  return (
    <div data-landing-steps className="flex flex-col gap-10 md:gap-14">
      <ol className="flex flex-col items-center gap-1 text-center">
        {steps.map((step, index) => (
          <li key={step.title}>
            <button
              type="button"
              aria-current={index === active ? "step" : undefined}
              onClick={() => setActive(index)}
              className={cn(
                SHIFT,
                "rounded-lg px-2 font-heading text-3xl font-medium tracking-tight outline-offset-4 sm:text-5xl",
                index === active
                  ? "text-foreground"
                  : "text-muted-foreground/50 hover:text-muted-foreground"
              )}
            >
              {step.title}
              <sup className="ms-1 align-super text-sm text-primary tabular-nums">
                {String(index + 1).padStart(2, "0")}
              </sup>
            </button>
          </li>
        ))}
      </ol>
      <ul className="grid gap-8 md:grid-cols-3 md:gap-6">
        {steps.map((step, index) => {
          const isActive = index === active
          return (
            <li key={step.title} className="flex flex-col gap-4">
              <div
                aria-hidden="true"
                className={cn(
                  SHIFT,
                  "relative flex h-60 items-center justify-center overflow-hidden rounded-2xl border bg-card p-6 text-start select-none",
                  isActive
                    ? "border-primary/40 shadow-lg shadow-primary/10"
                    : "border-border opacity-70"
                )}
              >
                {step.illustration}
              </div>
              <div className="flex flex-col gap-2">
                <p className="flex items-baseline gap-2 text-sm font-medium">
                  <span className="text-primary tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  {step.title}
                </p>
                <p className="text-sm text-muted-foreground">
                  {step.description}
                </p>
                <span className="relative mt-1 h-0.5 overflow-hidden rounded-full bg-border">
                  {isActive && (
                    <span
                      key={active}
                      data-step-progress
                      onAnimationEnd={next}
                      className="absolute inset-0 bg-primary"
                    />
                  )}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const COUNTER_KIT = [
  { icon: BarCode01Icon, place: "-top-5 inset-x-0 mx-auto" },
  { icon: PrinterIcon, place: "inset-y-0 -end-5 my-auto" },
  { icon: CreditCardIcon, place: "-bottom-5 inset-x-0 mx-auto" },
  { icon: UserGroupIcon, place: "inset-y-0 -start-5 my-auto" },
] as const

/** Step 1: the shop at the centre, its scanner, printer, card and team around. */
export function SetupIllustration() {
  return (
    <div className="relative grid size-40 place-items-center rounded-full border border-dashed border-border">
      <span className="absolute inset-8 rounded-full border border-dashed border-border" />
      <span className="relative grid size-14 place-items-center rounded-2xl bg-foreground text-background shadow-lg">
        <KawaveMark className="h-5" />
      </span>
      <span data-landing-orbit className="absolute inset-0">
        {COUNTER_KIT.map((kit, index) => (
          <span
            key={index}
            data-landing-orbit-item
            className={cn(
              "absolute grid size-10 place-items-center rounded-xl border border-border bg-background text-foreground shadow-xs [&_svg]:size-4",
              kit.place
            )}
          >
            <HugeiconsIcon icon={kit.icon} />
          </span>
        ))}
      </span>
    </div>
  )
}

const SELL_QUERY = "iphone 15"

/** Step 2: an item is found by typing and added to the sale. */
export function SellIllustration() {
  const { ref, step } = useLandingLoop(SELL_QUERY.length + 3, {
    interval: 180,
    hold: 14,
  })
  const typed = SELL_QUERY.slice(0, step)
  const found = step >= SELL_QUERY.length
  const added = step > SELL_QUERY.length + 1
  return (
    <div ref={ref} className="flex w-full max-w-xs flex-col gap-2 text-xs">
      <div
        className={cn(
          PANEL,
          "flex items-center gap-2 px-3 py-2.5 [&_svg]:size-3.5"
        )}
      >
        <HugeiconsIcon icon={BarCode01Icon} className="text-muted-foreground" />
        <span className="flex min-w-0 flex-1 items-center">
          {typed ? (
            <span className="whitespace-pre">{typed}</span>
          ) : (
            <span className="text-muted-foreground">Scan or type an item</span>
          )}
          <span className="ms-px h-3.5 w-px animate-caret-blink bg-foreground" />
        </span>
      </div>
      <div
        data-shown={found ? "" : undefined}
        className={cn(
          SHIFT,
          PANEL,
          "flex translate-y-1 items-center justify-between gap-2 px-3 py-2 opacity-0 data-shown:translate-y-0 data-shown:opacity-100"
        )}
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">iPhone 15 Pro 256 GB</span>
          <span className="text-muted-foreground tabular-nums">
            QAR 4,199.00
          </span>
        </span>
        <span
          className={cn(
            SHIFT,
            "flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-medium [&_svg]:size-3",
            added
              ? "bg-success/15 text-success"
              : "bg-primary text-primary-foreground"
          )}
        >
          {added && <HugeiconsIcon icon={CheckmarkCircle02Icon} />}
          {added ? "Added" : "Add"}
        </span>
      </div>
    </div>
  )
}

const BOOKS = [
  "Sales and payments",
  "Stock and costs",
  "What customers owe",
] as const

/** Step 3: the books catch up, one part after another. */
export function BooksIllustration() {
  const { ref, step } = useLandingLoop(BOOKS.length + 1, { interval: 900 })
  return (
    <div
      ref={ref}
      className={cn(PANEL, "flex w-full max-w-xs flex-col text-xs")}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="font-medium">
          {step < BOOKS.length ? "Updating your books" : "Books up to date"}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {step} of {BOOKS.length}
        </span>
      </div>
      <ul className="flex flex-col gap-2 px-3 py-2.5">
        {BOOKS.map((part, index) => {
          const done = index < step
          const working = index === step
          return (
            <li key={part} className="flex items-center gap-2 [&_svg]:size-3.5">
              <HugeiconsIcon
                icon={done ? CheckmarkCircle02Icon : Loading03Icon}
                className={cn(
                  done ? "text-primary" : "text-muted-foreground",
                  working && "animate-spin",
                  !done && !working && "opacity-40"
                )}
              />
              <span className={cn(!done && "text-muted-foreground")}>
                {part}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
