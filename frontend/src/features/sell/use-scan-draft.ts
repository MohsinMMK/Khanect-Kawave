import { useRef, useState } from "react"

/** What is typed or scanned to find an item: the device form's code and price,
 * the item form's barcode and the search field's scan. */
export function useScanDraft() {
  const [lookup, setLookup] = useState("")
  const [identifierScannerOpen, setIdentifierScannerOpen] = useState(false)
  const [barcodeScan, setBarcodeScan] = useState("")
  const [barcodeCameraOpen, setBarcodeCameraOpen] = useState(false)
  const [barcodeScanError, setBarcodeScanError] = useState<string | null>(null)
  const [pageScanError, setPageScanError] = useState<string | null>(null)
  const [pageCameraOpen, setPageCameraOpen] = useState(false)
  const [barcodeScanPending, setBarcodeScanPending] = useState(false)
  const barcodeScanInFlight = useRef(false)
  const [price, setPrice] = useState("")
  const [deviceAddPending, setDeviceAddPending] = useState(false)
  const deviceAddInFlight = useRef(false)

  return {
    lookup,
    setLookup,
    identifierScannerOpen,
    setIdentifierScannerOpen,
    barcodeScan,
    setBarcodeScan,
    barcodeCameraOpen,
    setBarcodeCameraOpen,
    barcodeScanError,
    setBarcodeScanError,
    pageScanError,
    setPageScanError,
    pageCameraOpen,
    setPageCameraOpen,
    barcodeScanPending,
    setBarcodeScanPending,
    barcodeScanInFlight,
    price,
    setPrice,
    deviceAddPending,
    setDeviceAddPending,
    deviceAddInFlight,
  }
}

export type ScanDraft = ReturnType<typeof useScanDraft>
