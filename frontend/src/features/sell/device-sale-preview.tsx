import { businessQueryKey } from "@/lib/session-runtime"
import { locationLabel } from "@/lib/location-label"
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { IconTile } from "@/components/icon-tile"
import { StatusBadge } from "@/components/staff-status"
import { Button } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import {
  brandLogoUrl,
  fetchDevices,
  fetchProducts,
  fetchVariants,
  fetchVariantImages,
  fetchVariantSuppliers,
  variantImageUrl,
} from "@/lib/api"
import { formatMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"

export function DeviceSalePreview({
  identifier,
  canViewSuppliers,
  onChange,
}: {
  identifier: string
  canViewSuppliers: boolean
  /** Clears the found device so the seller can choose another. */
  onChange?: () => void
}) {
  const code = identifier.trim()
  const [settledCode, setSettledCode] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledCode(code), 300)
    return () => window.clearTimeout(timer)
  }, [code])
  const deviceQuery = useQuery({
    queryKey: businessQueryKey(["sale-device-preview", settledCode]),
    queryFn: async () => {
      const imeiMatches = await fetchDevices({ imei: settledCode })
      const matches = imeiMatches.length
        ? imeiMatches
        : await fetchDevices({ serial: settledCode })
      if (matches.length > 1)
        throw new Error(
          "More than one device has this serial number. Use its IMEI."
        )
      return matches[0] ?? null
    },
    enabled: Boolean(code && code === settledCode),
    retry: false,
    staleTime: 0,
  })
  const device = code === settledCode ? deviceQuery.data : null
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: Boolean(device),
  })
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: Boolean(device),
  })
  const variant = variants.data?.find((item) => item.id === device?.variant_id)
  const product = products.data?.find((item) => item.id === variant?.product_id)
  const variantId = device?.variant_id ?? ""
  const images = useQuery({
    queryKey: keys.variantImages(variantId),
    queryFn: () => fetchVariantImages(variantId),
    enabled: Boolean(device),
  })
  const suppliers = useQuery({
    queryKey: keys.variantSuppliers(variantId),
    queryFn: () => fetchVariantSuppliers(variantId),
    enabled: Boolean(device && canViewSuppliers),
  })
  if (!code) return null
  if (code !== settledCode || deviceQuery.isPending)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Looking up device…
      </p>
    )
  if (deviceQuery.error)
    return (
      <div role="alert" className="text-sm text-destructive">
        <p>{deviceQuery.error.message}</p>
        <Button
          type="button"
          variant="outline"
          onClick={() => void deviceQuery.refetch()}
        >
          Retry lookup
        </Button>
      </div>
    )
  if (!device)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        No device found with that IMEI or serial number.
      </p>
    )
  const image =
    images.data?.find((item) => item.is_active && item.is_primary) ??
    images.data?.find((item) => item.is_active)
  return (
    <RecordPanel
      variant="muted"
      padding="sm"
      render={<section aria-label="Device preview" />}
      spacing="compact"
      className="flex flex-col"
    >
      <div className="flex items-start gap-3">
        {image ? (
          <IconTile size="photo">
            <img
              className="size-full object-contain"
              src={variantImageUrl(variantId, image.id)}
              alt={product?.name ?? variant?.name ?? "Device"}
            />
          </IconTile>
        ) : null}
        <div className="min-w-0 flex-1">
          <SectionTitle level={3} size="sm" className="break-words">
            {[product?.name, variant?.name].filter(Boolean).join(" · ") ||
              "Device"}
          </SectionTitle>
          {product ? (
            <div className="mt-1 flex items-center gap-2">
              {product.brand_id && product.brand_has_logo ? (
                <img
                  src={brandLogoUrl(product.brand_id)}
                  alt=""
                  className="size-6 object-contain"
                />
              ) : null}
              <span>{product.brand_name ?? product.brand}</span>
            </div>
          ) : null}
          <div className="mt-2">
            <StatusBadge value={device.status} />
          </div>
        </div>
        {onChange ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Change device"
            onClick={onChange}
          >
            Change
          </Button>
        ) : null}
      </div>
      <dl className="flex flex-col gap-2">
        {[
          ...(variant
            ? [
                { name: "Item code", value: variant.sku },
                ...(variant.trim_name
                  ? [{ name: "Edition", value: variant.trim_name }]
                  : []),
                // The owner's reference cost, beside the price being typed.
                ...(variant.reference_cost
                  ? [
                      {
                        name: "Cost price",
                        value: formatMoney(variant.reference_cost),
                      },
                    ]
                  : []),
              ]
            : []),
          ...(product?.attributes ?? []),
          ...device.identifiers.map((item, index) => ({
            name: `${staffLabel(item.identifier_type)}${device.identifiers.filter((entry) => entry.identifier_type === item.identifier_type).length > 1 ? ` ${index + 1}` : ""}`,
            value: item.value,
          })),
          {
            name: "Condition",
            value: staffLabel(device.condition_at_acquisition),
          },
          ...(device.location_name
            ? [
                {
                  name: "Location",
                  value: locationLabel({
                    id: device.location_id,
                    code: device.location_code,
                    name: device.location_name,
                  }),
                },
              ]
            : []),
          ...(device.notes ? [{ name: "Notes", value: device.notes }] : []),
        ].map((fact, index) => (
          <div
            key={`${fact.name}-${index}`}
            className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-2"
          >
            <dt className="text-muted-foreground">{fact.name}</dt>
            <dd className="min-w-0 break-words" dir="auto">
              {fact.value}
            </dd>
          </div>
        ))}
        {canViewSuppliers && suppliers.data?.length ? (
          <div className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-2">
            <dt className="text-muted-foreground">Suppliers</dt>
            <dd className="min-w-0 break-words">
              {suppliers.data.map((item) => item.supplier_name).join(", ")}
            </dd>
          </div>
        ) : null}
      </dl>
      {variants.error || products.error || images.error || suppliers.error ? (
        <p role="status" className="text-muted-foreground">
          Some catalog details could not load.{" "}
          <Button
            type="button"
            variant="link"
            onClick={() => {
              void variants.refetch()
              void products.refetch()
              void images.refetch()
              if (canViewSuppliers) void suppliers.refetch()
            }}
          >
            Retry details
          </Button>
        </p>
      ) : null}
      {device.status !== "available" ? (
        <p role="alert" className="text-destructive">
          This device is {staffLabel(device.status).toLowerCase()} and cannot be
          added.
        </p>
      ) : null}
    </RecordPanel>
  )
}
