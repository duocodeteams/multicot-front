/**
 * Tipos del flujo Terrawind vía /v1/sales.
 * Checkout Nave + confirm al volver (mismo patrón que New Travel, sin simulate).
 */

import type { Sale, SaleCompanySlug, SaleDocumentType } from "@/lib/issuance/sales-types"

export type TerrawindTripType = "unico_viaje" | "multiviaje" | "larga_estadia"

export type TerrawindQuoteSnapshot = {
  departure_date: string
  return_date: string
  ages: number[]
  origin: string
  destination_id: number
  trip_type: TerrawindTripType
  days_range?: number | null
  /** Precio ARS (priceArs / final_rate). Otra moneda responde 400. */
  amount: string
  currency: "ARS"
  plan_name: string
  markup: string
  /** Destino SETW. 9999 = Múltiples Destinos. */
  setw_country_id: string
}

export type CreateTerrawindSaleRequest = {
  company: Extract<SaleCompanySlug, "terrawind">
  /** product_id SETW (plan.id de la cotización). No es el quote_id compuesto de Omint. */
  quote_id: string
  quote: TerrawindQuoteSnapshot
}

export type TerrawindGender = "m" | "f"

export const TERRAWIND_DOCUMENT_LABELS: Record<SaleDocumentType, string> = {
  dni: "DNI",
  passport: "Pasaporte",
  cuit: "CUIT",
}

export type TerrawindDocumentTypeItem = {
  id: string
  code?: string
  name: string
}

/** Nave. No existe /payment/simulate para Terrawind. */
export const TERRAWIND_PAYMENT_METHOD_ID = "nave"

/** Default SETW: Múltiples Destinos. */
export const TERRAWIND_DEFAULT_SETW_COUNTRY_ID = "9999"

export const TERRAWIND_SALE_SESSION_KEY = "terrawind_active_sale"
export const TERRAWIND_SALE_CONTEXT_KEY = "terrawind_sale_context"

/** El catálogo SETW puede devolver ids numéricos; el body usa dni | passport | cuit. */
export function normalizeTerrawindDocumentType(raw: string | null | undefined): SaleDocumentType | null {
  const key = String(raw ?? "").trim().toLowerCase()
  if (key === "dni" || key === "1" || key === "cc") return "dni"
  if (key === "passport" || key === "pasaporte" || key === "2" || key === "pas") return "passport"
  if (key === "cuit" || key === "cuil" || key === "3" || key === "ce") return "cuit"
  return null
}

export function normalizeTerrawindGender(raw: string | null | undefined): TerrawindGender | "" {
  const key = String(raw ?? "").trim().toLowerCase()
  if (key === "m" || key === "f") return key
  return ""
}
