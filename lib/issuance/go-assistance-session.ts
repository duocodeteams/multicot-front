import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import type { SalePaymentReturnStatus } from "@/lib/issuance/sales-types"
import {
  GO_ASSISTANCE_SALE_CONTEXT_KEY,
  GO_ASSISTANCE_SALE_SESSION_KEY,
  type GoAssistanceQuoteSnapshot,
} from "@/lib/issuance/go-assistance-types"
import {
  mapDaysRange,
  mapDestinationToId,
  mapTripTypeToApi,
} from "@/lib/services/quotes.mapper"

export type GoAssistanceSaleContext = {
  company: "go_assistance"
  saleId: string
  quoteId: string
  plan: SelectedPlan
  quotationData: QuotationData
}

export function isGoAssistanceCompany(companyName: string): boolean {
  const key = companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
  return (
    key.includes("goassistance") ||
    key === "go" ||
    key === "goassist" ||
    key.includes("go_assistance")
  )
}

export function saveGoAssistanceSaleContext(ctx: GoAssistanceSaleContext) {
  if (typeof window === "undefined") return
  sessionStorage.setItem(GO_ASSISTANCE_SALE_CONTEXT_KEY, JSON.stringify(ctx))
  sessionStorage.setItem(GO_ASSISTANCE_SALE_SESSION_KEY, ctx.saleId)
}

export function getGoAssistanceSaleContext(): GoAssistanceSaleContext | null {
  if (typeof window === "undefined") return null
  const raw = sessionStorage.getItem(GO_ASSISTANCE_SALE_CONTEXT_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as GoAssistanceSaleContext
  } catch {
    return null
  }
}

export function clearGoAssistanceSaleContext() {
  if (typeof window === "undefined") return
  sessionStorage.removeItem(GO_ASSISTANCE_SALE_CONTEXT_KEY)
  sessionStorage.removeItem(GO_ASSISTANCE_SALE_SESSION_KEY)
}

export function readGoAssistanceReturnParams(): {
  saleId: string | null
  payment: SalePaymentReturnStatus | null
  encryptedUrl: string | null
} {
  if (typeof window === "undefined") {
    return { saleId: null, payment: null, encryptedUrl: null }
  }
  const params = new URLSearchParams(window.location.search)
  const saleId = params.get("sale_id")
  const paymentRaw = params.get("payment")
  const payment =
    paymentRaw === "ok" || paymentRaw === "error" || paymentRaw === "pending"
      ? paymentRaw
      : null
  // GO puede devolver la referencia cifrada como `url=...`
  const encryptedUrl = params.get("url") || params.get("encrypted_url")
  return { saleId, payment, encryptedUrl }
}

export function clearGoAssistanceReturnParamsFromUrl() {
  if (typeof window === "undefined") return
  const url = new URL(window.location.href)
  let changed = false
  for (const key of ["sale_id", "payment", "url", "encrypted_url"] as const) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key)
      changed = true
    }
  }
  if (!changed) return
  window.history.replaceState({}, "", url.pathname + url.search + url.hash)
}

/**
 * Lee la referencia cifrada de GO desde la URL actual (thank-you o dashboard).
 * No la borra: el caller decide cuándo limpiar.
 */
export function readGoEncryptedUrlFromLocation(): string | null {
  if (typeof window === "undefined") return null
  const params = new URLSearchParams(window.location.search)
  const raw = params.get("url") || params.get("encrypted_url")
  if (!raw || !raw.trim()) return null
  return raw.trim()
}

/** Snapshot `quote` exigido por POST /v1/sales de GoAssistance. */
export function buildGoAssistanceQuoteSnapshot(
  plan: SelectedPlan,
  quotationData: QuotationData
): GoAssistanceQuoteSnapshot {
  const trip_type = mapTripTypeToApi(
    quotationData.tipoViaje
  ) as GoAssistanceQuoteSnapshot["trip_type"]
  const days_range = trip_type === "multiviaje" ? mapDaysRange(quotationData.tipoViaje) : null

  // Preferir el precio mostrado en panel (ARS si hubo final_rate).
  const hasArs = plan.priceArs !== undefined && Number.isFinite(Number(plan.priceArs))
  const hasUsd = plan.priceUsd !== undefined && Number.isFinite(Number(plan.priceUsd))
  const currency = (hasArs ? "ARS" : hasUsd ? "USD" : "ARS").toUpperCase()
  const amount = hasArs
    ? plan.priceArs!
    : hasUsd
      ? plan.priceUsd!
      : plan.price

  const ages = quotationData.edades
    .map((a) => parseInt(String(a), 10))
    .filter((n) => Number.isFinite(n))
    .slice(0, 5)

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
    markup: "0",
  }
}

/** quote_id GO = id compuesto `{Token}|{ProductoId}` del plan cotizado. */
export function resolveGoAssistanceQuoteId(plan: SelectedPlan): string {
  return String(plan.id)
}

/**
 * Fingerprint de viaje para retomar la misma venta abierta
 * (plan + fechas + edades + destino).
 */
export function goAssistanceStorageKey(
  planId: string,
  quote: GoAssistanceQuoteSnapshot
): string {
  const ages = quote.ages.map(String).join(",")
  const ret = quote.return_date ? String(quote.return_date) : ""
  const days = quote.days_range != null ? String(quote.days_range) : ""
  return [
    "go",
    planId,
    quote.departure_date,
    ret,
    ages,
    quote.trip_type,
    days,
    String(quote.destination_id),
  ].join("|")
}
