import { useBusinessAction } from "@/lib/use-business-action"
import { SearchField } from "@/components/search-field"
import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { SectionTitle } from "@/components/workspace-heading"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { createAccount, fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"

export function AccountsPanel({
  onBusyChange,
}: { onBusyChange?: (busy: boolean) => void } = {}) {
  const businessAction = useBusinessAction()

  const queryClient = useQueryClient()
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState(false)
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [nature, setNature] = useState("expense")
  const [reportGroup, setReportGroup] = useState("operating_expense")
  const [purpose, setPurpose] = useState("")
  const [pending, setPending] = useState(false)
  useEffect(() => {
    onBusyChange?.(pending)
  }, [pending, onBusyChange])
  const [error, setError] = useState<string | null>(null)
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const accountRows = (accounts.data ?? []).filter((account) =>
    [account.code, account.name, account.account_purpose].some((value) =>
      value.toLocaleLowerCase().includes(normalizedSearch)
    )
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <SearchField
          className="flex-1"
          id="account-search"
          type="search"
          aria-label="Search accounts"
          placeholder="Search accounts"
          value={search}
          onValueChange={setSearch}
        />
        {!creating ? (
          <Button
            className="shrink-0"
            type="button"
            onClick={() => setCreating(true)}
          >
            New account
          </Button>
        ) : null}
      </div>

      {creating ? (
        <section className="grid gap-3 sm:grid-cols-2">
          <header className="flex flex-col gap-1 sm:col-span-full">
            <SectionTitle>New account</SectionTitle>
            <p className="text-sm text-muted-foreground">
              New accounts can be used in manual journals. System control
              accounts are managed automatically.
            </p>
          </header>
          <Field>
            <FieldLabel htmlFor="acc-code">Code</FieldLabel>
            <Input
              id="acc-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="acc-name">Name</FieldLabel>
            <Input
              id="acc-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel id="acc-nature-label">Nature</FieldLabel>
            <ToggleGroup
              variant="outline"
              aria-labelledby="acc-nature-label"
              value={[nature]}
              onValueChange={(next) => {
                if (next.length > 0) {
                  setNature(next[0])
                }
              }}
            >
              <ToggleGroupItem value="asset">asset</ToggleGroupItem>
              <ToggleGroupItem value="liability">liability</ToggleGroupItem>
              <ToggleGroupItem value="equity">equity</ToggleGroupItem>
              <ToggleGroupItem value="revenue">revenue</ToggleGroupItem>
              <ToggleGroupItem value="expense">expense</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Field>
            <FieldLabel htmlFor="acc-group">Report group</FieldLabel>
            <Input
              id="acc-group"
              value={reportGroup}
              onChange={(event) => setReportGroup(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="acc-purpose">Purpose</FieldLabel>
            <Input
              id="acc-purpose"
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
            />
            <FieldDescription>
              Use a unique purpose, such as utilities. The purpose opex is
              already assigned to operating expenses.
            </FieldDescription>
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="button"
            disabled={pending}
            onClick={async () => {
              setError(null)
              setPending(true)
              try {
                await businessAction(() =>
                  createAccount({
                    code: code.trim(),
                    name: name.trim(),
                    nature,
                    report_group: reportGroup.trim(),
                    account_purpose: purpose.trim(),
                  })
                )
                toast.success("Account created")
                setCode("")
                setName("")
                setPurpose("")
                setCreating(false)
                void queryClient.invalidateQueries({
                  queryKey: keys.accounts,
                })
              } catch (err) {
                setError(err instanceof Error ? err.message : "Failed")
              } finally {
                setPending(false)
              }
            }}
          >
            Create account
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError(null)
              setCreating(false)
            }}
          >
            Cancel
          </Button>
        </section>
      ) : null}
      <div>
        {" "}
        <QueryGate isPending={accounts.isPending} error={accounts.error}>
          <RecordsTable
            density="register"
            dividers={false}
            columnFit
            pinFirstColumn
            rows={accountRows}
            footer={
              accountRows.length > 0
                ? `Total: ${accountRows.length.toLocaleString("en")} ${accountRows.length === 1 ? "account" : "accounts"}`
                : undefined
            }
            emptyTitle={
              normalizedSearch ? "No matching accounts" : "No accounts"
            }
            emptyDescription={
              normalizedSearch
                ? "Try a different search."
                : "No accounts are available."
            }
            columns={[
              {
                id: "code",
                header: "Code",
                width: "compact",
                cell: (row) => row.code,
              },
              {
                id: "name",
                header: "Name",
                width: "identity",
                cell: (row) => row.name,
              },
              {
                id: "purpose",
                header: "Purpose",
                hideOnMobile: true,
                cell: (row) => row.account_purpose,
              },
              {
                id: "control",
                header: "Control",
                hideOnMobile: true,
                cell: (row) => (row.is_control ? "Yes" : "No"),
              },
            ]}
          />
        </QueryGate>
      </div>
    </div>
  )
}
