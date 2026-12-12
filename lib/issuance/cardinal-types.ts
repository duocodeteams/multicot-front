/**
 * Tipos mínimos para alta de venta Cardinal vía /v1/sales
 * (modo WhatsApp: sin pago ni emisión).
 */

import type { Sale, SaleCompanySlug } from "@/lib/issuance/sales-types"

export type CardinalTripType = "unico_viaje" | "multiviaje" | "larga_estadia"

export type CardinalQuoteSnapshot = {
  departure_date: string
  return_date?: string | null
  ages: number[]
  origin: string
  destination_id: number
  trip_type: CardinalTripType
  days_range?: number | null
  amount: string | number
  currency: string
  plan_name: string
  markup: string | number
}

export type CreateCardinalSaleRequest = {
  company: Extract<SaleCompanySlug, "cardinal">
  quote_id: string
  quote: CardinalQuoteSnapshot
}

export type CardinalSale = Sale

export const CARDINAL_SALE_SESSION_KEY = "cardinal_active_sale"
export const CARDINAL_SALE_CONTEXT_KEY = "cardinal_sale_context"
