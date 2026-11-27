/**
 * Tipos del flujo de emisión Universal.
 * El cobro es la pasarela simulada. Hay un solo voucher por venta.
 */

import type { Sale, SaleCompanySlug } from "@/lib/issuance/sales-types"

export type UniversalTripType = "unico_viaje" | "multiviaje" | "larga_estadia"

export type UniversalQuoteSnapshot = {
  departure_date: string
  return_date?: string | null
  ages: number[]
  origin: string
  destination_id: number
  trip_type: UniversalTripType
  days_range?: number | null
  plan_name: string
  product_id?: string | null
  amount_usd: string
  amount_local?: string | null
  markup: string
}

export type CreateUniversalSaleRequest = {
  company: Extract<SaleCompanySlug, "universal">
  /** `id` del plan cotizado (IdLeadOut). No es `plan_id`. */
  quote_id: string
  quote: UniversalQuoteSnapshot
}

export type UniversalSale = Sale

export type UniversalVoucherLang = "es" | "en" | "pt"

export const UNIVERSAL_SALE_SESSION_KEY = "universal_active_sale"
export const UNIVERSAL_SALE_CONTEXT_KEY = "universal_sale_context"
