import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

import {
  MarketingBrand,
  MarketingHeader,
  MarketingThemeToggle,
} from "@/components/marketing"
import { ShellPreview } from "@/components/shell-preview"
import { TaskActionBar } from "@/components/task-action-bar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useIsMobile } from "@/hooks/use-mobile"
import { useT } from "@/lib/i18n/i18n"
import { SectionTitle } from "@/components/workspace-heading"

/**
 * Every sign-in, sign-up and account page (shop app and Console) is this one
 * card, after Meteroid's onboarding: the landing page's edgeless header with
 * the Kawave mark, then one card with the form on the start half and, from
 * `lg`, `aside` (a picture of the app) on a muted end half. From `lg` the
 * page is the window's height and the card is centred in it at one size:
 * 50rem, or the room the window has when that is less. The form fills its
 * half (see `AccountStep`: Back fixed at the top, the primary button fixed at
 * the bottom); a step taller than the card scrolls between them, so the page
 * itself never scrolls (until the window is shorter than 36rem). Phones drop
 * the card: the form is top-aligned, clear of the floating primary button,
 * with `progress` above it. `title` is the page's heading for screen readers
 * only, because each step brings its own visible title.
 */
export function AccountPage({
  title,
  headerAction,
  aside = <ShellPreview />,
  progress,
  children,
}: {
  title: string
  /** The header's one action: Sign out, or a link to the other entry page. */
  headerAction?: ReactNode
  /** The card's end half; defaults to the shop app's picture. */
  aside?: ReactNode
  /** Shown under the card (above the form on phones): `StepDots`. */
  progress?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground lg:h-svh lg:min-h-[36rem]">
      <MarketingHeader
        brand={
          <Link to="/" className="min-w-0 outline-offset-4">
            <MarketingBrand />
          </Link>
        }
        actions={
          <>
            {headerAction}
            <MarketingThemeToggle />
          </>
        }
      />
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 pb-8 sm:px-6 lg:min-h-0 lg:justify-center lg:py-8">
        <div className="flex w-full overflow-hidden lg:max-h-[50rem] lg:min-h-0 lg:flex-1 lg:rounded-2xl lg:border">
          <section className="flex min-w-0 flex-1 justify-center lg:w-1/2 lg:flex-none lg:bg-card lg:px-14">
            <div
              data-slot="account-page-body"
              className="flex w-full max-w-md flex-col gap-6 pt-2 pb-8 lg:min-h-0 lg:py-12"
            >
              <h1 className="sr-only">{title}</h1>
              {children}
            </div>
          </section>
          <aside className="relative hidden w-1/2 overflow-hidden bg-muted lg:block">
            {aside}
          </aside>
        </div>
        <div className="max-lg:order-first max-lg:pt-6">{progress}</div>
      </div>
    </div>
  )
}

/**
 * The form's spacing, after Meteroid's onboarding (owner direction, 22 Oct
 * 2026): roomier steps with labels close over their fields. Fields, choice
 * cards and buttons keep the preset's own shapes and type. From `lg` the form
 * fills its column: Back keeps one row at the top (held empty when there is
 * none) and the primary button stays at the bottom, both fixed; the step's
 * content is centred between them and scrolls on its own, with faded edges,
 * when it is taller than the room (`account-step-scroll`). `AccountStep`
 * starts that area at its top when the title changes and brings a newly
 * shown alert into view, so a result never lands out of sight.
 */
const ACCOUNT_STEP = cn(
  "flex w-full min-w-0 flex-col gap-8 lg:min-h-0 lg:flex-1",
  "[&_[data-slot=field-group]]:gap-5",
  "[&_[data-slot=field][data-orientation=vertical]]:gap-2",
  // On the card (lg and up) the primary button sits on the card, not on a page band.
  "lg:[&_[data-slot=task-action-bar]]:bg-transparent lg:[&_[data-slot=task-action-bar]]:py-0"
)

/**
 * One screen of an `AccountPage`: an optional Back icon in the top row, a
 * `text-xl` title with one muted description line, the fields, then one
 * full-width primary `action` pinned to the bottom with an optional quiet
 * `secondary` link centred under it. With `onSubmit` the step is the
 * `<form>` and the action is its submit button. On phones the action is a
 * floating pill, so `secondary` moves into the content, above it; a step
 * without an action shows it there too.
 */
export function AccountStep({
  title,
  description,
  titleAction,
  headingRef,
  onBack,
  backDisabled = false,
  backLabel,
  action,
  secondary,
  onSubmit,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  titleAction?: ReactNode
  /** For moving focus to the new title when a flow changes step. */
  headingRef?: Ref<HTMLHeadingElement>
  /** Shows the Back icon button. */
  onBack?: () => void
  backDisabled?: boolean
  /** The Back button's accessible name; the interface language's "Back" when left out. */
  backLabel?: string
  /** The pinned primary button. */
  action?: ReactNode
  /** A quiet link or text button under the primary. */
  secondary?: ReactNode
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  children?: ReactNode
}) {
  const t = useT()
  const titleId = useId()
  const phone = useIsMobile()
  const scroll = useRef<HTMLDivElement | null>(null)
  // Also kept as state: switching between form and section remounts the
  // area, and the alert observer must follow the new one.
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const scrollRef = useCallback((node: HTMLDivElement | null) => {
    scroll.current = node
    setArea(node)
  }, [])
  const shownTitle = useRef<string | null>(null)
  useEffect(() => {
    const node = scroll.current
    if (!node) return
    // A new step of the same flow reuses this element, so start it at the top.
    const heading = node.querySelector(`[id="${titleId}"]`)?.textContent ?? ""
    if (shownTitle.current !== null && shownTitle.current !== heading)
      node.scrollTop = 0
    shownTitle.current = heading
  })
  useEffect(() => {
    if (!area) return
    // The alert is the first thing in the area; the button that raised it is
    // pinned below, so an alert shown above the fold is scrolled into view.
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue
          const alert = node.matches('[role="alert"]')
            ? node
            : node.querySelector('[role="alert"]')
          if (!alert) continue
          alert.scrollIntoView?.({ block: "nearest" })
          return
        }
    })
    observer.observe(area, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [area])
  const secondaryInFlow = secondary && (phone || !action)
  const content = (
    <>
      <div className="flex h-8 shrink-0 items-center max-lg:empty:hidden">
        {onBack ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={backLabel ?? t("shell.back")}
            disabled={backDisabled}
            onClick={onBack}
            className="shrink-0"
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              className="rtl:rotate-180"
              aria-hidden="true"
            />
          </Button>
        ) : null}
      </div>
      <div
        ref={scrollRef}
        data-slot="account-step-scroll"
        className="flex min-w-0 flex-col lg:no-scrollbar lg:min-h-0 lg:flex-1 lg:scroll-fade-y lg:overflow-y-auto lg:overscroll-contain"
      >
        <div className="flex min-w-0 flex-col gap-8 lg:my-auto lg:py-2">
          <header className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <SectionTitle
                ref={headingRef}
                id={titleId}
                tabIndex={-1}
                className="text-xl outline-none"
              >
                {title}
              </SectionTitle>
              {titleAction}
            </div>
            {description ? (
              <p className="text-sm text-muted-foreground">{description}</p>
            ) : null}
          </header>
          {children}
          {secondaryInFlow ? (
            <div className="flex justify-center">{secondary}</div>
          ) : null}
        </div>
      </div>
      {action ? (
        <TaskActionBar>
          {secondary && !phone ? (
            <div className="flex flex-col items-stretch gap-3">
              {action}
              <div className="flex justify-center">{secondary}</div>
            </div>
          ) : (
            action
          )}
        </TaskActionBar>
      ) : null}
    </>
  )
  return onSubmit ? (
    <form
      noValidate
      aria-labelledby={titleId}
      className={ACCOUNT_STEP}
      onSubmit={onSubmit}
    >
      {content}
    </form>
  ) : (
    <section aria-labelledby={titleId} className={ACCOUNT_STEP}>
      {content}
    </section>
  )
}

/**
 * The one way an account-entry page reports a result: destructive for a
 * failure, default for a notice. `action` is a button beside the message.
 */
export function AccountAlert({
  title,
  children,
  variant = "destructive",
  action,
}: {
  title: ReactNode
  children?: ReactNode
  variant?: "destructive" | "default"
  action?: ReactNode
}) {
  return (
    <Alert variant={variant}>
      <AlertTitle>{title}</AlertTitle>
      {children || action ? (
        <AlertDescription layout={action ? "inline-action" : "default"}>
          {action ? <span>{children}</span> : children}
          {action}
        </AlertDescription>
      ) : null}
    </Alert>
  )
}
