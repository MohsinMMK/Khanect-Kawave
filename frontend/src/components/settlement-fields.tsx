import { useEffect, useId, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchCashSessions } from "@/lib/api"
import {
  moneyDecimalsRule,
  moneyPositive,
  parseStaffMoney,
  zeroMoney,
} from "@/lib/money"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import type { SettlementDraft } from "@/lib/settlement"
import { shopCurrency } from "@/lib/shop-location"

function amountError(raw: string): string | null {
  if (!raw.trim()) {
    return null
  }
  if (parseStaffMoney(raw) === null) {
    return `Enter an amount ${moneyDecimalsRule()}.`
  }
  if (!moneyPositive(raw)) {
    return "Enter an amount above zero, or clear the field."
  }
  return null
}

/**
 * Controlled tender draft only. Blank methods are valid omissions; the caller
 * owns posting, server gates and idempotency. Cash session stays optional:
 * blank cash posts without a till.
 */
export function SettlementFields({
  value,
  onChange,
  allowOnAccount,
  showCashSession,
  idPrefix,
}: {
  value: SettlementDraft
  onChange: (next: SettlementDraft) => void
  allowOnAccount: boolean
  showCashSession: boolean
  idPrefix?: string
}) {
  const generatedPrefix = useId()
  const prefix = idPrefix ?? `settle-${generatedPrefix.replace(/:/g, "")}`
  const sessions = useQuery({
    queryKey: keys.cash,
    queryFn: fetchCashSessions,
    enabled: showCashSession,
  })
  const openSessions = (sessions.data ?? []).filter(
    (session) => session.status === "open"
  )
  // Default only when there is exactly one open till. With several open
  // sessions the choice is the caller's, and blank stays valid (no till).
  const defaultSessionId =
    openSessions.length === 1 ? (openSessions[0]?.id ?? "") : ""
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const [touched, setTouched] = useState<Record<string, boolean>>({})

  useEffect(() => {
    valueRef.current = value
    onChangeRef.current = onChange
  }, [value, onChange])

  useEffect(() => {
    if (!showCashSession || value.cash_session_id || !defaultSessionId) {
      return
    }
    // Fill only the session id; every other draft field stays untouched.
    onChangeRef.current({
      ...valueRef.current,
      cash_session_id: defaultSessionId,
    })
  }, [showCashSession, value.cash_session_id, defaultSessionId])

  const markTouched = (key: string) => () =>
    setTouched((previous) =>
      previous[key] ? previous : { ...previous, [key]: true }
    )

  const set =
    (key: keyof SettlementDraft) => (event: { target: { value: string } }) =>
      onChange({ ...value, [key]: event.target.value })

  const cashError = touched.cash ? amountError(value.cash) : null
  const cardError = touched.card ? amountError(value.card) : null
  const bankError = touched.bank ? amountError(value.bank) : null
  const onAccountError = touched.on_account
    ? amountError(value.on_account)
    : null
  // Reference is required only for a positive card tender.
  const referenceError =
    (touched.terminal_reference || touched.card) &&
    moneyPositive(value.card) &&
    !value.terminal_reference.trim()
      ? "Terminal reference is required for a card payment."
      : null

  const cashId = `${prefix}-cash`
  const cardId = `${prefix}-card`
  const referenceId = `${prefix}-reference`
  const bankId = `${prefix}-bank`
  const onAccountId = `${prefix}-on-account`
  const sessionId = `${prefix}-session`

  // Hint reports only what the query and the draft prove. A retained id that
  // is no longer listed is kept verbatim, never cleared or claimed as open.
  const sessionsLoaded = sessions.data !== undefined
  const selectedSessionId = value.cash_session_id.trim()
  const selectedSessionKnown =
    selectedSessionId !== "" &&
    openSessions.some((session) => session.id === selectedSessionId)
  let sessionHint: string
  if (sessions.isError) {
    // Failed refetches keep cached data, so error wins over cached hints:
    // a cached list is unverified, never confirmed empty or attributable.
    sessionHint = selectedSessionId
      ? "Till list unavailable. The saved selection is kept."
      : "Till list unavailable. Cash can be saved without a till."
  } else if (!sessionsLoaded) {
    sessionHint = selectedSessionId
      ? "Loading open tills. The saved selection is kept."
      : "Loading open tills."
  } else if (!selectedSessionId) {
    sessionHint =
      openSessions.length > 1
        ? "Choose which open till this cash payment belongs to. Cash can be saved without a till."
        : openSessions.length === 1
          ? "One open till is available. Cash can be saved without a till."
          : "No open till. Cash can still be saved without one."
  } else {
    sessionHint = selectedSessionKnown
      ? openSessions.length === 1
        ? "The only open till is selected. Cash will be recorded in it."
        : "Cash will be recorded in the chosen till."
      : "Selected till is not in the open list. The saved selection is kept."
  }

  return (
    <div className="grid gap-x-3 gap-y-5 sm:grid-cols-2">
      <Field data-invalid={Boolean(cashError) || undefined}>
        <FieldLabel htmlFor={cashId}>Cash {shopCurrency()}</FieldLabel>
        <Input
          id={cashId}
          inputMode="decimal"
          value={value.cash}
          onChange={set("cash")}
          onBlur={markTouched("cash")}
          placeholder={zeroMoney()}
          autoComplete="off"
          aria-invalid={Boolean(cashError)}
          aria-describedby={`${cashId}-hint${cashError ? ` ${cashId}-error` : ""}`}
        />
        <FieldDescription id={`${cashId}-hint`}>
          Leave blank when unused.
        </FieldDescription>
        {cashError ? (
          <FieldError id={`${cashId}-error`}>{cashError}</FieldError>
        ) : null}
      </Field>
      {showCashSession ? (
        <Field>
          <FieldLabel htmlFor={sessionId}>Till</FieldLabel>
          <AppSelect
            id={sessionId}
            value={value.cash_session_id}
            onChange={(cash_session_id) => {
              // No clear affordance is offered, so an empty callback is
              // never a user clear: only the select primitive emits it
              // (e.g. the selected option unmounting). Ignore it to keep
              // the retained selection; pass real picks through.
              if (!cash_session_id) {
                return
              }
              onChange({ ...value, cash_session_id })
            }}
            placeholder="Open till"
            aria-describedby={`${sessionId}-hint`}
            options={openSessions.map((session) => ({
              value: session.id,
              label: `Open · ${shopCurrency()} ${session.opening_cash}${session.opened_at ? ` · ${formatQatarPostedOn(session.opened_at)}` : ""}`,
            }))}
          />
          <FieldDescription id={`${sessionId}-hint`}>
            {sessionHint}
          </FieldDescription>
        </Field>
      ) : null}
      <Field data-invalid={Boolean(cardError) || undefined}>
        <FieldLabel htmlFor={cardId}>Card terminal {shopCurrency()}</FieldLabel>
        <Input
          id={cardId}
          inputMode="decimal"
          value={value.card}
          onChange={set("card")}
          onBlur={markTouched("card")}
          placeholder={zeroMoney()}
          autoComplete="off"
          aria-invalid={Boolean(cardError)}
          aria-describedby={`${cardId}-hint${cardError ? ` ${cardId}-error` : ""}`}
        />
        <FieldDescription id={`${cardId}-hint`}>
          Leave blank when unused. Card payments need a terminal reference.
        </FieldDescription>
        {cardError ? (
          <FieldError id={`${cardId}-error`}>{cardError}</FieldError>
        ) : null}
      </Field>
      <Field data-invalid={Boolean(referenceError) || undefined}>
        <FieldLabel htmlFor={referenceId}>Terminal reference</FieldLabel>
        <Input
          id={referenceId}
          value={value.terminal_reference}
          onChange={set("terminal_reference")}
          onBlur={markTouched("terminal_reference")}
          autoComplete="off"
          aria-invalid={Boolean(referenceError)}
          aria-describedby={referenceError ? `${referenceId}-error` : undefined}
        />
        {referenceError ? (
          <FieldError id={`${referenceId}-error`}>{referenceError}</FieldError>
        ) : null}
      </Field>
      <Field data-invalid={Boolean(bankError) || undefined}>
        <FieldLabel htmlFor={bankId}>Bank transfer {shopCurrency()}</FieldLabel>
        <Input
          id={bankId}
          inputMode="decimal"
          value={value.bank}
          onChange={set("bank")}
          onBlur={markTouched("bank")}
          placeholder={zeroMoney()}
          autoComplete="off"
          aria-invalid={Boolean(bankError)}
          aria-describedby={`${bankId}-hint${bankError ? ` ${bankId}-error` : ""}`}
        />
        <FieldDescription id={`${bankId}-hint`}>
          Leave blank when unused.
        </FieldDescription>
        {bankError ? (
          <FieldError id={`${bankId}-error`}>{bankError}</FieldError>
        ) : null}
      </Field>
      {allowOnAccount ? (
        <Field data-invalid={Boolean(onAccountError) || undefined}>
          <FieldLabel htmlFor={onAccountId}>
            On account {shopCurrency()}
          </FieldLabel>
          <Input
            id={onAccountId}
            inputMode="decimal"
            value={value.on_account}
            onChange={set("on_account")}
            onBlur={markTouched("on_account")}
            placeholder={zeroMoney()}
            autoComplete="off"
            aria-invalid={Boolean(onAccountError)}
            aria-describedby={`${onAccountId}-hint${onAccountError ? ` ${onAccountId}-error` : ""}`}
          />
          <FieldDescription id={`${onAccountId}-hint`}>
            Leave blank when unused.
          </FieldDescription>
          {onAccountError ? (
            <FieldError id={`${onAccountId}-error`}>
              {onAccountError}
            </FieldError>
          ) : null}
        </Field>
      ) : null}
    </div>
  )
}
