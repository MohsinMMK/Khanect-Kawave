import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useRouter } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import { useStepSearchParam } from "@/hooks/use-step-search-param"
import { waitingForAccess } from "@/features/auth/shop-access"
import { useAuth } from "@/lib/auth"
import {
  fetchBusinessConfiguration,
  saveBusinessConfiguration,
  type BusinessConfiguration,
  type BusinessProfilePatch,
  type ConfigurationCommand,
} from "@/lib/business-configuration"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  DISPLAY_NAME_MAX_CHARS,
  displayNameProblem,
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
  COUNTRY_OPTIONS,
  DEFAULT_COUNTRY,
  DOCUMENTS_STEP,
  DONE_STEP,
  ONBOARDING_STEPS,
  PROFILE_STEP,
  SHOP_STEP,
  contactEmailError,
  countryError,
  currencyForCountry,
  currencyName,
  hasSavedContact,
  prefilledShopName,
  shopNameError,
} from "./onboarding-model"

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

function knownProfile(value: string) {
  return value === "electronics" || value === "general_retail"
}

/** The first required step before `before` that StepFlow will not leave. */
function firstUnmetStep(
  before: number,
  shop: { name: string; personError: string | null; country: string },
  profile: string
): number | null {
  if (
    before > SHOP_STEP &&
    (shopNameError(shop.name) || shop.personError || countryError(shop.country))
  )
    return SHOP_STEP
  if (before > PROFILE_STEP && !knownProfile(profile)) return PROFILE_STEP
  return null
}

export function OnboardingWizard() {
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
}: {
  initial: BusinessConfiguration
  reload: () => Promise<BusinessConfiguration>
}) {
  const { user, refreshSession } = useAuth()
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
  // Location is not stored yet: it shows the books' currency and gates setup.
  const [country, setCountry] = useState(DEFAULT_COUNTRY)
  const [left, setLeft] = useState({ shop: false, person: false })
  const [profile, setProfile] = useState(initial.settings.business_profile)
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
  const [notice, setNotice] = useState("")
  const [inFlight, setInFlight] = useState(false)
  const [reloading, setReloading] = useState(false)
  const stepRef = useRef(step)
  const savedRef = useRef(saved)
  const shopRef = useRef(shopName)
  const personRef = useRef(personName)
  const countryRef = useRef(country)
  const savedPersonRef = useRef(user?.identity?.display_name ?? "")
  const managedRef = useRef(managed)
  const profileRef = useRef(profile)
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
    countryRef.current = country
    managedRef.current = managed
    profileRef.current = profile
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
      },
      complete: current === DOCUMENTS_STEP,
    }
  }

  function patchFor(current: number): Partial<BusinessProfilePatch> {
    if (current === SHOP_STEP) return { shop_name: shopRef.current.trim() }
    if (current === PROFILE_STEP)
      return { business_profile: profileRef.current }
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
    } else if (current === PROFILE_STEP) {
      setProfile(settings.business_profile)
      profileRef.current = settings.business_profile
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
      setNotice("")
      void (async () => {
        try {
          if (operation.displayName !== undefined) {
            await updateDisplayName(operation.displayName)
            savedPersonRef.current = operation.displayName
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
            queryKey: businessQueryKey(["auth", "businesses"]),
          })
          if (operation.complete) {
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
          const conflict =
            failure instanceof ApiRequestError &&
            failure.status === 409 &&
            isDefiniteRejection(failure)
          if (conflict) {
            const held = { operation, step: origin }
            setBlocked(held)
            blockedRef.current = held
            return
          }
          if (!isDefiniteRejection(failure)) holdUncertain(operation, origin)
        } finally {
          lock.current = false
          setInFlight(false)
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
              country: countryRef.current,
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

  const nameError = shopNameError(shopName)
  const personError = personNameError(managed, personName)
  // A new owner starts with both names empty: say they are needed once the
  // field is left, not before anything is typed.
  const shownNameError = shopName === "" && !left.shop ? null : nameError
  const shownPersonError =
    personName === "" && !left.person ? null : personError
  const locationError = countryError(country)
  const currency = currencyForCountry(country)
  const emailError = contactEmailError(email)
  const held = Boolean(uncertain) || Boolean(blocked) || awaitingSession
  const frozen = inFlight || held || reloading
  const comparing = notice.startsWith("Latest saved")
  const shopValid =
    !nameError &&
    !personError &&
    !locationError &&
    !(blocked && step === SHOP_STEP)
  const profileValid =
    knownProfile(profile) && !(blocked && step === PROFILE_STEP)
  const contactValid = !emailError && !(blocked && step === CONTACT_STEP)
  const documentsValid = !(blocked && step === DOCUMENTS_STEP)

  return (
    <div className="flex flex-col gap-6">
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
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {uncertain ? (
        <Button
          type="button"
          disabled={inFlight || reloading}
          onClick={retryHeld}
        >
          Retry
        </Button>
      ) : null}
      {awaitingSession && !uncertain && error ? (
        <Button
          type="button"
          disabled={inFlight}
          onClick={() => void retrySession()}
        >
          Retry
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
                setNotice(
                  "Latest saved details loaded. Your changes are kept; compare them before saving."
                )
              })
              .catch((failure: unknown) => setError(failure))
              .finally(() => setReloading(false))
          }}
        >
          Reload latest
        </Button>
      ) : null}
      <StepFlow
        showProgress
        compact
        pending={inFlight || reloading || held || step === DONE_STEP}
        step={step}
        onStepChange={handleStepChange}
        steps={[
          {
            title: "Your shop",
            description: "Shop name, your name and location.",
            valid: shopValid,
          },
          {
            title: "What you sell",
            description: "Electronics or general retail.",
            valid: profileValid,
          },
          {
            title: "Contact details",
            description: "Optional contact details.",
            optional: true,
            valid: contactValid,
            onSkip: () => {
              skipping.current = true
            },
          },
          {
            title: "Invoice style",
            description: "Choose how invoices and quotes look.",
            valid: documentsValid,
          },
          { title: "Done", description: "Shop setup is saved." },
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
                  shownNameError
                    ? "onboarding-shop-name-error"
                    : "onboarding-shop-name-hint"
                }
                onChange={(event) => setShopName(event.target.value)}
                onBlur={() => setLeft((was) => ({ ...was, shop: true }))}
              />
              {shownNameError ? (
                <FieldError id="onboarding-shop-name-error">
                  {shownNameError}
                </FieldError>
              ) : (
                <FieldDescription id="onboarding-shop-name-hint">
                  This name appears on your documents. You can change it later.
                </FieldDescription>
              )}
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
                      : "onboarding-person-name-hint"
                  }
                  onChange={(event) => setPersonName(event.target.value)}
                  onBlur={() => setLeft((was) => ({ ...was, person: true }))}
                />
                {shownPersonError ? (
                  <FieldError id="onboarding-person-name-error">
                    {shownPersonError}
                  </FieldError>
                ) : (
                  <FieldDescription id="onboarding-person-name-hint">
                    Your team sees this name.
                  </FieldDescription>
                )}
              </Field>
            ) : null}
            <Field data-invalid={Boolean(locationError) || undefined}>
              <FieldLabel htmlFor="onboarding-country">Location</FieldLabel>
              <AppSelect
                id="onboarding-country"
                value={country}
                placeholder="Country"
                options={[...COUNTRY_OPTIONS]}
                disabled={frozen}
                aria-invalid={Boolean(locationError)}
                aria-describedby={
                  locationError
                    ? "onboarding-country-error"
                    : "onboarding-country-hint"
                }
                onChange={(next) => {
                  if (next) setCountry(next)
                }}
              />
              {locationError ? (
                <FieldError id="onboarding-country-error">
                  {locationError}
                </FieldError>
              ) : (
                <FieldDescription id="onboarding-country-hint">
                  The country where the shop trades.
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="onboarding-currency">Currency</FieldLabel>
              <Input
                id="onboarding-currency"
                value={currency ? currencyName(currency) : ""}
                readOnly
                aria-describedby="onboarding-currency-hint"
              />
              <FieldDescription id="onboarding-currency-hint">
                Set by the location. Your books, prices and documents use it.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={PROFILE_STEP}>
          <FieldSet>
            <FieldLegend variant="label">What you sell</FieldLegend>
            <FieldDescription>
              You can change this later in Settings.
            </FieldDescription>
            <RadioGroup
              value={profile}
              disabled={frozen}
              onValueChange={(value) => {
                if (value === "electronics" || value === "general_retail")
                  setProfile(value)
              }}
            >
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="onboarding-electronics"
                  value="electronics"
                />
                <FieldLabel htmlFor="onboarding-electronics">
                  Electronics
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="onboarding-general-retail"
                  value="general_retail"
                />
                <FieldLabel htmlFor="onboarding-general-retail">
                  General retail
                </FieldLabel>
              </Field>
            </RadioGroup>
            {comparing && profile !== saved.settings.business_profile ? (
              <FieldDescription>
                Currently saved:{" "}
                {saved.settings.business_profile === "electronics"
                  ? "Electronics"
                  : "General retail"}
              </FieldDescription>
            ) : null}
          </FieldSet>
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
                  emailError
                    ? "onboarding-email-error"
                    : "onboarding-email-hint"
                }
                onChange={(event) => setEmail(event.target.value)}
              />
              {emailError ? (
                <FieldError id="onboarding-email-error">
                  {emailError}
                </FieldError>
              ) : (
                <FieldDescription id="onboarding-email-hint">
                  You can add contact details later. Skip if you do not have
                  them yet.
                </FieldDescription>
              )}
            </Field>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={DOCUMENTS_STEP}>
          <FieldGroup density="form-compact">
            <FieldSet>
              <FieldLegend variant="label">Document style</FieldLegend>
              <RadioGroup
                value={template}
                disabled={frozen}
                onValueChange={(value) => {
                  if (value === "simple" || value === "detailed")
                    setTemplate(value)
                }}
              >
                <Field orientation="horizontal">
                  <RadioGroupItem id="onboarding-simple" value="simple" />
                  <FieldLabel htmlFor="onboarding-simple">
                    Simple receipt
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem id="onboarding-detailed" value="detailed" />
                  <FieldLabel htmlFor="onboarding-detailed">
                    Detailed invoice
                  </FieldLabel>
                </Field>
              </RadioGroup>
            </FieldSet>
            <FieldSet>
              <FieldLegend variant="label">Paper</FieldLegend>
              <FieldDescription>
                You can change style and paper later.
              </FieldDescription>
              <RadioGroup
                value={paper}
                disabled={frozen}
                onValueChange={(value) => {
                  if (value === "a4" || value === "a5" || value === "thermal")
                    setPaper(value)
                }}
              >
                <Field orientation="horizontal">
                  <RadioGroupItem id="onboarding-a4" value="a4" />
                  <FieldLabel htmlFor="onboarding-a4">A4</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem id="onboarding-a5" value="a5" />
                  <FieldLabel htmlFor="onboarding-a5">A5</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem id="onboarding-thermal" value="thermal" />
                  <FieldLabel htmlFor="onboarding-thermal">
                    80 mm thermal
                  </FieldLabel>
                </Field>
              </RadioGroup>
            </FieldSet>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={DONE_STEP}>
          <p className="text-sm text-muted-foreground">
            Your shop details are saved. Home shows what is left before you can
            sell.
          </p>
        </StepPanel>
      </StepFlow>
    </div>
  )
}
