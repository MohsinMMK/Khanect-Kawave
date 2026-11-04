import { Login03Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useState } from "react"
import { toast } from "@/lib/toast"

import { DateTimePickerField } from "@/components/date-time-picker-field"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordRow, RecordSection } from "@/components/record-profile"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { COUNTRIES, countryByCode, countryMatches } from "@/lib/countries"
import { shopWallToUtc, utcToShopWall } from "@/lib/qatar"

import {
  CONSOLE_BLOCKED_DOMAINS_MAX,
  CONSOLE_MAINTENANCE_MAX_HOURS,
  consoleGone,
  consoleKeys,
  fetchConsoleSignup,
  updateConsoleSignup,
  type ConsoleOperator,
  type ConsoleSignupView,
  type ConsoleSignupWrite,
  type ConsoleTableAction,
} from "./console-api"
import {
  formatConsoleDateTime,
  formatConsoleNumber,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleEnded } from "./console-session"
import { ConsoleActionSheet, type ConsoleActionWords } from "./console-action"

/** Matches `parse_domain` in `auth/console/settings.rs`. */
const DOMAIN =
  /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const HOUR_MS = 3_600_000
const COUNTRY_CODES = COUNTRIES.map((country) => country.code)

const CHANGE_WORDS: ConsoleActionWords = {
  title: "console.signup.change.title",
  description: "console.signup.change.description",
  reason: "console.approve.reason",
  reasonRequired: "console.person.reasonRequired",
  submit: "console.signup.change.submit",
  pending: "console.saving",
  failed: "console.person.failed",
}

/**
 * Console › Sign-up & access: whether new shops can sign up (by email and
 * with Google), whether each waits for approval, which countries may open a
 * shop, the email domains that cannot sign up and a maintenance window.
 * The server's own settings come first: what it turns off stays off. Only a
 * Super admin changes them.
 */
export function ConsoleSignup({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t, language } = words
  const ended = useConsoleEnded()
  const canChange = operator.role === "super_admin"
  const [changing, setChanging] = useState(false)
  const signup = useQuery({
    queryKey: consoleKeys.settings,
    queryFn: ({ signal }) => fetchConsoleSignup(signal),
    retry: false,
  })
  const gone = consoleGone(signup.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])

  const when = (instant: string) =>
    formatConsoleDateTime(instant, language, operator.time_zone)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.signup")}
        titleIcon={Login03Icon}
        moreLabel={t("console.signup.more")}
        moreActions={[
          {
            label: t("console.signup.refresh"),
            onSelect: () => void signup.refetch(),
          },
        ]}
        primaryAction={
          canChange
            ? {
                label: t("console.signup.change"),
                shortLabel: t("console.signup.changeShort"),
                disabled: !signup.data,
                onClick: () => setChanging(true),
              }
            : null
        }
      />
      {signup.isPending || gone ? (
        <LoadingBlock label={t("console.signup.loading")} />
      ) : signup.isError && !signup.data ? (
        <ErrorAlert
          error={signup.error}
          title={t("console.signup.loadFailed")}
          onRetry={() => void signup.refetch()}
          isRetrying={signup.isFetching}
        />
      ) : (
        <>
          <SignupFacts view={signup.data} words={words} />
          <RecordSection title={t("console.signup.maintenance")}>
            <RecordRow
              label={t("console.signup.window")}
              hint={
                signup.data.in_maintenance
                  ? t("console.signup.windowNow")
                  : null
              }
            >
              {signup.data.settings.maintenance_starts_at &&
              signup.data.settings.maintenance_ends_at
                ? t("console.signup.windowRange", {
                    start: when(signup.data.settings.maintenance_starts_at),
                    end: when(signup.data.settings.maintenance_ends_at),
                  })
                : t("console.signup.windowNone")}
            </RecordRow>
            <RecordRow
              label={t("console.signup.changed")}
              hint={signup.data.settings.updated_by_name}
            >
              {signup.data.settings.updated_at
                ? when(signup.data.settings.updated_at)
                : t("console.signup.changedNever")}
            </RecordRow>
          </RecordSection>
        </>
      )}
      {signup.data ? (
        <SignupDialog
          view={signup.data}
          timeZone={operator.time_zone}
          open={changing}
          onClose={() => setChanging(false)}
        />
      ) : null}
    </div>
  )
}

function SignupFacts({
  view,
  words: { t, language },
}: {
  view: ConsoleSignupView
  words: ConsoleWords
}) {
  const { settings, server } = view
  const countries = settings.allowed_countries
  return (
    <RecordSection title={t("console.signup.signup")}>
      <RecordRow
        label={t("console.signup.email")}
        hint={
          server.registration_enabled ? null : t("console.signup.serverOff")
        }
      >
        {t(view.signup_open ? "console.signup.open" : "console.signup.closed")}
      </RecordRow>
      <RecordRow
        label={t("console.signup.google")}
        hint={
          server.google_configured ? null : t("console.signup.googleNotSet")
        }
      >
        {t(
          view.google_signup_open
            ? "console.signup.open"
            : "console.signup.closed"
        )}
      </RecordRow>
      <RecordRow label={t("console.signup.approval")}>
        {t(
          settings.approval_required
            ? "console.signup.approvalOn"
            : "console.signup.approvalOff"
        )}
      </RecordRow>
      <RecordRow
        label={t("console.signup.countries")}
        hint={
          countries === null
            ? null
            : countries
                .map((code) => countryByCode(code)?.name ?? code)
                .join(", ")
        }
      >
        {countries === null
          ? t("console.signup.countriesAll")
          : t("console.signup.countriesSome", { count: countries.length })}
      </RecordRow>
      <RecordRow
        label={t("console.signup.blocked")}
        hint={
          settings.blocked_email_domains.length === 0
            ? null
            : settings.blocked_email_domains.join(", ")
        }
      >
        {settings.blocked_email_domains.length === 0
          ? t("console.signup.blockedNone")
          : formatConsoleNumber(
              settings.blocked_email_domains.length,
              language
            )}
      </RecordRow>
    </RecordSection>
  )
}

type SignupForm = {
  signup_open: boolean
  google_signup_open: boolean
  approval_required: boolean
  every_country: boolean
  countries: string[]
  domains: string
  starts: string
  ends: string
}

function formFor(view: ConsoleSignupView, timeZone: string): SignupForm {
  const { settings } = view
  const wall = (instant: string | null) =>
    instant ? utcToShopWall(new Date(instant), timeZone) : ""
  return {
    signup_open: settings.signup_open,
    google_signup_open: settings.google_signup_open,
    approval_required: settings.approval_required,
    every_country: settings.allowed_countries === null,
    countries: settings.allowed_countries ?? [],
    domains: settings.blocked_email_domains.join("\n"),
    starts: wall(settings.maintenance_starts_at),
    ends: wall(settings.maintenance_ends_at),
  }
}

/** The domains as typed, one per line or split by commas, tidied. */
function domainList(raw: string): string[] {
  const domains = raw
    .split(/[\s,]+/)
    .map((domain) => domain.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean)
  return [...new Set(domains)].sort()
}

function instantOf(wall: string, timeZone: string): string | null {
  try {
    return shopWallToUtc(wall, timeZone)
  } catch {
    return null
  }
}

type Problems = Partial<Record<"countries" | "domains" | "window", string>>

/**
 * Change the sign-up settings: three switches, the countries, the blocked
 * domains and a maintenance window up to 72 hours long, entered in the
 * operator's time zone. Leaving both times empty ends any window.
 */
function SignupDialog({
  view,
  timeZone,
  open,
  onClose,
}: {
  view: ConsoleSignupView
  timeZone: string
  open: boolean
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const queryClient = useQueryClient()
  const id = useId().replace(/[^\w-]/g, "")
  const [form, setForm] = useState(() => formFor(view, timeZone))
  const [wasOpen, setWasOpen] = useState(open)
  const [problems, setProblems] = useState<Problems>({})
  const anchor = useComboboxAnchor()
  // Each opening starts from the saved settings.
  let current = form
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      current = formFor(view, timeZone)
      setForm(current)
      setProblems({})
    }
  }
  const update = (patch: Partial<SignupForm>) =>
    setForm((value) => ({ ...value, ...patch }))
  const clear = (key: keyof Problems) =>
    setProblems((value) => ({ ...value, [key]: undefined }))

  function windowProblem(): string | null {
    const { starts, ends } = current
    if (!starts && !ends) return null
    if (!starts || !ends) return t("console.signup.windowBoth")
    const start = instantOf(starts, timeZone)
    const end = instantOf(ends, timeZone)
    if (!start || !end) return t("console.signup.windowBoth")
    const length = Date.parse(end) - Date.parse(start)
    if (length <= 0) return t("console.signup.windowOrder")
    if (Date.parse(end) <= Date.now()) return t("console.signup.windowPast")
    if (length > CONSOLE_MAINTENANCE_MAX_HOURS * HOUR_MS)
      return t("console.signup.windowLong", {
        hours: CONSOLE_MAINTENANCE_MAX_HOURS,
      })
    return null
  }

  function check(): boolean {
    const next: Problems = {}
    if (!current.every_country && current.countries.length === 0)
      next.countries = t("console.signup.countriesRequired")
    const domains = domainList(current.domains)
    const bad = domains.find((domain) => !DOMAIN.test(domain))
    if (bad) next.domains = t("console.signup.domainInvalid", { domain: bad })
    else if (domains.length > CONSOLE_BLOCKED_DOMAINS_MAX)
      next.domains = t("console.signup.domainsTooMany", {
        max: CONSOLE_BLOCKED_DOMAINS_MAX,
      })
    const window = windowProblem()
    if (window) next.window = window
    setProblems(next)
    return Object.keys(next).length === 0
  }

  async function run(action: ConsoleTableAction) {
    const write: ConsoleSignupWrite = {
      signup_open: current.signup_open,
      google_signup_open: current.google_signup_open,
      approval_required: current.approval_required,
      allowed_countries: current.every_country ? null : current.countries,
      blocked_email_domains: domainList(current.domains),
      maintenance_starts_at: current.starts
        ? instantOf(current.starts, timeZone)
        : null,
      maintenance_ends_at: current.ends
        ? instantOf(current.ends, timeZone)
        : null,
    }
    await updateConsoleSignup(write, view.settings.version, action)
    toast.success(t("console.signup.change.done"))
    onClose()
    await queryClient.invalidateQueries({ queryKey: consoleKeys.settings })
  }

  return (
    <ConsoleActionSheet
      icon={Login03Icon}
      words={CHANGE_WORDS}
      title={t(CHANGE_WORDS.title)}
      description={t(CHANGE_WORDS.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={current}
      fields={(locked) => (
        <>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-signup`}>
                {t("console.signup.email")}
              </FieldLabel>
              {view.server.registration_enabled ? null : (
                <FieldDescription>
                  {t("console.signup.serverOff")}
                </FieldDescription>
              )}
            </FieldContent>
            <Switch
              id={`${id}-signup`}
              checked={current.signup_open}
              disabled={locked}
              onCheckedChange={(checked) => update({ signup_open: checked })}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-google`}>
                {t("console.signup.google")}
              </FieldLabel>
              {view.server.google_configured ? null : (
                <FieldDescription>
                  {t("console.signup.googleNotSet")}
                </FieldDescription>
              )}
            </FieldContent>
            <Switch
              id={`${id}-google`}
              checked={current.google_signup_open}
              disabled={locked}
              onCheckedChange={(checked) =>
                update({ google_signup_open: checked })
              }
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-approval`}>
                {t("console.signup.approvalSwitch")}
              </FieldLabel>
              {current.approval_required ? null : (
                <FieldDescription>
                  {t("console.signup.approvalOffHint")}
                </FieldDescription>
              )}
            </FieldContent>
            <Switch
              id={`${id}-approval`}
              checked={current.approval_required}
              disabled={locked}
              onCheckedChange={(checked) =>
                update({ approval_required: checked })
              }
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`${id}-every`}>
              {t("console.signup.countriesEvery")}
            </FieldLabel>
            <Switch
              id={`${id}-every`}
              checked={current.every_country}
              disabled={locked}
              onCheckedChange={(checked) => {
                update({ every_country: checked })
                clear("countries")
              }}
            />
          </Field>
          {current.every_country ? null : (
            <Field data-invalid={problems.countries ? true : undefined}>
              <FieldLabel htmlFor={`${id}-country`}>
                {t("console.signup.countriesOnly")}
              </FieldLabel>
              <Combobox<string, true>
                multiple
                autoHighlight
                items={COUNTRY_CODES}
                value={current.countries}
                onValueChange={(codes) => {
                  update({ countries: [...codes].sort() })
                  clear("countries")
                }}
                itemToStringLabel={(code) => countryByCode(code)?.name ?? code}
                filter={(code, search) => {
                  const entry = countryByCode(code)
                  return entry ? countryMatches(entry, search) : false
                }}
                disabled={locked}
              >
                <ComboboxChips ref={anchor}>
                  <ComboboxValue>
                    {(codes: string[]) => (
                      <>
                        {codes.map((code) => (
                          <ComboboxChip key={code}>
                            {countryByCode(code)?.name ?? code}
                          </ComboboxChip>
                        ))}
                        <ComboboxChipsInput
                          id={`${id}-country`}
                          placeholder={
                            codes.length
                              ? ""
                              : t("console.signup.countryChoose")
                          }
                          aria-invalid={problems.countries ? true : undefined}
                          aria-describedby={
                            problems.countries
                              ? `${id}-country-error`
                              : undefined
                          }
                        />
                      </>
                    )}
                  </ComboboxValue>
                </ComboboxChips>
                <ComboboxContent anchor={anchor}>
                  <ComboboxEmpty>
                    {t("console.signup.countryNone")}
                  </ComboboxEmpty>
                  <ComboboxList>
                    {(code: string) => (
                      <ComboboxItem key={code} value={code}>
                        {countryByCode(code)?.name}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
              <FieldError id={`${id}-country-error`}>
                {problems.countries}
              </FieldError>
            </Field>
          )}
          <Field data-invalid={problems.domains ? true : undefined}>
            <FieldLabel htmlFor={`${id}-domains`}>
              {t("console.signup.blocked")}
            </FieldLabel>
            <Textarea
              id={`${id}-domains`}
              rows={3}
              value={current.domains}
              readOnly={locked}
              placeholder="example.com"
              spellCheck={false}
              dir="ltr"
              aria-invalid={problems.domains ? true : undefined}
              aria-describedby={`${id}-domains-hint${problems.domains ? ` ${id}-domains-error` : ""}`}
              onChange={(event) => {
                update({ domains: event.target.value })
                clear("domains")
              }}
            />
            <FieldDescription id={`${id}-domains-hint`}>
              {t("console.signup.blockedHint")}
            </FieldDescription>
            <FieldError id={`${id}-domains-error`}>
              {problems.domains}
            </FieldError>
          </Field>
          <Field data-invalid={problems.window ? true : undefined}>
            <FieldLabel htmlFor={`${id}-starts`}>
              {t("console.signup.windowStarts")}
            </FieldLabel>
            <DateTimePickerField
              id={`${id}-starts`}
              label={t("console.signup.windowStarts")}
              externalLabel
              value={current.starts}
              disabled={locked}
              aria-invalid={problems.window ? true : undefined}
              onChange={(starts) => {
                update({ starts })
                clear("window")
              }}
            />
          </Field>
          <Field data-invalid={problems.window ? true : undefined}>
            <FieldLabel htmlFor={`${id}-ends`}>
              {t("console.signup.windowEnds")}
            </FieldLabel>
            <DateTimePickerField
              id={`${id}-ends`}
              label={t("console.signup.windowEnds")}
              externalLabel
              value={current.ends}
              disabled={locked}
              aria-invalid={problems.window ? true : undefined}
              aria-describedby={
                problems.window ? `${id}-window-error` : undefined
              }
              onChange={(ends) => {
                update({ ends })
                clear("window")
              }}
            />
            <FieldDescription>
              {t("console.signup.windowHint", { zone: timeZone })}
            </FieldDescription>
            <FieldError id={`${id}-window-error`}>{problems.window}</FieldError>
          </Field>
        </>
      )}
    />
  )
}
