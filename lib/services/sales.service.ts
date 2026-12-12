/**
 * Cliente HTTP de /v1/sales.
 * Endpoints compartidos entre compañías; cada flujo (Omint / Inter Assist) decide cuándo llamarlos.
 */

import { apiClient } from "../api"
import type {
  ConfirmOmintPaymentResponse,
  CreateOmintPaymentRequest,
  CreateOmintPaymentResponse,
  CreateOmintSaleRequest,
  OmintCatalogItem,
  OmintPassengersPayload,
  OmintPassengersResponse,
  OmintSale,
} from "../issuance/omint-types"
import type {
  CreateInterAssistSaleRequest,
  InterAssistSale,
  InterAssistVoucherLang,
} from "../issuance/inter-assist-types"
import type {
  CreateUniversalSaleRequest,
  UniversalSale,
} from "../issuance/universal-types"
import type {
  CreateNewTravelSaleRequest,
  NewTravelDocumentTypeItem,
  NewTravelSale,
} from "../issuance/new-travel-types"
import type { CreateTerrawindSaleRequest } from "../issuance/terrawind-types"
import type { CreateGoAssistanceSaleRequest } from "../issuance/go-assistance-types"
import type { CreateCardinalSaleRequest } from "../issuance/cardinal-types"
import type {
  ConfirmSalePaymentResponse,
  CreateSalePaymentRequest,
  CreateSalePaymentResponse,
  ListSalesParams,
  SimulatePaymentResult,
  Sale,
  SaleCatalogItem,
  SaleCompanySlug,
  SaleListResponse,
  SalePassengersPayload,
  SalePassengersResponse,
} from "../issuance/sales-types"
import {
  clearOpenSale,
  getOpenSaleByStorageKey,
  persistOpenSale,
} from "../issuance/sale-persistence"
import {
  listRememberedSaleIds,
  rememberMySaleId,
} from "../issuance/my-sales-persistence"
import { getApiErrorStatus } from "../api"
import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "../issuance/types"

export type CreateSaleRequest =
  | CreateOmintSaleRequest
  | CreateInterAssistSaleRequest
  | CreateUniversalSaleRequest
  | CreateCardinalSaleRequest
  | CreateNewTravelSaleRequest
  | CreateTerrawindSaleRequest
  | CreateGoAssistanceSaleRequest

function getErrorStatus(err: unknown): number | undefined {
  return getApiErrorStatus(err)
}

/**
 * Abre o retoma una venta según la guía del back:
 * 1) Si hay sale_id persistido (o preferred) → GET
 * 2) Si no → POST (200/201; si había una issued, el back crea otra)
 * 3) Si POST 409 (venta en curso) → GET del sale_id guardado / recordado
 *
 * `forceNew` (elegir plan desde resultados): ignora localStorage y pide venta nueva al back.
 *
 * Deduplica llamadas concurrentes (React Strict Mode monta el efecto 2 veces):
 * sin esto el 2º POST limpia el storage y falla con 409, y la UI muestra error
 * aunque la 1ª venta ya se haya creado.
 */
function isTerminalEmissionStatus(status: unknown): boolean {
  const value = String(status || "")
  return value === "issued" || value === "cancelled"
}

function saleMatchesQuote(sale: Sale, company: SaleCompanySlug, quoteId: string): boolean {
  const q = quoteId.trim()
  if (!q) return false
  const companyRaw = String(sale.company || sale.company_name || "").toLowerCase()
  const companyOk =
    !companyRaw ||
    companyRaw.includes(company) ||
    companyRaw.includes(company.replace(/_/g, ""))
  if (!companyOk) return false

  if (String(sale.quote_id || "").trim() === q) return true
  if (String(sale.external_plan_id || "").trim() === q) return true
  // Omint: quote_id compuesto quotationId|productId
  if (q.includes("|")) {
    const [quotationId, productId] = q.split("|")
    const saleQuote = String(sale.quote_id || "").toLowerCase()
    const saleProduct = String(sale.external_plan_id || "").trim()
    if (productId && saleProduct && saleProduct === productId) return true
    if (quotationId && saleQuote.includes(quotationId.toLowerCase())) return true
  }
  return false
}

/** Promesas en vuelo por compañía+storageKey (evita doble POST al montar). */
const inflightOpenSales = new Map<string, Promise<Sale>>()

export async function openOrResumeSale(opts: {
  company: SaleCompanySlug
  quoteId: string
  /** Clave localStorage. Omint=quoteId; Inter Assist=fingerprint del viaje. */
  storageKey?: string
  preferredSaleId?: string | null
  /** true = cotización/plan nuevo: no reusar sale_id del browser. */
  forceNew?: boolean
  createPayload: CreateSaleRequest
  plan?: SelectedPlan
  quotationData?: QuotationData
}): Promise<Sale> {
  const storageKey = opts.storageKey || opts.quoteId
  const inflightKey = `${opts.company}::${storageKey}`
  const existingInflight = inflightOpenSales.get(inflightKey)
  if (existingInflight) return existingInflight

  const run = openOrResumeSaleOnce(opts).finally(() => {
    if (inflightOpenSales.get(inflightKey) === run) {
      inflightOpenSales.delete(inflightKey)
    }
  })
  inflightOpenSales.set(inflightKey, run)
  return run
}

async function openOrResumeSaleOnce(opts: {
  company: SaleCompanySlug
  quoteId: string
  storageKey?: string
  preferredSaleId?: string | null
  forceNew?: boolean
  createPayload: CreateSaleRequest
  plan?: SelectedPlan
  quotationData?: QuotationData
}): Promise<Sale> {
  const {
    company,
    quoteId,
    preferredSaleId,
    forceNew = false,
    createPayload,
    plan,
    quotationData,
  } = opts
  const storageKey = opts.storageKey || quoteId
  if (forceNew) {
    clearOpenSale(company, storageKey)
  }
  const stored = forceNew ? null : getOpenSaleByStorageKey(company, storageKey)
  const candidateId = preferredSaleId || stored?.saleId || null

  const save = (sale: Sale) => {
    if (sale.id === undefined || sale.id === null || sale.id === "") {
      throw new Error("La respuesta de /v1/sales no trajo id")
    }
    if (isTerminalEmissionStatus(sale.emission_status)) {
      clearOpenSale(company, storageKey)
      return sale
    }
    persistOpenSale({
      company,
      quoteId,
      storageKey,
      saleId: sale.id,
      plan: plan || stored?.plan,
      quotationData: quotationData || stored?.quotationData,
    })
    return sale
  }

  if (candidateId) {
    try {
      const existing = await getSale(candidateId)
      if (isTerminalEmissionStatus(existing.emission_status)) {
        clearOpenSale(company, storageKey)
        // Mis ventas / return URL: mostrar voucher. Cotización nueva: POST otra venta.
        if (preferredSaleId && !forceNew) {
          return existing
        }
      } else {
        return save(existing)
      }
    } catch (err) {
      const status = getErrorStatus(err)
      if (status === 404 || status === 403) {
        clearOpenSale(company, storageKey)
      } else {
        throw err
      }
    }
  }

  if (!quoteId) {
    throw new Error("Falta quote_id para abrir o retomar la venta")
  }

  try {
    const created = await createSale(createPayload)
    return save(created)
  } catch (err) {
    const status = getErrorStatus(err)
    if (status !== 409) throw err

    // Un POST concurrente pudo persistir el id un instante después del clear de forceNew.
    const recovered = await recoverSaleAfterConflict({
      company,
      quoteId,
      storageKey,
      preferredSaleId,
      candidateId,
    })
    if (recovered) return save(recovered)

    throw new Error(
      "No se pudo abrir la venta. Reintentá seleccionar el plan o retomá desde Mis ventas."
    )
  }
}

async function recoverSaleAfterConflict(opts: {
  company: SaleCompanySlug
  quoteId: string
  storageKey: string
  preferredSaleId?: string | null
  candidateId?: string | null
}): Promise<Sale | null> {
  const { company, quoteId, storageKey, preferredSaleId, candidateId } = opts

  const tryIds: string[] = []
  const push = (id: string | number | null | undefined) => {
    if (id === undefined || id === null || id === "") return
    const value = String(id)
    if (!tryIds.includes(value)) tryIds.push(value)
  }

  push(getOpenSaleByStorageKey(company, storageKey)?.saleId)
  push(preferredSaleId)
  push(candidateId)
  for (const id of listRememberedSaleIds().slice(0, 8)) push(id)

  for (const id of tryIds) {
    try {
      const sale = await getSale(id)
      if (isTerminalEmissionStatus(sale.emission_status)) continue
      // Si vino del storage/preferred de este quote, confiar. Si es de remembered, validar.
      const fromThisQuote =
        id === String(getOpenSaleByStorageKey(company, storageKey)?.saleId ?? "") ||
        id === String(preferredSaleId ?? "") ||
        id === String(candidateId ?? "")
      if (fromThisQuote || saleMatchesQuote(sale, company, quoteId)) {
        return sale
      }
    } catch {
      // seguir con el próximo id
    }
  }

  // Último intento: listar ventas recientes de la compañía y matchear quote.
  try {
    const listed = await listSales({ company, limit: 20, offset: 0 })
    for (const item of listed.items || []) {
      if (isTerminalEmissionStatus(item.emission_status)) continue
      if (!saleMatchesQuote(item as Sale, company, quoteId)) continue
      try {
        return await getSale(item.id)
      } catch {
        // seguir
      }
    }
  } catch {
    // sin listado no bloqueamos: el caller tira el error de 409
  }

  return null
}

export async function createSale(data: CreateSaleRequest): Promise<Sale> {
  const response = await apiClient.post<Sale>("/v1/sales", data)
  const sale = response.data
  // Siempre persistir sale.id tras POST exitoso (200/201)
  if (sale?.id !== undefined && sale?.id !== null && sale?.id !== "") {
    rememberMySaleId(sale.id)
  }
  return sale
}

/** @deprecated alias tipado Omint — preferí createSale */
export async function createOmintSale(data: CreateOmintSaleRequest): Promise<OmintSale> {
  return createSale(data) as Promise<OmintSale>
}

export async function createInterAssistSale(
  data: CreateInterAssistSaleRequest
): Promise<InterAssistSale> {
  return createSale(data)
}

export async function createUniversalSale(
  data: CreateUniversalSaleRequest
): Promise<UniversalSale> {
  return createSale(data)
}

export async function createNewTravelSale(
  data: CreateNewTravelSaleRequest
): Promise<NewTravelSale> {
  return createSale(data)
}

export async function createTerrawindSale(
  data: CreateTerrawindSaleRequest
): Promise<Sale> {
  return createSale(data)
}

export async function createGoAssistanceSale(
  data: CreateGoAssistanceSaleRequest
): Promise<Sale> {
  return createSale(data)
}

export async function createCardinalSale(
  data: CreateCardinalSaleRequest
): Promise<Sale> {
  return createSale(data)
}

export async function getSale(saleId: string | number): Promise<Sale> {
  const response = await apiClient.get<Sale>(`/v1/sales/${saleId}`)
  return response.data
}

/**
 * Cancela una venta.
 * POST /v1/sales/{id}/cancel — dueño o admin.
 * Solo si el pago está not_started o rejected. Si está pending o approved, 409.
 * La respuesta es el detalle con emission_status cancelled.
 */
export async function cancelSale(saleId: string | number): Promise<Sale> {
  const response = await apiClient.post<Sale>(`/v1/sales/${saleId}/cancel`)
  return response.data
}

/**
 * Listado de ventas del usuario autenticado.
 * GET /v1/sales — admin, agency o seller.
 * Seller y agency ven solo las suyas (el back filtra por el token): no enviar created_by_user_id.
 * Admin ve todas, salvo que mande created_by_user_id.
 */
export async function listSales(params: ListSalesParams = {}): Promise<SaleListResponse> {
  const query: Record<string, string | number> = {
    limit: params.limit ?? 50,
    offset: params.offset ?? 0,
  }
  if (params.emission_status) query.emission_status = params.emission_status
  if (params.payment_status) query.payment_status = params.payment_status
  if (params.company) query.company = params.company
  if (params.agency_id != null && Number.isFinite(params.agency_id)) {
    query.agency_id = params.agency_id
  }
  if (params.created_by_user_id != null && Number.isFinite(params.created_by_user_id)) {
    query.created_by_user_id = params.created_by_user_id
  }
  if (params.created_from) query.created_from = params.created_from
  if (params.created_to) query.created_to = params.created_to

  const response = await apiClient.get<SaleListResponse>("/v1/sales", {
    params: query,
  })
  return response.data
}

/** Emisiones aún no concretadas (excluye issued y cancelled). */
export const PENDING_EMISSION_STATUSES = [
  "product_selected",
  "passengers_complete",
  "emitting",
  "emission_failed",
] as const

/**
 * Listado de emisiones pendientes para admin.
 * El API filtra un solo `emission_status`; se consultan en paralelo y se unen.
 */
export async function listPendingSales(
  params: Omit<ListSalesParams, "emission_status"> = {}
): Promise<SaleListResponse> {
  const limit = params.limit ?? 50
  const offset = params.offset ?? 0
  const shared = {
    payment_status: params.payment_status,
    company: params.company,
    agency_id: params.agency_id,
    created_by_user_id: params.created_by_user_id,
    created_from: params.created_from,
    created_to: params.created_to,
    // Pedimos el máximo por estado y paginamos en memoria sobre el merge
    limit: 100,
    offset: 0,
  }

  const pages = await Promise.all(
    PENDING_EMISSION_STATUSES.map((emission_status) =>
      listSales({ ...shared, emission_status })
    )
  )

  const merged = pages
    .flatMap((page) => page.items)
    .sort((a, b) => {
      const ta = new Date(a.created_at).getTime()
      const tb = new Date(b.created_at).getTime()
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
    })

  const total = pages.reduce((sum, page) => sum + (page.total || 0), 0)
  const items = merged.slice(offset, offset + limit)

  return { items, total, limit, offset }
}

function catalogPrefix(company: SaleCompanySlug): SaleCompanySlug {
  if (
    company === "inter_assist" ||
    company === "new_travel" ||
    company === "terrawind" ||
    company === "go_assistance"
  ) {
    return company
  }
  return "omint"
}

function unwrapCatalog(
  data: SaleCatalogItem[] | { items: SaleCatalogItem[] } | OmintCatalogItem[] | { items: OmintCatalogItem[] }
): SaleCatalogItem[] {
  if (Array.isArray(data)) return data
  return data.items ?? []
}

/**
 * Catálogo de países según compañía.
 * Omint → /v1/sales/omint/countries
 * Inter Assist → /v1/sales/inter_assist/countries
 * New Travel → /v1/sales/new_travel/countries
 * Terrawind → /v1/sales/terrawind/countries (destinos SETW, opcional)
 * GoAssistance → reusa Inter Assist (Georef AR); GO no publica países remotos.
 */
export async function getSaleCountries(
  company: SaleCompanySlug = "omint"
): Promise<SaleCatalogItem[]> {
  const prefix = company === "go_assistance" ? "inter_assist" : catalogPrefix(company)
  const response = await apiClient.get<SaleCatalogItem[] | { items: SaleCatalogItem[] }>(
    `/v1/sales/${prefix}/countries`
  )
  return unwrapCatalog(response.data)
}

/**
 * Tipos de documento (opcional).
 * New Travel → /v1/sales/new_travel/document-types
 * Terrawind → /v1/sales/terrawind/document-types
 * Si el endpoint no existe o falla, el caller usa labels locales.
 */
export async function getSaleDocumentTypes(
  company: SaleCompanySlug
): Promise<NewTravelDocumentTypeItem[]> {
  const response = await apiClient.get<
    NewTravelDocumentTypeItem[] | { items: NewTravelDocumentTypeItem[] }
  >(`/v1/sales/${catalogPrefix(company)}/document-types`)
  const data = response.data
  if (Array.isArray(data)) return data
  return data.items ?? []
}

/**
 * Provincias del país.
 * Inter Assist y New Travel solo tienen datos para AR; otros → items: [].
 * Terrawind no publica provincias: se reutiliza el catálogo de New Travel (AR).
 * GoAssistance no usa IDs remotos: se reutiliza el catálogo de Inter Assist (Georef AR).
 */
export async function getSaleProvinces(
  countryId: string,
  company: SaleCompanySlug = "omint"
): Promise<SaleCatalogItem[]> {
  const prefix =
    company === "terrawind"
      ? "new_travel"
      : company === "go_assistance"
        ? "inter_assist"
        : catalogPrefix(company)
  const response = await apiClient.get<SaleCatalogItem[] | { items: SaleCatalogItem[] }>(
    `/v1/sales/${prefix}/countries/${countryId}/provinces`
  )
  return unwrapCatalog(response.data)
}

/**
 * Situaciones fiscales GoAssistance (SitFiscales de la cotización).
 * GET /v1/sales/go_assistance/fiscal-conditions?sale_id=
 * También vienen en GET /v1/sales/{id} → fiscal_conditions.
 */
export async function getSaleFiscalConditions(
  saleId: string | number
): Promise<SaleCatalogItem[]> {
  const response = await apiClient.get<SaleCatalogItem[] | { items: SaleCatalogItem[] }>(
    `/v1/sales/go_assistance/fiscal-conditions`,
    { params: { sale_id: saleId } }
  )
  return unwrapCatalog(response.data)
}

/** @deprecated preferí getSaleCountries("omint") */
export async function getOmintCountries(): Promise<OmintCatalogItem[]> {
  return getSaleCountries("omint")
}

/** @deprecated preferí getSaleProvinces(countryId, "omint") */
export async function getOmintProvinces(countryId: string): Promise<OmintCatalogItem[]> {
  return getSaleProvinces(countryId, "omint")
}

export async function postSalePassengers(
  saleId: string | number,
  payload: SalePassengersPayload | OmintPassengersPayload
): Promise<SalePassengersResponse | OmintPassengersResponse> {
  const response = await apiClient.post<SalePassengersResponse>(
    `/v1/sales/${saleId}/passengers`,
    payload
  )
  return response.data
}

export async function createSalePayment(
  saleId: string | number,
  payload: CreateSalePaymentRequest | CreateOmintPaymentRequest
): Promise<CreateSalePaymentResponse | CreateOmintPaymentResponse> {
  const response = await apiClient.post<CreateSalePaymentResponse>(
    `/v1/sales/${saleId}/payment`,
    payload
  )
  return response.data
}

export async function confirmSalePayment(
  saleId: string | number,
  options?: { encryptedUrl?: string | null }
): Promise<ConfirmSalePaymentResponse | ConfirmOmintPaymentResponse> {
  // GO: el verify necesita `encrypted_url` en el body (cipher de ?url= o la href entera).
  // Sin body, el pago queda siempre pending. Otras compañías confirman con POST vacío.
  const encrypted = options?.encryptedUrl?.trim()
  const response = await apiClient.post<ConfirmSalePaymentResponse>(
    `/v1/sales/${saleId}/payment/confirm`,
    encrypted ? { encrypted_url: encrypted } : undefined
  )
  return response.data
}

/**
 * Pasarela simulada (legacy). Universal responde 400: usa POST /payment + checkout_url.
 * Hay que haber abierto el cobro antes con POST /payment.
 */
export async function simulateSalePayment(
  saleId: string | number,
  result: SimulatePaymentResult
): Promise<CreateSalePaymentResponse> {
  const response = await apiClient.post<CreateSalePaymentResponse>(
    `/v1/sales/${saleId}/payment/simulate`,
    { result }
  )
  return response.data
}

/** URLs de retorno del checkout a la página pública /portal/pago. */
export function buildSalePaymentReturnUrls(
  saleId: string | number,
  options?: { retry?: string }
): {
  return_url_ok: string
  return_url_error: string
  return_url_pending: string
} {
  const make = (payment: "ok" | "error" | "pending") => {
    const url = new URL(window.location.origin)
    const path = window.location.pathname
    const portalIdx = path.indexOf("/portal")
    const prefix = portalIdx >= 0 ? path.slice(0, portalIdx) : ""
    url.pathname = `${prefix}/portal/pago`
    url.searchParams.set("sale_id", String(saleId))
    url.searchParams.set("payment", payment)
    if (options?.retry) url.searchParams.set("retry", options.retry)
    return url.toString()
  }

  return {
    return_url_ok: make("ok"),
    return_url_error: make("error"),
    return_url_pending: make("pending"),
  }
}

function voucherAuthErrorMessage(err: unknown): Error | null {
  const status = getErrorStatus(err)
  if (status === 403) {
    return new Error("Sin permiso para descargar el voucher (403).")
  }
  return null
}

function openOrDownloadBlob(blob: Blob, filename: string, preferDownload = false): void {
  const objectUrl = URL.createObjectURL(blob)
  if (preferDownload) {
    const a = document.createElement("a")
    a.href = objectUrl
    a.download = filename
    a.rel = "noopener"
    document.body.appendChild(a)
    a.click()
    a.remove()
  } else {
    const win = window.open(objectUrl, "_blank", "noopener,noreferrer")
    if (!win) {
      const a = document.createElement("a")
      a.href = objectUrl
      a.download = filename
      a.rel = "noopener"
      document.body.appendChild(a)
      a.click()
      a.remove()
    }
  }
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
}

/**
 * PDF de voucher vía proxy del back (JWT).
 * Inter Assist y Universal no son públicos: no abrir voucher_url directo en el browser.
 * Inter Assist, con varios pax: pasar `voucherId` (si no, baja el primero).
 * Universal tiene un solo PDF por venta: no mandar voucher_id.
 */
export async function fetchSaleVoucherPdf(
  saleId: string | number,
  lang: InterAssistVoucherLang | string = "es",
  voucherId?: number | null
): Promise<Blob> {
  try {
    const response = await apiClient.get(`/v1/sales/${saleId}/voucher/pdf`, {
      params: {
        lang,
        ...(voucherId != null ? { voucher_id: voucherId } : {}),
      },
      responseType: "blob",
    })
    return response.data as Blob
  } catch (err) {
    const mapped = voucherAuthErrorMessage(err)
    if (mapped) throw mapped
    throw err
  }
}

/**
 * Zip con todos los PDFs de la venta (Inter Assist, un voucher por pasajero).
 * GET /v1/sales/{id}/vouchers/zip
 */
export async function fetchSaleVouchersZip(
  saleId: string | number,
  lang: InterAssistVoucherLang | string = "es"
): Promise<Blob> {
  try {
    const response = await apiClient.get(`/v1/sales/${saleId}/vouchers/zip`, {
      params: { lang },
      responseType: "blob",
    })
    return response.data as Blob
  } catch (err) {
    const mapped = voucherAuthErrorMessage(err)
    if (mapped) throw mapped
    throw err
  }
}

/** Descarga el PDF autenticado y lo abre en una pestaña (blob URL). */
export async function openSaleVoucherPdf(
  saleId: string | number,
  lang: InterAssistVoucherLang | string = "es",
  voucherId?: number | null
): Promise<void> {
  const blob = await fetchSaleVoucherPdf(saleId, lang, voucherId)
  const name =
    voucherId != null ? `voucher-${voucherId}.pdf` : `voucher-${saleId}.pdf`
  openOrDownloadBlob(blob, name)
}

/** Descarga el zip con todos los vouchers de la venta. */
export async function downloadSaleVouchersZip(
  saleId: string | number,
  lang: InterAssistVoucherLang | string = "es"
): Promise<void> {
  const blob = await fetchSaleVouchersZip(saleId, lang)
  openOrDownloadBlob(blob, `vouchers-sale-${saleId}.zip`, true)
}

/** Alias semántico del PDF autenticado (blob + abrir/descargar). */
export const downloadVoucherPdf = openSaleVoucherPdf

/** @deprecated usar buildSalePaymentReturnUrls */
export const buildOmintPaymentReturnUrls = buildSalePaymentReturnUrls
