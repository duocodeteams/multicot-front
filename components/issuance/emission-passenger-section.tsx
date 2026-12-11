"use client"

import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

type EmissionPassengerSectionProps = {
  title: string
  subtitle?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
  /** Errores en este pasajero: resalta el header. */
  hasErrors?: boolean
}

/**
 * Card de pasajero colapsable. En mobile conviene dejar solo el titular abierto.
 */
export function EmissionPassengerSection({
  title,
  subtitle,
  open,
  onOpenChange,
  children,
  hasErrors,
}: EmissionPassengerSectionProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <Card
        className={cn(
          hasErrors && "border-destructive/50",
          !open && "bg-muted/20"
        )}
      >
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer select-none pb-3 hover:bg-muted/30 transition-colors">
            <div className="flex items-center gap-2">
              <CardTitle className="text-base flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate">{title}</span>
                {subtitle && (
                  <span className="text-xs font-normal text-muted-foreground shrink-0">
                    {subtitle}
                  </span>
                )}
              </CardTitle>
              <ChevronDown
                className={cn(
                  "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                  open && "rotate-180"
                )}
              />
            </div>
            {hasErrors && !open && (
              <p className="text-xs text-destructive mt-1">Hay campos por completar</p>
            )}
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0">
            {children}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  )
}

/** Índice del primer pasajero con error `p.{i}.*`, o null. */
export function firstPassengerErrorIndex(
  fieldErrors: Record<string, string>
): number | null {
  let best: number | null = null
  for (const key of Object.keys(fieldErrors)) {
    const match = /^p\.(\d+)\./.exec(key)
    if (!match) continue
    const index = Number(match[1])
    if (!Number.isFinite(index)) continue
    if (best === null || index < best) best = index
  }
  return best
}

export function passengerHasErrors(
  fieldErrors: Record<string, string>,
  index: number
): boolean {
  const prefix = `p.${index}.`
  return Object.keys(fieldErrors).some((key) => key.startsWith(prefix))
}
