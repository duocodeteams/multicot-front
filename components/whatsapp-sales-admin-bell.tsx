"use client"

import { Bell } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import type { SaleResponse } from "@/lib/issuance/sales-types"

type WhatsAppSalesAdminBellProps = {
  enabled: boolean
  count: number
  items: SaleResponse[]
  onNavigateToIssuances?: () => void
}

export function WhatsAppSalesAdminBell({
  enabled,
  count,
  items,
  onNavigateToIssuances,
}: WhatsAppSalesAdminBellProps) {
  if (!enabled) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative h-9 w-9"
          aria-label={
            count > 0
              ? `${count} solicitudes WhatsApp pendientes`
              : "Sin solicitudes WhatsApp pendientes"
          }
        >
          <Bell className="h-4 w-4" />
          {count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-600 px-1 text-[10px] font-bold text-white">
              {count > 9 ? "9+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b border-border px-3 py-2.5">
          <p className="text-sm font-semibold">Solicitudes WhatsApp</p>
          <p className="text-xs text-muted-foreground">
            Universal / Cardinal pendientes de gestión
          </p>
        </div>
        <div className="max-h-64 overflow-y-auto">
          {count === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              No hay solicitudes pendientes
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {items.slice(0, 8).map((sale) => (
                <li key={sale.id} className="px-3 py-2.5">
                  <p className="text-sm font-medium text-foreground">
                    Venta #{sale.id}
                    {sale.plan_name ? ` · ${sale.plan_name}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {sale.company || "Compañía"} · pasajeros cargados · sin cobro
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
        {onNavigateToIssuances && (
          <div className="border-t border-border p-2">
            <Button
              type="button"
              variant="secondary"
              className="h-9 w-full"
              onClick={onNavigateToIssuances}
            >
              Ir a Todas las ventas
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
