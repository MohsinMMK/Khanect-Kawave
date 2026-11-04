import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { readImportFile, importFileAccept } from "@/lib/import-file"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Upload01Icon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { errorMessage } from "@/components/form-utils"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
    <FormSheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) reset()
        onOpenChange(nextOpen)
      }}
      title="Import products"
      description="Preview before importing"
      headerLayout="record"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={Upload01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="xl"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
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
        <Button type="submit" disabled={!canSubmit}>
          {pending ? "Working…" : preview ? "Import" : "Preview import"}
        </Button>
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
              <RecordPanel
                scroll="auto"
                className="max-h-64"
                role="region"
                aria-label="Import row errors"
              >
                <Table>
                  <TableHeader variant="muted">
                    <TableRow>
                      <TableHead scope="col">Row</TableHead>
                      <TableHead scope="col">Field</TableHead>
                      <TableHead scope="col">Problem</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.issues.map((issue, index) => (
                      <TableRow
                        key={`${issue.row_number}-${issue.field}-${index}`}
                      >
                        <TableCell>Row {issue.row_number}</TableCell>
                        <TableCell wrap>
                          <bdi>{issue.field}</bdi>
                        </TableCell>
                        <TableCell tone="destructive" wrap>
                          <bdi>{issue.message}</bdi>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </RecordPanel>
            ) : (
              <Alert role="status">
                <AlertDescription>
                  All rows are ready. Import adds every row together.
                </AlertDescription>
              </Alert>
            )}
            <RecordPanel
              scroll="auto"
              className="max-h-64"
              role="region"
              aria-label="Import row actions"
            >
              <Table>
                <TableHeader variant="muted">
                  <TableRow>
                    <TableHead scope="col">Row</TableHead>
                    <TableHead scope="col">Product</TableHead>
                    <TableHead scope="col">Item code</TableHead>
                    <TableHead scope="col">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.rows.map((previewRow) => {
                    const sourceRow = rows.find(
                      (row) => row.row_number === previewRow.row_number
                    )
                    return (
                      <TableRow key={previewRow.row_number}>
                        <TableCell>Row {previewRow.row_number}</TableCell>
                        <TableCell>
                          <bdi>{sourceRow?.product_name ?? "—"}</bdi>
                        </TableCell>
                        <TableCell>
                          <bdi>{sourceRow?.sku ?? "—"}</bdi>
                        </TableCell>
                        <TableCell>
                          {previewRow.product_action === "use_existing"
                            ? "Use product"
                            : "Create product"}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </RecordPanel>
            {services.length > 0 ? (
              <RecordPanel
                scroll="auto"
                className="max-h-64"
                role="region"
                aria-label="Import service rows"
              >
                <Table>
                  <TableHeader variant="muted">
                    <TableRow>
                      <TableHead scope="col">Row</TableHead>
                      <TableHead scope="col">Service</TableHead>
                      <TableHead scope="col">Price</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {services.map((service) => (
                      <TableRow key={`service-${service.row_number}`}>
                        <TableCell>Row {service.row_number}</TableCell>
                        <TableCell>
                          <bdi>{service.name}</bdi>
                        </TableCell>
                        <TableCell>
                          {(service.base_selling_price ?? "").trim() ? (
                            <bdi>
                              {(service.base_selling_price ?? "").trim()}{" "}
                              {shopCurrency()}
                            </bdi>
                          ) : (
                            "Manual"
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </RecordPanel>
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
    </FormSheet>
  )
}
