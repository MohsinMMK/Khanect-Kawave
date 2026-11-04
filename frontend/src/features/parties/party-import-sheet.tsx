import { useBusinessAction } from "@/lib/use-business-action"
import { useRef, useState } from "react"
import { toast } from "@/lib/toast"
import { FormSheet } from "@/components/form-sheet"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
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
    <FormSheet
      showMobileClose={false}
      open={open}
      onOpenChange={(value) => {
        if (!value) reset()
        onOpenChange(value)
      }}
      title="Import customers & suppliers"
      description="Preview your file before saving."
      dirty={rows.length > 0}
      pending={pending}
      size="xl"
      footer={
        <div className="flex w-full gap-3">
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => {
              reset()
              onOpenChange(false)
            }}
          >
            Close
          </Button>
          <Button
            className="flex-1"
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
        </div>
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
          <Table grid>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Role</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, 25).map((row) => (
                <TableRow key={row.row_number}>
                  <TableCell className="whitespace-normal">
                    {row.display_name}
                  </TableCell>
                  <TableCell>
                    {row.is_customer && row.is_supplier
                      ? "Both"
                      : row.is_customer
                        ? "Customer"
                        : "Supplier"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        {rows.length > 25 ? (
          <p className="text-sm text-muted-foreground">
            Showing 25 of {rows.length} rows. All rows are validated and
            imported together.
          </p>
        ) : null}
      </div>
    </FormSheet>
  )
}
