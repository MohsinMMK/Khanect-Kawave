import { Cancel01Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react"

import {
  AccountingIllustration,
  DeviceIllustration,
  SaleIllustration,
  SearchIllustration,
} from "@/components/marketing-bento"
import { SetupIllustration } from "@/components/marketing-showcase"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import { useDirectionSetting } from "@/lib/direction-context"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import type { Role } from "@/lib/types"
import { cn } from "@/lib/utils"

type Slide = {
  key: string
  roles: readonly Role[]
  illustration: ReactNode
  title: MessageKey
  text: MessageKey
  do?: MessageKey
  avoid?: MessageKey
}

const ALL: readonly Role[] = ["owner", "accountant", "cashier"]
const BOOKS: readonly Role[] = ["owner", "accountant"]

const SLIDES: readonly Slide[] = [
  {
    key: "welcome",
    roles: ALL,
    illustration: <SetupIllustration />,
    title: "onboarding.welcome.title",
    text: "onboarding.welcome.text",
  },
  {
    key: "sell",
    roles: ALL,
    illustration: <SaleIllustration />,
    title: "onboarding.sell.title",
    text: "onboarding.sell.text",
    do: "onboarding.sell.do",
    avoid: "onboarding.sell.avoid",
  },
  {
    key: "stock",
    roles: BOOKS,
    illustration: <DeviceIllustration />,
    title: "onboarding.stock.title",
    text: "onboarding.stock.text",
    do: "onboarding.stock.do",
    avoid: "onboarding.stock.avoid",
  },
  {
    key: "books",
    roles: BOOKS,
    illustration: <AccountingIllustration />,
    title: "onboarding.books.title",
    text: "onboarding.books.text",
    do: "onboarding.books.do",
    avoid: "onboarding.books.avoid",
  },
  {
    key: "find",
    roles: ALL,
    illustration: <SearchIllustration />,
    title: "onboarding.find.title",
    text: "onboarding.find.text",
    do: "onboarding.find.do",
    avoid: "onboarding.find.avoid",
  },
]

const FIRST_STEP: Record<Role, MessageKey> = {
  owner: "onboarding.welcome.first.owner",
  accountant: "onboarding.welcome.first.accountant",
  cashier: "onboarding.welcome.first.cashier",
}

function welcomeSlides(role: Role): readonly Slide[] {
  return SLIDES.filter((slide) => slide.roles.includes(role))
}

/**
 * The first thing a person sees after signing in for the first time: a few
 * short slides on how Kawave fits together, each with the landing page's
 * moving illustration, one thing to do and one to avoid. The last slide offers
 * the screen tour. Closing it any way counts as seen.
 */
export function WelcomeDialog({
  open,
  name,
  role,
  onClose,
  onTour,
  onClosed,
  shopInUse = false,
}: {
  open: boolean
  name: string
  role: Role
  /** The shop already has items, so the owner's first steps are left out. */
  shopInUse?: boolean
  /** Closed without the tour: Not now, Escape or the close button. */
  onClose: () => void
  /** Show me around. */
  onTour: () => void
  /** The closing motion has finished. */
  onClosed?: () => void
}) {
  const t = useT()
  const { direction } = useDirectionSetting()
  const slides = welcomeSlides(role)
  const [step, setStep] = useState(0)
  const index = Math.min(step, slides.length - 1)
  const slide = slides[index]!
  const last = index === slides.length - 1
  const shortcut = usesCommandKey() ? "⌘K" : "Ctrl K"
  // The owner's first steps ("Add your products…") are for an empty shop.
  const showFirstStep = role !== "owner" || !shopInUse
  // Next and Take the tour share this; Back leaves on the first slide and
  // Next on the last, so focus moves here rather than falling to the page.
  const primary = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const active = document.activeElement
    if (!active || active === document.body) primary.current?.focus()
  }, [index])

  const go = (next: number) =>
    setStep(Math.max(0, Math.min(slides.length - 1, next)))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return
    const forward = direction === "rtl" ? "ArrowLeft" : "ArrowRight"
    const backward = direction === "rtl" ? "ArrowRight" : "ArrowLeft"
    if (event.key === forward) {
      event.preventDefault()
      go(index + 1)
    } else if (event.key === backward) {
      event.preventDefault()
      go(index - 1)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClosed?.()
      }}
    >
      <DialogContent
        className="overflow-hidden"
        onKeyDown={onKeyDown}
        size="lg"
      >
        {/* The landing page's moving picture for this slide, edge to edge. */}
        <div
          aria-hidden="true"
          className="pointer-events-none flex h-72 shrink-0 items-center justify-center overflow-hidden border-b bg-muted/40 p-4 select-none max-sm:h-56"
          key={`art-${slide.key}`}
        >
          {/* Narrower than the dialog so the close button never sits on it;
              smaller on a phone so the tallest picture still fits. */}
          <div className="flex w-full max-w-sm justify-center max-sm:scale-75">
            {slide.illustration}
          </div>
        </div>
        <DialogPanel>
          <div
            key={slide.key}
            className="flex animate-in flex-col gap-4 duration-(--duration-moderate) ease-(--ease-enter) fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none"
          >
            <div className="flex flex-col gap-2">
              <DialogTitle>{t(slide.title, { name, shortcut })}</DialogTitle>
              <DialogDescription>
                {t(slide.text, { shortcut })}
              </DialogDescription>
            </div>
            {slide.key === "welcome" && showFirstStep ? (
              <p className="flex flex-col gap-1 text-sm">
                <span className="font-medium">
                  {t("onboarding.welcome.first")}
                </span>
                <span className="text-muted-foreground">
                  {t(FIRST_STEP[role])}
                </span>
              </p>
            ) : null}
            {slide.do || slide.avoid ? (
              <ul className="flex flex-col gap-2 text-sm">
                {slide.do ? (
                  <li className="flex items-start gap-2">
                    <HugeiconsIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-success"
                      icon={CheckmarkCircle02Icon}
                    />
                    <span>
                      <span className="font-medium">
                        {t("onboarding.do")}:{" "}
                      </span>
                      {t(slide.do)}
                    </span>
                  </li>
                ) : null}
                {slide.avoid ? (
                  <li className="flex items-start gap-2">
                    <HugeiconsIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-destructive"
                      icon={Cancel01Icon}
                    />
                    <span>
                      <span className="font-medium">
                        {t("onboarding.avoid")}:{" "}
                      </span>
                      {t(slide.avoid)}
                    </span>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <div
            aria-label={t("onboarding.slides")}
            className="flex items-center gap-1"
            role="group"
          >
            {slides.map((item, position) => (
              <button
                aria-current={position === index ? "step" : undefined}
                aria-label={t("onboarding.slide", {
                  step: position + 1,
                  title: t(item.title, { name, shortcut }),
                })}
                className="grid size-6 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                key={item.key}
                onClick={() => go(position)}
                type="button"
              >
                <span
                  className={cn(
                    "h-1.5 rounded-full bg-muted-foreground/32 transition-all duration-(--duration-moderate) ease-(--ease-standard) motion-reduce:transition-none",
                    position === index ? "w-4 bg-foreground" : "w-1.5"
                  )}
                />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {last ? (
              <>
                <Button onClick={onClose} variant="ghost">
                  {t("onboarding.notNow")}
                </Button>
                <Button onClick={onTour} ref={primary}>
                  {t("onboarding.takeTour")}
                </Button>
              </>
            ) : (
              <>
                {index > 0 ? (
                  <Button onClick={() => go(index - 1)} variant="ghost">
                    {t("onboarding.back")}
                  </Button>
                ) : null}
                <Button onClick={() => go(index + 1)} ref={primary}>
                  {t("onboarding.next")}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
