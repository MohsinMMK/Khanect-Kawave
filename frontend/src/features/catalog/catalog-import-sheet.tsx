import { SectionTitle } from "@/components/workspace-heading"
import { readImportFile, importFileAccept } from "@/lib/import-file"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useRef, useState } from "react"
import {
  AlertCircleIcon,
  ArrowRight02Icon,
  BarCode01Icon,
  HashtagIcon,
  Package01Icon,
  Tag01Icon,
  TextFontIcon,
  Upload01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { errorMessage } from "@/components/form-utils"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { commitCatalogImport, previewCatalogImport } from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { shopCurrency } from "@/lib/shop-location"
import type {
  CatalogImportPreview,
  CatalogImportRow,
  ServiceImportRow,
} from "@/lib/types"

import {
  catalogImportTemplate,
  parseCatalogImportCsv,
  parseServicesCsv,
  servicesImportTemplate,
} from "./catalog-import"

const newImportKey = () => newIdempotencyKey("catalog-import")

const servicePriceOf = (service: ServiceImportRow) =>
  (service.base_selling_price ?? "").trim()

type ImportIssue = CatalogImportPreview["issues"][number] & { key: string }
type ImportAction = {
  row_number: number
  product: string
  sku: string
  action: string
}

const rowColumn = <R extends { row_number: number }>(): DatabaseColumn<R> => ({
  id: "row",
  label: "Row",
  icon: HashtagIcon,
  width: 96,
  title: true,
  sortable: true,
  value: (row) => row.row_number,
  cell: (row) => <DatabaseReadCell>Row {row.row_number}</DatabaseReadCell>,
})

const issueColumns: DatabaseColumn<ImportIssue>[] = [
  rowColumn<ImportIssue>(),
  {
    id: "field",
    label: "Field",
    icon: TextFontIcon,
    width: 160,
    sortable: true,
    value: (issue) => issue.field,
    cell: (issue, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi>{issue.field}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "problem",
    label: "Problem",
    icon: AlertCircleIcon,
    width: 320,
    value: (issue) => issue.message,
    cell: (issue, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi className="text-destructive">{issue.message}</bdi>
      </DatabaseReadCell>
    ),
  },
]

const actionColumns: DatabaseColumn<ImportAction>[] = [
  rowColumn<ImportAction>(),
  {
    id: "product",
    label: "Product",
    icon: Package01Icon,
    width: 220,
    sortable: true,
    value: (row) => row.product,
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi>{row.product}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "sku",
    label: "Item code",
    icon: BarCode01Icon,
    width: 160,
    sortable: true,
    value: (row) => row.sku,
    cell: (row) => (
      <DatabaseReadCell>
        <bdi>{row.sku}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "action",
    label: "Action",
    icon: ArrowRight02Icon,
    width: 160,
    sortable: true,
    value: (row) => row.action,
    cell: (row) => <DatabaseReadCell>{row.action}</DatabaseReadCell>,
  },
]

const serviceColumns: DatabaseColumn<ServiceImportRow>[] = [
  rowColumn<ServiceImportRow>(),
  {
    id: "service",
    label: "Service",
    icon: Wrench01Icon,
    width: 220,
    sortable: true,
    value: (service) => service.name,
    cell: (service, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi>{service.name}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "price",
    label: "Price",
    icon: Tag01Icon,
    width: 160,
    value: (service) => servicePriceOf(service) || "Manual",
    cell: (service) => (
      <DatabaseReadCell>
        {servicePriceOf(service) ? (
          <bdi>
            {servicePriceOf(service)} {shopCurrency()}
          </bdi>
        ) : (
          "Manual"
        )}
      </DatabaseReadCell>
    ),
  },
]

const rowsNoun = (count: number) => `${count} ${count === 1 ? "row" : "rows"}`

export function CatalogImportSheet({
  open,
  onOpenChange,
  onCommitted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCommitted: () => Promise<void>
}) {
  const [reading, setReading] = useState(false)
  const fileRevision = useRef(0)
  const [fileName, setFileName] = useState("")
  const [rows, setRows] = useState<CatalogImportRow[]>([])
  const [serviceFileName, setServiceFileName] = useState("")
  const [services, setServices] = useState<ServiceImportRow[]>([])
  const [preview, setPreview] = useState<CatalogImportPreview | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState(newImportKey)
  const [error, setError] = useState<string | null>(null)

  const previewMutation = useMutation({
    mutationFn: () => previewCatalogImport(rows, services),
    onSuccess: (result) => {
      setPreview(result)
      setError(null)
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const commitMutation = useMutation({
    mutationFn: () =>
      commitCatalogImport({
        idempotency_key: idempotencyKey,
        preview_token: preview?.preview_token ?? "",
        rows,
        services,
      }),
    onSuccess: async (result) => {
      toast.success(
        `Imported ${result.variants_created} item${result.variants_created === 1 ? "" : "s"}, ${result.trims_created} edition${result.trims_created === 1 ? "" : "s"} and ${result.services_created} service${result.services_created === 1 ? "" : "s"}.`
      )
      await onCommitted()
      reset()
      onOpenChange(false)
    },
    onError: (cause) => setError(errorMessage(cause)),
  })

  function reset() {
    fileRevision.current += 1
    setReading(false)
    setFileName("")
    setRows([])
    setServiceFileName("")
    setServices([])
    setPreview(null)
    setIdempotencyKey(newImportKey())
    setError(null)
  }

  async function selectFile(file: File | undefined) {
    if (!file) return
    const revision = ++fileRevision.current
    setReading(true)
    setRows([])
    setError(null)
    setPreview(null)
    try {
      const parsed = parseCatalogImportCsv(await readImportFile(file))
      if (revision !== fileRevision.current) return
      setFileName(file.name)
      setRows(parsed)
      setIdempotencyKey(newImportKey())
    } catch (cause) {
      if (revision !== fileRevision.current) return
      setFileName(file.name)
      setRows([])
      setError(cause instanceof Error ? cause.message : "Could not read file")
    } finally {
      if (revision === fileRevision.current) setReading(false)
    }
  }

  async function selectServiceFile(file: File | undefined) {
    if (!file) return
    const revision = ++fileRevision.current
    setReading(true)
    setServices([])
    setError(null)
    setPreview(null)
    try {
      const parsed = parseServicesCsv(await readImportFile(file))
      if (revision !== fileRevision.current) return
      setServiceFileName(file.name)
      setServices(parsed)
      setIdempotencyKey(newImportKey())
    } catch (cause) {
      if (revision !== fileRevision.current) return
      setServiceFileName(file.name)
      setServices([])
      setError(cause instanceof Error ? cause.message : "Could not read file")
    } finally {
      if (revision === fileRevision.current) setReading(false)
    }
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(
      new Blob([catalogImportTemplate], { type: "text/csv;charset=utf-8" })
    )
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = "khanect-catalog-import.csv"
    anchor.click()
    URL.revokeObjectURL(url)
  }

  function downloadServicesTemplate() {
    const url = URL.createObjectURL(
      new Blob([servicesImportTemplate], { type: "text/csv;charset=utf-8" })
    )
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = "khanect-services-import.csv"
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const pending =
    reading || previewMutation.isPending || commitMutation.isPending
  const canCommit = Boolean(preview && preview.error_count === 0)
  const canSubmit =
    !pending &&
    (rows.length > 0 || services.length > 0) &&
    (preview === null || canCommit)

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) reset()
        onOpenChange(nextOpen)
      }}
      title="Import products"
      description="Preview before importing"
      icon={Upload01Icon}
      wide
      dirty={rows.length > 0 || services.length > 0}
      pending={pending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (!canSubmit) return
          if (preview) commitMutation.mutate()
          else previewMutation.mutate()
        },
      }}
      footer={
        <RecordAddFooter>
          <Button type="submit" disabled={!canSubmit}>
            {pending ? "Working…" : preview ? "Import" : "Preview import"}
          </Button>
        </RecordAddFooter>
      }
    >
      <div className="flex flex-col gap-6">
        <p className="text-sm text-muted-foreground">
          Preview products, items, editions, prices and services before
          importing. Importing does not add stock.
        </p>
        <div className="flex flex-col items-start gap-3">
          <Button type="button" variant="outline" onClick={downloadTemplate}>
            Download CSV template
          </Button>
          <Collapsible className="w-full min-w-0">
            <CollapsibleTrigger
              render={<Button type="button" variant="ghost" />}
            >
              CSV format requirements
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p className="mt-1 max-w-prose pt-2 text-sm text-muted-foreground">
                Categories must match a category you already have. Write
                attributes as Name=Value pairs separated by semicolons, for
                example Color=Black;Storage=256GB. The base_unit_symbol column
                is optional, must match an active unit and only applies to
                accessories. Set stock_precision_class to whole (counted in
                whole units) or measured (can be split, like metres). To sell in
                packs, fill pack_name, pack_symbol, stock_numerator and
                stock_denominator together. One pack holds stock_numerator
                divided by stock_denominator units, both whole numbers above
                zero: a box of 12 is 12 and 1, half a metre is 1 and 2. The
                optional edition column ({"trim"}) groups items under an edition
                such as Pro and is added if it does not exist yet. The optional
                base_selling_price must be more than zero. A separate services
                file adds services with their prices. Older templates without
                these columns keep their original units. Barcodes stay as text,
                so leading zeroes are kept.
              </p>
            </CollapsibleContent>
          </Collapsible>
        </div>

        <Field>
          <FieldLabel htmlFor="catalog-import-file">
            Catalog CSV or Excel
          </FieldLabel>
          <Input
            id="catalog-import-file"
            type="file"
            accept={importFileAccept}
            disabled={pending}
            onChange={(event) => void selectFile(event.target.files?.[0])}
          />
          <FieldDescription>
            {fileName
              ? `${fileName} · ${rows.length} data row${rows.length === 1 ? "" : "s"}`
              : "Maximum 500 data rows, 5 MB. Excel files must have one worksheet."}
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="catalog-import-services-file">
            Services CSV (optional)
          </FieldLabel>
          <Input
            id="catalog-import-services-file"
            type="file"
            accept={importFileAccept}
            disabled={pending}
            onChange={(event) =>
              void selectServiceFile(event.target.files?.[0])
            }
          />
          <FieldDescription>
            {serviceFileName
              ? `${serviceFileName} · ${services.length} service${services.length === 1 ? "" : "s"}`
              : "Repairs, warranties and setup services with base prices."}{" "}
            <Button
              type="button"
              variant="link"
              size="text-link"
              disabled={pending}
              onClick={downloadServicesTemplate}
            >
              Download services template
            </Button>
          </FieldDescription>
        </Field>

        {preview ? (
          <section
            aria-labelledby="catalog-import-preview"
            className="flex flex-col gap-3"
          >
            <div>
              <SectionTitle level={3} size="sm" id="catalog-import-preview">
                Preview result
              </SectionTitle>
              <p className="text-sm text-muted-foreground">
                {preview.product_create_count} products,{" "}
                {preview.variant_create_count} items and{" "}
                {preview.service_create_count} services planned ·{" "}
                {preview.error_count} errors
              </p>
            </div>
            {preview.issues.length > 0 ? (
              <DatabaseInlineTable
                label="Import row errors"
                storageKey="kawave.catalog-import.issues.views.v1"
                columns={issueColumns}
                rows={preview.issues.map((issue, index) => ({
                  ...issue,
                  key: `${issue.row_number}-${issue.field}-${index}`,
                }))}
                rowId={(issue) => issue.key}
                rowLabel={(issue) => `Row ${issue.row_number} ${issue.field}`}
                empty="No errors"
                footer={`${preview.issues.length} ${preview.issues.length === 1 ? "error" : "errors"}`}
              />
            ) : (
              <Alert role="status">
                <AlertDescription>
                  All rows are ready. Import adds every row together.
                </AlertDescription>
              </Alert>
            )}
            <DatabaseInlineTable
              label="Import row actions"
              storageKey="kawave.catalog-import.rows.views.v1"
              columns={actionColumns}
              rows={preview.rows.map((previewRow): ImportAction => {
                const sourceRow = rows.find(
                  (row) => row.row_number === previewRow.row_number
                )
                return {
                  row_number: previewRow.row_number,
                  product: sourceRow?.product_name ?? "",
                  sku: sourceRow?.sku ?? "",
                  action:
                    previewRow.product_action === "use_existing"
                      ? "Use product"
                      : "Create product",
                }
              })}
              rowId={(row) => String(row.row_number)}
              rowLabel={(row) => `Row ${row.row_number}`}
              empty="No item rows"
              footer={rowsNoun(preview.rows.length)}
            />
            {services.length > 0 ? (
              <DatabaseInlineTable
                label="Import service rows"
                storageKey="kawave.catalog-import.services.views.v1"
                columns={serviceColumns}
                rows={services}
                rowId={(service) => `service-${service.row_number}`}
                rowLabel={(service) => `Row ${service.row_number}`}
                empty="No service rows"
                footer={rowsNoun(services.length)}
              />
            ) : null}
          </section>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </RecordAddSheet>
  )
}
