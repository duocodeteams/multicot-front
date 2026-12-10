/**
 * Tipos del flujo GoAssistance vía /v1/sales.
 * Checkout externo (link GO) + confirm con encrypted_url al volver.
 */

import type { Sale, SaleCatalogItem, SaleCompanySlug } from "@/lib/issuance/sales-types"

export type GoAssistanceTripType = "unico_viaje" | "multiviaje" | "larga_estadia"

export type GoAssistanceQuoteSnapshot = {
  departure_date: string
  return_date?: string | null
  ages: number[]
  origin: string
  destination_id: number
  trip_type: GoAssistanceTripType
  days_range?: number | null
  amount: string | number
  currency: string
  plan_name: string
  markup?: string | number
  net_amount?: string | number | null
  base_amount?: string | number | null
}

export type CreateGoAssistanceSaleRequest = {
  company: Extract<SaleCompanySlug, "go_assistance">
  /** Exactamente el id del plan cotizado: `{Token}|{ProductoId}` */
  quote_id: string
  quote: GoAssistanceQuoteSnapshot
}

export type GoAssistanceSale = Sale

export type GoAssistanceFiscalCondition = SaleCatalogItem

/** Situaciones que en test suelen exigir CUIT. */
export const GO_ASSISTANCE_CUIT_FISCAL_IDS = new Set(["2", "4"])

export const GO_ASSISTANCE_SALE_SESSION_KEY = "go_assistance_active_sale"
export const GO_ASSISTANCE_SALE_CONTEXT_KEY = "go_assistance_sale_context"
