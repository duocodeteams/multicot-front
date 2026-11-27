/**
 * Tipos del flujo New Travel vía /v1/sales.
 * Checkout externo + confirm al volver (mismo patrón que Omint).
 */

import type { Sale, SaleCompanySlug, SaleDocumentType } from "@/lib/issuance/sales-types"

export type NewTravelTripType = "unico_viaje" | "multiviaje" | "larga_estadia"

export type NewTravelQuoteSnapshot = {
  departure_date: string
  return_date?: string | null
  ages: number[]
  origin: string
  destination_id: number
  trip_type: NewTravelTripType
  days_range?: number | null
  amount: string | number
  currency: string
  plan_name: string
  promocion_id?: number
  markup?: string | number
  net_amount?: string | number | null
  base_amount?: string | number | null
}

export type CreateNewTravelSaleRequest = {
  company: Extract<SaleCompanySlug, "new_travel">
  /** id del plan cotizado */
  quote_id: string
  quote: NewTravelQuoteSnapshot
}

export type NewTravelSale = Sale

export type NewTravelDocumentType = SaleDocumentType

/** Labels UI ↔ códigos New Travel (PAS / CC / CE). */
export const NEW_TRAVEL_DOCUMENT_LABELS: Record<NewTravelDocumentType, string> = {
  passport: "PAS — Pasaporte",
  dni: "CC — DNI",
  cuit: "CE — CUIT",
}

export type NewTravelDocumentTypeItem = {
  id: string
  code?: string
  name: string
}

export const NEW_TRAVEL_PAYMENT_METHOD_ID = "new_travel"

export const NEW_TRAVEL_SALE_SESSION_KEY = "new_travel_active_sale"
export const NEW_TRAVEL_SALE_CONTEXT_KEY = "new_travel_sale_context"
