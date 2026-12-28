import { useQuery } from "@tanstack/react-query"
import { useNavigate, useRouterState } from "@tanstack/react-router"
import {
  type ComponentProps,
  type ComponentType,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from "react"

import { subscribeOnboarding } from "@/components/onboarding/onboarding-bus"
import type { SpotlightTour as LoadedTour } from "@/components/onboarding/spotlight-tour"
import { useOnboarding } from "@/components/onboarding/use-onboarding"
import type { WelcomeDialog as LoadedWelcome } from "@/components/onboarding/welcome-dialog"
import { fetchHomeSummary } from "@/lib/api"
import { loadMessages } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import type { Role } from "@/lib/types"

// Both load, with their words, only when they are about to show. If one cannot load, nothing
// opens and the shell keeps working.
const WelcomeDialog = lazy<ComponentType<ComponentProps<typeof LoadedWelcome>>>(
  () =>
    Promise.all([
      import("@/components/onboarding/welcome-dialog"),
      loadMessages("onboarding"),
      loadMessages("art"),
    ]).then(
      ([module]) => ({ default: module.WelcomeDialog }),
      (error: unknown) => {
        console.error("Could not load the welcome", error)
        return { default: () => null }
      }
    )
)

const SpotlightTour = lazy<ComponentType<ComponentProps<typeof LoadedTour>>>(
  () =>
    Promise.all([
      import("@/components/onboarding/spotlight-tour"),
      loadMessages("onboarding"),
    ]).then(
      ([module]) => ({ default: module.SpotlightTour }),
      (error: unknown) => {
        console.error("Could not load the screen tour", error)
        return { default: () => null }
      }
    )
)

/**
 * Owns first-run help in the shell: the welcome the first time a person
 * reaches Home, then the screen tour if they ask for it. Settings › Help and
 * Search & actions replay either through the onboarding bus. What has been
 * seen is kept on the person's account (`useOnboarding`).
 */
export function OnboardingHost({ name, role }: { name: string; role: Role }) {
  const { ready, seen, mark } = useOnboarding()
  const navigate = useNavigate()
  const onHome = useRouterState({
    select: (state) => state.location.pathname === "/",
  })
  // Home has finished loading and is the page on screen, not the one being left.
  const homeShown = useRouterState({
    select: (state) =>
      state.status === "idle" && state.resolvedLocation?.pathname === "/",
  })
  const [welcomeAsked, setWelcomeAsked] = useState(false)
  // The welcome stays mounted through its closing motion.
  const [closing, setClosing] = useState(false)
  const [tourNext, setTourNext] = useState(false)
  const [touring, setTouring] = useState(false)

  // The tour points at Home's parts, so it always starts there.
  const startTour = useCallback(() => {
    void navigate({ to: "/" })
    setTouring(true)
  }, [navigate])

  useEffect(
    () =>
      subscribeOnboarding((kind) => {
        if (kind === "welcome") {
          setWelcomeAsked(true)
          return
        }
        setWelcomeAsked(false)
        startTour()
      }),
    [startTour]
  )

  const firstVisit = ready && onHome && !seen("welcome") && !touring
  const welcomeOpen = welcomeAsked || firstVisit
  // A shop that already has items (brought in, or set up by another owner)
  // skips the owner's "Add your products…" first steps. Home reads the same
  // summary, so it is usually already loaded.
  const summary = useQuery({
    queryKey: keys.homeSummary,
    queryFn: fetchHomeSummary,
    enabled: welcomeOpen && role === "owner",
  })
  const shopInUse = summary.data?.catalog_empty === false

  const closeWelcome = (thenTour: boolean) => {
    mark("welcome")
    setWelcomeAsked(false)
    setClosing(true)
    setTourNext(thenTour)
  }

  return (
    <Suspense fallback={null}>
      {welcomeOpen || closing ? (
        <WelcomeDialog
          name={name}
          onClose={() => closeWelcome(false)}
          onClosed={() => {
            setClosing(false)
            if (tourNext) startTour()
            setTourNext(false)
          }}
          onTour={() => closeWelcome(true)}
          open={welcomeOpen}
          role={role}
          shopInUse={shopInUse}
        />
      ) : null}
      {touring && homeShown ? (
        <SpotlightTour
          onFinish={() => {
            // A tour taken counts as the welcome too, so it never follows.
            if (!seen("welcome")) mark("welcome")
            mark("tour.shell")
            setTouring(false)
          }}
          role={role}
        />
      ) : null}
    </Suspense>
  )
}
