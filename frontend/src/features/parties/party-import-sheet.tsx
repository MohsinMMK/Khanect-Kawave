import { useBusinessAction } from "@/lib/use-business-action"
import { useRef, useState } from "react"
import { toast } from "@/lib/toast"
import { UserGroupIcon, UserIcon } from "@hugeicons/core-free-icons"
import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { Upload01Icon } from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { errorMessage } from "@/components/form-utils"
import {
  downloadImportTemplate,
  importFileAccept,
  readImportFile,
} from "@/lib/import-file"
import {
  commitPartyImport,
  parsePartyImport,
  partyImportTemplate,
  previewPartyImport,
  type PartyImportPreview,
  type PartyImportRow,
} from "./party-import"

/** Rows shown in the preview; every row is still validated and imported. */
const PREVIEW_ROWS = 25

function roleLabel(row: PartyImportRow) {
  return row.is_customer && row.is_supplier
    ? "Both"
    : row.is_customer
      ? "Customer"
      : "Supplier"
}

const previewColumns: DatabaseColumn<PartyImportRow>[] = [
  {
    id: "name",
    label: "Name",
    icon: UserIcon,
    width: 260,
    title: true,
    sortable: true,
    value: (row) => row.display_name,
    // Names always wrap, so a long name reads in full.
    cell: (row) => (
      <DatabaseReadCell wrapped>
        <bdi>{row.display_name}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "role",
    label: "Role",
    icon: UserGroupIcon,
    width: 140,
    sortable: true,
    value: roleLabel,
    cell: (row) => <DatabaseReadCell>{roleLabel(row)}</DatabaseReadCell>,
  },
]

export function PartyImportSheet({
  open,
  onOpenChange,
  onCommitted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCommitted: () => Promise<void>
}) {
  const businessAction = useBusinessAction()

  const [rows, setRows] = useState<PartyImportRow[]>([])
  const [preview, setPreview] = useState<PartyImportPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const key = useRef(crypto.randomUUID())
  const selection = useRef(0)
  function reset() {
    selection.current += 1
    setRows([])
    setPreview(null)
    setError(null)
    key.current = crypto.randomUUID()
  }
  async function selectFile(file: File | undefined) {
    reset()
    if (!file) return
    const current = selection.current
    setPending(true)
    try {
      const parsed = parsePartyImport(await readImportFile(file))
      if (current === selection.current) setRows(parsed)
    } catch (cause) {
      if (current === selection.current) setError(errorMessage(cause))
    } finally {
      if (current === selection.current) setPending(false)
    }
  }
  async function submit() {
    setPending(true)
    setError(null)
    try {
      if (!preview) {
        setPreview(await previewPartyImport(rows))
        return
      }
      const result = await businessAction(() =>
        commitPartyImport(rows, preview.preview_token, key.current)
      )
      toast.success(
        `Imported ${result.parties_created} ${result.parties_created === 1 ? "customer or supplier" : "customers and suppliers"}`
      )
      await onCommitted()
      reset()
      onOpenChange(false)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }
  return (
    <RecordAddSheet
      open={open}
      onOpenChange={(value) => {
        if (!value) reset()
        onOpenChange(value)
      }}
      title="Import customers & suppliers"
      description="Preview your file before saving."
      dirty={rows.length > 0}
      pending={pending}
      icon={Upload01Icon}
      wide
      footer={
        <RecordAddFooter>
          <Button
            disabled={
              pending || !rows.length || Boolean(preview?.issues.length)
            }
            onClick={() => void submit()}
          >
            {pending
              ? "Working…"
              : preview
                ? "Import customers and suppliers"
                : "Preview import"}
          </Button>
        </RecordAddFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <Button
          className="self-start"
          variant="outline"
          onClick={() =>
            downloadImportTemplate("khanect-parties.csv", partyImportTemplate)
          }
        >
          Download CSV template
        </Button>
        <Field>
          <FieldLabel htmlFor="party-import-file">CSV or Excel file</FieldLabel>
          <Input
            id="party-import-file"
            type="file"
            accept={importFileAccept}
            disabled={pending}
            onChange={(event) => void selectFile(event.target.files?.[0])}
          />
          <FieldDescription>
            Up to 500 rows, 5 MB. Use customer, supplier, or both for role.
            Excel files need one worksheet. Existing names are never
            overwritten.
          </FieldDescription>
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {preview ? (
          <div role="status" className="text-sm">
            {preview.issues.length
              ? `${preview.issues.length} ${preview.issues.length === 1 ? "issue" : "issues"} to fix. Nothing has been imported.`
              : `${preview.row_count} ${preview.row_count === 1 ? "customer or supplier" : "customers and suppliers"} ready to import.`}
          </div>
        ) : null}
        {preview?.issues.length ? (
          <ul className="flex flex-col gap-2 text-sm text-destructive">
            {preview.issues.map((issue, index) => (
              <li key={`${issue.row_number}-${index}`}>
                Row {issue.row_number}: {issue.message}
              </li>
            ))}
          </ul>
        ) : null}
        {rows.length ? (
          <DatabaseInlineTable
            label="Import preview"
            storageKey="kawave.party-import.rows.views.v1"
            columns={previewColumns}
            rows={rows.slice(0, PREVIEW_ROWS)}
            rowId={(row) => String(row.row_number)}
            rowLabel={(row) => `Row ${row.row_number}`}
            empty="No rows"
            footer={
              rows.length > PREVIEW_ROWS
                ? `Showing ${PREVIEW_ROWS} of ${rows.length} rows. All rows are validated and imported together.`
                : undefined
            }
          />
        ) : null}
      </div>
    </RecordAddSheet>
  )
}
