import {
  Layers01Icon,
  PencilEdit02Icon,
  SparklesIcon,
  Store01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useId, useMemo, useState } from "react"
import { toast } from "@/lib/toast"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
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
import { ConsoleList } from "./console-list"
import { ConsoleChipButton, ConsoleChips } from "./console-peek"
import { useConsoleEnded } from "./console-session"
import { useRefreshPlans } from "./console-shop-hooks"
import { ConsoleActionSheet, type ConsoleActionWords } from "./console-action"

const PLAN_NAME_MAX_CHARS = 60
const LIMIT_MAX = 100_000
const AI_QUESTIONS_MAX = 100_000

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

type Editing = { kind: "create" } | { kind: "edit"; plan: ConsolePlan }

const PLANS_VIEWS_STORAGE_KEY = "kawave.console.plans.views.v1"

function planTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={Layers01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** Every Plans column; a plan changes only in its edit sheet, which asks why. */
function planColumns(words: ConsoleWords): DatabaseColumn<ConsolePlan>[] {
  const { t, language } = words
  return [
    {
      id: "name",
      type: "text",
      label: t("console.plans.plan"),
      icon: Layers01Icon,
      width: 220,
      title: true,
      sortable: true,
      value: (plan) => plan.name,
      cell: (plan, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {planTile()}
          <DatabaseTextCell
            title
            value={plan.name}
            label={t("console.plans.plan")}
            wrapped={wrapped}
          />
          {plan.is_default ? (
            <Badge variant="secondary">{t("console.plans.default")}</Badge>
          ) : null}
        </span>
      ),
    },
    ...CONSOLE_LIMITS.map((limit): DatabaseColumn<ConsolePlan> => {
      const field = CONSOLE_LIMIT_FIELDS[limit]
      return {
        id: limit,
        type: "number",
        label: t(LIMIT_LABEL_KEYS[limit]),
        icon: Layers01Icon,
        width: 140,
        numeric: true,
        sortable: true,
        value: (plan) => plan[field],
        preview: (plan) => limitText(plan[field], words),
        cell: (plan) => (
          <DatabaseReadCell numeric>
            {limitText(plan[field], words)}
          </DatabaseReadCell>
        ),
      }
    }),
    {
      id: "ai_questions",
      type: "number",
      label: t("console.plans.aiQuestions"),
      icon: SparklesIcon,
      width: 190,
      numeric: true,
      sortable: true,
      value: (plan) => plan.ai_questions_per_month,
      preview: (plan) =>
        formatConsoleNumber(plan.ai_questions_per_month, language),
      cell: (plan) => (
        <DatabaseReadCell numeric>
          {formatConsoleNumber(plan.ai_questions_per_month, language)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "shops",
      type: "number",
      label: t("console.plans.shops"),
      icon: Store01Icon,
      width: 130,
      numeric: true,
      sortable: true,
      value: (plan) => plan.shop_count,
      preview: (plan) => formatConsoleNumber(plan.shop_count, language),
      cell: (plan) => (
        <DatabaseReadCell numeric>
          {formatConsoleNumber(plan.shop_count, language)}
        </DatabaseReadCell>
      ),
    },
  ]
}

/**
 * Console › Plans: what each plan allows a shop, and how many shops are on
 * it, as a shared database register (DESIGN.md "Database views"). A plan
 * sets limits, never charges; an empty limit is no limit. A plan opens in
 * the side peek; only a super admin adds or changes plans, through New and
 * the peek's Edit plan, which open the plan sheet and ask why. Everyone
 * else reads them.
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

  const defaults = useMemo(
    () => [
      makeView({
        id: "all",
        name: t("console.plans.caption"),
        layout: "table",
        hidden: ["accountants", "cashiers", "locations", "products"],
      }),
    ],
    [t]
  )
  const columns = useMemo(() => planColumns(words), [words])
  const rows = useMemo(() => plans.data?.plans ?? [], [plans.data])

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ConsoleList<ConsolePlan>
        label="Console plans"
        title={t("console.nav.plans")}
        titleIcon={Layers01Icon}
        noun={["plan", "plans"]}
        storageKey={PLANS_VIEWS_STORAGE_KEY}
        defaults={defaults}
        columns={columns}
        rows={rows}
        rowId={(plan) => plan.plan_id}
        rowLabel={(plan) => plan.name}
        face={(plan): DatabaseFace => ({
          title: plan.name,
          leading: planTile(),
          subtitle: plan.is_default ? t("console.plans.default") : undefined,
        })}
        searchText={(plan) => plan.name}
        state={
          plans.isPending || gone ? (
            <LoadingBlock label={t("console.plans.loading")} />
          ) : plans.isError ? (
            <ErrorAlert
              error={plans.error}
              title={t("console.plans.loadFailed")}
              onRetry={() => void plans.refetch()}
              isRetrying={plans.isFetching}
            />
          ) : undefined
        }
        emptyIcon={Layers01Icon}
        emptyTitle={t("console.plans.caption")}
        moreLabel={t("console.plans.more")}
        refresh={{
          label: t("console.plans.refresh"),
          onSelect: () => void plans.refetch(),
        }}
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
        peek={{
          noun: "plan",
          label: (plan) => `${plan.name}, ${t("console.plans.caption")}`,
          title: (plan) => plan.name,
          titleLabel: t("console.plans.plan"),
          propertiesLabel: t("console.plans.caption"),
          leading: planTile(),
          chips: (plan) =>
            canChange ? (
              <ConsoleChips label={t("console.plans.caption")}>
                <ConsoleChipButton
                  icon={PencilEdit02Icon}
                  label={t("console.plans.edit.title", { name: plan.name })}
                  onClick={() => setEditing({ kind: "edit", plan })}
                />
              </ConsoleChips>
            ) : undefined,
        }}
      />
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
  aiQuestions: string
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
    aiQuestions: String(plan?.ai_questions_per_month ?? 0),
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

/** The AI questions typed, or null: empty is not a number here. */
function parsedAiQuestions(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  return value <= AI_QUESTIONS_MAX ? value : null
}

function writeFor(form: PlanForm): ConsolePlanWrite {
  const write = {
    name: form.name.trim(),
    ai_questions_per_month: parsedAiQuestions(form.aiQuestions) ?? 0,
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
  const { t, language } = useConsoleWords()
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
  const [aiError, setAiError] = useState<string | null>(null)
  // Another plan, or a new one, starts from its own values.
  let current = form
  if (shownKey !== key) {
    current = formFor(plan)
    setForm(current)
    setShownKey(key)
    setNameError(null)
    setLimitErrors({})
    setAiError(null)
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
    const aiProblem =
      parsedAiQuestions(current.aiQuestions) === null
        ? t("console.plans.aiQuestionsInvalid", {
            max: formatConsoleNumber(AI_QUESTIONS_MAX, language),
          })
        : null
    setAiError(aiProblem)
    return (
      nameProblem === null &&
      aiProblem === null &&
      Object.keys(problems).length === 0
    )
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
            <Field data-invalid={aiError ? true : undefined}>
              <FieldLabel htmlFor={`${id}-ai`}>
                {t("console.plans.aiQuestions")}
              </FieldLabel>
              <Input
                id={`${id}-ai`}
                inputMode="numeric"
                autoComplete="off"
                value={current.aiQuestions}
                readOnly={locked}
                aria-invalid={aiError ? true : undefined}
                aria-describedby={aiError ? `${id}-ai-error` : undefined}
                onChange={(event) => {
                  update({ aiQuestions: event.target.value })
                  setAiError(null)
                }}
              />
              <FieldError id={`${id}-ai-error`}>{aiError}</FieldError>
            </Field>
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
