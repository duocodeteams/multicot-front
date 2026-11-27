import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import {
  UNIVERSAL_SALE_CONTEXT_KEY,
  UNIVERSAL_SALE_SESSION_KEY,
  type UniversalQuoteSnapshot,
  type UniversalTripType,
} from "@/lib/issuance/universal-types"
import {
  mapDaysRange,
  mapDestinationToId,
  mapTripTypeToApi,
} from "@/lib/services/quotes.mapper"

export type UniversalSaleContext = {
  company: "universal"
  saleId: string
  quoteId: string
  plan: SelectedPlan
  quotationData: QuotationData
}

export function isUniversalCompany(companyName: string): boolean {
  const key = companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
  return key.includes("universal")
}

export function saveUniversalSaleContext(ctx: UniversalSaleContext) {
  if (typeof window === "undefined") return
  sessionStorage.setItem(UNIVERSAL_SALE_CONTEXT_KEY, JSON.stringify(ctx))
  sessionStorage.setItem(UNIVERSAL_SALE_SESSION_KEY, ctx.saleId)
}

export function getUniversalSaleContext(): UniversalSaleContext | null {
  if (typeof window === "undefined") return null
  const raw = sessionStorage.getItem(UNIVERSAL_SALE_CONTEXT_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as UniversalSaleContext
  } catch {
    return null
  }
}

export function clearUniversalSaleContext() {
  if (typeof window === "undefined") return
  sessionStorage.removeItem(UNIVERSAL_SALE_CONTEXT_KEY)
  sessionStorage.removeItem(UNIVERSAL_SALE_SESSION_KEY)
}

/** quote_id Universal = `id` del plan (lead). No usar `plan_id`. */
export function resolveUniversalQuoteId(plan: SelectedPlan): string {
  return String(plan.id ?? "").trim()
}

export function resolveUniversalProductId(plan: SelectedPlan): string {
  return String(plan.planId ?? "").trim()
}

function money(value: number | undefined): string | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null
  return value.toFixed(2)
}

function mapUniversalTripType(tipoViaje: string): UniversalTripType {
  const raw = tipoViaje.trim().toLowerCase()
  if (raw === "larga_estadia" || raw.includes("larga")) return "larga_estadia"
  return mapTripTypeToApi(tipoViaje)
}

/**
 * Snapshot `quote` de POST /v1/sales para Universal.
 * Los importes son los de la cotización (markup incluido). No se vuelve a cotizar.
 */
export function buildUniversalQuoteSnapshot(
  plan: SelectedPlan,
  quotationData: QuotationData
): UniversalQuoteSnapshot {
  const quoteId = resolveUniversalQuoteId(plan)
  if (!quoteId || quoteId.includes("/")) {
    throw new Error("El lead de Universal no es válido. Volvé a cotizar y elegí el plan de nuevo.")
  }

  const trip_type = mapUniversalTripType(quotationData.tipoViaje)
  const days_range = trip_type === "multiviaje" ? mapDaysRange(quotationData.tipoViaje) ?? null : null
  const destination_id = mapDestinationToId(quotationData.destino)
  const amount_usd = money(plan.finalRateUsd ?? plan.priceUsd)
  if (!amount_usd) {
    throw new Error("La cotización de Universal no trajo el precio en dólares.")
  }

  const amount_local = money(plan.finalRateLocal ?? plan.priceArs)
  if (destination_id === 1 && !amount_local) {
    throw new Error("Para un destino en Argentina, Universal tiene que informar el precio en pesos.")
  }

  if (trip_type !== "multiviaje" && !quotationData.hasta) {
    throw new Error("Falta la fecha de regreso.")
  }

  const ages = quotationData.edades
    .map((age) => parseInt(String(age), 10))
    .filter((age) => Number.isFinite(age))
  if (ages.length === 0 || ages.length > 10) {
    throw new Error("Universal admite entre 1 y 10 pasajeros.")
  }

  const product_id = resolveUniversalProductId(plan)
  const plan_name = String(plan.name ?? "").trim()
  if (!plan_name) {
    throw new Error("Falta el nombre comercial del plan de Universal. Volvé a cotizar.")
  }
  // Nombre de lista Siebel. No usar plan_name (puede traer promo) ni el catálogo local.
  const product_name = String(plan.productName ?? "").trim()
  if (!product_name) {
    throw new Error(
      "Esta cotización de Universal no trae product_name. Cotizá de nuevo antes de emitir."
    )
  }

  return {
    departure_date: quotationData.desde,
    return_date: trip_type === "multiviaje" ? null : quotationData.hasta,
    ages,
    origin: (quotationData.origen || "AR").trim().toUpperCase() || "AR",
    destination_id,
    trip_type,
    days_range,
    plan_name,
    product_name,
    product_id: product_id || null,
    amount_usd,
    amount_local,
    markup: "0",
  }
}
