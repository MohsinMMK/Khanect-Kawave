import { useEffect, useId, useRef } from "react"
import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchCashSessions } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { SettlementDraft } from "@/lib/settlement"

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
  const defaultSessionId = openSessions[0]?.id ?? ""
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    valueRef.current = value
    onChangeRef.current = onChange
  }, [value, onChange])

  useEffect(() => {
    if (!showCashSession || value.cash_session_id || !defaultSessionId) {
      return
    }
    onChangeRef.current({
      ...valueRef.current,
      cash_session_id: defaultSessionId,
    })
  }, [showCashSession, value.cash_session_id, defaultSessionId])

  const set =
    (key: keyof SettlementDraft) => (event: { target: { value: string } }) =>
      onChange({ ...value, [key]: event.target.value })

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor={`${prefix}-cash`}>Cash QAR</FieldLabel>
        <Input
          id={`${prefix}-cash`}
          inputMode="decimal"
          value={value.cash}
          onChange={set("cash")}
          placeholder="0.00"
          autoComplete="off"
        />
      </Field>
      {showCashSession ? (
        <Field>
          <FieldLabel htmlFor={`${prefix}-session`}>
            Open cash session
          </FieldLabel>
          <AppSelect
            id={`${prefix}-session`}
            value={value.cash_session_id}
            onChange={(cash_session_id) =>
              onChange({ ...value, cash_session_id })
            }
            placeholder="Open till"
            options={openSessions.map((session) => ({
              value: session.id,
              label: `Open · ${session.opening_cash}${session.opened_at ? ` · ${session.opened_at.slice(0, 10)}` : ""}`,
            }))}
          />
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${prefix}-card`}>Card terminal QAR</FieldLabel>
        <Input
          id={`${prefix}-card`}
          inputMode="decimal"
          value={value.card}
          onChange={set("card")}
          placeholder="0.00"
          autoComplete="off"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${prefix}-reference`}>
          Terminal reference
        </FieldLabel>
        <Input
          id={`${prefix}-reference`}
          value={value.terminal_reference}
          onChange={set("terminal_reference")}
          autoComplete="off"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${prefix}-bank`}>Bank transfer QAR</FieldLabel>
        <Input
          id={`${prefix}-bank`}
          inputMode="decimal"
          value={value.bank}
          onChange={set("bank")}
          placeholder="0.00"
          autoComplete="off"
        />
      </Field>
      {allowOnAccount ? (
        <Field>
          <FieldLabel htmlFor={`${prefix}-on-account`}>
            On account QAR
          </FieldLabel>
          <Input
            id={`${prefix}-on-account`}
            inputMode="decimal"
            value={value.on_account}
            onChange={set("on_account")}
            placeholder="0.00"
            autoComplete="off"
          />
        </Field>
      ) : null}
    </div>
  )
}
