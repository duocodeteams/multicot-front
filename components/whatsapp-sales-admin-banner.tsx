"use client"

import { MessageCircle, ArrowRight, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import type { SaleResponse } from "@/lib/issuance/sales-types"

type WhatsAppSalesAdminBannerProps = {
  enabled: boolean
  count: number
  items: SaleResponse[]
  loading?: boolean
  onRefresh?: () => void
  onNavigateToIssuances?: () => void
}

export function WhatsAppSalesAdminBanner({
  enabled,
  count,
  items,
  loading,
  onRefresh,
  onNavigateToIssuances,
}: WhatsAppSalesAdminBannerProps) {
  if (!enabled || count === 0) return null

  const preview = items.slice(0, 3)
  const companies = Array.from(
    new Set(
      items.map((sale) => {
        const raw = String(sale.company || "").toLowerCase()
        if (raw.includes("cardinal")) return "Cardinal"
        if (raw.includes("universal")) return "Universal"
        return sale.company || "Compañía"
      })
    )
  )

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-amber-500/30 bg-amber-50 text-amber-950 shadow-sm">
      <div className="h-[3px] w-full bg-gradient-to-r from-amber-500 to-orange-500" />
      <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700">
            <MessageCircle className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold">
                {count === 1
                  ? "1 solicitud de emisión por WhatsApp"
                  : `${count} solicitudes de emisión por WhatsApp`}
              </p>
              <Badge
                variant="outline"
                className="border-amber-500/40 bg-white/70 text-[10px] uppercase text-amber-800"
              >
                Solo admin
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-amber-900/80">
              Hay ventas pendientes de {companies.join(" y ")} sin cobro ni emisión automática.
              Revisalas en Todas las ventas.
            </p>
            {preview.length > 0 && (
              <p className="mt-1 truncate text-[11px] text-amber-900/70">
                Últimas:{" "}
                {preview
                  .map(
                    (sale) =>
                      `#${sale.id}${sale.plan_name ? ` · ${sale.plan_name}` : ""}`
                  )
                  .join(" · ")}
                {count > preview.length ? ` · +${count - preview.length} más` : ""}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-stretch sm:self-center">
          {onRefresh && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 text-amber-900 hover:bg-amber-100 hover:text-amber-950"
              onClick={onRefresh}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="sr-only">Actualizar</span>
            </Button>
          )}
          {onNavigateToIssuances && (
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1.5 bg-amber-600 text-white hover:bg-amber-700"
              onClick={onNavigateToIssuances}
            >
              Ver ventas
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
