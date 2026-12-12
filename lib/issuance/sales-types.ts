/**
 * Contrato compartido de /v1/sales (pasajeros, pago, detalle).
 * Cada compañía tiene su propio flujo; este módulo solo describe el API común.
 */

export type SaleEmissionStatus =
  | "product_selected"
  | "passengers_complete"
  | "emitting"
  | "issued"
  | "emission_failed"
  | "cancelled"

export type SalePaymentStatus = "not_started" | "pending" | "approved" | "rejected"

export type SaleDocumentType = "dni" | "passport" | "cuit"

export type SaleFinancingOption = {
  id: string
  dues?: number | null
}

/** Tarjeta Payway. `id` se manda como `credit_card_id`. */
export type SalePaymentCard = {
  id: string
  name: string
}

export type SalePaymentMethod = {
  id: string
  code: string
  name?: string
  requires_financing: boolean
  financing?: SaleFinancingOption[]
  /** Payway. Mercado Pago llega con lista vacía. */
  cards?: SalePaymentCard[]
  /** Tope de cuotas Payway (1..max). Mercado Pago lo trae null. */
  max_installments?: number | null
  /** GoAssistance: categoría (Tarjeta de Crédito / Débito / Pago Offline). */
  group?: string | null
  /** GoAssistance: pasarela (ej. Mercado Pago). */
  provider?: string | null
}

export type SaleEmergencyContact = {
  first_name: string
  last_name: string
  phone: string
  email: string
}

export type SalePassenger = {
  is_holder: boolean
  first_name: string
  last_name: string
  birth_date: string
  document_type: SaleDocumentType
  document_number: string
  /** Terrawind: obligatorio en todos los pasajeros (`m` | `f`). */
  gender?: "m" | "f"
  email?: string
  phone?: string
  country_id?: string
  province_id?: string
  country?: string
  province?: string
  street?: string
  street_number?: string
  city?: string
}

export type SalePassengersPayload = {
  receive_promotions: boolean
  emergency_contact: SaleEmergencyContact
  passengers: SalePassenger[]
  /** GoAssistance: id del catálogo SitFiscales (obligatorio). */
  situacion_fiscal_id?: string
}

export type SalePassengersResponse = {
  sale_id: number
  emission_status: SaleEmissionStatus | string
  emergency_contact?: SaleEmergencyContact
  passengers?: SalePassenger[]
  payment_methods: SalePaymentMethod[]
  /** GoAssistance: situaciones fiscales de la cotización. */
  fiscal_conditions?: SaleCatalogItem[]
}

/** Inter Assist: voucher individual (confirm / GET sale). */
export type SaleVoucherItem = {
  id: number
  number: string
  /** Path del proxy, ej. `/v1/sales/55/voucher/pdf?voucher_id=90001`. */
  url: string
  /** Viajero asociado (desde GET /api/ventas/{id} de Inter Assist). */
  first_name?: string | null
  last_name?: string | null
  document_number?: string | null
  passenger_id?: number | null
}

/** Etiqueta legible: "María García · DNI 30123456" o nº de voucher. */
export function formatSaleVoucherTraveler(item: SaleVoucherItem): string {
  const name = [item.first_name, item.last_name]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ")
  const doc =
    typeof item.document_number === "string" ? item.document_number.trim() : ""
  if (name && doc) return `${name} · ${doc}`
  if (name) return name
  if (doc) return doc
  return item.number || String(item.id)
}

export type Sale = {
  id: string | number
  company?: string
  quote_id?: string
  amount: number | string
  currency?: string
  markup?: number | string
  emission_status: SaleEmissionStatus | string
  payment_status: SalePaymentStatus | string
  quoted_ages?: number[]
  departure_date?: string
  return_date?: string | null
  passengers?: SalePassenger[]
  emergency_contact?: SaleEmergencyContact
  payment_methods?: SalePaymentMethod[]
  checkout_url?: string | null
  /**
   * Inter Assist: cobro en ARS una vez iniciado el pago.
   * No usar `amount` (USD cotizado) en la pantalla de cobro.
   */
  payment_amount?: number | string | null
  payment_currency?: string | null
  exchange_rate?: number | string | null
  voucher_number?: string | null
  voucher_url?: string | null
  /** Inter Assist: un ítem por pasajero cuando hay varios vouchers. */
  vouchers?: SaleVoucherItem[]
  receive_promotions?: boolean
  plan_name?: string
  company_name?: string
  plan_id?: number | null
  origin?: string | null
  destination_id?: number | null
  trip_type?: string | null
  days_range?: number | null
  /** Campos del listado admin GET /v1/sales */
  created_by_user_id?: number
  agency_id?: number | null
  seller_id?: number | null
  external_plan_id?: string
  net_amount?: number | string | null
  base_amount?: number | string | null
  created_at?: string
  /** GoAssistance: catálogo SitFiscales para el selector del form. */
  fiscal_conditions?: SaleCatalogItem[]
}

/** Ítem del listado admin (sin pasajeros ni detalle completo). */
export type SaleResponse = {
  id: number
  company: string
  emission_status: SaleEmissionStatus | string
  payment_status: SalePaymentStatus | string
  created_by_user_id: number
  agency_id: number | null
  seller_id: number | null
  origin: string | null
  destination_id: number | null
  trip_type: string | null
  days_range: number | null
  departure_date: string | null
  return_date: string | null
  quoted_ages: number[]
  external_plan_id: string
  plan_name: string
  plan_id: number | null
  currency: string
  amount: string | number
  net_amount: string | number | null
  base_amount: string | number | null
  markup: string | number
  created_at: string
}

export type SaleListResponse = {
  items: SaleResponse[]
  total: number
  limit: number
  offset: number
}

export type ListSalesParams = {
  emission_status?: SaleEmissionStatus | string
  payment_status?: SalePaymentStatus | string
  company?: string
  agency_id?: number
  /** Solo admin. Seller y agency no deben enviarlo: el back filtra por el token. */
  created_by_user_id?: number
  created_from?: string
  created_to?: string
  limit?: number
  offset?: number
}

export type CreateSalePaymentRequest = {
  payment_method_id?: string
  /** Payway: `financing[].id` (cantidad de cuotas, string). */
  financing_id?: string
  /** Payway: `cards[].id`. Mercado Pago no lo manda. */
  credit_card_id?: string
  /** Opcionales: el backend las arma con PORTAL_BASE_URL si no vienen. */
  return_url_ok?: string
  return_url_error?: string
  return_url_pending?: string
}

export type CreateSalePaymentResponse = {
  checkout_url: string
  created: boolean
  /** Inter Assist: monto a cobrar (ARS). */
  amount?: number | string | null
  /** Inter Assist: moneda del cobro (ARS). */
  currency?: string | null
  /** Inter Assist: tipo de cambio aplicado al cobro. */
  exchange_rate?: number | string | null
}

export type ConfirmSalePaymentResponse = {
  payment_received: boolean
  voucher_number?: string | null
  voucher_url?: string | null
  /** Inter Assist: todos los vouchers (1 por pasajero). */
  vouchers?: SaleVoucherItem[]
  emission_status?: SaleEmissionStatus | string
  payment_status?: SalePaymentStatus | string
}

export type SalePaymentReturnStatus = "ok" | "error" | "pending"

export type SaleCompanySlug =
  | "omint"
  | "inter_assist"
  | "universal"
  | "cardinal"
  | "new_travel"
  | "terrawind"
  | "go_assistance"

/** Slugs conocidos en el listado admin GET /v1/sales. */
export type SaleListCompanySlug =
  | "omint"
  | "inter_assist"
  | "universal"
  | "cardinal"
  | "terrawind"
  | "new_travel"
  | "go_assistance"

/** Resultado de la pasarela simulada (legacy; Universal no la usa). */
export type SimulatePaymentResult = "pending" | "approved" | "rejected"

/** Ítem de catálogo país/provincia (Omint o Inter Assist). */
export type SaleCatalogItem = {
  id: string
  name: string
}
