import { useEffect, useRef, useState, type FormEvent } from "react"

import { ErrorAlert } from "@/components/query-state"
import { SegmentedChoice } from "@/components/segmented-choice"
import { SettingsGroup } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { useLanguage, useT } from "@/lib/i18n/i18n"

import type { AiMonths, AiOffer, AiPage, AiRequestInput } from "./ai-api"
import { AiChoiceRow, AiChoices } from "./ai-choice-row"
import { aiPrice, countOf, extraOffers } from "./ai-format"

const TERMS: readonly AiMonths[] = [1, 6, 12]

const priceOf = (offer: AiOffer, months: AiMonths): string | null =>
  offer[`price_${months}`]

/** What a request needs from the page around it. */
type Requesting = {
  onRequest: (input: AiRequestInput) => void
  pending: boolean
  failure: unknown
}

/**
 * The plans Kawave sells, for a month, 6 months or a year; only a term with
 * a price is offered. Asking for one starts nothing: it starts when Kawave
 * receives the payment.
 */
export function AiPlanPicker({
  page,
  onRequest,
  pending,
  failure,
  onClose,
}: Requesting & {
  page: AiPage
  /** Opened over a running plan, so it can be closed again. */
  onClose?: () => void
}) {
  const t = useT()
  const language = useLanguage()
  const plans = page.plans.filter(({ kind }) => kind === "plan")
  const terms = TERMS.filter((months) =>
    plans.some((plan) => priceOf(plan, months) !== null)
  )
  const current = page.plan?.months as AiMonths | undefined
  const [pickedTerm, setPickedTerm] = useState<AiMonths | undefined>(current)
  const [picked, setPicked] = useState<string | null>(null)
  const months =
    pickedTerm && terms.includes(pickedTerm) ? pickedTerm : terms[0]
  const offered = months
    ? plans.filter((plan) => priceOf(plan, months) !== null)
    : []
  const chosen =
    offered.find(({ id }) => id === picked) ??
    offered.find(({ name }) => name === page.plan?.name) ??
    offered[0]

  // Opened by a button elsewhere on the page: bring it under the cursor.
  const group = useRef<HTMLDivElement>(null)
  const opened = Boolean(onClose)
  useEffect(() => {
    if (!opened) return
    const from = document.activeElement
    group.current?.focus()
    return () => {
      // Back to the button that opened it, while it is still there.
      if (from instanceof HTMLElement && from.isConnected) from.focus()
    }
  }, [opened])

  if (!months || !chosen)
    return (
      <SettingsGroup title={t("settings.ai.choose")}>
        <p className="text-sm text-muted-foreground">
          {t("settings.ai.noPlans")}
        </p>
      </SettingsGroup>
    )
  return (
    <div ref={group} tabIndex={-1} className="flex flex-col gap-3 outline-none">
      <SettingsGroup
        title={t("settings.ai.choose")}
        action={
          terms.length > 1 ? (
            <SegmentedChoice
              label={t("settings.ai.term")}
              value={String(months)}
              options={terms.map((value) => ({
                value: String(value),
                text: t(`settings.ai.term.${value}`),
              }))}
              onValueChange={(value) =>
                setPickedTerm(Number(value) as AiMonths)
              }
            />
          ) : null
        }
      >
        <AiChoices
          label={t("settings.ai.choose")}
          value={chosen.id}
          onValueChange={setPicked}
          disabled={pending}
        >
          {offered.map((plan) => (
            <AiChoiceRow
              key={plan.id}
              value={plan.id}
              title={plan.name}
              text={t("settings.ai.aMonth", {
                questions: countOf(
                  t,
                  language,
                  "settings.ai.questions",
                  plan.questions
                ),
              })}
              end={
                <bdi dir="ltr">
                  {aiPrice(priceOf(plan, months)!, plan.currency)}
                </bdi>
              }
            />
          ))}
        </AiChoices>
      </SettingsGroup>
      {failure ? (
        <ErrorAlert error={failure} title={t("settings.ai.error.title")} />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {t(page.request ? "settings.ai.replaces" : "settings.ai.starts")}
        </p>
        <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1">
          {onClose ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {t("settings.ai.cancel")}
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={pending}
            onClick={() => onRequest({ plan_id: chosen.id, months })}
          >
            {t("settings.ai.request")}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Asks for more questions on top of the plan. */
export function AiExtraDialog({
  page,
  onRequest,
  pending,
  failure,
  onClose,
}: Requesting & { page: AiPage; onClose: () => void }) {
  const t = useT()
  const language = useLanguage()
  const offers = extraOffers(page)
  const [picked, setPicked] = useState<string | null>(null)
  const chosen = offers.find(({ id }) => id === picked) ?? offers[0]
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (chosen && !pending) onRequest({ plan_id: chosen.id, months: 1 })
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent>
        <form noValidate onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("settings.ai.addQuestions")}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4">
              <SettingsGroup title={t("settings.ai.addQuestions")} hideTitle>
                <AiChoices
                  label={t("settings.ai.addQuestions")}
                  value={chosen?.id ?? ""}
                  onValueChange={setPicked}
                  disabled={pending}
                >
                  {offers.map((offer) => (
                    <AiChoiceRow
                      key={offer.id}
                      value={offer.id}
                      title={countOf(
                        t,
                        language,
                        "settings.ai.questions",
                        offer.questions
                      )}
                      end={
                        <bdi dir="ltr">
                          {aiPrice(offer.price_1!, offer.currency)}
                        </bdi>
                      }
                    />
                  ))}
                </AiChoices>
              </SettingsGroup>
              <p className="text-xs text-muted-foreground">
                {t(
                  page.request ? "settings.ai.replaces" : "settings.ai.starts"
                )}
              </p>
              {failure ? (
                <ErrorAlert
                  error={failure}
                  title={t("settings.ai.error.title")}
                />
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {t("settings.ai.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !chosen}>
              {t("settings.ai.requestExtra")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
