import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverClose,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
} from "@/components/ui/popover"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import type { Role } from "@/lib/types"

/** The places a page marks with `data-tour` for the screen tour to point at. */
export type TourTarget =
  | "sections"
  | "menu"
  | "primary"
  | "search"
  | "setup"
  | "overview"
  | "account"

type Side = "top" | "bottom" | "inline-start" | "inline-end"

type Stop = {
  key: string
  /** The first of these that is on screen is the one pointed at. */
  targets: readonly TourTarget[]
  roles?: readonly Role[]
  title: MessageKey
  text: (target: TourTarget) => MessageKey
  side: (target: TourTarget) => Side
}

const TOUR_STOPS: readonly Stop[] = [
  {
    key: "sections",
    targets: ["sections", "menu"],
    title: "onboarding.tour.sections.title",
    text: (target) =>
      target === "menu"
        ? "onboarding.tour.menu.text"
        : "onboarding.tour.sections.text",
    side: (target) => (target === "menu" ? "bottom" : "inline-end"),
  },
  {
    key: "primary",
    targets: ["primary"],
    title: "onboarding.tour.primary.title",
    text: () => "onboarding.tour.primary.text",
    side: () => "bottom",
  },
  // Search and the account menu sit in the desktop sidebar; on a phone they
  // live inside the menu, so these two stops are desktop-only and the phone
  // tour leaves them out (DESIGN.md, Onboarding).
  {
    key: "search",
    targets: ["search"],
    title: "onboarding.tour.search.title",
    text: () => "onboarding.tour.search.text",
    side: () => "inline-end",
  },
  {
    key: "setup",
    targets: ["setup"],
    roles: ["owner"],
    title: "onboarding.tour.setup.title",
    text: () => "onboarding.tour.setup.text",
    side: () => "bottom",
  },
  {
    key: "overview",
    targets: ["overview"],
    title: "onboarding.tour.overview.title",
    text: () => "onboarding.tour.overview.text",
    side: () => "top",
  },
  {
    key: "account",
    targets: ["account"],
    title: "onboarding.tour.account.title",
    text: () => "onboarding.tour.account.text",
    side: () => "inline-end",
  },
]

/** How long the tour waits for Home to draw before it starts without it. */
const WAIT_MS = 1500
const PADDING = 6

function onScreen(element: Element): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return false
  return typeof element.checkVisibility === "function"
    ? element.checkVisibility({ visibilityProperty: true })
    : true
}

function findTarget(
  targets: readonly TourTarget[]
): { target: TourTarget; element: HTMLElement } | null {
  for (const target of targets) {
    for (const element of document.querySelectorAll<HTMLElement>(
      `[data-tour="${target}"]`
    )) {
      if (onScreen(element)) return { target, element }
    }
  }
  return null
}

type Found = { stop: Stop; target: TourTarget; element: HTMLElement }

function findStops(role: Role): Found[] {
  return TOUR_STOPS.filter(
    (stop) => !stop.roles || stop.roles.includes(role)
  ).flatMap((stop) => {
    const found = findTarget(stop.targets)
    return found ? [{ stop, ...found }] : []
  })
}

/**
 * The screen tour (DESIGN.md, Onboarding): the page dims, a ring glides from
 * one part of the screen to the next, and a small card beside it says what
 * that part is for. Parts that are not on screen for this person, size or
 * role are left out. Skip, Escape or Done ends it; a click on the dimmed page
 * does nothing, so it never ends by accident.
 */
export function SpotlightTour({
  role,
  onFinish,
}: {
  role: Role
  onFinish: () => void
}) {
  const t = useT()
  const [stops, setStops] = useState<Found[] | null>(null)
  const [index, setIndex] = useState(0)
  const spotlight = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const finish = useRef(onFinish)
  useLayoutEffect(() => {
    finish.current = onFinish
  })

  // Wait for the page's main button so Home has drawn, then collect the stops.
  useEffect(() => {
    const started = performance.now()
    let timer = 0
    const look = () => {
      if (
        findTarget(["primary"]) === null &&
        performance.now() - started < WAIT_MS
      ) {
        timer = window.setTimeout(look, 100)
        return
      }
      const found = findStops(role)
      if (found.length === 0) finish.current()
      else setStops(found)
    }
    look()
    return () => window.clearTimeout(timer)
  }, [role])

  const current = stops?.[index] ?? null
  const element = current?.element ?? null
  const target = current?.target ?? null

  // Bring the part into view and keep the ring on it while the page moves.
  useEffect(() => {
    const ring = spotlight.current
    if (!ring) return
    if (!element) {
      ring.dataset.empty = ""
      return
    }
    delete ring.dataset.empty
    element.scrollIntoView({ block: "nearest", inline: "nearest" })
    let frame = 0
    let last = ""
    const measure = () => {
      // The page redrew this part (a query refreshed): follow the new one.
      if (!element.isConnected && target) {
        const again = findTarget([target])
        if (again) {
          setStops(
            (list) =>
              list?.map((stop, position) =>
                position === index ? { ...stop, element: again.element } : stop
              ) ?? list
          )
          return
        }
      }
      const rect = element.getBoundingClientRect()
      const box = [
        rect.left - PADDING,
        rect.top - PADDING,
        rect.width + PADDING * 2,
        rect.height + PADDING * 2,
      ].map((value) => `${Math.round(value)}px`)
      const key = box.join()
      if (key !== last) {
        last = key
        ring.style.setProperty("--tour-x", box[0]!)
        ring.style.setProperty("--tour-y", box[1]!)
        ring.style.setProperty("--tour-w", box[2]!)
        ring.style.setProperty("--tour-h", box[3]!)
      }
      frame = window.requestAnimationFrame(measure)
    }
    measure()
    return () => window.cancelAnimationFrame(frame)
  }, [element, index, target])

  const total = stops?.length ?? 0
  const last = index === total - 1
  const shortcut = usesCommandKey() ? "⌘K" : "Ctrl K"

  return (
    <>
      {createPortal(
        <>
          {/* Holds the page still: the tour ends only from its own card. */}
          <div aria-hidden="true" className="fixed inset-0 z-50" />
          <div
            aria-hidden="true"
            className="z-50"
            data-empty=""
            data-tour-spotlight=""
            ref={spotlight}
          />
        </>,
        document.body
      )}
      {current ? (
        <Popover
          modal="trap-focus"
          onOpenChange={(open, details) => {
            if (!open && details.reason !== "outside-press") finish.current()
          }}
          open
        >
          <PopoverPopup
            anchor={current.element}
            aria-label={t("onboarding.tour")}
            className="w-80"
            initialFocus={next}
            side={current.stop.side(current.target)}
            sideOffset={PADDING + 8}
          >
            <div
              className="flex animate-in flex-col gap-2 duration-(--duration-moderate) ease-(--ease-enter) fade-in-0 motion-reduce:animate-none"
              key={current.stop.key}
            >
              <p className="text-xs text-muted-foreground">
                {t("onboarding.stepOf", { step: index + 1, total })}
              </p>
              <PopoverTitle>{t(current.stop.title)}</PopoverTitle>
              <PopoverDescription>
                {t(current.stop.text(current.target), { shortcut })}
              </PopoverDescription>
            </div>
            <div className="flex items-center justify-between gap-2">
              <PopoverClose render={<Button size="sm" variant="ghost" />}>
                {t("onboarding.skip")}
              </PopoverClose>
              <div className="flex items-center gap-2">
                {index > 0 ? (
                  <Button
                    onClick={() => setIndex(index - 1)}
                    size="sm"
                    variant="outline"
                  >
                    {t("onboarding.back")}
                  </Button>
                ) : null}
                <Button
                  onClick={() =>
                    last ? finish.current() : setIndex(index + 1)
                  }
                  ref={next}
                  size="sm"
                >
                  {last ? t("onboarding.done") : t("onboarding.next")}
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  )
}
