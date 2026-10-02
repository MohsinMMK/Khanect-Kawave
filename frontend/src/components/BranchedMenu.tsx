import type { CSSProperties, ReactNode } from "react"

import "./BranchedMenu.css"

type BranchedMenuItem = {
  to: string
  label: string
}

type BranchedMenuProps<Item extends BranchedMenuItem> = {
  id: string
  label: string
  items: Item[]
  activeValue?: string
  open: boolean
  renderItem: (item: Item) => ReactNode
  className?: string
  rowHeight?: number
  indent?: number
  trunk?: number
  radius?: number
  lineWidth?: number
  drawDuration?: number
  foldDuration?: number
}

type BranchedMenuStyle = CSSProperties & {
  "--bm-row": string
  "--bm-indent": string
  "--bm-line-w": number
  "--bm-draw": string
  "--bm-fold": string
  "--bm-tree-height": string
}

type ReachPathStyle = CSSProperties & {
  "--bm-reach-length": number
  "--bm-reach-offset": number
}

const PADDING = 6

export default function BranchedMenu<Item extends BranchedMenuItem>({
  id,
  label,
  items,
  activeValue,
  open,
  renderItem,
  className = "",
  rowHeight = 36,
  indent = 40,
  trunk = 4,
  radius = 10,
  lineWidth = 1.5,
  drawDuration = 400,
  foldDuration = 300,
}: BranchedMenuProps<Item>) {
  const curveRadius = Math.min(radius, rowHeight / 2 - 2)
  const branchEnd = indent - 8
  const rowCenter = (index: number) =>
    PADDING + index * rowHeight + rowHeight / 2
  const branch = (index: number) =>
    `M ${trunk} ${rowCenter(index) - curveRadius} A ${curveRadius} ${curveRadius} 0 0 0 ${trunk + curveRadius} ${rowCenter(index)} H ${branchEnd}`
  const reach = (index: number) =>
    `M ${trunk} 0 V ${rowCenter(index) - curveRadius} A ${curveRadius} ${curveRadius} 0 0 0 ${trunk + curveRadius} ${rowCenter(index)} H ${branchEnd}`
  const reachLength = (index: number) =>
    rowCenter(index) -
    curveRadius +
    (Math.PI * curveRadius) / 2 +
    (branchEnd - trunk - curveRadius)
  const treeHeight = PADDING * 2 + items.length * rowHeight
  const style: BranchedMenuStyle = {
    "--bm-row": `${rowHeight}px`,
    "--bm-indent": `${indent}px`,
    "--bm-line-w": lineWidth,
    "--bm-draw": `${drawDuration}ms`,
    "--bm-fold": `${foldDuration}ms`,
    "--bm-tree-height": `${treeHeight}px`,
  }

  return (
    <div
      id={id}
      role="group"
      aria-label={label}
      aria-hidden={!open}
      inert={!open}
      data-open={open ? "" : undefined}
      className={`branched-menu ${className}`.trim()}
      style={style}
    >
      <div className="branched-menu__body">
        <div className="branched-menu__fold">
          <div className="branched-menu__tree">
            <svg
              className="branched-menu__lines"
              width={indent}
              height={treeHeight}
              aria-hidden="true"
            >
              <path
                className="branched-menu__base"
                d={`M ${trunk} 0 V ${rowCenter(items.length - 1) - curveRadius}`}
              />
              {items.map((item, index) => (
                <path
                  key={item.to}
                  className="branched-menu__base"
                  d={branch(index)}
                />
              ))}
              {items.map((item, index) => {
                const length = reachLength(index)
                const reachStyle: ReachPathStyle = {
                  "--bm-reach-length": length,
                  "--bm-reach-offset": item.to === activeValue ? 0 : length,
                }
                return (
                  <path
                    key={item.to}
                    className="branched-menu__reach"
                    d={reach(index)}
                    style={reachStyle}
                  />
                )
              })}
            </svg>
            {items.map((item) => (
              <div key={item.to} className="branched-menu__row">
                {renderItem(item)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
