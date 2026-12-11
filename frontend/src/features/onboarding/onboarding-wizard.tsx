import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useRouter } from "@tanstack/react-router"

import {
  ShopLocationFields,
  type CountryZone,
} from "@/components/shop-location-fields"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { HugeiconsIcon } from "@hugeicons/react"
import { useStepSearchParam } from "@/hooks/use-step-search-param"
import { waitingForAccess } from "@/features/auth/shop-access"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import {
  fetchBusinessConfiguration,
  saveBusinessConfiguration,
  type BusinessConfiguration,
  type ConfigurationCommand,
} from "@/lib/business-configuration"
import { countryByCode, locationFor } from "@/lib/countries"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  DISPLAY_NAME_MAX_CHARS,
  displayNameProblem,
  profileQueryKeys,
  updateDisplayName,
} from "@/lib/profile-api"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import { businessQueryKey } from "@/lib/session-runtime"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  markOnboardingCompletedInTab,
  onboardingJustCompleted,
  onboardingSubjectKey,
  settleOnboardingCompletion,
} from "./onboarding-access"
import {
  CONTACT_STEP,
  DOCUMENTS_STEP,
  DONE_STEP,
  ONBOARDING_STEPS,
  PROFILE_STEP,
  SHOP_STEP,
  contactEmailError,
  hasSavedContact,
  prefilledShopName,
} from "./onboarding-model"
import {
  SHOP_NAME_MESSAGES,
  shopNameError,
} from "@/features/settings/settings-model"
import {
  CAPABILITY_ROWS,
  capabilitiesAfter,
  capabilitiesError,
  capabilityLocked,
  shopTypeChoices,
  withCapability,
} from "@/features/settings/shop-types"
import { LocationPreview } from "./location-preview"
import { businessTypeFor } from "@/lib/business-type"
import { moneyDecimalsRule } from "@/lib/money"
import { SetupAccessSteps, SetupNextSteps } from "./setup-done"
import {
  keptParts,
  readStarterChoice,
  saveStarterChoice,
  skippedParts,
  roomPrice,
  starterOffers,
  type StarterChoice,
} from "./starter-choice"
import { StarterFields } from "./starter-fields"

type Operation = {
  command: ConfigurationCommand
  complete: boolean
  /** The person's own name, saved to their profile before the shop step. */
  displayName?: string
}

const PERSON_NAME_MESSAGES = {
  required: "Enter your name.",
  tooLong: `Use up to ${DISPLAY_NAME_MAX_CHARS} characters.`,
  notAllowed: "Remove control characters from your name.",
} as const

/** Only managed accounts have a profile name to save. */
function personNameError(managed: boolean, name: string) {
  const problem = managed ? displayNameProblem(name) : undefined
  return problem ? PERSON_NAME_MESSAGES[problem] : null
}

/** A save that must be retried or reloaded before any other step can run. */
type HeldOperation = {
  operation: Operation
  step: number
}

const STEP_PREFIX = [
  "onboarding-shop",
  "onboarding-profile",
  "onboarding-contact",
  "onboarding-documents",
] as const

/** The saved country and zone; a shop from before O17 reads as Qatar. */
function savedPlace(settings: {
  country_code?: string
  time_zone?: string
}): CountryZone {
  return {
    countryCode: settings.country_code || "QA",
    timeZone: settings.time_zone || "Asia/Qatar",
  }
}

/** The first required step before `before` that StepFlow will not leave. */
function firstUnmetStep(
  before: number,
  shop: { name: string; personError: string | null },
  profile: string
): number | null {
  if (before > SHOP_STEP && (shopNameError(shop.name) || shop.personError))
    return SHOP_STEP
  if (before > PROFILE_STEP && !businessTypeFor(profile)) return PROFILE_STEP
  return null
}

/** What the setup page shows beside and under the form while setting up. */
export type SetupProgress = {
  shopName: string
  personName: string
  step: number
}

/** Location refusals of the shop step (`ShopLocationPatch`): nothing was saved. */
const LOCATION_REFUSALS = {
  400: [
    "country_unknown",
    "time_zone_invalid",
    "time_zone_required",
    "currency_mismatch",
  ],
  409: ["currency_locked"],
} as const

export function OnboardingWizard({
  onProgress,
}: {
  /** Receives the typed names and the active step after each change. */
  onProgress?: (progress: SetupProgress) => void
} = {}) {
  const query = useQuery({
    queryKey: businessQueryKey(["business", "configuration"]),
    queryFn: ({ signal }) => fetchBusinessConfiguration(signal),
    retry: false,
  })
  if (query.isPending) return <LoadingBlock label="Loading shop setup" />
  if (query.isError || !query.data)
    return (
      <ErrorAlert
        error={query.error ?? new Error("Shop details unavailable.")}
        title="Shop setup unavailable"
        onRetry={() => void query.refetch()}
      />
    )
  return (
    <WizardEditor
      initial={query.data}
      onProgress={onProgress}
      reload={async () => {
        const result = await query.refetch()
        if (!result.data || result.error)
          throw result.error ?? new Error("Shop details unavailable.")
        return result.data
      }}
    />
  )
}

function WizardEditor({
  initial,
  reload,
  onProgress,
}: {
  initial: BusinessConfiguration
  reload: () => Promise<BusinessConfiguration>
  onProgress?: (progress: SetupProgress) => void
}) {
  const { user, refreshSession } = useAuth()
  const t = useT()
  const { step, setStep } = useStepSearchParam(ONBOARDING_STEPS, {
    pushHistory: true,
  })
  const navigate = useNavigate()
  const router = useRouter()
  const client = useQueryClient()
  const [saved, setSaved] = useState(initial)
  const [shopName, setShopName] = useState(() =>
    prefilledShopName(
      initial.settings.shop_name,
      user?.current_business?.display_name
    )
  )
  const managed = user?.identity?.kind === "managed"
  const [personName, setPersonName] = useState(
    () => user?.identity?.display_name ?? ""
  )
  /** The server's reason the name was refused, shown under "Your name". */
  const [personRefusal, setPersonRefusal] = useState<string | null>(null)
  const [left, setLeft] = useState({ shop: false, person: false })
  const [place, setPlace] = useState<CountryZone>(() =>
    savedPlace(initial.settings)
  )
  const [profile, setProfile] = useState(initial.settings.business_profile)
  const [features, setFeatures] = useState(initial.settings.capabilities)
  const [starter, setStarter] = useState(() =>
    readStarterChoice(initial.business_id)
  )
  const [address, setAddress] = useState(
    initial.settings.business_address ?? ""
  )
  const [phone, setPhone] = useState(initial.settings.business_phone ?? "")
  const [email, setEmail] = useState(initial.settings.business_email ?? "")
  const [template, setTemplate] = useState(
    initial.settings.document_template_default
  )
  const [paper, setPaper] = useState(initial.settings.document_paper_default)
  const [error, setError] = useState<unknown>(null)
  const [blocked, setBlocked] = useState<HeldOperation | null>(null)
  const [uncertain, setUncertain] = useState<HeldOperation | null>(null)
  const [awaitingSession, setAwaitingSession] = useState(false)
  // Set once the latest saved details are reloaded over kept edits.
  const [comparing, setComparing] = useState(false)
  const [inFlight, setInFlight] = useState(false)
  const [reloading, setReloading] = useState(false)
  const stepRef = useRef(step)
  const savedRef = useRef(saved)
  const shopRef = useRef(shopName)
  const personRef = useRef(personName)
  const savedPersonRef = useRef(user?.identity?.display_name ?? "")
  const managedRef = useRef(managed)
  const placeRef = useRef(place)
  const profileRef = useRef(profile)
  const featuresRef = useRef(features)
  const starterRef = useRef(starter)
  const addressRef = useRef(address)
  const phoneRef = useRef(phone)
  const emailRef = useRef(email)
  const templateRef = useRef(template)
  const paperRef = useRef(paper)
  const blockedRef = useRef(blocked)
  const uncertainRef = useRef(uncertain)
  const awaitingRef = useRef(awaitingSession)
  const userRef = useRef(user)
  const completionScope = onboardingSubjectKey(user)
  const completionScopeRef = useRef(completionScope)
  const finishedRef = useRef(onboardingJustCompleted(user))
  const refreshSessionRef = useRef(refreshSession)
  const routerRef = useRef(router)
  const navigateRef = useRef(navigate)
  const allowContact = useRef(false)
  const skipping = useRef(false)
  const lock = useRef(false)
  const focusedShop = useRef(false)
  const mutation = useBusinessMutation({
    mutationFn: (operation: Operation) =>
      saveBusinessConfiguration(operation.command, operation.complete),
  })
  const mutationRef = useRef(mutation)

  // StepFlow reports the active step from a child effect. Sync first so that
  // echo matches the step already on screen and does not save again.
  useLayoutEffect(() => {
    stepRef.current = step
    savedRef.current = saved
    shopRef.current = shopName
    personRef.current = personName
    managedRef.current = managed
    placeRef.current = place
    profileRef.current = profile
    featuresRef.current = features
    starterRef.current = starter
    addressRef.current = address
    phoneRef.current = phone
    emailRef.current = email
    templateRef.current = template
    paperRef.current = paper
    blockedRef.current = blocked
    uncertainRef.current = uncertain
    awaitingRef.current = awaitingSession
    userRef.current = user
    refreshSessionRef.current = refreshSession
    routerRef.current = router
    navigateRef.current = navigate
    mutationRef.current = mutation
  })

  useEffect(() => {
    onProgress?.({ shopName, personName, step })
  }, [onProgress, shopName, personName, step])

  useEffect(() => {
    if (focusedShop.current) return
    focusedShop.current = true
    if (shopNameError(shopName))
      document.getElementById("onboarding-shop-name")?.focus()
  }, [shopName])

  useEffect(() => {
    const currentUser = userRef.current
    const allowed = onboardingJustCompleted(currentUser)
    if (completionScopeRef.current !== completionScope) {
      completionScopeRef.current = completionScope
      finishedRef.current = allowed
    } else if (allowed) finishedRef.current = true
    // A session refresh can remount the editor after the URL is already Done.
    // Another business or user never inherits this tab's Done step.
    if (step === DONE_STEP && !finishedRef.current) {
      setStep(DOCUMENTS_STEP, "replace")
      return
    }
    if (
      step === CONTACT_STEP &&
      hasSavedContact(saved.settings) &&
      !allowContact.current
    )
      setStep(DOCUMENTS_STEP, "replace")
  }, [completionScope, saved.settings, setStep, step])

  function operationFor(current: number): Operation {
    const person = personRef.current.trim()
    return {
      displayName:
        current === SHOP_STEP &&
        managedRef.current &&
        person !== savedPersonRef.current
          ? person
          : undefined,
      command: {
        expected_version: savedRef.current.settings.configuration_version,
        idempotency_key: newIdempotencyKey(
          STEP_PREFIX[current] ?? "onboarding"
        ),
        settings: patchFor(current),
        ...(current === DOCUMENTS_STEP ? starterSetup() : {}),
      },
      complete: current === DOCUMENTS_STEP,
    }
  }

  function starterSetup() {
    // The saved type, not the one on screen: the browser's Back can skip the
    // step's own save.
    const { business_types, settings } = savedRef.current
    const type = settings.business_profile
    const offered = business_types?.find(
      (option) => option.value === type
    )?.starter
    const choice = starterRef.current
    const kept = keptParts(offered, settings.capabilities, choice, type)
    const price = kept.includes("rooms")
      ? roomPrice(choice, settings.money_scale)
      : null
    return {
      starter: kept,
      ...(price ? { starter_room_price: price } : {}),
    }
  }

  function patchFor(current: number): ConfigurationCommand["settings"] {
    if (current === SHOP_STEP)
      return {
        shop_name: shopRef.current.trim(),
        country_code: placeRef.current.countryCode,
        ...(placeRef.current.timeZone
          ? { time_zone: placeRef.current.timeZone }
          : {}),
      }
    if (current === PROFILE_STEP)
      return {
        business_profile: profileRef.current,
        capabilities: featuresRef.current,
      }
    if (current === CONTACT_STEP)
      return {
        business_address: addressRef.current.trim(),
        business_phone: phoneRef.current.trim(),
        business_email: emailRef.current.trim(),
      }
    return {
      document_template_default: templateRef.current,
      document_paper_default: paperRef.current,
    }
  }

  function applyStepFields(current: number, result: BusinessConfiguration) {
    const settings = result.settings
    if (current === SHOP_STEP) {
      setShopName(settings.shop_name)
      shopRef.current = settings.shop_name
      setPlace(savedPlace(settings))
      placeRef.current = savedPlace(settings)
    } else if (current === PROFILE_STEP) {
      setProfile(settings.business_profile)
      profileRef.current = settings.business_profile
      setFeatures(settings.capabilities)
      featuresRef.current = settings.capabilities
    } else if (current === CONTACT_STEP) {
      setAddress(settings.business_address ?? "")
      setPhone(settings.business_phone ?? "")
      setEmail(settings.business_email ?? "")
      addressRef.current = settings.business_address ?? ""
      phoneRef.current = settings.business_phone ?? ""
      emailRef.current = settings.business_email ?? ""
    } else if (current === DOCUMENTS_STEP) {
      setTemplate(settings.document_template_default)
      setPaper(settings.document_paper_default)
      templateRef.current = settings.document_template_default
      paperRef.current = settings.document_paper_default
    }
  }

  function holdUncertain(operation: Operation, origin: number) {
    const held = { operation, step: origin }
    setUncertain(held)
    uncertainRef.current = held
  }

  function releaseHeld() {
    setUncertain(null)
    uncertainRef.current = null
    setBlocked(null)
    blockedRef.current = null
  }

  const unresolved = () =>
    Boolean(uncertainRef.current || blockedRef.current || awaitingRef.current)

  // AuthProvider observes the outer client from the router, not the workspace client.
  async function refreshObservedSession() {
    const authClient = routerRef.current.options.context.authQueryClient
    if (authClient) {
      await authClient.cancelQueries({ queryKey: keys.me })
      await authClient.fetchQuery({
        queryKey: keys.me,
        queryFn: readCurrentSession,
        staleTime: 0,
      })
      return
    }
    await refreshSessionRef.current()
  }

  async function showDone() {
    finishedRef.current = true
    await navigateRef.current({
      to: ".",
      replace: true,
      search: (previous) => ({ ...previous, step: DONE_STEP + 1 }),
    })
    settleOnboardingCompletion()
    setAwaitingSession(false)
    awaitingRef.current = false
  }

  const commit = useCallback(
    (operation: Operation, origin: number, next: number) => {
      if (lock.current) return
      lock.current = true
      setInFlight(true)
      setError(null)
      setComparing(false)
      setPersonRefusal(null)
      void (async () => {
        let renamed = false
        try {
          if (operation.displayName !== undefined) {
            // The person's name is its own save, before the shop's: its
            // refusal belongs under "Your name" and never holds the shop step.
            try {
              await updateDisplayName(operation.displayName)
            } catch (failure) {
              const refusal =
                failure instanceof ApiRequestError
                  ? failure.fieldErrors.display_name
                  : undefined
              if (refusal) setPersonRefusal(refusal)
              else setError(failure)
              return
            }
            savedPersonRef.current = operation.displayName
            renamed = true
          }
          const result = await mutationRef.current.mutateAsync(operation)
          if (
            !result ||
            typeof result !== "object" ||
            result.business_id !== initial.business_id
          )
            throw new Error(
              "These saved details belong to another shop. Check which shop you are signed in to."
            )
          setSaved(result)
          savedRef.current = result
          applyStepFields(origin, result)
          releaseHeld()
          client.setQueryData(
            businessQueryKey(["business", "configuration"]),
            result
          )
          void client.invalidateQueries({ queryKey: keys.settings })
          void client.invalidateQueries({
            queryKey: profileQueryKeys.businesses(),
          })
          if (operation.complete) {
            saveStarterChoice(result.business_id, null)
            // Completing setup may open this year's books on the server.
            void client.invalidateQueries({ queryKey: keys.periods })
            void client.invalidateQueries({ queryKey: keys.readiness })
            const actor = userRef.current
            if (actor) markOnboardingCompletedInTab(actor)
            setAwaitingSession(true)
            awaitingRef.current = true
            try {
              await refreshObservedSession()
              await showDone()
            } catch (failure) {
              setError(failure)
            }
            return
          }
          allowContact.current = false
          setStep(next)
        } catch (failure) {
          setError(failure)
          if (uncertainRef.current) {
            holdUncertain(
              uncertainRef.current.operation,
              uncertainRef.current.step
            )
            return
          }
          // A locked location is final, not a stale version: reloading
          // would not help, so it shows as a plain refusal.
          const conflict =
            failure instanceof ApiRequestError &&
            failure.status === 409 &&
            failure.code !== "currency_locked" &&
            isDefiniteRejection(failure, LOCATION_REFUSALS)
          if (conflict) {
            const held = { operation, step: origin }
            setBlocked(held)
            blockedRef.current = held
            return
          }
          if (!isDefiniteRejection(failure, LOCATION_REFUSALS))
            holdUncertain(operation, origin)
        } finally {
          lock.current = false
          setInFlight(false)
          // The shell shows the new name at once, and a remount starts from it.
          if (renamed) void refreshObservedSession().catch(() => undefined)
        }
      })()
    },
    [client, initial.business_id, setStep]
  )
  const commitRef = useRef(commit)
  useLayoutEffect(() => {
    commitRef.current = commit
  })

  const handleStepChange = useCallback(
    (next: number) => {
      const current = stepRef.current
      if (next === current) return
      if (unresolved() || lock.current) {
        skipping.current = false
        return
      }
      if (next < current) {
        if (next === CONTACT_STEP) allowContact.current = true
        // StepFlow pulls a deep link back to an unmet required step. That
        // correction replaces; a real Back pushes.
        const correcting =
          firstUnmetStep(
            current,
            {
              name: shopRef.current,
              personError: personNameError(
                managedRef.current,
                personRef.current
              ),
            },
            profileRef.current
          ) === next
        setStep(next, correcting ? "replace" : undefined)
        return
      }
      if (skipping.current) {
        skipping.current = false
        allowContact.current = false
        setStep(next)
        return
      }
      if (current === DONE_STEP) return
      const held = uncertainRef.current
      const operation = held?.operation ?? operationFor(current)
      const origin = held?.step ?? current
      commitRef.current(operation, origin, next)
    },
    [setStep]
  )

  function retryHeld() {
    const held = uncertainRef.current
    if (!held) return
    commitRef.current(held.operation, held.step, held.step + 1)
  }

  async function retrySession() {
    if (lock.current || !awaitingRef.current) return
    lock.current = true
    setInFlight(true)
    setError(null)
    try {
      await refreshObservedSession()
      await showDone()
    } catch (failure) {
      setError(failure)
    } finally {
      lock.current = false
      setInFlight(false)
    }
  }

  function chooseStarter(choice: StarterChoice) {
    setStarter(choice)
    saveStarterChoice(saved.business_id, choice)
  }

  const nameError = shopNameError(shopName)
  const personError = personNameError(managed, personName)
  // A new owner starts with both names empty: say they are needed once the
  // field is left, not before anything is typed.
  const shownNameError = shopName === "" && !left.shop ? null : nameError
  const shownPersonError =
    (personName === "" && !left.person ? null : personError) ?? personRefusal
  const emailError = contactEmailError(email)
  const held = Boolean(uncertain) || Boolean(blocked) || awaitingSession
  const frozen = inFlight || held || reloading
  const location = locationFor(place.countryCode, place.timeZone)
  const shopValid =
    !nameError &&
    !personError &&
    location !== null &&
    !(blocked && step === SHOP_STEP)
  const shopTypes = shopTypeChoices(saved.business_types)
  const chosenType = shopTypes.find((choice) => choice.value === profile)
  const roomPriceError =
    starterOffers(chosenType?.starter, features).some(
      ({ part }) => part === "rooms"
    ) &&
    !skippedParts(starter, profile).includes("rooms") &&
    starter.roomPrice?.trim() &&
    !roomPrice(starter, saved.settings.money_scale)
      ? `Enter a price above 0, ${moneyDecimalsRule(saved.settings.money_scale)}.`
      : null
  const profileValid =
    !roomPriceError &&
    Boolean(businessTypeFor(profile)) &&
    !capabilitiesError(chosenType, features) &&
    !(blocked && step === PROFILE_STEP)
  const contactValid = !emailError && !(blocked && step === CONTACT_STEP)
  const documentsValid = !(blocked && step === DOCUMENTS_STEP)
  const savedShopType = businessTypeFor(saved.settings.business_profile)
  const savedShopLabel = savedShopType
    ? t(savedShopType.label)
    : saved.settings.business_profile

  return (
    <div className="flex flex-col gap-6 lg:min-h-0 lg:flex-1">
      {error ? (
        <ErrorAlert
          error={error}
          title={
            blocked
              ? "Saved details changed"
              : uncertain
                ? "We couldn’t confirm it was saved"
                : "Could not save"
          }
          recovery={
            blocked
              ? "Your changes are kept. Reload the latest details, check them, then save again."
              : uncertain
                ? UNCERTAIN_OUTCOME_MESSAGE
                : undefined
          }
        />
      ) : null}
      {comparing ? (
        <p role="status" className="text-sm">
          Latest saved details loaded. Your changes are kept; compare them
          before saving.
        </p>
      ) : null}
      {uncertain ? (
        <Button
          type="button"
          disabled={inFlight || reloading}
          onClick={retryHeld}
        >
          {t("home.onboarding.retrySave")}
        </Button>
      ) : null}
      {awaitingSession && !uncertain && error ? (
        <Button
          type="button"
          disabled={inFlight}
          onClick={() => void retrySession()}
        >
          {t("home.onboarding.retryFinish")}
        </Button>
      ) : null}
      {blocked ? (
        <Button
          type="button"
          variant="outline"
          disabled={reloading || inFlight}
          onClick={() => {
            setReloading(true)
            void reload()
              .then((latest) => {
                setSaved(latest)
                savedRef.current = latest
                setBlocked(null)
                blockedRef.current = null
                setError(null)
                setComparing(true)
              })
              .catch((failure: unknown) => setError(failure))
              .finally(() => setReloading(false))
          }}
        >
          Reload latest
        </Button>
      ) : null}
      <StepFlow
        variant="setup"
        compact
        pending={inFlight || reloading || held || step === DONE_STEP}
        step={step}
        onStepChange={handleStepChange}
        leave={
          managed
            ? {
                label: t("shell.yourShops"),
                onLeave: () => void navigate({ to: "/your-shops" }),
              }
            : undefined
        }
        steps={[
          {
            title: "Your shop",
            description: "Tell us about your shop. You can change this later.",
            valid: shopValid,
          },
          {
            title: "What is your business?",
            description: "You can change these later in Settings.",
            valid: profileValid,
          },
          {
            title: "Contact details",
            description: "How customers reach your shop. You can skip this.",
            optional: true,
            valid: contactValid,
            onSkip: () => {
              skipping.current = true
            },
          },
          {
            title: "Invoice style",
            description:
              "How your invoices and quotes look. You can change it later.",
            valid: documentsValid,
          },
          {
            title: "Done",
            description: waitingForAccess(user)
              ? "Shop setup is saved. Here is how your shop opens."
              : "Shop setup is saved. Here is what to do next.",
          },
        ]}
        finalAction={
          waitingForAccess(user) ? (
            <Button
              role="link"
              nativeButton={false}
              render={<Link to="/access" />}
            >
              Continue
            </Button>
          ) : (
            <Button role="link" nativeButton={false} render={<Link to="/" />}>
              Go to Home
            </Button>
          )
        }
      >
        <StepPanel step={SHOP_STEP}>
          <FieldGroup density="form-compact">
            <Field data-invalid={Boolean(shownNameError) || undefined}>
              <FieldLabel htmlFor="onboarding-shop-name">Shop name</FieldLabel>
              <Input
                id="onboarding-shop-name"
                name="shop_name"
                value={shopName}
                maxLength={121}
                disabled={frozen}
                required
                aria-invalid={Boolean(shownNameError)}
                aria-describedby={
                  shownNameError ? "onboarding-shop-name-error" : undefined
                }
                onChange={(event) => setShopName(event.target.value)}
                onBlur={() => setLeft((was) => ({ ...was, shop: true }))}
              />
              {shownNameError ? (
                <FieldError id="onboarding-shop-name-error">
                  {t(SHOP_NAME_MESSAGES[shownNameError])}
                </FieldError>
              ) : null}
              {comparing && shopName.trim() !== saved.settings.shop_name ? (
                <FieldDescription>
                  Currently saved: {saved.settings.shop_name || "Not provided"}
                </FieldDescription>
              ) : null}
            </Field>
            {managed ? (
              <Field data-invalid={Boolean(shownPersonError) || undefined}>
                <FieldLabel htmlFor="onboarding-person-name">
                  Your name
                </FieldLabel>
                <Input
                  id="onboarding-person-name"
                  name="display_name"
                  autoComplete="name"
                  value={personName}
                  maxLength={DISPLAY_NAME_MAX_CHARS * 2}
                  disabled={frozen}
                  required
                  aria-invalid={Boolean(shownPersonError)}
                  aria-describedby={
                    shownPersonError
                      ? "onboarding-person-name-error"
                      : undefined
                  }
                  onChange={(event) => {
                    setPersonName(event.target.value)
                    setPersonRefusal(null)
                  }}
                  onBlur={() => setLeft((was) => ({ ...was, person: true }))}
                />
                {shownPersonError ? (
                  <FieldError id="onboarding-person-name-error">
                    {shownPersonError}
                  </FieldError>
                ) : null}
              </Field>
            ) : null}
            <ShopLocationFields
              idPrefix="onboarding"
              value={place}
              onChange={setPlace}
              disabled={frozen}
            />
            <LocationPreview
              location={location}
              countryName={countryByCode(place.countryCode)?.name ?? ""}
            />
          </FieldGroup>
        </StepPanel>
        <StepPanel step={PROFILE_STEP}>
          <FieldGroup density="form-compact">
            <FieldSet>
              <FieldLegend variant="label" className="sr-only">
                What is your business?
              </FieldLegend>
              <RadioGroup
                className="grid grid-cols-2"
                value={profile}
                disabled={frozen}
                onValueChange={(value) => {
                  const shopType = shopTypes.find(
                    (choice) => choice.value === value
                  )
                  if (!shopType) return
                  // A type brings its usual features, as in Settings.
                  setProfile(shopType.value)
                  setFeatures(
                    capabilitiesAfter(shopTypes, saved.settings, shopType)
                  )
                }}
              >
                {shopTypes.map((shopType) => {
                  const id = `onboarding-${shopType.value.replace("_", "-")}`
                  return (
                    <FieldLabel key={shopType.value} htmlFor={id}>
                      <Field orientation="horizontal">
                        <FieldContent>
                          <FieldTitle>
                            <HugeiconsIcon
                              icon={shopType.icon}
                              aria-hidden="true"
                              className="size-5 text-muted-foreground"
                            />
                            {t(shopType.label)}
                          </FieldTitle>
                          <FieldDescription>
                            {t(shopType.description)}
                          </FieldDescription>
                        </FieldContent>
                        <RadioGroupItem id={id} value={shopType.value} />
                      </Field>
                    </FieldLabel>
                  )
                })}
              </RadioGroup>
              {comparing && profile !== saved.settings.business_profile ? (
                <FieldDescription>
                  Currently saved: {savedShopLabel}
                </FieldDescription>
              ) : null}
            </FieldSet>
            <FieldSet>
              <FieldLegend variant="label">
                {t("settings.capabilities.features")}
              </FieldLegend>
              <FieldGroup density="form-compact">
                {/* What the type fixes is nobody's choice; Settings says why. */}
                {CAPABILITY_ROWS.filter(
                  ({ key }) => !capabilityLocked(chosenType, key)
                ).map((capability) => {
                  const id = `onboarding-feature-${capability.key}`
                  return (
                    <Field
                      key={capability.key}
                      orientation="horizontal"
                      data-disabled={frozen ? true : undefined}
                    >
                      <FieldContent>
                        <FieldLabel htmlFor={id}>
                          {t(capability.label)}
                        </FieldLabel>
                        <FieldDescription>
                          {t(capability.description)}
                        </FieldDescription>
                      </FieldContent>
                      <Switch
                        id={id}
                        size="sm"
                        checked={features[capability.key]}
                        disabled={frozen}
                        onCheckedChange={(next) =>
                          setFeatures((current) =>
                            withCapability(
                              current,
                              capability.key,
                              next === true
                            )
                          )
                        }
                      />
                    </Field>
                  )
                })}
              </FieldGroup>
            </FieldSet>
            <StarterFields
              offers={starterOffers(chosenType?.starter, features)}
              skipped={skippedParts(starter, profile)}
              disabled={frozen}
              onSkippedChange={(skipped) =>
                chooseStarter({ ...starter, type: profile, skipped })
              }
              roomPrice={{
                value: starter.roomPrice ?? "",
                currency: saved.settings.base_currency,
                error: roomPriceError,
                onChange: (price) =>
                  chooseStarter({
                    type: profile,
                    skipped: skippedParts(starter, profile),
                    roomPrice: price,
                  }),
              }}
            />
          </FieldGroup>
        </StepPanel>
        <StepPanel step={CONTACT_STEP}>
          <FieldGroup density="form-compact">
            <Field>
              <FieldLabel htmlFor="onboarding-address">
                Shop address (optional)
              </FieldLabel>
              <Textarea
                id="onboarding-address"
                name="business_address"
                value={address}
                maxLength={2000}
                disabled={frozen}
                onChange={(event) => setAddress(event.target.value)}
              />
              {comparing &&
              address.trim() !== (saved.settings.business_address ?? "") ? (
                <FieldDescription>
                  Currently saved:{" "}
                  {saved.settings.business_address || "Not provided"}
                </FieldDescription>
              ) : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="onboarding-phone">
                Shop phone (optional)
              </FieldLabel>
              <Input
                id="onboarding-phone"
                name="business_phone"
                type="tel"
                value={phone}
                maxLength={80}
                disabled={frozen}
                onChange={(event) => setPhone(event.target.value)}
              />
            </Field>
            <Field data-invalid={Boolean(emailError) || undefined}>
              <FieldLabel htmlFor="onboarding-email">
                Shop email (optional)
              </FieldLabel>
              <Input
                id="onboarding-email"
                name="business_email"
                type="email"
                value={email}
                maxLength={254}
                disabled={frozen}
                aria-invalid={Boolean(emailError)}
                aria-describedby={
                  emailError ? "onboarding-email-error" : undefined
                }
                onChange={(event) => setEmail(event.target.value)}
              />
              {emailError ? (
                <FieldError id="onboarding-email-error">
                  {emailError}
                </FieldError>
              ) : null}
            </Field>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={DOCUMENTS_STEP}>
          <FieldGroup density="form-compact">
            <FieldSet>
              <FieldLegend variant="label">Document style</FieldLegend>
              <RadioGroup
                className="grid grid-cols-2"
                value={template}
                disabled={frozen}
                onValueChange={(value) => {
                  if (value === "simple" || value === "detailed")
                    setTemplate(value)
                }}
              >
                <FieldLabel htmlFor="onboarding-simple">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>Simple receipt</FieldTitle>
                    </FieldContent>
                    <RadioGroupItem id="onboarding-simple" value="simple" />
                  </Field>
                </FieldLabel>
                <FieldLabel htmlFor="onboarding-detailed">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>Detailed invoice</FieldTitle>
                    </FieldContent>
                    <RadioGroupItem id="onboarding-detailed" value="detailed" />
                  </Field>
                </FieldLabel>
              </RadioGroup>
            </FieldSet>
            <FieldSet>
              <FieldLegend variant="label">Paper</FieldLegend>
              <RadioGroup
                value={paper}
                disabled={frozen}
                onValueChange={(value) => {
                  if (value === "a4" || value === "a5" || value === "thermal")
                    setPaper(value)
                }}
              >
                <FieldLabel htmlFor="onboarding-a4">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>A4</FieldTitle>
                    </FieldContent>
                    <RadioGroupItem id="onboarding-a4" value="a4" />
                  </Field>
                </FieldLabel>
                <FieldLabel htmlFor="onboarding-a5">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>A5</FieldTitle>
                    </FieldContent>
                    <RadioGroupItem id="onboarding-a5" value="a5" />
                  </Field>
                </FieldLabel>
                <FieldLabel htmlFor="onboarding-thermal">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>80 mm thermal</FieldTitle>
                    </FieldContent>
                    <RadioGroupItem id="onboarding-thermal" value="thermal" />
                  </Field>
                </FieldLabel>
              </RadioGroup>
            </FieldSet>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={DONE_STEP}>
          {waitingForAccess(user) ? <SetupAccessSteps /> : null}
          <SetupNextSteps />
        </StepPanel>
      </StepFlow>
    </div>
  )
}
