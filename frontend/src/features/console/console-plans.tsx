import { Layers01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useId, useState } from "react"
import { toast } from "@/lib/toast"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { Badge } from "@/components/ui/badge"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { MessageKey } from "@/lib/i18n/i18n"
import { characterCount, hasControlCharacter } from "@/lib/profile-api"

import {
  CONSOLE_LIMITS,
  CONSOLE_LIMIT_FIELDS,
  CONSOLE_PLAN_FEATURES,
  consoleGone,
  consoleKeys,
  createConsolePlan,
  fetchConsolePlans,
  updateConsolePlan,
  type ConsoleLimit,
  type ConsoleOperator,
  type ConsolePlan,
  type ConsolePlanFeature,
  type ConsolePlanWrite,
  type ConsoleTableAction,
} from "./console-api"
import {
  formatConsoleNumber,
  LIMIT_LABEL_KEYS,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleDownload } from "./use-console-download"
import { useConsoleEnded } from "./console-session"
import { useRefreshPlans } from "./console-shop-hooks"
import { ConsoleActionSheet, type ConsoleActionWords } from "./console-action"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

const PLAN_NAME_MAX_CHARS = 60
const LIMIT_MAX = 100_000

/** The smallest value each limit takes; zero turns it off entirely. */
const LIMIT_MIN = {
  members: 1,
  owners: 1,
  accountants: 0,
  cashiers: 0,
  locations: 1,
  products: 0,
  document_emails: 0,
} as const satisfies Record<ConsoleLimit, number>

const FEATURE_LABEL_KEYS = {
  document_email: "console.plans.feature.document_email",
} as const satisfies Record<ConsolePlanFeature, MessageKey>

/** Limits hidden on phones, where the table keeps the main ones. */
const PHONE_HIDDEN: readonly ConsoleLimit[] = [
  "accountants",
  "cashiers",
  "products",
  "document_emails",
]

type PlanRow = ConsolePlan & { id: string }
type Editing = { kind: "create" } | { kind: "edit"; plan: ConsolePlan }

/**
 * Console › Plans: what each plan allows a shop, and how many shops are on
 * it. A plan sets limits, never charges; an empty limit is no limit. Only a
 * super admin adds or changes plans; everyone else reads them.
 */
export function ConsolePlans({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t } = words
  const ended = useConsoleEnded()
  const canChange = operator.role === "super_admin"
  const [editing, setEditing] = useState<Editing | null>(null)
  const plans = useQuery({
    queryKey: consoleKeys.plans,
    queryFn: ({ signal }) => fetchConsolePlans(signal),
    retry: false,
  })
  const gone = consoleGone(plans.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])

  const rows: PlanRow[] = (plans.data?.plans ?? []).map((plan) => ({
    ...plan,
    id: plan.plan_id,
  }))
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.console.plans",
  })
  const { area: pagingArea } = paging
  const columns: RecordsTableColumn<PlanRow>[] = [
    {
      id: "name",
      header: t("console.plans.plan"),
      width: "identity",
      cell: (plan) => (
        <span className="flex min-w-0 items-center gap-2">
          <TextCell value={plan.name} />
          {plan.is_default ? (
            <Badge variant="secondary">{t("console.plans.default")}</Badge>
          ) : null}
        </span>
      ),
    },
    ...CONSOLE_LIMITS.map((limit): RecordsTableColumn<PlanRow> => ({
      id: limit,
      header: t(LIMIT_LABEL_KEYS[limit]),
      numeric: true,
      hideOnMobile: PHONE_HIDDEN.includes(limit),
      cell: (plan) => limitText(plan[CONSOLE_LIMIT_FIELDS[limit]], words),
    })),
    {
      id: "shops",
      header: t("console.plans.shops"),
      numeric: true,
      cell: (plan) => plan.shop_count,
    },
  ]

  const download = useConsoleDownload({ name: "Console plans", columns, rows })

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.plans")}
        titleIcon={Layers01Icon}
        moreLabel={t("console.plans.more")}
        moreActions={[
          download,
          {
            label: t("console.plans.refresh"),
            onSelect: () => void plans.refetch(),
          },
        ]}
        primaryAction={
          canChange
            ? {
                label: t("console.plans.new"),
                shortLabel: t("console.plans.newShort"),
                disabled: !plans.data,
                onClick: () => setEditing({ kind: "create" }),
              }
            : null
        }
      />
      {plans.isPending || gone ? (
        <LoadingBlock label={t("console.plans.loading")} />
      ) : plans.isError ? (
        <ErrorAlert
          error={plans.error}
          title={t("console.plans.loadFailed")}
          onRetry={() => void plans.refetch()}
          isRetrying={plans.isFetching}
        />
      ) : (
        <div ref={pagingArea} className="flex flex-col">
          <RecordsTable
            density="register"
            rows={paging.rows}
            columns={columns}
            caption={t("console.plans.caption")}
            onRowClick={
              canChange
                ? (plan) => setEditing({ kind: "edit", plan })
                : undefined
            }
            pinFirstColumn
            pager={<TablePager {...paging.pager} />}
          />
        </div>
      )}
      <PlanDialog editing={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function limitText(
  value: number | null,
  { t, language }: ConsoleWords
): string {
  return value === null
    ? t("console.plans.noLimit")
    : formatConsoleNumber(value, language)
}

type PlanForm = {
  name: string
  limits: Record<ConsoleLimit, string>
  features: ConsolePlanFeature[]
  is_default: boolean
}

function formFor(plan: ConsolePlan | null): PlanForm {
  return {
    name: plan?.name ?? "",
    limits: Object.fromEntries(
      CONSOLE_LIMITS.map((limit) => {
        const value = plan ? plan[CONSOLE_LIMIT_FIELDS[limit]] : null
        return [limit, value === null ? "" : String(value)]
      })
    ) as Record<ConsoleLimit, string>,
    features: plan?.features ?? [...CONSOLE_PLAN_FEATURES],
    is_default: plan?.is_default ?? false,
  }
}

/** A limit field's number, null when empty, undefined when not valid. */
function parsedLimit(
  raw: string,
  limit: ConsoleLimit
): number | null | undefined {
  const text = raw.trim()
  if (!text) return null
  if (!/^\d+$/.test(text)) return undefined
  const value = Number(text)
  return value >= LIMIT_MIN[limit] && value <= LIMIT_MAX ? value : undefined
}

function writeFor(form: PlanForm): ConsolePlanWrite {
  const write = {
    name: form.name.trim(),
    features: form.features,
    is_default: form.is_default,
  } as ConsolePlanWrite
  for (const limit of CONSOLE_LIMITS)
    write[CONSOLE_LIMIT_FIELDS[limit]] =
      parsedLimit(form.limits[limit], limit) ?? null
  return write
}

/**
 * Add or change a plan: its name, each limit, its features and whether new
 * shops start on it. The current default stays default until another plan
 * takes it, so its switch is locked on.
 */
function PlanDialog({
  editing,
  onClose,
}: {
  editing: Editing | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshPlans()
  const id = useId().replace(/[^\w-]/g, "")
  const plan = editing?.kind === "edit" ? editing.plan : null
  const key = editing === null ? "" : plan ? plan.plan_id : "new"
  const [form, setForm] = useState(() => formFor(plan))
  const [shownKey, setShownKey] = useState(key)
  const [nameError, setNameError] = useState<string | null>(null)
  const [limitErrors, setLimitErrors] = useState<
    Partial<Record<ConsoleLimit, string>>
  >({})
  // Another plan, or a new one, starts from its own values.
  let current = form
  if (shownKey !== key) {
    current = formFor(plan)
    setForm(current)
    setShownKey(key)
    setNameError(null)
    setLimitErrors({})
  }
  const update = (patch: Partial<PlanForm>) =>
    setForm((value) => ({ ...value, ...patch }))
  const defaultLocked = plan?.is_default === true

  const words: ConsoleActionWords = plan
    ? {
        title: "console.plans.edit.title",
        description: "console.plans.edit.description",
        reason: "console.approve.reason",
        reasonRequired: "console.person.reasonRequired",
        submit: "console.plans.edit.submit",
        pending: "console.saving",
        failed: "console.person.failed",
      }
    : {
        title: "console.plans.create.title",
        description: "console.plans.create.description",
        reason: "console.approve.reason",
        reasonRequired: "console.person.reasonRequired",
        submit: "console.plans.create.submit",
        pending: "console.saving",
        failed: "console.person.failed",
      }

  function check(): boolean {
    const name = current.name.trim()
    const nameProblem = !name
      ? t("console.plans.nameRequired")
      : characterCount(name) > PLAN_NAME_MAX_CHARS || hasControlCharacter(name)
        ? t("console.plans.nameTooLong")
        : null
    setNameError(nameProblem)
    const problems: Partial<Record<ConsoleLimit, string>> = {}
    for (const limit of CONSOLE_LIMITS)
      if (parsedLimit(current.limits[limit], limit) === undefined)
        problems[limit] = t("console.plans.limitInvalid", {
          min: LIMIT_MIN[limit],
        })
    setLimitErrors(problems)
    return nameProblem === null && Object.keys(problems).length === 0
  }

  async function run(action: ConsoleTableAction) {
    const write = writeFor(current)
    if (plan) {
      await updateConsolePlan(plan.plan_id, write, plan.version, action)
      toast.success(t("console.plans.edit.done"))
    } else {
      await createConsolePlan(write, action)
      toast.success(t("console.plans.create.done"))
    }
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionSheet
      icon={Layers01Icon}
      words={words}
      title={t(words.title, { name: plan?.name ?? "" })}
      description={t(words.description)}
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      run={run}
      check={check}
      payload={current}
      fields={(locked) => (
        <>
          <Field data-invalid={nameError ? true : undefined}>
            <FieldLabel htmlFor={`${id}-name`}>
              {t("console.plans.name")}
            </FieldLabel>
            <Input
              id={`${id}-name`}
              autoFocus
              autoComplete="off"
              value={current.name}
              readOnly={locked}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              onChange={(event) => {
                update({ name: event.target.value })
                setNameError(null)
              }}
            />
            <FieldError id={`${id}-name-error`}>{nameError}</FieldError>
          </Field>
          <FieldGroup density="compact" layout="responsive-two-column">
            {CONSOLE_LIMITS.map((limit) => {
              const fieldId = `${id}-${limit}`
              const problem = limitErrors[limit]
              return (
                <Field key={limit} data-invalid={problem ? true : undefined}>
                  <FieldLabel htmlFor={fieldId}>
                    {t(LIMIT_LABEL_KEYS[limit])}
                  </FieldLabel>
                  <Input
                    id={fieldId}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={t("console.plans.noLimit")}
                    value={current.limits[limit]}
                    readOnly={locked}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={problem ? `${fieldId}-error` : undefined}
                    onChange={(event) => {
                      update({
                        limits: {
                          ...current.limits,
                          [limit]: event.target.value,
                        },
                      })
                      setLimitErrors((errors) => ({
                        ...errors,
                        [limit]: undefined,
                      }))
                    }}
                  />
                  <FieldError id={`${fieldId}-error`}>{problem}</FieldError>
                </Field>
              )
            })}
          </FieldGroup>
          {CONSOLE_PLAN_FEATURES.map((feature) => (
            <Field key={feature} orientation="horizontal">
              <FieldLabel htmlFor={`${id}-${feature}`}>
                {t(FEATURE_LABEL_KEYS[feature])}
              </FieldLabel>
              <Switch
                id={`${id}-${feature}`}
                checked={current.features.includes(feature)}
                disabled={locked}
                onCheckedChange={(checked) =>
                  update({
                    features: checked
                      ? [...current.features, feature]
                      : current.features.filter((item) => item !== feature),
                  })
                }
              />
            </Field>
          ))}
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-default`}>
                {t("console.plans.isDefault")}
              </FieldLabel>
              <FieldDescription>
                {t(
                  defaultLocked
                    ? "console.plans.isDefaultLocked"
                    : "console.plans.isDefaultHint"
                )}
              </FieldDescription>
            </FieldContent>
            <Switch
              id={`${id}-default`}
              checked={current.is_default}
              disabled={locked || defaultLocked}
              onCheckedChange={(checked) => update({ is_default: checked })}
            />
          </Field>
        </>
      )}
    />
  )
}
