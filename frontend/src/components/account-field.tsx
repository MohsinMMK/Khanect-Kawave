import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Account } from "@/lib/types"

export function AccountField({
  id,
  value,
  onChange,
  label = "Account",
  manualOnly = false,
  filter,
  error,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  label?: string
  manualOnly?: boolean
  filter?: (account: Account) => boolean
  /** Shown on the field after a submit, such as "Choose an expense account." */
  error?: string | null
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const manualAccounts = (accounts.data ?? []).filter(
    (account) => !manualOnly || account.manual_posting_allowed
  )
  const selectableAccounts = manualAccounts.filter((account) =>
    filter ? filter(account) : true
  )
  const selectedAccountMissing =
    value !== "" && !selectableAccounts.some((account) => account.id === value)
  const unavailable = accounts.isPending || accounts.isError
  const descriptionId = `${id}-account-status`
  const errorId = `${id}-error`
  return (
    <Field
      data-disabled={unavailable || selectableAccounts.length === 0}
      data-invalid={error ? true : undefined}
    >
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <AppSelect
        id={id}
        value={value}
        onChange={(nextValue) => {
          // There is no clear option: Base UI can emit empty on option unmount.
          // A directory refresh must never erase the staff's chosen account.
          if (!unavailable && nextValue !== "") onChange(nextValue)
        }}
        placeholder="Account"
        disabled={unavailable || selectableAccounts.length === 0}
        aria-describedby={error ? `${errorId} ${descriptionId}` : descriptionId}
        aria-invalid={error ? true : undefined}
        options={selectableAccounts.map((account) => ({
          value: account.id,
          label: `${account.code} ${account.name}`,
        }))}
      />
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {/* Stays mounted for the live region; takes no room while silent. */}
      <FieldDescription
        id={descriptionId}
        aria-live="polite"
        className="empty:sr-only"
      >
        {accounts.isPending ? "Loading accounts." : null}
        {accounts.isError ? "Account choices could not be refreshed." : null}
        {accounts.isSuccess && selectableAccounts.length === 0
          ? (accounts.data ?? []).length === 0
            ? "No accounts were returned. Ask the owner or accountant to review the chart of accounts."
            : manualOnly && manualAccounts.length === 0
              ? "No accounts can be used for manual entries. Ask the owner or accountant to review the chart of accounts."
              : "No accounts match this field's requirements. Ask the owner or accountant to review the account setup."
          : null}
        {value && (unavailable || selectedAccountMissing) ? (
          <>
            {" "}
            Selected account ID: <bdi dir="ltr">{value}</bdi>. Your choice is
            retained.
            {accounts.isSuccess && selectedAccountMissing
              ? " It is not in the current choices. Review the account setup or choose another account."
              : accounts.isPending
                ? " Wait for accounts to load to verify the available choices."
                : " Retry loading accounts to verify the available choices."}
          </>
        ) : null}
      </FieldDescription>
      {accounts.isError ? (
        <ErrorAlert
          error={accounts.error}
          title="Account choices unavailable"
          recovery="Cannot load accounts. Retry to refresh this field's choices."
          onRetry={() => void accounts.refetch()}
          isRetrying={accounts.isFetching}
        />
      ) : null}
    </Field>
  )
}
