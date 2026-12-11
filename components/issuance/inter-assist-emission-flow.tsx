"use client"

/**
 * Flujo de emisión Inter Assist.
 * Orden: sale + quote snapshot → pasajeros → checkout Mercado Pago o Payway → confirm.
 * El panel no llama a Inter Assist ni usa la pasarela simulada.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { EmissionPaymentActions } from "@/components/issuance/emission-payment-actions"
import {
  EmissionPassengerSection,
  firstPassengerErrorIndex,
  passengerHasErrors,
} from "@/components/issuance/emission-passenger-section"
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  CreditCard,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toast } from "sonner"
import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import type { InterAssistVoucherLang } from "@/lib/issuance/inter-assist-types"
import {
  buildInterAssistQuoteSnapshot,
  clearInterAssistSaleContext,
  clearSaleReturnParamsFromUrl,
  resolveInterAssistQuoteId,
  saveInterAssistSaleContext,
} from "@/lib/issuance/inter-assist-session"
import type {
  CreateSalePaymentRequest,
  Sale,
  SaleDocumentType,
  SaleEmergencyContact,
  SaleFinancingOption,
  SalePassenger,
  SalePaymentMethod,
  SalePaymentReturnStatus,
  SaleVoucherItem,
  formatSaleVoucherTraveler,
} from "@/lib/issuance/sales-types"
import { getApiErrorStatus } from "@/lib/api"
import {
  confirmSalePayment,
  createSalePayment,
  downloadSaleVouchersZip,
  getSale,
  openOrResumeSale,
  openSaleVoucherPdf,
  postSalePassengers,
} from "@/lib/services"
import {
  clearOpenSaleBySaleId,
  interAssistStorageKey,
  persistOpenSale,
} from "@/lib/issuance/sale-persistence"
import { copyCheckoutUrl } from "@/lib/issuance/copy-checkout-url"
import { useSaleLocationCatalog } from "@/hooks/use-sale-location-catalog"
import { SaleLocationSelects } from "@/components/issuance/sale-location-selects"

type Step = "loading" | "passengers" | "payment" | "confirming" | "done" | "error"

type PassengerForm = {
  is_holder: boolean
  first_name: string
  last_name: string
  birth_date: string
  document_type: SaleDocumentType
  document_number: string
  email: string
  phone: string
  country_id: string
  province_id: string
  country: string
  province: string
  street: string
  street_number: string
  city: string
  quotedAge?: number
}

type InterAssistEmissionFlowProps = {
  plan?: SelectedPlan | null
  quotationData?: QuotationData | null
  initialSaleId?: string | null
  paymentReturn?: SalePaymentReturnStatus | null
  onSaleAmountChange?: (amount: number | null, currency?: string) => void
  onBack?: () => void
}

const EMISSION_STATUS_LABELS: Record<string, string> = {
  product_selected: "Producto seleccionado",
  passengers_complete: "Pasajeros cargados",
  emitting: "Emitiendo voucher",
  issued: "Emitido",
  emission_failed: "Emisión fallida",
}

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  not_started: "Sin cobro",
  pending: "Pago pendiente",
  approved: "Pago aprobado",
  rejected: "Pago rechazado",
}

function blankPassenger(isHolder: boolean, quotedAge?: number): PassengerForm {
  return {
    is_holder: isHolder,
    first_name: "",
    last_name: "",
    birth_date: "",
    document_type: "dni",
    document_number: "",
    email: "",
    phone: "",
    country_id: "AR",
    province_id: "",
    country: "Argentina",
    province: "",
    street: "",
    street_number: "",
    city: "",
    quotedAge,
  }
}

function suggestedBirthDate(age: number, departureDate: string): string {
  const dep = departureDate ? new Date(departureDate) : new Date()
  if (Number.isNaN(dep.getTime())) {
    return `${new Date().getFullYear() - age}-01-01`
  }
  const y = dep.getFullYear() - age
  const m = String(dep.getMonth() + 1).padStart(2, "0")
  const d = String(dep.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function mapSalePassengersToForm(
  sale: Sale,
  fallbackAges: number[],
  departureDate: string
): PassengerForm[] {
  if (sale.passengers && sale.passengers.length > 0) {
    return sale.passengers.map((p) => ({
      is_holder: Boolean(p.is_holder),
      first_name: p.first_name ?? "",
      last_name: p.last_name ?? "",
      birth_date: p.birth_date ?? "",
      document_type: (p.document_type as SaleDocumentType) || "dni",
      document_number: p.document_number ?? "",
      email: p.email ?? "",
      phone: p.phone ?? "",
      country_id: p.country_id || p.country || "AR",
      province_id: p.province_id || p.province || "",
      country: p.country || "Argentina",
      province: p.province || "",
      street: p.street ?? "",
      street_number: p.street_number ?? "",
      city: p.city ?? "",
    }))
  }

  const ages = sale.quoted_ages?.length ? sale.quoted_ages : fallbackAges
  if (ages.length === 0) return [blankPassenger(true)]

  return ages.map((age, index) => ({
    ...blankPassenger(index === 0, age),
    birth_date: suggestedBirthDate(age, departureDate || sale.departure_date || ""),
  }))
}

function formatAmount(amount: number | string | null | undefined, currency?: string) {
  const n = typeof amount === "number" ? amount : Number(amount)
  if (!Number.isFinite(n)) return "—"
  const cur = (currency || "USD").toUpperCase()
  return `${cur} ${new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)}`
}

function formatExchangeRate(rate: number | string | null | undefined) {
  const n = typeof rate === "number" ? rate : Number(rate)
  if (!Number.isFinite(n) || n <= 0) return null
  return new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(n)
}

/** Cobro iniciado: ARS desde POST /payment o GET sale.payment_*. */
type ChargeDisplay = {
  amount: number | string
  currency: string
  exchange_rate?: number | string | null
}

function resolveChargeDisplay(
  sale: Sale | null | undefined,
  fromPayment?: ChargeDisplay | null
): ChargeDisplay | null {
  if (fromPayment?.amount != null && fromPayment.currency) {
    return fromPayment
  }
  if (sale?.payment_amount != null && sale.payment_currency) {
    return {
      amount: sale.payment_amount,
      currency: sale.payment_currency,
      exchange_rate: sale.exchange_rate,
    }
  }
  return null
}

const PLACEHOLDER_EMAIL = "correo@correo.com"
const VOUCHER_LANGS: { id: InterAssistVoucherLang; label: string }[] = [
  { id: "es", label: "Español" },
  { id: "en", label: "Inglés" },
  { id: "pt", label: "Portugués" },
]

function getApiErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return "Ocurrió un error"
}

function isRealTravelerEmail(value: string): boolean {
  const email = value.trim().toLowerCase()
  if (!email || email === PLACEHOLDER_EMAIL) return false
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null
  return { year, month, day }
}

/** Edad cumplida en `onDate`, igual que el back (`_age_on`). */
function ageOnDate(birthDate: string, onDate: string): number | null {
  const birth = parseIsoDate(birthDate)
  const on = parseIsoDate(onDate)
  if (!birth || !on) return null
  let years = on.year - birth.year
  if (on.month < birth.month || (on.month === birth.month && on.day < birth.day)) {
    years -= 1
  }
  return years
}

function sameAges(actual: number[], expected: number[]): boolean {
  if (actual.length !== expected.length) return false
  const left = [...actual].sort((a, b) => a - b)
  const right = [...expected].sort((a, b) => a - b)
  return left.every((age, index) => age === right[index])
}

function isPaywayMethod(method: SalePaymentMethod | null | undefined): boolean {
  if (!method) return false
  const id = method.id.trim().toLowerCase()
  const code = (method.code || "").trim().toLowerCase()
  return id === "payway" || code === "payway"
}

function financingOptions(method: SalePaymentMethod): SaleFinancingOption[] {
  const fromApi = (method.financing || []).filter((option) => option.id)
  if (fromApi.length > 0) return fromApi
  const max = method.max_installments
  if (!max || max < 1) return []
  return Array.from({ length: max }, (_, index) => ({
    id: String(index + 1),
    dues: index + 1,
  }))
}

function financingLabel(option: SaleFinancingOption): string {
  const dues = option.dues ?? Number(option.id)
  if (!Number.isFinite(dues)) return option.id
  return dues === 1 ? "1 cuota" : `${dues} cuotas`
}

function isCheckoutUrl(value: unknown): value is string {
  if (typeof value !== "string") return false
  const raw = value.trim()
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

function gatewayStorageKey(saleId: string | number) {
  return `inter_assist_checkout_gateway:${saleId}`
}

type StoredGateway = {
  methodId: string
  cardId?: string
  financingId?: string
}

function rememberGateway(
  saleId: string | number,
  methodId: string,
  extra?: { cardId?: string; financingId?: string }
) {
  const payload: StoredGateway = {
    methodId,
    cardId: extra?.cardId || undefined,
    financingId: extra?.financingId || undefined,
  }
  try {
    localStorage.setItem(gatewayStorageKey(saleId), JSON.stringify(payload))
  } catch {
    /* el navegador puede bloquear storage */
  }
}

function readStoredGateway(saleId: string | number): StoredGateway | null {
  try {
    const value = localStorage.getItem(gatewayStorageKey(saleId))?.trim()
    if (!value) return null
    if (value.startsWith("{")) {
      const parsed = JSON.parse(value) as StoredGateway
      if (!parsed?.methodId) return null
      return parsed
    }
    return { methodId: value }
  } catch {
    return null
  }
}

function readGateway(saleId: string | number): string | null {
  return readStoredGateway(saleId)?.methodId ?? null
}

function inferGatewayFromUrl(url: string | null | undefined): string | null {
  const value = (url || "").toLowerCase()
  if (value.includes("mercadopago") || value.includes("mercadolibre")) return "mercadopago"
  if (value.includes("payway") || value.includes("decidir")) return "payway"
  return null
}

function chosenGateway(sale: Sale): string | null {
  return readGateway(sale.id) || inferGatewayFromUrl(sale.checkout_url)
}

/** Abre el link recién cuando existe. No navega a una pestaña en blanco. */
function openCheckoutUrl(url: string): boolean {
  if (!isCheckoutUrl(url)) return false
  const checkoutWindow = window.open(url, "_blank")
  if (!checkoutWindow) return false
  try {
    checkoutWindow.opener = null
  } catch {
    /* la ventana de pago ya no es accesible desde el portal */
  }
  return true
}

export function InterAssistEmissionFlow({
  plan,
  quotationData,
  initialSaleId,
  paymentReturn,
  onSaleAmountChange,
  onBack,
}: InterAssistEmissionFlowProps) {
  const [step, setStep] = useState<Step>("loading")
  const [sale, setSale] = useState<Sale | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [passengers, setPassengers] = useState<PassengerForm[]>([])
  const [emergency, setEmergency] = useState<SaleEmergencyContact>({
    first_name: "",
    last_name: "",
    phone: "",
    email: "",
  })
  const [receivePromotions, setReceivePromotions] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [openPassengerIndex, setOpenPassengerIndex] = useState(0)

  useEffect(() => {
    const errorIndex = firstPassengerErrorIndex(fieldErrors)
    if (errorIndex !== null) setOpenPassengerIndex(errorIndex)
  }, [fieldErrors])

  const [submittingPassengers, setSubmittingPassengers] = useState(false)

  const [paymentMethods, setPaymentMethods] = useState<SalePaymentMethod[]>([])
  const [selectedMethodId, setSelectedMethodId] = useState("")
  const [selectedCardId, setSelectedCardId] = useState("")
  const [selectedFinancingId, setSelectedFinancingId] = useState("")
  const [busyPayment, setBusyPayment] = useState(false)
  const payingRef = useRef(false)
  /** Link listo que el navegador no dejó abrir solo. */
  const [readyCheckoutUrl, setReadyCheckoutUrl] = useState<string | null>(null)
  /** Confirmación pendiente: no abrir otro POST /payment. */
  const [holdNewCheckout, setHoldNewCheckout] = useState(false)
  const [gatewayLocked, setGatewayLocked] = useState(false)
  /** Snapshot ARS del POST /payment (hasta que el GET traiga payment_*). */
  const [chargeFromPayment, setChargeFromPayment] = useState<ChargeDisplay | null>(null)

  const [confirmResult, setConfirmResult] = useState<{
    payment_received: boolean
    voucher_number?: string | null
    voucher_url?: string | null
    vouchers?: SaleVoucherItem[]
  } | null>(null)
  const [openingVoucher, setOpeningVoucher] = useState(false)
  const [openingZip, setOpeningZip] = useState(false)
  const [voucherLang, setVoucherLang] = useState<InterAssistVoucherLang>("es")

  const fallbackAges = (quotationData?.edades ?? [])
    .map((a) => Number(a))
    .filter((n) => Number.isFinite(n) && n >= 0)
  const departureDate = quotationData?.desde ?? ""

  const applySale = useCallback(
    (next: Sale) => {
      setSale(next)
      // Sidebar / cotización: siempre el USD cotizado (sale.amount), no el cobro ARS.
      const parsedAmount = Number(next.amount)
      onSaleAmountChange?.(
        Number.isFinite(parsedAmount) ? parsedAmount : null,
        next.currency
      )
      if (next.payment_amount != null && next.payment_currency) {
        setChargeFromPayment({
          amount: next.payment_amount,
          currency: next.payment_currency,
          exchange_rate: next.exchange_rate,
        })
      }
      if (Array.isArray(next.payment_methods)) {
        setPaymentMethods(next.payment_methods)
      }
      const status = String(next.payment_status || "")
      if (status === "pending" || status === "rejected") {
        setGatewayLocked(true)
        const stored = readStoredGateway(next.id)
        const chosen = stored?.methodId || inferGatewayFromUrl(next.checkout_url)
        if (chosen) setSelectedMethodId(chosen)
        if (stored?.cardId) setSelectedCardId(stored.cardId)
        if (stored?.financingId) setSelectedFinancingId(stored.financingId)
      }
      if (plan && quotationData) {
        const quoteId = resolveInterAssistQuoteId(plan)
        const quote = buildInterAssistQuoteSnapshot(plan, quotationData)
        const storageKey = interAssistStorageKey(quoteId, quote)
        const terminal =
          String(next.emission_status) === "issued" ||
          String(next.emission_status) === "cancelled"
        if (terminal) {
          clearOpenSaleBySaleId(next.id)
          clearInterAssistSaleContext()
        } else {
          persistOpenSale({
            company: "inter_assist",
            quoteId,
            storageKey,
            saleId: next.id,
            plan,
            quotationData,
          })
          saveInterAssistSaleContext({
            company: "inter_assist",
            saleId: String(next.id),
            quoteId,
            plan,
            quotationData,
          })
        }
      }
    },
    [onSaleAmountChange, plan, quotationData]
  )

  const resolveStepFromSale = useCallback(
    (next: Sale, returnStatus?: SalePaymentReturnStatus | null) => {
      // Venta ya finalizada: mostrar voucher. Ya no queda como "venta abierta".
      if (next.emission_status === "issued") {
        clearOpenSaleBySaleId(next.id)
        clearInterAssistSaleContext()
        setConfirmResult({
          payment_received: true,
          voucher_number: next.voucher_number,
          voucher_url: next.voucher_url,
          vouchers: next.vouchers,
        })
        setStep("done")
        return
      }

      if (returnStatus === "ok" || returnStatus === "error" || returnStatus === "pending") {
        setStep("confirming")
        return
      }

      if (next.payment_status === "rejected") {
        setHoldNewCheckout(false)
        setGatewayLocked(true)
        setErrorMessage("El pago fue rechazado o cancelado. Podés reintentar con la misma pasarela.")
        setPaymentMethods(next.payment_methods || [])
        setStep("payment")
        return
      }

      if (next.payment_status === "pending") {
        setHoldNewCheckout(true)
        setGatewayLocked(true)
        setPaymentMethods(next.payment_methods || [])
        setStep("payment")
        return
      }

      if (next.emission_status === "passengers_complete") {
        setPaymentMethods(next.payment_methods || [])
        setStep("payment")
        return
      }

      if (next.emission_status === "emission_failed") {
        setErrorMessage("La emisión falló. Revisá los datos o contactá soporte.")
        setStep("error")
        return
      }

      if (next.emission_status === "emitting") {
        setStep("confirming")
        return
      }

      setStep("passengers")
    },
    []
  )

  useEffect(() => {
    let cancelled = false

    async function boot() {
      setStep("loading")
      setErrorMessage(null)
      try {
        if (!plan || !quotationData) {
          if (!initialSaleId) {
            throw new Error("Faltan plan/cotización o sale_id para Inter Assist")
          }
          const next = await getSale(initialSaleId)
          if (cancelled) return
          applySale(next)
          setPassengers(mapSalePassengersToForm(next, fallbackAges, departureDate))
          if (next.emergency_contact) {
            setEmergency({
              first_name: next.emergency_contact.first_name || "",
              last_name: next.emergency_contact.last_name || "",
              phone: next.emergency_contact.phone || "",
              email: next.emergency_contact.email || "",
            })
          }
          resolveStepFromSale(next, paymentReturn)
          if (paymentReturn) clearSaleReturnParamsFromUrl()
          return
        }

        const quoteId = resolveInterAssistQuoteId(plan)
        const quote = buildInterAssistQuoteSnapshot(plan, quotationData)
        const storageKey = interAssistStorageKey(quoteId, quote)
        const next = await openOrResumeSale({
          company: "inter_assist",
          quoteId,
          storageKey,
          preferredSaleId: initialSaleId,
          // Elegir plan desde resultados = venta nueva; no reabrir emitidas del localStorage.
          forceNew: !initialSaleId,
          createPayload: {
            company: "inter_assist",
            quote_id: quoteId,
            quote,
          },
          plan,
          quotationData,
        })

        if (cancelled) return
        applySale(next)
        setPassengers(mapSalePassengersToForm(next, fallbackAges, departureDate))
        if (next.emergency_contact) {
          setEmergency({
            first_name: next.emergency_contact.first_name || "",
            last_name: next.emergency_contact.last_name || "",
            phone: next.emergency_contact.phone || "",
            email: next.emergency_contact.email || "",
          })
        }
        resolveStepFromSale(next, paymentReturn)
        if (paymentReturn) clearSaleReturnParamsFromUrl()
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        setErrorMessage(message)
        setStep("error")
        toast.error("No se pudo iniciar la emisión Inter Assist", { description: message })
      }
    }

    boot()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSaleId, plan?.id])

  const selectedMethod = useMemo(
    () => paymentMethods.find((method) => method.id === selectedMethodId) ?? null,
    [paymentMethods, selectedMethodId]
  )
  const payway = isPaywayMethod(selectedMethod)
  const cards = useMemo(
    () => (payway ? selectedMethod?.cards || [] : []),
    [payway, selectedMethod]
  )
  const installments = useMemo(
    () => (payway && selectedMethod ? financingOptions(selectedMethod) : []),
    [payway, selectedMethod]
  )

  useEffect(() => {
    setSelectedMethodId((current) => {
      if (gatewayLocked && current && paymentMethods.some((method) => method.id === current)) {
        return current
      }
      if (!gatewayLocked && paymentMethods.some((method) => method.id === current)) return current
      if (gatewayLocked) return current
      return paymentMethods.length === 1 ? paymentMethods[0].id : ""
    })
  }, [paymentMethods, gatewayLocked])

  useEffect(() => {
    if (!payway) {
      setSelectedCardId("")
      setSelectedFinancingId("")
      return
    }
    setSelectedCardId((current) => (cards.some((card) => card.id === current) ? current : ""))
    setSelectedFinancingId((current) =>
      installments.some((option) => option.id === current) ? current : ""
    )
  }, [payway, cards, installments])

  useEffect(() => {
    if (step !== "confirming" || !sale?.id) return
    let cancelled = false

    async function runConfirm() {
      try {
        const result = await confirmSalePayment(sale!.id)
        if (cancelled) return
        setConfirmResult(result)
        if (result.payment_received) {
          const refreshed = await getSale(sale!.id)
          if (cancelled) return
          clearOpenSaleBySaleId(sale!.id)
          clearInterAssistSaleContext()
          // Preferir vouchers[] del GET (todos los pax); el confirm a veces trae menos.
          const mergedVouchers =
            (refreshed.vouchers?.length || 0) >= (result.vouchers?.length || 0)
              ? refreshed.vouchers
              : result.vouchers
          setConfirmResult({
            ...result,
            voucher_number: refreshed.voucher_number ?? result.voucher_number,
            voucher_url: refreshed.voucher_url ?? result.voucher_url,
            vouchers: mergedVouchers,
          })
          applySale(refreshed)
          setStep("done")
          const count = mergedVouchers?.length || 0
          toast.success("Emisión Inter Assist completada", {
            description:
              count > 1
                ? `${count} vouchers emitidos`
                : result.voucher_number
                  ? `Voucher ${result.voucher_number}`
                  : "Pago aprobado",
          })
          return
        }

        const refreshed = await getSale(sale!.id)
        if (cancelled) return
        applySale(refreshed)
        setPaymentMethods(refreshed.payment_methods || [])
        setHoldNewCheckout(true)
        setErrorMessage(null)
        setStep("payment")
        toast.message("El pago sigue pendiente", {
          description: "Podés reintentar la confirmación. No hace falta abrir otro cobro.",
        })
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        const status = getApiErrorStatus(err)
        if (status === 409) {
          try {
            const refreshed = await getSale(sale!.id)
            if (!cancelled) {
              applySale(refreshed)
              setPaymentMethods(refreshed.payment_methods || [])
            }
          } catch {
            /* el error de confirmación alcanza para volver a elegir medio */
          }
          if (cancelled) return
          setHoldNewCheckout(false)
          setGatewayLocked(true)
          setErrorMessage(
            message || "El pago fue rechazado o cancelado. Podés reintentar con la misma pasarela."
          )
          setStep("payment")
          toast.error("Pago rechazado", { description: message })
          return
        }
        setErrorMessage(message)
        setStep("payment")
        toast.error("No se pudo confirmar el pago", { description: message })
      }
    }

    void runConfirm()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, sale?.id])

  const holderCountryId = passengers.find((p) => p.is_holder)?.country_id || ""
  const {
    countries,
    provinces,
    loadingCountries,
    loadingProvinces,
    provinceRequired,
  } = useSaleLocationCatalog("inter_assist", holderCountryId)

  const updatePassenger = (index: number, patch: Partial<PassengerForm>) => {
    setPassengers((prev) =>
      prev.map((p, i) => {
        if (i !== index) return p
        const next = { ...p, ...patch }
        if (patch.country_id && patch.country_id !== p.country_id) {
          next.province_id = ""
          next.province = ""
        }
        return next
      })
    )
  }

  const validatePassengers = (): boolean => {
    const errors: Record<string, string> = {}
    const docs = new Set<string>()

    if (!emergency.first_name.trim()) errors["emergency.first_name"] = "Requerido"
    if (!emergency.last_name.trim()) errors["emergency.last_name"] = "Requerido"
    if (!emergency.phone.trim()) errors["emergency.phone"] = "Requerido"
    if (!emergency.email.trim()) errors["emergency.email"] = "Requerido"

    const departure = sale?.departure_date || departureDate
    const quotedAges = sale?.quoted_ages?.length ? sale.quoted_ages : fallbackAges
    const agesAtDeparture: number[] = []

    passengers.forEach((p, index) => {
      const prefix = `p.${index}`
      if (!p.first_name.trim()) errors[`${prefix}.first_name`] = "Requerido"
      if (!p.last_name.trim()) errors[`${prefix}.last_name`] = "Requerido"
      if (!p.birth_date) errors[`${prefix}.birth_date`] = "Requerido"
      else if (departure) {
        const age = ageOnDate(p.birth_date, departure)
        if (age === null || age < 0) errors[`${prefix}.birth_date`] = "Fecha inválida"
        else agesAtDeparture.push(age)
      }
      if (!p.document_number.trim()) errors[`${prefix}.document_number`] = "Requerido"

      const docKey = `${p.document_type}:${p.document_number.trim().toLowerCase()}`
      if (p.document_number.trim()) {
        if (docs.has(docKey)) errors[`${prefix}.document_number`] = "Documento duplicado"
        docs.add(docKey)
      }

      if (p.is_holder) {
        if (!isRealTravelerEmail(p.email)) {
          errors[`${prefix}.email`] = "Tiene que ser un email real"
        }
        if (!p.phone.trim()) errors[`${prefix}.phone`] = "Requerido"
        if (!p.country_id.trim()) errors[`${prefix}.country_id`] = "Requerido"
        // Inter Assist: provincias solo para AR; otros países → items []
        const needsProvince =
          p.country_id === "AR" || provinces.length > 0
        if (needsProvince && !p.province_id.trim()) {
          errors[`${prefix}.province_id`] = "Requerido"
        }
        if (!p.street.trim()) errors[`${prefix}.street`] = "Requerido"
        if (!p.street_number.trim()) errors[`${prefix}.street_number`] = "Requerido"
        if (!p.city.trim()) errors[`${prefix}.city`] = "Requerido"
      }
    })

    if (passengers.filter((p) => p.is_holder).length !== 1) {
      errors.holder = "Debe haber exactamente un titular"
    }

    if (!passengers.some((p) => isRealTravelerEmail(p.email))) {
      errors.email = "Al menos un viajero tiene que tener un email real"
    }

    if (
      quotedAges.length > 0 &&
      departure &&
      agesAtDeparture.length === passengers.length &&
      !sameAges(agesAtDeparture, quotedAges)
    ) {
      errors.ages =
        "La cantidad de pasajeros y las edades a la fecha de salida tienen que coincidir con la cotización"
    }

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleSubmitPassengers = async () => {
    if (!sale?.id) return
    if (!validatePassengers()) {
      toast.error("Revisá los datos de pasajeros")
      return
    }

    const countryName = (id: string) => countries.find((c) => c.id === id)?.name || ""
    const provinceName = (id: string) => provinces.find((p) => p.id === id)?.name || ""

    const payloadPassengers: SalePassenger[] = passengers.map((p) => {
      const base: SalePassenger = {
        is_holder: p.is_holder,
        first_name: p.first_name.trim(),
        last_name: p.last_name.trim(),
        birth_date: p.birth_date,
        document_type: p.document_type,
        document_number: p.document_number.trim(),
      }
      if (p.is_holder) {
        base.email = p.email.trim()
        base.phone = p.phone.trim()
        base.country_id = p.country_id.trim()
        base.province_id = p.province_id.trim()
        base.country = p.country.trim() || countryName(p.country_id) || "Argentina"
        base.province = p.province.trim() || provinceName(p.province_id)
        base.street = p.street.trim()
        base.street_number = p.street_number.trim()
        base.city = p.city.trim()
      }
      return base
    })

    setSubmittingPassengers(true)
    try {
      const passengersResult = await postSalePassengers(sale.id, {
        receive_promotions: receivePromotions,
        emergency_contact: {
          first_name: emergency.first_name.trim(),
          last_name: emergency.last_name.trim(),
          phone: emergency.phone.trim(),
          email: emergency.email.trim(),
        },
        passengers: payloadPassengers,
      })
      const refreshed = await getSale(sale.id)
      applySale({
        ...refreshed,
        emission_status: passengersResult.emission_status || refreshed.emission_status,
        payment_methods: passengersResult.payment_methods || refreshed.payment_methods,
        passengers: passengersResult.passengers || refreshed.passengers,
        emergency_contact:
          passengersResult.emergency_contact || refreshed.emergency_contact,
      })
      setPaymentMethods(passengersResult.payment_methods || refreshed.payment_methods || [])
      setStep("payment")
      toast.success("Pasajeros guardados")
    } catch (err) {
      toast.error("No se pudieron guardar los pasajeros", {
        description: getApiErrorMessage(err),
      })
    } finally {
      setSubmittingPassengers(false)
    }
  }

  const handleStartPayment = async (_options?: { forceNew?: boolean }) => {
    if (!sale?.id) return
    if (!selectedMethodId) {
      toast.error("Elegí un medio de pago")
      return
    }
    if (payway && !selectedCardId) {
      toast.error("Elegí la tarjeta")
      return
    }
    if (payway && !selectedFinancingId) {
      toast.error("Elegí las cuotas")
      return
    }

    const travelerEmails = (sale.passengers?.length ? sale.passengers : passengers).map(
      (passenger) => passenger.email || ""
    )
    if (!travelerEmails.some((email) => isRealTravelerEmail(email))) {
      toast.error("Al menos un viajero tiene que tener un email real", {
        description: "Sin eso el checkout no se puede abrir.",
      })
      setStep("passengers")
      return
    }

    if (payingRef.current) return
    payingRef.current = true
    setBusyPayment(true)
    setErrorMessage(null)
    setReadyCheckoutUrl(null)
    try {
      // El backend arma return_url_* con PORTAL_BASE_URL; no las mandamos desde el front.
      const body: CreateSalePaymentRequest = {
        payment_method_id: selectedMethodId,
      }
      if (payway) {
        body.credit_card_id = selectedCardId
        body.financing_id = selectedFinancingId
      }

      const result = await createSalePayment(sale.id, body)
      if (!isCheckoutUrl(result.checkout_url)) {
        throw new Error("El link de pago todavía no está listo. Esperá un momento y volvé a intentar.")
      }

      if (result.amount != null && result.currency) {
        setChargeFromPayment({
          amount: result.amount,
          currency: result.currency,
          exchange_rate: result.exchange_rate,
        })
      }

      rememberGateway(sale.id, selectedMethodId, {
        cardId: payway ? selectedCardId : undefined,
        financingId: payway ? selectedFinancingId : undefined,
      })
      setGatewayLocked(true)
      setReadyCheckoutUrl(result.checkout_url)
      const refreshed = await getSale(sale.id)
      applySale(refreshed)
      setHoldNewCheckout(true)

      if (openCheckoutUrl(result.checkout_url)) {
        toast.message("Checkout abierto", {
          description: "Se abrió en otra ventana. Esta queda en el portal para confirmar el pago.",
        })
      } else {
        toast.message("El link de pago ya está listo", {
          description: "El navegador bloqueó la ventana. Tocá Abrir checkout.",
        })
      }
    } catch (err) {
      const message = getApiErrorMessage(err)
      setErrorMessage(message)
      toast.error("No se pudo abrir el pago", { description: message })
    } finally {
      payingRef.current = false
      setBusyPayment(false)
    }
  }

  const handleResumeCheckout = () => {
    const url = readyCheckoutUrl || sale?.checkout_url
    if (!isCheckoutUrl(url)) {
      toast.error("El link de pago todavía no está listo")
      return
    }
    if (!openCheckoutUrl(url)) {
      setReadyCheckoutUrl(url)
      toast.error("No se pudo abrir el checkout", {
        description: "Permití ventanas emergentes para este sitio e intentá de nuevo.",
      })
    }
  }

  const handleCopyCheckout = async () => {
    const url = readyCheckoutUrl || sale?.checkout_url
    if (!isCheckoutUrl(url)) {
      toast.error("Todavía no hay link de pago para copiar")
      return
    }
    const ok = await copyCheckoutUrl(url)
    if (ok) toast.success("Link de pago copiado")
    else toast.error("No se pudo copiar el link")
  }

  const handleRetryConfirm = () => {
    if (!sale?.id) return
    setErrorMessage(null)
    setStep("confirming")
  }

  if (step === "loading" || step === "confirming") {
    const label =
      step === "confirming"
        ? "Confirmando pago y emitiendo voucher…"
        : "Preparando emisión Inter Assist…"
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">{label}</p>
        </CardContent>
      </Card>
    )
  }

  if (step === "error") {
    const canRetryConfirm =
      sale?.emission_status === "emission_failed" &&
      (sale?.payment_status === "approved" || sale?.payment_status === "pending")
    return (
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertCircle className="h-4 w-4 text-destructive" />
            No se pudo continuar
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{errorMessage}</p>
          <div className="flex flex-wrap gap-2">
            {canRetryConfirm && (
              <Button
                onClick={handleRetryConfirm}
                disabled={busyPayment}
                className="w-fit gap-2"
              >
                {busyPayment ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Reintentar confirmación
              </Button>
            )}
            {onBack && (
              <Button variant="outline" onClick={onBack} className="w-fit">
                Volver
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (step === "done") {
    const paid = resolveChargeDisplay(sale, chargeFromPayment)
    return (
      <Card className="border-emerald-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-emerald-700">
            <CheckCircle2 className="h-5 w-5" />
            Emisión Inter Assist completada
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {sale && (
            <div className="text-sm text-muted-foreground space-y-1">
              {paid ? (
                <>
                  <p>
                    Cobrado:{" "}
                    <span className="font-semibold text-foreground">
                      {formatAmount(paid.amount, paid.currency)}
                    </span>
                  </p>
                  <p>
                    Cotizado:{" "}
                    <span className="font-medium text-foreground">
                      {formatAmount(sale.amount, sale.currency)}
                    </span>
                  </p>
                </>
              ) : (
                <p>
                  Importe:{" "}
                  <span className="font-semibold text-foreground">
                    {formatAmount(sale.amount, sale.currency)}
                  </span>
                </p>
              )}
            </div>
          )}
          {(() => {
            const fromConfirm = confirmResult?.vouchers || []
            const fromSale = sale?.vouchers || []
            const vouchers =
              fromSale.length >= fromConfirm.length ? fromSale : fromConfirm
            const singleNumber = confirmResult?.voucher_number || sale?.voucher_number
            if (vouchers.length > 0) {
              return (
                <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm space-y-2">
                  <p className="text-xs text-muted-foreground">
                    {vouchers.length === 1 ? "Voucher" : `Vouchers (${vouchers.length})`}
                  </p>
                  <ul className="space-y-2">
                    {vouchers.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-2 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium truncate">
                            {formatSaleVoucherTraveler(item)}
                          </p>
                          <p className="font-mono text-xs text-muted-foreground">
                            Voucher {item.number || item.id}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 gap-1 shrink-0"
                          disabled={openingVoucher || openingZip}
                          onClick={async () => {
                            if (!sale?.id) return
                            setOpeningVoucher(true)
                            try {
                              await openSaleVoucherPdf(sale.id, voucherLang, item.id)
                            } catch (err) {
                              const message =
                                err instanceof Error ? err.message : "No se pudo abrir el voucher"
                              toast.error("Error al abrir voucher", { description: message })
                            } finally {
                              setOpeningVoucher(false)
                            }
                          }}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Ver
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            }
            if (singleNumber) {
              return (
                <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                  <p className="text-xs text-muted-foreground">Nº de voucher</p>
                  <p className="font-mono font-medium">{singleNumber}</p>
                </div>
              )
            }
            return null
          })()}
          {sale?.id && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:flex-wrap">
              <div className="flex flex-col gap-1.5">
                <Label>Idioma del voucher</Label>
                <Select
                  value={voucherLang}
                  onValueChange={(value) => setVoucherLang(value as InterAssistVoucherLang)}
                >
                  <SelectTrigger className="w-full sm:w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VOUCHER_LANGS.map((lang) => (
                      <SelectItem key={lang.id} value={lang.id}>
                        {lang.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                className="w-full sm:w-auto gap-2"
                disabled={openingVoucher || openingZip}
                onClick={async () => {
                  setOpeningVoucher(true)
                  try {
                    const firstId =
                      confirmResult?.vouchers?.[0]?.id ?? sale.vouchers?.[0]?.id
                    await openSaleVoucherPdf(sale.id, voucherLang, firstId)
                  } catch (err) {
                    const message =
                      err instanceof Error ? err.message : "No se pudo abrir el voucher"
                    toast.error("Error al abrir voucher", { description: message })
                  } finally {
                    setOpeningVoucher(false)
                  }
                }}
              >
                {openingVoucher ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ExternalLink className="h-4 w-4" />
                )}
                {((confirmResult?.vouchers?.length || sale.vouchers?.length || 0) > 1)
                  ? "Ver primer voucher"
                  : "Ver voucher PDF"}
              </Button>
              {((confirmResult?.vouchers?.length || sale.vouchers?.length || 0) > 1) && (
                <Button
                  variant="secondary"
                  className="w-full sm:w-auto gap-2"
                  disabled={openingVoucher || openingZip}
                  onClick={async () => {
                    setOpeningZip(true)
                    try {
                      await downloadSaleVouchersZip(sale.id, voucherLang)
                      toast.success("Zip de vouchers descargado")
                    } catch (err) {
                      const message =
                        err instanceof Error ? err.message : "No se pudo descargar el zip"
                      toast.error("Error al descargar vouchers", { description: message })
                    } finally {
                      setOpeningZip(false)
                    }
                  }}
                >
                  {openingZip ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ExternalLink className="h-4 w-4" />
                  )}
                  Descargar todos (ZIP)
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  if (step === "payment") {
    const pending = sale?.payment_status === "pending"
    const checkoutUrl = isCheckoutUrl(readyCheckoutUrl)
      ? readyCheckoutUrl
      : isCheckoutUrl(sale?.checkout_url)
        ? sale.checkout_url
        : null
    const charge = resolveChargeDisplay(sale, chargeFromPayment)
    const exchangeLabel = charge ? formatExchangeRate(charge.exchange_rate) : null
    const visibleMethods = gatewayLocked
      ? selectedMethod
        ? [selectedMethod]
        : []
      : paymentMethods
    const showPayway = visibleMethods.some((method) => isPaywayMethod(method))
    return (
      <div className="flex flex-col gap-4">
        {errorMessage && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {errorMessage}
          </div>
        )}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4 text-primary" />
              Medio de pago
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {gatewayLocked
                ? "La pasarela ya quedó elegida. El pago sigue con ese medio."
                : showPayway
                  ? "Elegí Mercado Pago o Payway. El checkout se abre cuando el link está listo."
                  : "El checkout de Mercado Pago se abre cuando el link está listo. Las cuotas se eligen ahí."}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {sale && (
              <div className="rounded-lg bg-primary/8 border border-primary/15 p-3">
                {charge ? (
                  <>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      A pagar
                    </p>
                    <p className="text-2xl font-bold">
                      {formatAmount(charge.amount, charge.currency)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Cotizado: {formatAmount(sale.amount, sale.currency)}
                      {exchangeLabel ? ` · Tipo de cambio: ${exchangeLabel}` : ""}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      Importe de la cotización
                    </p>
                    <p className="text-2xl font-bold">
                      {formatAmount(sale.amount, sale.currency)}
                    </p>
                  </>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Badge variant="outline">
                    {EMISSION_STATUS_LABELS[String(sale.emission_status)] ||
                      sale.emission_status}
                  </Badge>
                  <Badge variant="secondary">
                    {PAYMENT_STATUS_LABELS[String(sale.payment_status)] || sale.payment_status}
                  </Badge>
                </div>
              </div>
            )}

            {visibleMethods.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {gatewayLocked
                  ? "La pasarela de este pago ya quedó elegida."
                  : "Esta venta todavía no tiene medios de pago. Volvé a cargar los pasajeros."}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <Label>Método</Label>
                <Select
                  value={selectedMethodId || undefined}
                  disabled={gatewayLocked}
                  onValueChange={(value) => {
                    if (gatewayLocked) return
                    setSelectedMethodId(value)
                    setSelectedCardId("")
                    setSelectedFinancingId("")
                    setHoldNewCheckout(false)
                    setReadyCheckoutUrl(null)
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccioná un medio de pago" />
                  </SelectTrigger>
                  <SelectContent>
                    {visibleMethods.map((method) => (
                      <SelectItem key={method.id} value={method.id}>
                        {method.name || method.code || method.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedMethod && !payway && (
                  <p className="text-xs text-muted-foreground">
                    Las cuotas se eligen dentro de Mercado Pago.
                  </p>
                )}
              </div>
            )}

            {payway && (
              <>
                <div className="flex flex-col gap-2">
                  <Label>Tarjeta</Label>
                  <Select
                    value={selectedCardId || undefined}
                    onValueChange={(value) => {
                      setSelectedCardId(value)
                      setHoldNewCheckout(false)
                      setReadyCheckoutUrl(null)
                    }}
                    disabled={cards.length === 0}
                  >
                    <SelectTrigger>
                      <SelectValue
                        placeholder={
                          cards.length === 0 ? "No hay tarjetas disponibles" : "Seleccioná la tarjeta"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {cards.map((card) => (
                        <SelectItem key={card.id} value={card.id}>
                          {card.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-2">
                  <Label>Cuotas</Label>
                  <Select
                    value={selectedFinancingId || undefined}
                    onValueChange={(value) => {
                      setSelectedFinancingId(value)
                      setHoldNewCheckout(false)
                      setReadyCheckoutUrl(null)
                    }}
                    disabled={installments.length === 0}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccioná las cuotas" />
                    </SelectTrigger>
                    <SelectContent>
                      {installments.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {financingLabel(option)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}

            {pending && holdNewCheckout && (
              <p className="text-xs text-muted-foreground">
                El pago sigue pendiente con la pasarela elegida. Si el link dice que venció o que
                no quedan intentos, creá uno nuevo. La pasarela no cambia.
              </p>
            )}
            {busyPayment && (
              <p className="text-xs text-muted-foreground">Generando el link de pago…</p>
            )}

            <EmissionPaymentActions
              onBackToPassengers={() => setStep("passengers")}
              backDisabled={busyPayment}
            >
              {gatewayLocked && checkoutUrl ? (
                <Button
                  onClick={() => void handleStartPayment({ forceNew: true })}
                  disabled={busyPayment || !selectedMethodId}
                  className="gap-2"
                >
                  {busyPayment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ExternalLink className="h-4 w-4" />
                  )}
                  {busyPayment ? "Generando link…" : "Crear nuevo link"}
                </Button>
              ) : (
                <Button
                  onClick={() => void handleStartPayment()}
                  disabled={busyPayment || visibleMethods.length === 0 || !selectedMethodId}
                  className="gap-2"
                >
                  {busyPayment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ExternalLink className="h-4 w-4" />
                  )}
                  {busyPayment ? "Generando link…" : "Ir a pagar"}
                </Button>
              )}
              {pending && (
                <Button variant="secondary" onClick={handleRetryConfirm} disabled={busyPayment}>
                  Reintentar confirmación
                </Button>
              )}
              {checkoutUrl && (
                <Button
                  variant="outline"
                  onClick={handleResumeCheckout}
                  disabled={busyPayment}
                  className="gap-2"
                >
                  <ExternalLink className="h-4 w-4" />
                  {readyCheckoutUrl && !pending ? "Abrir checkout" : "Continuar en la pasarela"}
                </Button>
              )}
              {checkoutUrl && (
                <Button
                  variant="outline"
                  onClick={() => void handleCopyCheckout()}
                  disabled={busyPayment}
                  className="gap-2"
                >
                  <Copy className="h-4 w-4" />
                  Copiar link
                </Button>
              )}
            </EmissionPaymentActions>
          </CardContent>
        </Card>
      </div>
    )
  }

  // passengers
  return (
    <div className="flex flex-col gap-4">
      {sale && (
        <div className="flex items-center gap-2 flex-wrap text-sm">
          <Badge variant="outline">
            {EMISSION_STATUS_LABELS[String(sale.emission_status)] || sale.emission_status}
          </Badge>
          <span className="font-semibold tabular-nums">
            {formatAmount(sale.amount, sale.currency)}
          </span>
        </div>
      )}

      {passengers.map((p, index) => (
        <EmissionPassengerSection
          key={index}
          title={p.is_holder ? "Titular" : `Pasajero ${index + 1}`}
          subtitle={
            typeof p.quotedAge === "number" ? `Edad cotizada: ${p.quotedAge}` : undefined
          }
          open={openPassengerIndex === index}
          onOpenChange={(open) => setOpenPassengerIndex(open ? index : -1)}
          hasErrors={passengerHasErrors(fieldErrors, index)}
        >
            <Field
              label="Nombre"
              error={fieldErrors[`p.${index}.first_name`]}
              value={p.first_name}
              onChange={(v) => updatePassenger(index, { first_name: v })}
            />
            <Field
              label="Apellido"
              error={fieldErrors[`p.${index}.last_name`]}
              value={p.last_name}
              onChange={(v) => updatePassenger(index, { last_name: v })}
            />
            <Field
              label="Fecha de nacimiento"
              type="date"
              error={fieldErrors[`p.${index}.birth_date`]}
              value={p.birth_date}
              onChange={(v) => updatePassenger(index, { birth_date: v })}
            />
            <div className="flex flex-col gap-1.5">
              <Label>Tipo de documento</Label>
              <Select
                value={p.document_type}
                onValueChange={(v) =>
                  updatePassenger(index, { document_type: v as SaleDocumentType })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dni">DNI</SelectItem>
                  <SelectItem value="passport">Pasaporte</SelectItem>
                  <SelectItem value="cuit">CUIT</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Field
              label="Nº de documento"
              error={fieldErrors[`p.${index}.document_number`]}
              value={p.document_number}
              onChange={(v) => updatePassenger(index, { document_number: v })}
            />

            {p.is_holder && (
              <>
                <Field
                  label="Email"
                  type="email"
                  error={fieldErrors[`p.${index}.email`]}
                  value={p.email}
                  onChange={(v) => updatePassenger(index, { email: v })}
                />
                <Field
                  label="Teléfono"
                  error={fieldErrors[`p.${index}.phone`]}
                  value={p.phone}
                  onChange={(v) => updatePassenger(index, { phone: v })}
                />
                <SaleLocationSelects
                  countries={countries}
                  provinces={provinces}
                  loadingCountries={loadingCountries}
                  loadingProvinces={loadingProvinces}
                  provinceRequired={provinceRequired}
                  value={{
                    country_id: p.country_id,
                    country: p.country,
                    province_id: p.province_id,
                    province: p.province,
                  }}
                  onChange={(next) => updatePassenger(index, next)}
                  countryError={fieldErrors[`p.${index}.country_id`]}
                  provinceError={fieldErrors[`p.${index}.province_id`]}
                />
                <Field
                  label="Calle"
                  error={fieldErrors[`p.${index}.street`]}
                  value={p.street}
                  onChange={(v) => updatePassenger(index, { street: v })}
                />
                <Field
                  label="Número"
                  error={fieldErrors[`p.${index}.street_number`]}
                  value={p.street_number}
                  onChange={(v) => updatePassenger(index, { street_number: v })}
                />
                <Field
                  label="Ciudad"
                  error={fieldErrors[`p.${index}.city`]}
                  value={p.city}
                  onChange={(v) => updatePassenger(index, { city: v })}
                />
              </>
            )}
        </EmissionPassengerSection>
      ))}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Contacto de emergencia</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field
            label="Nombre"
            error={fieldErrors["emergency.first_name"]}
            value={emergency.first_name}
            onChange={(v) => setEmergency((e) => ({ ...e, first_name: v }))}
          />
          <Field
            label="Apellido"
            error={fieldErrors["emergency.last_name"]}
            value={emergency.last_name}
            onChange={(v) => setEmergency((e) => ({ ...e, last_name: v }))}
          />
          <Field
            label="Teléfono"
            error={fieldErrors["emergency.phone"]}
            value={emergency.phone}
            onChange={(v) => setEmergency((e) => ({ ...e, phone: v }))}
          />
          <Field
            label="Email"
            type="email"
            error={fieldErrors["emergency.email"]}
            value={emergency.email}
            onChange={(v) => setEmergency((e) => ({ ...e, email: v }))}
          />
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Checkbox
          id="inter-assist-promos"
          checked={receivePromotions}
          onCheckedChange={(v) => setReceivePromotions(v === true)}
        />
        <Label htmlFor="inter-assist-promos" className="text-sm font-normal cursor-pointer">
          Quiero recibir promociones
        </Label>
      </div>

      {fieldErrors.holder && <p className="text-sm text-destructive">{fieldErrors.holder}</p>}
      {fieldErrors.email && <p className="text-sm text-destructive">{fieldErrors.email}</p>}
      {fieldErrors.ages && <p className="text-sm text-destructive">{fieldErrors.ages}</p>}

      <Button
        onClick={handleSubmitPassengers}
        disabled={submittingPassengers}
        className="h-11 w-full gap-2 self-stretch sm:h-10 sm:w-auto sm:self-start sticky bottom-2 z-10 shadow-md sm:static sm:shadow-none"
      >
        {submittingPassengers ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ArrowRight className="h-4 w-4" />
        )}
        Continuar al pago
      </Button>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  error,
  type = "text",
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  type?: string
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Input type={type} value={value} onChange={(e) => onChange(e.target.value)} />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
