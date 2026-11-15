import {
  BookOpen01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"

import {
  DatabaseMoneyCell,
  DatabasePickerCell,
  type DatabasePickerOption,
} from "@/components/database/database-cells"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { ErrorAlert } from "@/components/query-state"
import { fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { journalAmount } from "./accounting-model"

/** One draft journal line as the panel holds it; `id` is its place, "1" or "2". */
export type JournalLineDraft = Readonly<{
  id: string
  account: string
  debit: string
  credit: string
  party?: string
}>

type JournalLinePatch = Partial<Omit<JournalLineDraft, "id">>

function amountValue(value: string) {
  const amount = journalAmount(value)
  return amount === null ? null : Number(amount)
}

/**
 * A manual journal's or an opening's draft lines on the shared lines table:
 * account, debit, credit and (for openings) the customer or supplier. The
 * panel owns the lines, their count and every balancing rule; this only lays
 * them out. Field ids stay `{idPrefix}-a1`, `-d1`, `-c1`, `-p1`.
 */
export function JournalLinesTable({
  label,
  storageKey,
  idPrefix,
  lines,
  onChange,
  manualOnly = false,
  parties,
  readOnly = false,
  totals,
}: {
  label: string
  storageKey: string
  idPrefix: string
  lines: readonly JournalLineDraft[]
  onChange: (id: string, patch: JournalLinePatch) => void
  /** Only accounts that allow manual posting. */
  manualOnly?: boolean
  /** Adds the customer or supplier column. */
  parties?: readonly DatabasePickerOption[]
  readOnly?: boolean
  totals?: ReactNode
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const allowed = (accounts.data ?? []).filter(
    (account) => !manualOnly || account.manual_posting_allowed
  )
  const accountOptions = allowed.map((account) => ({
    value: account.id,
    label: `${account.code} ${account.name}`,
  }))
  const unavailable = accounts.isPending || accounts.isError
  const missing = lines.filter(
    (line) =>
      line.account !== "" &&
      !accountOptions.some((option) => option.value === line.account)
  )
  const place = new Map(lines.map((line, index) => [line.id, index + 1]))

  const columns: DatabaseColumn<JournalLineDraft>[] = [
    {
      id: "account",
      label: "Account",
      icon: BookOpen01Icon,
      width: 280,
      title: true,
      value: (line) =>
        accountOptions.find((option) => option.value === line.account)?.label ??
        null,
      cell: (line) => (
        <DatabasePickerCell
          id={`${idPrefix}-a${place.get(line.id)}`}
          title
          label={`Account ${place.get(line.id)}`}
          value={line.account}
          options={accountOptions}
          placeholder="Account"
          empty="No matching account"
          disabled={unavailable || accountOptions.length === 0}
          onChange={(next) => {
            // There is no clear choice, and a directory refresh must never
            // erase the staff's chosen account.
            if (!unavailable && next !== "")
              onChange(line.id, { account: next })
          }}
        />
      ),
    },
    {
      id: "debit",
      label: "Debit",
      icon: MoneyReceive01Icon,
      width: 150,
      numeric: true,
      money: true,
      // Debit and Credit keep their names and always show: hiding one
      // would remove the only place to enter that side of the line.
      locked: true,
      value: (line) => amountValue(line.debit),
      cell: (line) => (
        <DatabaseMoneyCell
          id={`${idPrefix}-d${place.get(line.id)}`}
          label={`Debit ${place.get(line.id)}`}
          value={line.debit}
          onChange={(debit) => onChange(line.id, { debit })}
        />
      ),
    },
    {
      id: "credit",
      label: "Credit",
      icon: MoneySend01Icon,
      width: 150,
      numeric: true,
      money: true,
      // Debit and Credit keep their names and always show: hiding one
      // would remove the only place to enter that side of the line.
      locked: true,
      value: (line) => amountValue(line.credit),
      cell: (line) => (
        <DatabaseMoneyCell
          id={`${idPrefix}-c${place.get(line.id)}`}
          label={`Credit ${place.get(line.id)}`}
          value={line.credit}
          onChange={(credit) => onChange(line.id, { credit })}
        />
      ),
    },
    ...(parties
      ? [
          {
            id: "party",
            label: "Customer or supplier",
            icon: UserIcon,
            width: 240,
            value: (line: JournalLineDraft) =>
              parties.find((option) => option.value === line.party)?.label ??
              null,
            cell: (line: JournalLineDraft) => (
              <DatabasePickerCell
                id={`${idPrefix}-p${place.get(line.id)}`}
                label={`Customer or supplier ${place.get(line.id)}`}
                value={line.party ?? ""}
                options={parties}
                placeholder="Party"
                empty="No matching customer or supplier"
                onChange={(party) => onChange(line.id, { party })}
              />
            ),
          } satisfies DatabaseColumn<JournalLineDraft>,
        ]
      : []),
  ]

  const status = accounts.isPending
    ? "Loading accounts."
    : accounts.isSuccess && accountOptions.length === 0
      ? (accounts.data ?? []).length === 0
        ? "No accounts were returned. Ask the owner or accountant to review the chart of accounts."
        : "No accounts can be used for manual entries. Ask the owner or accountant to review the chart of accounts."
      : accounts.isSuccess && missing.length > 0
        ? "A chosen account is not in the current choices. Your choice is retained. Review the account setup or choose another account."
        : null

  return (
    <>
      {accounts.isError ? (
        <ErrorAlert
          error={accounts.error}
          title="Account choices unavailable"
          recovery="Cannot load accounts. Retry to refresh the account choices. Chosen accounts are retained."
          onRetry={() => void accounts.refetch()}
          isRetrying={accounts.isFetching}
        />
      ) : null}
      <DatabaseLinesTable
        label={label}
        storageKey={storageKey}
        columns={columns}
        rows={lines}
        rowId={(line) => line.id}
        rowLabel={(_line, index) => `line ${index + 1}`}
        readOnly={readOnly}
        totals={totals}
        footer={status ? <span aria-live="polite">{status}</span> : undefined}
      />
    </>
  )
}
