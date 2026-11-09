import type { ReactNode } from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CheckmarkCircle02Icon,
  CommandIcon,
  Home01Icon,
  LockIcon,
  Package01Icon,
  Search01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

import { useLandingLoop } from "@/components/marketing-motion"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import { shopCurrency } from "@/lib/shop-location"

/*
 * The landing page's feature bento (owner request, 9 Nov 2026): one card per
 * feature, each topped by a small looping picture of that feature at work,
 * drawn from the app's own words and made-up figures. The pictures are
 * decorative and hidden from assistive tech; the card's title and text carry
 * the meaning. Under reduced motion each picture holds its finished state.
 */

const PANEL = "rounded-xl border border-border bg-background shadow-xs"

/** Smooth in-place change between a picture's states. */
const SHIFT =
  "transition-all duration-(--duration-moderate) ease-(--ease-enter)"

/** A part that rises into place once its state is reached. */
const ARRIVE = cn(
  SHIFT,
  "translate-y-1 opacity-0 data-shown:translate-y-0 data-shown:opacity-100"
)

function shown(condition: boolean) {
  return condition ? "" : undefined
}

function money(amount: number) {
  return amount.toLocaleString("en-US", { minimumFractionDigits: 2 })
}

export function MarketingBento({ children }: { children: ReactNode }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{children}</ul>
  )
}

const bentoSpans = {
  one: "",
  wide: "md:col-span-2",
  "tablet-wide": "md:col-span-2 lg:col-span-1",
} as const

export function MarketingBentoCard({
  title,
  description,
  illustration,
  span = "one",
}: {
  title: string
  description: string
  illustration: ReactNode
  span?: keyof typeof bentoSpans
}) {
  return (
    <li
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground",
        bentoSpans[span]
      )}
    >
      <div
        aria-hidden="true"
        className="relative flex h-64 items-center justify-center overflow-hidden mask-b-from-80% p-6 text-start select-none"
      >
        {illustration}
      </div>
      <div className="flex flex-col gap-1 px-6 pb-6">
        <h3 className="font-heading text-base font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </li>
  )
}

/* New sale: a barcode is scanned, the lines drop in, the card pays. */

const SALE_LINES = [
  {
    name: "iPhone 15 Pro 256 GB",
    detail: "IMEI 35 829104 551203 7",
    amount: 4199,
  },
  { name: "onboarding.art.cable", amount: 35 },
  { name: "onboarding.art.case", amount: 59 },
] as const satisfies ReadonlyArray<{
  name: string
  detail?: string
  amount: number
}>

/** A sample line's name: a model name as is, a word through `t`. */
function lineName(t: (key: MessageKey) => string, name: string) {
  return name.startsWith("onboarding.") ? t(name as MessageKey) : name
}

const BARCODE = [1, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 2, 3, 1, 2, 1, 1, 3, 1]
const BAR_WIDTHS = { 1: "w-px", 2: "w-0.5", 3: "w-1" } as const

export function SaleIllustration() {
  const t = useT()
  const currency = shopCurrency()
  const { ref, step } = useLandingLoop(SALE_LINES.length + 2, { hold: 2 })
  const lines = Math.min(step, SALE_LINES.length)
  const paid = step > SALE_LINES.length
  const total = SALE_LINES.slice(0, lines).reduce(
    (sum, line) => sum + line.amount,
    0
  )
  return (
    <div ref={ref} className="flex w-full max-w-lg items-center gap-4">
      <div
        className={cn(
          PANEL,
          "relative hidden h-40 w-40 shrink-0 flex-col items-center justify-center gap-2 overflow-hidden sm:flex"
        )}
      >
        <span className="flex h-16 items-stretch gap-0.5">
          {BARCODE.map((width, index) => (
            <span
              key={index}
              className={cn(
                "bg-foreground",
                BAR_WIDTHS[width as keyof typeof BAR_WIDTHS]
              )}
            />
          ))}
        </span>
        <span className="text-3xs text-muted-foreground tabular-nums">
          6 194043 011852
        </span>
        <span
          data-landing-scan
          className="absolute inset-x-3 top-1/2 h-0.5 rounded-full bg-primary"
        />
      </div>
      <div className={cn(PANEL, "flex min-w-0 flex-1 flex-col text-xs")}>
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="flex items-center gap-1.5 font-medium [&_svg]:size-3.5">
            <HugeiconsIcon icon={ShoppingCart01Icon} />
            {t("onboarding.art.newSale")}
          </span>
          <span className="text-muted-foreground">
            {t(lines === 1 ? "onboarding.art.item" : "onboarding.art.items", {
              count: lines,
            })}
          </span>
        </div>
        <ul className="flex flex-col gap-2 px-3 py-2">
          {SALE_LINES.map((line, index) => (
            <li
              key={line.name}
              data-shown={shown(lines > index)}
              className={cn(ARRIVE, "flex items-start justify-between gap-3")}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">
                  {lineName(t, line.name)}
                </span>
                {"detail" in line && (
                  <span className="truncate text-3xs text-muted-foreground tabular-nums">
                    {line.detail}
                  </span>
                )}
              </span>
              <span className="tabular-nums">{money(line.amount)}</span>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between border-t border-border px-3 py-2 font-medium">
          <span>{t("onboarding.art.total")}</span>
          <span className="tabular-nums">
            {currency} {money(total)}
          </span>
        </div>
        <div className="px-3 pb-3">
          <span
            className={cn(
              SHIFT,
              "flex h-8 items-center justify-center gap-1.5 rounded-lg font-medium [&_svg]:size-3.5",
              paid
                ? "bg-success/15 text-success"
                : "bg-primary text-primary-foreground"
            )}
          >
            {paid && <HugeiconsIcon icon={CheckmarkCircle02Icon} />}
            {paid ? t("onboarding.art.paid") : t("onboarding.art.takePayment")}
          </span>
        </div>
      </div>
    </div>
  )
}

/* Every device by IMEI: one phone's life, step by step. */

const DEVICE_LIFE = [
  { label: "onboarding.art.bought", detail: "onboarding.art.boughtFrom" },
  { label: "onboarding.art.inStock", detail: "onboarding.art.mainShelf" },
  { label: "onboarding.art.sold", detail: "onboarding.art.soldOn" },
  { label: "onboarding.art.warranty", detail: "onboarding.art.warrantyUntil" },
] as const satisfies ReadonlyArray<{ label: MessageKey; detail: MessageKey }>

export function DeviceIllustration() {
  const t = useT()
  const { ref, step } = useLandingLoop(DEVICE_LIFE.length)
  return (
    <div
      ref={ref}
      className={cn(PANEL, "flex w-full max-w-xs flex-col text-xs")}
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted [&_svg]:size-4">
          <HugeiconsIcon icon={SmartPhone01Icon} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">iPhone 15 Pro 256 GB</span>
          <span className="truncate text-3xs text-muted-foreground tabular-nums">
            IMEI 35 829104 551203 7 · 35 829104 551204 5
          </span>
        </span>
      </div>
      <ol className="flex flex-col px-3 py-2">
        {DEVICE_LIFE.map((stage, index) => (
          <li key={stage.label} className="flex gap-3">
            <span className="flex flex-col items-center">
              <span
                className={cn(
                  SHIFT,
                  "mt-0.5 size-3 shrink-0 rounded-full border-2",
                  index <= step
                    ? "border-primary bg-primary"
                    : "border-border bg-background",
                  index === step && "ring-4 ring-primary/20"
                )}
              />
              {index < DEVICE_LIFE.length - 1 && (
                <span
                  className={cn(
                    SHIFT,
                    "w-0.5 flex-1",
                    index < step ? "bg-primary" : "bg-border"
                  )}
                />
              )}
            </span>
            <span
              className={cn(
                SHIFT,
                "flex flex-col pb-3",
                index > step && "opacity-40"
              )}
            >
              <span className="font-medium">{t(stage.label)}</span>
              <span className="text-muted-foreground">{t(stage.detail)}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/* Invoices and quotes: a quote checks off its way to paid. */

const QUOTE_TRAIL = [
  { label: "Quote QT-0312 sent as a link", time: "10:02" },
  { label: "Approved by the customer", time: "10:41" },
  { label: "Turned into invoice INV-1044", time: "10:42" },
  { label: "Paid in full", time: "11:15" },
] as const

export function QuoteIllustration() {
  const { ref, step } = useLandingLoop(QUOTE_TRAIL.length + 1)
  return (
    <div
      ref={ref}
      className={cn(PANEL, "flex w-full max-w-xs flex-col text-xs")}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
        <span className="truncate font-medium">Quote for Sara Mansour</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {step} of {QUOTE_TRAIL.length} done
        </span>
      </div>
      <ul className="flex flex-col gap-2.5 px-3 py-3">
        {QUOTE_TRAIL.map((item, index) => {
          const done = index < step
          return (
            <li key={item.label} className="flex items-center gap-2">
              <span
                className={cn(
                  SHIFT,
                  "grid size-4 shrink-0 place-items-center rounded-full border [&_svg]:size-2.5",
                  done
                    ? "scale-100 border-primary bg-primary text-primary-foreground"
                    : "scale-90 border-border text-transparent"
                )}
              >
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} />
              </span>
              <span
                className={cn(
                  SHIFT,
                  "min-w-0 flex-1 truncate",
                  !done && "text-muted-foreground"
                )}
              >
                {item.label}
              </span>
              <span
                data-shown={shown(done)}
                className={cn(
                  ARRIVE,
                  "shrink-0 text-muted-foreground tabular-nums"
                )}
              >
                {item.time}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* Accounting built in: a sale posts lines that balance. */

const POSTING = [
  { account: "onboarding.art.cardPayouts", debit: 4293 },
  { account: "onboarding.art.sales", credit: 4293 },
  { account: "onboarding.art.costOfSales", debit: 3650 },
  { account: "onboarding.art.stock", credit: 3650 },
] as const satisfies ReadonlyArray<{
  account: MessageKey
  debit?: number
  credit?: number
}>

export function AccountingIllustration() {
  const t = useT()
  const { ref, step } = useLandingLoop(POSTING.length + 2, { hold: 2 })
  return (
    <div
      ref={ref}
      className={cn(PANEL, "flex w-full max-w-xs flex-col text-xs")}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
        <span className="font-medium">{t("onboarding.art.saleNumber")}</span>
        <span
          data-shown={shown(step > POSTING.length)}
          className={cn(
            ARRIVE,
            "flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 font-medium text-success [&_svg]:size-3"
          )}
        >
          <HugeiconsIcon icon={CheckmarkCircle02Icon} />
          {t("onboarding.art.balanced")}
        </span>
      </div>
      <table className="w-full">
        <thead>
          <tr className="text-3xs text-muted-foreground [&>th]:px-3 [&>th]:pt-2 [&>th]:pb-1 [&>th]:font-medium">
            <th className="text-start">{t("onboarding.art.account")}</th>
            <th className="text-end">{t("onboarding.art.debit")}</th>
            <th className="text-end">{t("onboarding.art.credit")}</th>
          </tr>
        </thead>
        <tbody>
          {POSTING.map((line, index) => (
            <tr
              key={line.account}
              data-shown={shown(step > index)}
              className={cn(ARRIVE, "tabular-nums [&>td]:px-3 [&>td]:py-1")}
            >
              <td className={cn("text-start", "credit" in line && "ps-6")}>
                {t(line.account)}
              </td>
              <td className="text-end">
                {"debit" in line ? money(line.debit) : ""}
              </td>
              <td className="text-end">
                {"credit" in line ? money(line.credit) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 flex justify-between border-t border-border px-3 py-2 font-medium tabular-nums">
        <span>{t("onboarding.art.posted")}</span>
        <span>
          {shopCurrency()} {money(step > 1 ? 4293 : 0)}
        </span>
      </div>
    </div>
  )
}

/* Your team, your rules: the same item seen by each role. */

const TEAM = [
  { initials: "MK", name: "Mariam", role: "Owner", seesCost: true },
  { initials: "OA", name: "Omar", role: "Accountant", seesCost: true },
  { initials: "RS", name: "Ravi", role: "Cashier", seesCost: false },
] as const

export function TeamIllustration() {
  const { ref, step } = useLandingLoop(TEAM.length, {
    interval: 1800,
    hold: 1,
  })
  const viewer = TEAM[step]!
  return (
    <div ref={ref} className="flex w-full max-w-xs flex-col gap-3 text-xs">
      <ul className="flex items-center justify-center gap-2">
        {TEAM.map((person, index) => (
          <li
            key={person.name}
            className={cn(
              SHIFT,
              "flex items-center gap-1.5 rounded-full border py-1 ps-1 pe-2.5",
              index === step
                ? "border-primary bg-primary/10"
                : "border-border bg-background opacity-60"
            )}
          >
            <span className="grid size-5 place-items-center rounded-full bg-primary text-3xs font-medium text-primary-foreground">
              {person.initials}
            </span>
            {person.role}
          </li>
        ))}
      </ul>
      <div className={cn(PANEL, "flex flex-col")}>
        <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
          <span className="font-medium">iPhone 15 Pro 256 GB</span>
          <span className="text-muted-foreground">Seen by {viewer.name}</span>
        </div>
        <dl className="flex flex-col gap-1.5 px-3 py-2 tabular-nums [&_dt]:text-muted-foreground [&>div]:flex [&>div]:justify-between">
          <div>
            <dt>Price</dt>
            <dd>QAR 4,199.00</dd>
          </div>
          <div>
            <dt>Cost</dt>
            <dd>
              <CostValue visible={viewer.seesCost}>QAR 3,650.00</CostValue>
            </dd>
          </div>
          <div>
            <dt>Margin</dt>
            <dd>
              <CostValue visible={viewer.seesCost}>QAR 549.00</CostValue>
            </dd>
          </div>
        </dl>
      </div>
    </div>
  )
}

function CostValue({
  visible,
  children,
}: {
  visible: boolean
  children: ReactNode
}) {
  return (
    <span className="grid justify-items-end [&>*]:col-start-1 [&>*]:row-start-1">
      <span className={cn(SHIFT, !visible && "opacity-0 blur-sm")}>
        {children}
      </span>
      <span
        className={cn(
          SHIFT,
          "flex items-center gap-1 text-muted-foreground [&_svg]:size-3",
          visible && "opacity-0"
        )}
      >
        <HugeiconsIcon icon={LockIcon} />
        Hidden
      </span>
    </span>
  )
}

/* Search & actions: typing narrows sales, stock and people at once. */

const SEARCH_QUERY = "iphone 15"

const SEARCH_RECORDS = [
  { kind: "onboarding.art.product", text: "iPhone 15 Pro 256 GB" },
  {
    kind: "onboarding.art.device",
    text: "iPhone 15 · IMEI 35 829104 551203 7",
  },
  { kind: "onboarding.art.invoice", text: "INV-1043 · iPhone 15 Pro" },
  { kind: "onboarding.art.product", text: "iPhone 14 128 GB" },
  { kind: "onboarding.art.customer", text: "Iman Haddad" },
] as const satisfies ReadonlyArray<{ kind: MessageKey; text: string }>

export function SearchIllustration() {
  const t = useT()
  const { ref, step } = useLandingLoop(SEARCH_QUERY.length + 1, {
    interval: 170,
    hold: 18,
  })
  const query = SEARCH_QUERY.slice(0, step)
  const results = query
    ? SEARCH_RECORDS.filter((record) =>
        record.text.toLowerCase().includes(query)
      )
    : []
  return (
    <div
      ref={ref}
      className={cn(PANEL, "flex w-full max-w-xs flex-col text-xs")}
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 [&_svg]:size-3.5">
        <HugeiconsIcon icon={Search01Icon} className="text-muted-foreground" />
        <span className="flex min-w-0 flex-1 items-center">
          {query ? (
            <span className="whitespace-pre">{query}</span>
          ) : (
            <span className="text-muted-foreground">
              {t("onboarding.art.searchPlaceholder")}
            </span>
          )}
          <span className="ms-px h-3.5 w-px animate-caret-blink bg-foreground" />
        </span>
        <kbd className="flex items-center gap-0.5 rounded-md border border-border px-1 font-sans text-3xs text-muted-foreground [&_svg]:size-2.5">
          {usesCommandKey() ? <HugeiconsIcon icon={CommandIcon} /> : "Ctrl "}K
        </kbd>
      </div>
      <ul className="flex h-28 flex-col gap-0.5 p-1.5">
        {results.slice(0, 4).map((record, index) => (
          <li
            key={record.text}
            data-page-arrival
            className={cn(
              "flex items-center justify-between gap-2 rounded-md px-2 py-1",
              index === 0 && "bg-muted"
            )}
          >
            <span className="truncate">
              <Highlight text={record.text} query={query} />
            </span>
            <span className="shrink-0 text-3xs text-muted-foreground">
              {t(record.kind)}
            </span>
          </li>
        ))}
      </ul>
      <div className="border-t border-border px-3 py-1.5 text-3xs text-muted-foreground tabular-nums">
        {query
          ? t(
              results.length === 1
                ? "onboarding.art.result"
                : "onboarding.art.results",
              { count: results.length }
            )
          : t("onboarding.art.searchScope")}
      </div>
    </div>
  )
}

function Highlight({ text, query }: { text: string; query: string }) {
  const start = text.toLowerCase().indexOf(query)
  if (!query || start < 0) return text
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-xs bg-primary/20 text-foreground">
        {text.slice(start, start + query.length)}
      </mark>
      {text.slice(start + query.length)}
    </>
  )
}

/* Trade-ins and buying: a customer's phone comes into stock. */

const TRADE_IN_CHECKS = [
  "IMEI 35 220981 004417 2",
  "Screen and body: good",
  "Battery health: 89%",
] as const

export function TradeInIllustration() {
  const { ref, step } = useLandingLoop(TRADE_IN_CHECKS.length + 2, {
    hold: 2,
  })
  const bought = step > TRADE_IN_CHECKS.length
  return (
    <div
      ref={ref}
      className={cn(PANEL, "flex w-full max-w-xs flex-col text-xs")}
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted [&_svg]:size-4">
          <HugeiconsIcon icon={SmartPhone01Icon} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">Galaxy S23 128 GB</span>
          <span className="truncate text-muted-foreground">
            Trade-in from Hassan Ali
          </span>
        </span>
      </div>
      <ul className="flex flex-col gap-2 px-3 py-2.5">
        {TRADE_IN_CHECKS.map((check, index) => (
          <li
            key={check}
            data-shown={shown(step > index)}
            className={cn(ARRIVE, "flex items-center gap-2 [&_svg]:size-3.5")}
          >
            <HugeiconsIcon
              icon={CheckmarkCircle02Icon}
              className="text-primary"
            />
            <span className="tabular-nums">{check}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
        <span className="font-medium tabular-nums">
          Bought for QAR 1,400.00
        </span>
        <span
          data-shown={shown(bought)}
          className={cn(
            ARRIVE,
            "flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary [&_svg]:size-3"
          )}
        >
          <HugeiconsIcon icon={Package01Icon} />
          In stock
        </span>
      </div>
    </div>
  )
}

/* English and العربية: the same menu, then right to left. */

const MENU = [
  { icon: Home01Icon, en: "Home", ar: "الرئيسية" },
  { icon: ShoppingCart01Icon, en: "Sales", ar: "المبيعات" },
  { icon: ShoppingBag01Icon, en: "Purchasing", ar: "الشراء" },
  { icon: Package01Icon, en: "Inventory", ar: "المخزون" },
] as const

export function LanguageIllustration() {
  const { ref, step } = useLandingLoop(2, { interval: 2200, hold: 0 })
  const arabic = step === 1
  return (
    <div ref={ref} className="flex w-full max-w-xs flex-col gap-3 text-xs">
      <span className="flex items-center gap-0.5 self-center rounded-lg bg-muted p-0.5">
        {["English", "العربية"].map((language, index) => (
          <span
            key={language}
            lang={index === 1 ? "ar" : "en"}
            className={cn(
              SHIFT,
              "rounded-md px-3 py-1",
              index === step
                ? "bg-background font-medium shadow-xs"
                : "text-muted-foreground"
            )}
          >
            {language}
          </span>
        ))}
      </span>
      <ul
        key={step}
        data-page-arrival
        dir={arabic ? "rtl" : "ltr"}
        lang={arabic ? "ar" : "en"}
        className={cn(PANEL, "flex flex-col gap-0.5 p-1.5 text-start")}
      >
        {MENU.map((item, index) => (
          <li
            key={item.en}
            className={cn(
              "flex items-center gap-2 rounded-md px-2 py-1.5 [&_svg]:size-3.5",
              index === 1 && "bg-muted font-medium"
            )}
          >
            <HugeiconsIcon icon={item.icon} />
            {arabic ? item.ar : item.en}
          </li>
        ))}
      </ul>
    </div>
  )
}
