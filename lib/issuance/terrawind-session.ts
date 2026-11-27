import type { QuotationData } from "@/components/quotation-form"
import { parseCalendarDate } from "@/lib/date-utils"
import type { SelectedPlan } from "@/lib/issuance/types"
import type { SalePaymentReturnStatus } from "@/lib/issuance/sales-types"
import {
  TERRAWIND_DEFAULT_SETW_COUNTRY_ID,
  TERRAWIND_SALE_CONTEXT_KEY,
  TERRAWIND_SALE_SESSION_KEY,
  type TerrawindQuoteSnapshot,
} from "@/lib/issuance/terrawind-types"
import {
  mapDaysRange,
  mapDestinationToId,
  mapTripTypeToApi,
} from "@/lib/services/quotes.mapper"

export type TerrawindSaleContext = {
  company: "terrawind"
  saleId: string
  quoteId: string
  plan: SelectedPlan
  quotationData: QuotationData
}

export function isTerrawindCompany(companyName: string): boolean {
  const key = companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
  return key.includes("terrawind")
}

export function saveTerrawindSaleContext(ctx: TerrawindSaleContext) {
  if (typeof window === "undefined") return
  sessionStorage.setItem(TERRAWIND_SALE_CONTEXT_KEY, JSON.stringify(ctx))
  sessionStorage.setItem(TERRAWIND_SALE_SESSION_KEY, ctx.saleId)
}

export function getTerrawindSaleContext(): TerrawindSaleContext | null {
  if (typeof window === "undefined") return null
  const raw = sessionStorage.getItem(TERRAWIND_SALE_CONTEXT_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as TerrawindSaleContext
  } catch {
    return null
  }
}

export function clearTerrawindSaleContext() {
  if (typeof window === "undefined") return
  sessionStorage.removeItem(TERRAWIND_SALE_CONTEXT_KEY)
  sessionStorage.removeItem(TERRAWIND_SALE_SESSION_KEY)
}

export function clearTerrawindReturnParamsFromUrl() {
  if (typeof window === "undefined") return
  const url = new URL(window.location.href)
  if (!url.searchParams.has("sale_id") && !url.searchParams.has("payment")) return
  url.searchParams.delete("sale_id")
  url.searchParams.delete("payment")
  window.history.replaceState({}, "", url.pathname + url.search + url.hash)
}

export function readTerrawindReturnParams(): {
  saleId: string | null
  payment: SalePaymentReturnStatus | null
} {
  if (typeof window === "undefined") return { saleId: null, payment: null }
  const params = new URLSearchParams(window.location.search)
  const saleId = params.get("sale_id")
  const paymentRaw = params.get("payment")
  const payment =
    paymentRaw === "ok" || paymentRaw === "error" || paymentRaw === "pending"
      ? paymentRaw
      : null
  return { saleId, payment }
}

/** Edad cumplida en una fecha de calendario (misma regla que el back). */
export function ageOnDate(birthDate: string, onDate: string): number | null {
  const birth = parseCalendarDate(birthDate)
  const on = parseCalendarDate(onDate)
  if (!birth || !on) return null
  let years = on.year - birth.year
  if (on.month < birth.month || (on.month === birth.month && on.day < birth.day)) {
    years -= 1
  }
  return years
}

/** Fecha de nacimiento que cumple `age` años el día de salida. */
export function suggestedBirthDate(age: number, departureDate: string): string {
  const dep = parseCalendarDate(departureDate)
  const year = (dep?.year ?? new Date().getFullYear()) - age
  const month = dep ? String(dep.month).padStart(2, "0") : "01"
  const day = dep ? String(dep.day).padStart(2, "0") : "01"
  return `${year}-${month}-${day}`
}

/**
 * Snapshot `quote` de POST /v1/sales.
 * Moneda fija ARS (priceArs / final_rate). No usa priceUsd.
 * setw_country_id default 9999 (Múltiples Destinos).
 */
export function buildTerrawindQuoteSnapshot(
  plan: SelectedPlan,
  quotationData: QuotationData
): TerrawindQuoteSnapshot {
  const returnDate = (quotationData.hasta || "").trim()
  if (!returnDate) {
    throw new Error("Terrawind requiere fecha de regreso")
  }

  const priceArs = plan.priceArs
  if (priceArs === undefined || !Number.isFinite(priceArs) || priceArs <= 0) {
    throw new Error("Terrawind cobra en ARS. Esta cotización no tiene precio en pesos.")
  }

  const trip_type = mapTripTypeToApi(quotationData.tipoViaje) as TerrawindQuoteSnapshot["trip_type"]
  const days_range = trip_type === "multiviaje" ? mapDaysRange(quotationData.tipoViaje) : null

  const ages = quotationData.edades
    .map((a) => parseInt(String(a), 10))
    .filter((n) => Number.isFinite(n))
  if (ages.length === 0) {
    throw new Error("La cotización no tiene edades")
  }

  return {
    departure_date: quotationData.desde,
    return_date: returnDate,
    ages,
    origin: (quotationData.origen || "AR").trim().toUpperCase() || "AR",
    destination_id: mapDestinationToId(quotationData.destino),
    trip_type,
    days_range: days_range ?? null,
    amount: priceArs.toFixed(2),
    currency: "ARS",
    plan_name: plan.name,
    markup: "0",
    setw_country_id: TERRAWIND_DEFAULT_SETW_COUNTRY_ID,
  }
}

/** quote_id Terrawind = product_id SETW (plan.id). No el compuesto de Omint. */
export function resolveTerrawindQuoteId(plan: SelectedPlan): string {
  const raw = String(plan.id ?? "").trim()
  if (raw && !raw.includes("|")) return raw
  const planId = plan.planId
  if (
    planId !== undefined &&
    planId !== null &&
    String(planId).trim() &&
    !String(planId).includes("|")
  ) {
    return String(planId).trim()
  }
  return raw
}

/**
 * Fingerprint para retomar la misma venta abierta.
 * Incluye las piezas del reference del back (plan, fechas, edades, destino, monto ARS).
 */
export function terrawindStorageKey(planId: string, quote: TerrawindQuoteSnapshot): string {
  const ages = quote.ages.map(String).join(",")
  const days = quote.days_range != null ? String(quote.days_range) : ""
  return [
    "tw",
    planId,
    quote.departure_date,
    quote.return_date,
    ages,
    quote.trip_type,
    days,
    String(quote.destination_id),
    quote.setw_country_id,
    quote.currency,
    String(quote.amount),
  ].join("|")
}
