import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import {
  CARDINAL_SALE_CONTEXT_KEY,
  CARDINAL_SALE_SESSION_KEY,
  type CardinalQuoteSnapshot,
} from "@/lib/issuance/cardinal-types"
import {
  mapDaysRange,
  mapDestinationToId,
  mapTripTypeToApi,
} from "@/lib/services/quotes.mapper"

export type CardinalSaleContext = {
  company: "cardinal"
  saleId: string
  quoteId: string
  plan: SelectedPlan
  quotationData: QuotationData
}

export function isCardinalCompany(companyName: string): boolean {
  const key = companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
  return key.includes("cardinal")
}

export function saveCardinalSaleContext(ctx: CardinalSaleContext) {
  if (typeof window === "undefined") return
  sessionStorage.setItem(CARDINAL_SALE_CONTEXT_KEY, JSON.stringify(ctx))
  sessionStorage.setItem(CARDINAL_SALE_SESSION_KEY, ctx.saleId)
}

export function getCardinalSaleContext(): CardinalSaleContext | null {
  if (typeof window === "undefined") return null
  const raw = sessionStorage.getItem(CARDINAL_SALE_CONTEXT_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as CardinalSaleContext
  } catch {
    return null
  }
}

export function clearCardinalSaleContext() {
  if (typeof window === "undefined") return
  sessionStorage.removeItem(CARDINAL_SALE_CONTEXT_KEY)
  sessionStorage.removeItem(CARDINAL_SALE_SESSION_KEY)
}

export function resolveCardinalQuoteId(plan: SelectedPlan): string {
  return String(plan.planId ?? plan.id ?? "").trim()
}

/** Snapshot `quote` para POST /v1/sales en modo WhatsApp Cardinal. */
export function buildCardinalQuoteSnapshot(
  plan: SelectedPlan,
  quotationData: QuotationData
): CardinalQuoteSnapshot {
  const trip_type = mapTripTypeToApi(quotationData.tipoViaje) as CardinalQuoteSnapshot["trip_type"]
  const days_range = trip_type === "multiviaje" ? mapDaysRange(quotationData.tipoViaje) : null
  const currency = (plan.priceUsd !== undefined ? "USD" : "ARS").toUpperCase()
  const amount = plan.finalRateUsd ?? plan.priceUsd ?? plan.finalRateLocal ?? plan.priceArs ?? plan.price

  const ages = quotationData.edades
    .map((age) => parseInt(String(age), 10))
    .filter((n) => Number.isFinite(n))
  if (ages.length === 0) {
    throw new Error("Faltan las edades de los pasajeros para abrir la venta Cardinal.")
  }

  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw new Error("La cotización de Cardinal no trajo un importe válido.")
  }

  if (trip_type !== "multiviaje" && !quotationData.hasta) {
    throw new Error("Falta la fecha de regreso.")
  }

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
