import type { ReactNode } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export interface ContextMenuPoint {
  x: number
  y: number
}

interface AnchoredContextMenuProps {
  point: ContextMenuPoint | null
  label: string
  className?: string
  onClose: () => void
  children: ReactNode
}

export function AnchoredContextMenu({ point, label, className, onClose, children }: AnchoredContextMenuProps) {
  return (
    <DropdownMenu
      open={point !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          className="pointer-events-none fixed size-0 opacity-0"
          style={{ left: point?.x ?? 0, top: point?.y ?? 0 }}
        />
      </DropdownMenuTrigger>
      {point && (
        <DropdownMenuContent
          aria-label={label}
          side="right"
          align="start"
          sideOffset={0}
          alignOffset={0}
          collisionPadding={8}
          avoidCollisions
          onCloseAutoFocus={(event) => event.preventDefault()}
          className={cn('max-h-[min(70vh,32rem)] overflow-y-auto', className)}
        >
          {children}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
}
