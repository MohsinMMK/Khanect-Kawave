import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { Field, FieldLabel } from "@/components/ui/field"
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
}: {
  id: string
  value: string
  onChange: (value: string) => void
  label?: string
  manualOnly?: boolean
  filter?: (account: Account) => boolean
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <AppSelect
        id={id}
        value={value}
        onChange={onChange}
        placeholder="Account"
        options={(accounts.data ?? [])
          .filter((account) => !manualOnly || account.manual_posting_allowed)
          .filter((account) => (filter ? filter(account) : true))
          .map((account) => ({
            value: account.id,
            label: `${account.code} ${account.name}`,
          }))}
      />
    </Field>
  )
}
