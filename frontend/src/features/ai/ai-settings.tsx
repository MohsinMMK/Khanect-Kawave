import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { messageKeys } from "@/features/agents/agents-api"
import { SettingsDataGate } from "@/features/settings/settings-states"
import { useLanguage, useT } from "@/lib/i18n/i18n"
import { formatCount } from "@/lib/money"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  aiPageKey,
  aiPageQueryOptions,
  cancelAiRequest,
  checkAiKey,
  removeAiKey,
  requestAiPlan,
  saveAiSettings,
  type AiPage,
  type AiPayer,
  type AiRequestInput,
} from "./ai-api"
import { AiChoiceRow, AiChoices } from "./ai-choice-row"
import { AiConfirmDialog } from "./ai-confirm-dialog"
import { countOf, extraOffers } from "./ai-format"
import {
  AiIncludedGroup,
  AiPlanGroup,
  AiPlanNotice,
  AiQuestionsLeft,
  AiValue,
  AiWaiting,
} from "./ai-kawave-groups"
import { AiKeyDialog } from "./ai-key-dialog"
import { AiKeyGroup } from "./ai-key-group"
import { AiExtraDialog, AiPlanPicker } from "./ai-plan-picker"
import { aiFailure, isKeyProblem, isOutOfDate } from "./ai-refusals"

/** Who pays for the shop's AI answers, what is left and who used it. */
export function AiSettings() {
  const page = useQuery({
    ...aiPageQueryOptions(),
    // A payment is recorded by Kawave, at any time.
    refetchInterval: (query) => (query.state.data?.request ? 60_000 : false),
  })
  return (
    <SettingsDataGate
      isPending={page.isPending}
      // A reload that fails leaves the page that is already on screen.
      error={page.data ? null : page.error}
      onRetry={() => void page.refetch()}
      isRetrying={page.isFetching}
    >
      {page.data ? <AiGroups page={page.data} /> : null}
    </SettingsDataGate>
  )
}

type OpenDialog =
  /** Who pays changes to this once the password is given. */
  | { kind: "payer"; payer: "off" | "kawave" | "own_key" }
  | { kind: "key" }
  | { kind: "remove" }
  | { kind: "extra" }

/**
 * Kawave AI can be switched on: the shop's plan includes questions, an AI plan
 * runs, or extra questions are left.
 */
const canUseKawave = ({ included, plan, left }: AiPage): boolean =>
  left > 0 || !!included || (plan !== null && plan.state !== "ended")

function AiGroups({ page }: { page: AiPage }) {
  const t = useT()
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  /** Looking at Kawave AI's plans while something else still pays. */
  const [looking, setLooking] = useState(false)
  /** The last choice made here while a payment is open: Kawave AI, or not. */
  const [wanted, setWanted] = useState<boolean | null>(null)
  const [picking, setPicking] = useState(false)
  const [requestKeys] = useState(() => messageKeys("ai-request"))

  const store = (next: AiPage) => {
    queryClient.setQueryData(aiPageKey(), next)
    setLooking(false)
  }
  const readAgain = () =>
    void queryClient.invalidateQueries({ queryKey: aiPageKey() })
  const refresh = (error: unknown) => {
    if (isOutOfDate(error)) readAgain()
  }

  const request = useBusinessMutation({
    mutationFn: (input: AiRequestInput) =>
      requestAiPlan(
        input,
        requestKeys.keyFor(`${input.plan_id}:${input.months}`)
      ),
    onSuccess: (next) => {
      requestKeys.sent()
      store(next)
      setWanted(true)
      setPicking(false)
      setDialog(null)
    },
    onError: refresh,
  })
  const cancel = useBusinessMutation({
    mutationFn: (id: string) => cancelAiRequest(id),
    onSuccess: (next) => {
      store(next)
      toast.success(t("settings.ai.cancelled"))
    },
    onError: (error) => {
      refresh(error)
      toast.error(words(error))
    },
  })
  const check = useBusinessMutation({
    mutationFn: () => checkAiKey(),
    onSuccess: (next) => {
      store(next)
      if (next.key?.status === "ok") toast.success(t("settings.ai.key.works"))
    },
    onError: (error) => {
      // The saved key's state may have changed with a refusal.
      if (isKeyProblem(error)) readAgain()
      else refresh(error)
      toast.error(words(error))
    },
  })

  function words(error: unknown): string {
    const failure = aiFailure(error, t, page.key?.provider)
    return failure instanceof Error
      ? failure.message
      : t("settings.ai.error.title")
  }

  const shown: AiPayer =
    dialog?.kind === "payer"
      ? dialog.payer
      : dialog?.kind === "key"
        ? "own_key"
        : // Waiting for a first payment, with nothing yet to switch on. An owner
          // who chose Off sees Off.
          looking ||
            (page.payer === "off" &&
              page.request &&
              !canUseKawave(page) &&
              (wanted ?? page.plan === null))
          ? "kawave"
          : page.payer

  function choose(next: string) {
    setWanted(next === "kawave")
    if (next === page.payer) return setLooking(false)
    if (next === "kawave") {
      // Without a plan there is nothing to switch to yet: show the plans.
      if (canUseKawave(page)) setDialog({ kind: "payer", payer: "kawave" })
      else setLooking(true)
    } else if (next === "own_key")
      setDialog(
        page.key ? { kind: "payer", payer: "own_key" } : { kind: "key" }
      )
    else setDialog({ kind: "payer", payer: "off" })
  }

  const included = page.included ?? null
  // A shop whose own plan includes questions has nothing to renew.
  const plan =
    included && page.plan?.state === "ended" && !page.plan.next_starts_at
      ? null
      : page.plan
  const sellsPlans = page.plans.some(({ kind }) => kind === "plan")
  const hasUse = included !== null || plan !== null || page.extra.left > 0
  const closeRequest = () => {
    request.reset()
    setPicking(false)
    setDialog(null)
  }
  const openPicker = () => {
    request.reset()
    setPicking(true)
  }
  const picker = (
    <AiPlanPicker
      page={page}
      onRequest={(input) => request.mutate(input)}
      pending={request.isPending}
      failure={
        dialog?.kind === "extra" || !request.error
          ? null
          : aiFailure(request.error, t)
      }
      onClose={picking ? closeRequest : undefined}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SettingsGroup
        title={t("settings.ai.from")}
        note={
          looking && page.payer === "own_key"
            ? t("settings.ai.keyStays")
            : undefined
        }
      >
        <AiChoices
          label={t("settings.ai.from")}
          tinted
          value={shown}
          onValueChange={choose}
        >
          <AiChoiceRow
            value="kawave"
            title={t("settings.ai.kawave")}
            text={t(
              !page.available.kawave
                ? "settings.ai.notAvailable"
                : included
                  ? "settings.ai.includedText"
                  : "settings.ai.kawaveText"
            )}
            disabled={!page.available.kawave && shown !== "kawave"}
          />
          <AiChoiceRow
            value="own_key"
            title={t("settings.ai.ownKey")}
            text={t(
              page.available.own_key
                ? "settings.ai.ownKeyText"
                : "settings.ai.notAvailable"
            )}
            disabled={!page.available.own_key && shown !== "own_key"}
          />
          <AiChoiceRow
            value="off"
            title={t("settings.ai.off")}
            text={t("settings.ai.offText")}
          />
        </AiChoices>
      </SettingsGroup>

      {shown === "kawave" &&
      (page.payer === "kawave" || looking) &&
      plan &&
      !included &&
      !page.request ? (
        <AiPlanNotice plan={plan} onRenew={openPicker} />
      ) : null}
      {page.request ? (
        <AiWaiting
          request={page.request}
          howToPay={page.how_to_pay}
          cancelling={cancel.isPending}
          onCancel={() => cancel.mutate(page.request!.id)}
        />
      ) : null}

      {shown === "kawave" ? (
        <>
          {!included && (picking || (!plan && !page.request)) ? picker : null}
          {hasUse ? (
            <AiQuestionsLeft
              included={included}
              plan={plan}
              extra={page.extra}
              onAdd={
                extraOffers(page).length > 0
                  ? () => {
                      request.reset()
                      setPicking(false)
                      setDialog({ kind: "extra" })
                    }
                  : undefined
              }
            />
          ) : null}
          {included ? <AiIncludedGroup included={included} /> : null}
          {plan ? (
            <AiPlanGroup
              plan={plan}
              onChange={sellsPlans ? openPicker : undefined}
            />
          ) : null}
        </>
      ) : null}

      {shown === "own_key" && page.key ? (
        <>
          <AiKeyGroup
            value={page.key}
            checking={check.isPending}
            canReplace={page.available.own_key}
            onCheck={() => check.mutate()}
            onReplace={() => setDialog({ kind: "key" })}
            onRemove={() => setDialog({ kind: "remove" })}
          />
          {page.payer === "own_key" ? (
            <SettingsGroup title={t("settings.ai.thisMonth")}>
              <SettingsRow label={t("settings.ai.answered")} inline>
                <AiValue className="text-foreground">
                  {formatCount(page.usage.total)}
                </AiValue>
              </SettingsRow>
              <LimitRow page={page} limit="month_limit" onSaved={store} />
            </SettingsGroup>
          ) : null}
        </>
      ) : null}

      {page.payer !== "off" && page.payer === shown ? (
        <UsedBy page={page} onSaved={store} />
      ) : null}

      {dialog?.kind === "payer" ? (
        <AiConfirmDialog
          title={t("settings.ai.confirm")}
          action={t("settings.ai.continue")}
          run={(proof) =>
            saveAiSettings(
              { ...page, payer: dialog.payer },
              page.version,
              proof
            )
          }
          onDone={(next) => {
            store(next)
            setDialog(null)
            toast.success(t("settings.ai.saved"))
          }}
          onFailed={refresh}
          onClose={() => setDialog(null)}
        />
      ) : dialog?.kind === "remove" ? (
        <AiConfirmDialog
          title={t("settings.ai.key.removeTitle")}
          text={t("settings.ai.key.removeText")}
          action={t("settings.ai.key.remove")}
          destructive
          run={removeAiKey}
          onDone={(next) => {
            store(next)
            setDialog(null)
            setWanted(false)
            toast.success(t("settings.ai.key.removed"))
          }}
          onFailed={refresh}
          onClose={() => setDialog(null)}
        />
      ) : dialog?.kind === "key" ? (
        <AiKeyDialog
          providers={page.available.providers}
          current={page.key?.provider}
          onSaved={(next) => {
            store(next)
            setDialog(null)
            toast.success(t("settings.ai.key.savedToast"))
          }}
          onFailed={refresh}
          onClose={() => setDialog(null)}
        />
      ) : dialog?.kind === "extra" ? (
        <AiExtraDialog
          page={page}
          onRequest={(input) => request.mutate(input)}
          pending={request.isPending}
          failure={request.error ? aiFailure(request.error, t) : null}
          onClose={closeRequest}
        />
      ) : null}
    </div>
  )
}

/** Who asked, most questions first, and the most one person may ask. */
function UsedBy({
  page,
  onSaved,
}: {
  page: AiPage
  onSaved: (page: AiPage) => void
}) {
  const t = useT()
  const language = useLanguage()
  return (
    <SettingsGroup title={t("settings.ai.usedBy")}>
      {page.usage.people.map(({ name, questions }, index) => (
        <SettingsRow
          // Two people may share a name.
          key={`${index}:${name}`}
          label={<span dir="auto">{name || t("settings.ai.nobody")}</span>}
          inline
        >
          <AiValue>
            {countOf(t, language, "settings.ai.questions", questions)}
          </AiValue>
        </SettingsRow>
      ))}
      <LimitRow page={page} limit="person_limit" onSaved={onSaved} />
    </SettingsGroup>
  )
}

const LIMITS = {
  person_limit: {
    label: "settings.ai.personLimit",
    choices: [20, 50, 100, 200, 500, 1_000],
  },
  month_limit: {
    label: "settings.ai.monthLimit",
    choices: [100, 300, 500, 1_000, 3_000, 5_000, 10_000],
  },
} as const

/** A limit saves as soon as it is picked; it needs no password. */
function LimitRow({
  page,
  limit,
  onSaved,
}: {
  page: AiPage
  limit: keyof typeof LIMITS
  onSaved: (page: AiPage) => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const { label, choices } = LIMITS[limit]
  const save = useBusinessMutation({
    mutationFn: (value: number | null) =>
      saveAiSettings({ ...page, [limit]: value }, page.version),
    onSuccess: (next) => {
      onSaved(next)
      toast.success(t("settings.ai.saved"))
    },
    onError: (error) => {
      if (isOutOfDate(error))
        void queryClient.invalidateQueries({ queryKey: aiPageKey() })
      const failure = aiFailure(error, t)
      toast.error(
        failure instanceof Error
          ? failure.message
          : t("settings.ai.error.title")
      )
    },
  })
  const saved = page[limit]
  const value = save.isPending ? save.variables : saved
  // A limit set elsewhere may be one that is not listed here.
  const numbers = [
    ...new Set<number>([...choices, ...(saved === null ? [] : [saved])]),
  ].toSorted((a, b) => a - b)
  const id = `ai-${limit.replace("_", "-")}`
  return (
    <SettingsRow label={t(label)} htmlFor={id} control="compact">
      <AppSelect
        id={id}
        value={value === null ? "none" : String(value)}
        readOnly={save.isPending}
        aria-busy={save.isPending || undefined}
        placeholder={t("settings.ai.noLimit")}
        options={[
          { value: "none", label: t("settings.ai.noLimit") },
          ...numbers.map((number) => ({
            value: String(number),
            label: formatCount(number),
          })),
        ]}
        onChange={(next) => {
          const picked = next === "none" ? null : Number(next)
          if (picked !== saved) save.mutate(picked)
        }}
      />
    </SettingsRow>
  )
}
