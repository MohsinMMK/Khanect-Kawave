import { createContext, useContext } from "react"

export const StepSheetCloseContext = createContext<(() => void) | undefined>(
  undefined
)
export const useStepSheetClose = () => useContext(StepSheetCloseContext)
