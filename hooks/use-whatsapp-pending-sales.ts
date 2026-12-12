"use client"

import { useCallback, useEffect, useState } from "react"
import { useAuth } from "@/lib/auth-context"
import { listSales } from "@/lib/services"
import type { SaleResponse } from "@/lib/issuance/sales-types"
import {
  isCardinalWhatsAppEmissionEnabled,
  isUniversalWhatsAppEmissionEnabled,
} from "@/lib/issuance/whatsapp-emission"

const POLL_MS = 60_000

function isAdminRole(role: string | null | undefined): boolean {
  const normalized = String(role ?? "").toLowerCase()
  return normalized === "admin" || normalized === "1"
}

/**
 * Ventas Universal/Cardinal en modo WhatsApp pendientes de gestión:
 * pasajeros cargados y sin cobro (no se genera pago ni emisión automática).
 */
export function useWhatsAppPendingSales() {
  const { user, isAuthenticated } = useAuth()
  const isAdmin = isAdminRole(user?.role)
  const universalEnabled = isUniversalWhatsAppEmissionEnabled()
  const cardinalEnabled = isCardinalWhatsAppEmissionEnabled()
  const enabled = isAuthenticated && isAdmin && (universalEnabled || cardinalEnabled)

  const [items, setItems] = useState<SaleResponse[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!enabled) {
      setItems([])
      setError(null)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const companies: Array<"universal" | "cardinal"> = []
      if (universalEnabled) companies.push("universal")
      if (cardinalEnabled) companies.push("cardinal")

      const pages = await Promise.all(
        companies.map((company) =>
          listSales({
            company,
            emission_status: "passengers_complete",
            payment_status: "not_started",
            limit: 50,
            offset: 0,
          })
        )
      )

      const merged = pages
        .flatMap((page) => page.items ?? [])
        .sort((a, b) => {
          const ta = new Date(a.created_at).getTime()
          const tb = new Date(b.created_at).getTime()
          return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
        })

      setItems(merged)
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las solicitudes")
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [enabled, universalEnabled, cardinalEnabled])

  useEffect(() => {
    void refresh()
    if (!enabled) return
    const id = window.setInterval(() => {
      void refresh()
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [enabled, refresh])

  return {
    enabled,
    isAdmin,
    items,
    count: items.length,
    loading,
    error,
    refresh,
  }
}
