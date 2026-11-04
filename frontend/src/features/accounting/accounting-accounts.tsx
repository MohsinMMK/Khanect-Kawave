import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  NotAdded,
  RecordFieldRow,
  RecordFieldSection,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import { RecordsTable } from "@/components/records-table"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { RegisterEmpty } from "@/components/register-empty"
import { createAccount, fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Account } from "@/lib/types"
import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import { useRegisterDownload } from "@/hooks/use-register-download"
import type { ExportColumn } from "@/lib/export-table"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  DEFAULT_ACCOUNT_REPORT_GROUP,
  defaultReportGroup,
  reportGroupsForNature,
  reportGroupLabel,
} from "./account-report-groups"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

const NATURES = ["asset", "liability", "equity", "revenue", "expense"] as const

function natureLabel(nature: string) {
  return nature.charAt(0).toUpperCase() + nature.slice(1)
}

function accountMatches(account: Account, search: string) {
  const wanted = search.trim().toLocaleLowerCase()
  return (
    !wanted ||
    [account.code, account.name, account.account_purpose].some((value) =>
      value.toLocaleLowerCase().includes(wanted)
    )
  )
}

/**
 * The chart of accounts as a register: code, name, purpose and whether the
 * system keeps it. A row opens the account's sheet.
 */
const ACCOUNT_EXPORT_COLUMNS: ExportColumn<Account>[] = [
  { header: "Name", value: (row) => row.name },
  { header: "Code", value: (row) => row.code },
  { header: "Nature", value: (row) => natureLabel(row.nature) },
  { header: "Purpose", value: (row) => row.account_purpose },
  { header: "Control", value: (row) => (row.is_control ? "Yes" : "No") },
]

export function AccountsRegister({
  search,
  selectedId,
  onOpen,
  onClearSearch,
  onDownloadAction,
}: {
  /** Hands the Download row to the page's More menu. */
  onDownloadAction?: (action: WorkspaceToolbarMoreAction | null) => void
  search: string
  selectedId: string | undefined
  onOpen: (id: string) => void
  onClearSearch: () => void
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const rows = (accounts.data ?? []).filter((account) =>
    accountMatches(account, search)
  )
  const filtered = search.trim() !== ""
  const download = useRegisterDownload({
    name: "Chart of accounts",
    columns: ACCOUNT_EXPORT_COLUMNS,
    rows,
  })
  useEffect(() => {
    onDownloadAction?.(download)
    return () => onDownloadAction?.(null)
  }, [download, onDownloadAction])
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.accounting.accounts",
    resetKey: search,
  })
  const { area: pagingArea } = paging
  return (
    <div ref={pagingArea} className="flex flex-col">
      <QueryGate
        isPending={accounts.isPending}
        error={accounts.error}
        onRetry={() => void accounts.refetch()}
        isRetrying={accounts.isFetching}
        errorTitle="Could not load accounts"
      >
        {rows.length === 0 ? (
          <RegisterEmpty
            icon={BookOpen01Icon}
            title={filtered ? "No matching accounts" : "No accounts"}
            description={filtered ? "Try a different search." : undefined}
            filtered={filtered}
            onClearFilters={onClearSearch}
          />
        ) : (
          <RecordsTable
            density="register"
            columnFit
            pinFirstColumn
            rows={paging.rows}
            caption="Accounts"
            onRowClick={(row) => onOpen(row.id)}
            selectedRowId={selectedId}
            pager={<TablePager {...paging.pager} />}
            columns={[
              {
                id: "name",
                header: "Name",
                width: "identity",
                cell: (row) => row.name,
              },
              {
                id: "code",
                header: "Code",
                width: "compact",
                cell: (row) => <bdi dir="ltr">{row.code}</bdi>,
              },
              {
                id: "nature",
                header: "Nature",
                hideOnMobile: true,
                cell: (row) => natureLabel(row.nature),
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
        )}
      </QueryGate>
    </div>
  )
}

/**
 * New account as a record sheet: code, name, nature, report group and
 * purpose, with Save account in the footer band. Once saved, the new
 * account opens (`onSaved`).
 */
export function NewAccountSheet({
  open,
  onOpenChange,
  onSaved,
  onBusyChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The saved account, to open it; without it the sheet just closes. */
  onSaved?: (account: Account) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [nature, setNature] = useState("expense")
  const [reportGroup, setReportGroup] = useState<string>(
    DEFAULT_ACCOUNT_REPORT_GROUP
  )
  const [purpose, setPurpose] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    onBusyChange?.(pending)
  }, [pending, onBusyChange])
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])

  function reset() {
    setCode("")
    setName("")
    setNature("expense")
    setReportGroup(DEFAULT_ACCOUNT_REPORT_GROUP)
    setPurpose("")
    setError(null)
  }

  async function submit() {
    if (pending) return
    setError(null)
    setPending(true)
    try {
      const account = await businessAction(() =>
        createAccount({
          code: code.trim(),
          name: name.trim(),
          nature,
          report_group: reportGroup,
          account_purpose: purpose.trim(),
        })
      )
      toast.success("Account saved.")
      // The account sheet reads the list: it shows at once, then refreshes.
      queryClient.setQueryData<Account[]>(keys.accounts, (rows) =>
        rows ? [...rows, account] : rows
      )
      void queryClient.invalidateQueries({ queryKey: keys.accounts })
      reset()
      if (onSaved) onSaved(account)
      else onOpenChange(false)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <RecordAddSheet
      icon={BookOpen01Icon}
      open={open}
      onOpenChange={onOpenChange}
      title="New account"
      description="For manual journals"
      descriptionFit="yield"
      dirty={Boolean(
        code.trim() ||
        name.trim() ||
        purpose.trim() ||
        nature !== "expense" ||
        reportGroup !== DEFAULT_ACCOUNT_REPORT_GROUP
      )}
      pending={pending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          void submit()
        },
      }}
      footer={
        <RecordAddFooter>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save account"}
          </Button>
        </RecordAddFooter>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Account">
          <RecordFieldRow label="Code" htmlFor="acc-code">
            <Input
              id="acc-code"
              value={code}
              dir="ltr"
              autoComplete="off"
              disabled={pending}
              onChange={(event) => setCode(event.target.value)}
            />
          </RecordFieldRow>
          <RecordFieldRow label="Name" htmlFor="acc-name">
            <Input
              id="acc-name"
              value={name}
              dir="auto"
              autoComplete="off"
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </RecordFieldRow>
          <RecordFieldRow
            label="Nature"
            htmlFor="acc-nature"
            labelId="acc-nature-label"
          >
            <ToggleGroup
              id="acc-nature"
              variant="outline"
              className="flex-wrap"
              aria-labelledby="acc-nature-label"
              value={[nature]}
              disabled={pending}
              onValueChange={(next) => {
                if (next.length === 0) return
                setNature(next[0])
                setReportGroup(defaultReportGroup(next[0]))
              }}
            >
              {NATURES.map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {natureLabel(value)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </RecordFieldRow>
          <RecordFieldRow label="Report group" htmlFor="acc-group">
            <AppSelect
              id="acc-group"
              value={reportGroup}
              onChange={(next) => {
                if (next) setReportGroup(next)
              }}
              placeholder="Choose report group"
              options={reportGroupsForNature(nature).map(
                ({ value, label }) => ({
                  value,
                  label,
                })
              )}
              disabled={pending}
            />
          </RecordFieldRow>
          <RecordFieldRow label="Purpose" htmlFor="acc-purpose">
            <Input
              id="acc-purpose"
              value={purpose}
              dir="ltr"
              autoComplete="off"
              disabled={pending}
              aria-describedby="acc-purpose-hint"
              onChange={(event) => setPurpose(event.target.value)}
            />
            <FieldDescription id="acc-purpose-hint">
              Use a unique purpose, such as utilities. Day-to-day expenses
              already go to Operating expenses.
            </FieldDescription>
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}

/**
 * One account over the register (`account=<id>`), read-only: accounts keep
 * their code and purpose once saved. With `presentation="page"` it fills the
 * page in place of the register: details on the left, how it posts on the
 * right.
 */
export function AccountSheet({
  accountId,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
  accountId: string | undefined
  onClose: () => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  onBack?: () => void
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const current = accountId
    ? accounts.data?.find((account) => account.id === accountId)
    : undefined
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(current)
  if (current && current !== shown) setShown(current)
  // Only a closing sheet falls back; a missing record shows as missing.
  const account = accountId ? current : shown
  const page = presentation === "page"
  const title = account?.name ?? "Account"
  const description = account ? <bdi dir="ltr">{account.code}</bdi> : undefined
  const headerActions =
    account && sheetLayout.showMenu ? (
      <SheetLayoutMenu
        layout={page ? "page" : "drawer"}
        onLayoutChange={sheetLayout.setLayout}
      />
    ) : null
  const missing = (
    <QueryGate
      isPending={accounts.isPending}
      error={accounts.error}
      onRetry={() => void accounts.refetch()}
      recovery="This account could not be loaded. Check the connection and try again."
    >
      <NotAdded>This account is not in the chart of accounts.</NotAdded>
    </QueryGate>
  )

  if (page)
    return (
      <RecordPage
        label="Account"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          account ? (
            <RecordPageSection icon={CheckmarkCircle02Icon} label="Posting">
              <RecordSections>
                <AccountPosting account={account} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {account ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon icon={BookOpen01Icon} aria-hidden="true" />
                </IconTile>
              }
              title={title}
              description={description}
            />
            <RecordPageDetails>
              <RecordSections>
                <AccountDetails account={account} />
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={Boolean(accountId)}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      headerLayout="record"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={BookOpen01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={description}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      footer={null}
    >
      {account ? (
        <RecordSections>
          <AccountDetails account={account} />
          <AccountPosting account={account} />
        </RecordSections>
      ) : (
        missing
      )}
    </FormSheet>
  )
}

function AccountDetails({ account }: { account: Account }) {
  return (
    <RecordSection title="Details">
      <RecordRow label="Code">
        <bdi dir="ltr">{account.code}</bdi>
      </RecordRow>
      <RecordRow label="Name">{account.name}</RecordRow>
      <RecordRow label="Nature">{natureLabel(account.nature)}</RecordRow>
      <RecordRow label="Report group">
        {reportGroupLabel(account.report_group) || <NotAdded />}
      </RecordRow>
      <RecordRow label="Purpose">
        {account.account_purpose || <NotAdded />}
      </RecordRow>
    </RecordSection>
  )
}

function AccountPosting({ account }: { account: Account }) {
  return (
    <RecordSection title="Posting">
      <RecordRow label="Status">
        {account.is_active ? "Active" : "Inactive"}
      </RecordRow>
      <RecordRow label="Manual journals">
        {account.manual_posting_allowed ? "Allowed" : "Not allowed"}
      </RecordRow>
      <RecordRow label="Control account">
        {account.is_control
          ? "Yes, kept by the system from sales, purchases and payments"
          : "No"}
      </RecordRow>
      <RecordRow label="Created by">
        {account.is_system ? "Kawave" : "Your shop"}
      </RecordRow>
    </RecordSection>
  )
}
