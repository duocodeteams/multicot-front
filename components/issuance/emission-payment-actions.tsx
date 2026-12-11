"use client"

import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type EmissionPaymentActionsProps = {
  children: ReactNode
  onBackToPassengers?: () => void
  backDisabled?: boolean
  className?: string
}

/**
 * Acciones de pago: en mobile stack full-width (CTA primario arriba);
 * en desktop fila wrap. “Volver a pasajeros” queda secundario abajo / al costado.
 */
export function EmissionPaymentActions({
  children,
  onBackToPassengers,
  backDisabled,
  className,
}: EmissionPaymentActionsProps) {
  return (
    <div className={cn("flex flex-col gap-2 pt-2", className)}>
      <div
        className={cn(
          "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center",
          "[&_button]:h-11 [&_button]:w-full",
          "sm:[&_button]:h-10 sm:[&_button]:w-auto"
        )}
      >
        {children}
      </div>
      {onBackToPassengers && (
        <Button
          type="button"
          variant="ghost"
          onClick={onBackToPassengers}
          disabled={backDisabled}
          className="h-11 w-full text-muted-foreground sm:h-10 sm:w-auto sm:self-start"
        >
          Volver a pasajeros
        </Button>
      )}
    </div>
  )
}
