import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import type { SalePaymentReturnStatus } from "@/lib/issuance/sales-types"
import {
  NEW_TRAVEL_SALE_CONTEXT_KEY,
  NEW_TRAVEL_SALE_SESSION_KEY,
  type NewTravelQuoteSnapshot,
} from "@/lib/issuance/new-travel-types"
import {
  mapDaysRange,
  mapDestinationToId,
  mapTripTypeToApi,
} from "@/lib/services/quotes.mapper"

export type NewTravelSaleContext = {
  company: "new_travel"
  saleId: string
  quoteId: string
  plan: SelectedPlan
  quotationData: QuotationData
}

export function isNewTravelCompany(companyName: string): boolean {
  const key = companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
  return key.includes("newtravel")
}

export function saveNewTravelSaleContext(ctx: NewTravelSaleContext) {
  if (typeof window === "undefined") return
  sessionStorage.setItem(NEW_TRAVEL_SALE_CONTEXT_KEY, JSON.stringify(ctx))
  sessionStorage.setItem(NEW_TRAVEL_SALE_SESSION_KEY, ctx.saleId)
}

export function getNewTravelSaleContext(): NewTravelSaleContext | null {
  if (typeof window === "undefined") return null
  const raw = sessionStorage.getItem(NEW_TRAVEL_SALE_CONTEXT_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as NewTravelSaleContext
  } catch {
    return null
  }
}

export function clearNewTravelSaleContext() {
  if (typeof window === "undefined") return
  sessionStorage.removeItem(NEW_TRAVEL_SALE_CONTEXT_KEY)
  sessionStorage.removeItem(NEW_TRAVEL_SALE_SESSION_KEY)
}

export function readNewTravelReturnParams(): {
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

export function clearNewTravelReturnParamsFromUrl() {
  if (typeof window === "undefined") return
  const url = new URL(window.location.href)
  if (!url.searchParams.has("sale_id") && !url.searchParams.has("payment")) return
  url.searchParams.delete("sale_id")
  url.searchParams.delete("payment")
  window.history.replaceState({}, "", url.pathname + url.search + url.hash)
}

/** Snapshot `quote` exigido por POST /v1/sales de New Travel. */
export function buildNewTravelQuoteSnapshot(
  plan: SelectedPlan,
  quotationData: QuotationData
): NewTravelQuoteSnapshot {
  const trip_type = mapTripTypeToApi(quotationData.tipoViaje) as NewTravelQuoteSnapshot["trip_type"]
  const days_range = trip_type === "multiviaje" ? mapDaysRange(quotationData.tipoViaje) : null

  const currency = (plan.priceUsd !== undefined ? "USD" : "ARS").toUpperCase()
  const amount = plan.priceUsd ?? plan.priceArs ?? plan.price

  const ages = quotationData.edades
    .map((a) => parseInt(String(a), 10))
    .filter((n) => Number.isFinite(n))

  return {
    departure_date: quotationData.desde,
    return_date: trip_type === "multiviaje" ? null : quotationData.hasta || null,
    ages,
    origin: (quotationData.origen || "AR").trim().toUpperCase() || "AR",
    destination_id: mapDestinationToId(quotationData.destino),
    trip_type,
    days_range: days_range ?? null,
    amount: Number(amount).toFixed(2),
    currency,
    plan_name: plan.name,
    promocion_id: 0,
    markup: "0",
  }
}

/** quote_id New Travel = id del plan cotizado. */
export function resolveNewTravelQuoteId(plan: SelectedPlan): string {
  const fromPlanId = (plan as SelectedPlan & { planId?: string | number }).planId
  if (fromPlanId !== undefined && fromPlanId !== null && String(fromPlanId).trim()) {
    return String(fromPlanId)
  }
  return String(plan.id)
}

/**
 * Fingerprint de viaje para retomar la misma venta abierta
 * (plan + fechas + edades + destino).
 */
export function newTravelStorageKey(planId: string, quote: NewTravelQuoteSnapshot): string {
  const ages = quote.ages.map(String).join(",")
  const ret = quote.return_date ? String(quote.return_date) : ""
  const days = quote.days_range != null ? String(quote.days_range) : ""
  return [
    "nt",
    planId,
    quote.departure_date,
    ret,
    ages,
    quote.trip_type,
    days,
    String(quote.destination_id),
    String(quote.promocion_id ?? 0),
  ].join("|")
}
