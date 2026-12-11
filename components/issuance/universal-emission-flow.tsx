"use client"

/**
 * Emisión Universal.
 * Orden: venta con el lead cotizado → pasajeros → POST payment (checkout_url) → confirm → un voucher.
 * El PDF se pide con el JWT y se abre como blob. No usar payment/simulate (400).
 */

import { useCallback, useEffect, useRef, useState } from "react"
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
  CreditCard,
  ExternalLink,
  Loader2,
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
import type { UniversalVoucherLang } from "@/lib/issuance/universal-types"
import {
  buildUniversalQuoteSnapshot,
  clearUniversalSaleContext,
  resolveUniversalQuoteId,
  saveUniversalSaleContext,
} from "@/lib/issuance/universal-session"
import { clearSaleReturnParamsFromUrl } from "@/lib/issuance/inter-assist-session"
import type {
  ConfirmSalePaymentResponse,
  Sale,
  SaleDocumentType,
  SaleEmergencyContact,
  SalePassenger,
  SalePaymentMethod,
  SalePaymentReturnStatus,
} from "@/lib/issuance/sales-types"
import { getApiErrorStatus } from "@/lib/api"
import {
  buildSalePaymentReturnUrls,
  confirmSalePayment,
  createSalePayment,
  getSale,
  openOrResumeSale,
  openSaleVoucherPdf,
  postSalePassengers,
} from "@/lib/services"
import { clearOpenSaleBySaleId, persistOpenSale } from "@/lib/issuance/sale-persistence"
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

type UniversalEmissionFlowProps = {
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
  cancelled: "Cancelada",
}

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  not_started: "Sin cobro",
  pending: "Pago pendiente",
  approved: "Pago aprobado",
  rejected: "Pago rechazado",
}

const VOUCHER_LANGS: { id: UniversalVoucherLang; label: string }[] = [
  { id: "es", label: "Español" },
  { id: "en", label: "Inglés" },
  { id: "pt", label: "Portugués" },
]

const PLACEHOLDER_EMAIL = "correo@correo.com"

const confirmInflight = new Map<string, Promise<ConfirmSalePaymentResponse>>()

function confirmUniversalOnce(saleId: string | number) {
  const key = String(saleId)
  const existing = confirmInflight.get(key)
  if (existing) return existing
  const promise = confirmSalePayment(saleId).finally(() => {
    confirmInflight.delete(key)
  })
  confirmInflight.set(key, promise)
  return promise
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
  const dep = departureDate ? new Date(`${departureDate}T00:00:00`) : new Date()
  if (Number.isNaN(dep.getTime())) return `${new Date().getFullYear() - age}-01-01`
  const year = dep.getFullYear() - age
  const month = String(dep.getMonth() + 1).padStart(2, "0")
  const day = String(dep.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function mapSalePassengersToForm(
  sale: Sale,
  fallbackAges: number[],
  departureDate: string
): PassengerForm[] {
  if (sale.passengers && sale.passengers.length > 0) {
    return sale.passengers.map((passenger, index) => ({
      is_holder: Boolean(passenger.is_holder),
      first_name: passenger.first_name ?? "",
      last_name: passenger.last_name ?? "",
      birth_date: passenger.birth_date ?? "",
      document_type: (passenger.document_type as SaleDocumentType) || "dni",
      document_number: passenger.document_number ?? "",
      email: passenger.email ?? "",
      phone: passenger.phone ?? "",
      country_id: passenger.country_id || "AR",
      province_id: passenger.province_id || "",
      country: passenger.country || "Argentina",
      province: passenger.province || "",
      street: passenger.street ?? "",
      street_number: passenger.street_number ?? "",
      city: passenger.city ?? "",
      quotedAge: sale.quoted_ages?.[index],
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
  const value = typeof amount === "number" ? amount : Number(amount)
  if (!Number.isFinite(value)) return "—"
  const code = (currency || "USD").toUpperCase()
  return `${code} ${new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)}`
}

function getApiErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return "Ocurrió un error"
}

function isRealEmail(value: string): boolean {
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

function ageOnDate(birthDate: string, onDate: string): number | null {
  const birth = parseIsoDate(birthDate)
  const on = parseIsoDate(onDate)
  if (!birth || !on) return null
  let years = on.year - birth.year
  if (on.month < birth.month || (on.month === birth.month && on.day < birth.day)) years -= 1
  return years
}

function sameAges(actual: number[], expected: number[]): boolean {
  if (actual.length !== expected.length) return false
  const left = [...actual].sort((a, b) => a - b)
  const right = [...expected].sort((a, b) => a - b)
  return left.every((age, index) => age === right[index])
}

export function UniversalEmissionFlow({
  plan,
  quotationData,
  initialSaleId,
  paymentReturn,
  onSaleAmountChange,
  onBack,
}: UniversalEmissionFlowProps) {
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
  const [busyPayment, setBusyPayment] = useState(false)
  const [paymentMethods, setPaymentMethods] = useState<SalePaymentMethod[]>([])
  const [selectedMethodId, setSelectedMethodId] = useState("")
  const [confirmResult, setConfirmResult] = useState<ConfirmSalePaymentResponse | null>(null)
  const [openingVoucher, setOpeningVoucher] = useState(false)
  const [voucherLang, setVoucherLang] = useState<UniversalVoucherLang>("es")
  const payingRef = useRef(false)

  const selectedMethod =
    paymentMethods.find((method) => method.id === selectedMethodId) || paymentMethods[0] || null

  const resolvePaymentMethodId = useCallback(
    (methods: SalePaymentMethod[], preferred?: string | null) => {
      if (preferred && methods.some((method) => method.id === preferred)) return preferred
      const universal = methods.find(
        (method) =>
          method.id === "universal" ||
          method.code?.toLowerCase() === "universal" ||
          method.name?.toLowerCase().includes("universal")
      )
      return universal?.id || methods[0]?.id || "universal"
    },
    []
  )

  const fallbackAges = (quotationData?.edades ?? [])
    .map((age) => Number(age))
    .filter((age) => Number.isFinite(age) && age >= 0)
  const departureDate = quotationData?.desde ?? ""

  const applySale = useCallback(
    (next: Sale) => {
      setSale(next)
      if (next.payment_methods?.length) {
        setPaymentMethods(next.payment_methods)
        setSelectedMethodId((current) =>
          resolvePaymentMethodId(next.payment_methods || [], current)
        )
      }
      const parsedAmount = Number(next.amount)
      onSaleAmountChange?.(Number.isFinite(parsedAmount) ? parsedAmount : null, next.currency)
      if (!plan || !quotationData) return
      const quoteId = resolveUniversalQuoteId(plan)
      const terminal =
        String(next.emission_status) === "issued" || String(next.emission_status) === "cancelled"
      if (terminal) {
        clearOpenSaleBySaleId(next.id)
        clearUniversalSaleContext()
        return
      }
      persistOpenSale({
        company: "universal",
        quoteId,
        storageKey: quoteId,
        saleId: next.id,
        plan,
        quotationData,
      })
      saveUniversalSaleContext({
        company: "universal",
        saleId: String(next.id),
        quoteId,
        plan,
        quotationData,
      })
    },
    [onSaleAmountChange, plan, quotationData, resolvePaymentMethodId]
  )

  const resolveStepFromSale = useCallback((next: Sale) => {
    const emission = String(next.emission_status || "")
    const payment = String(next.payment_status || "")

    if (emission === "issued") {
      clearOpenSaleBySaleId(next.id)
      clearUniversalSaleContext()
      setConfirmResult({
        emission_status: next.emission_status,
        payment_status: next.payment_status,
        payment_received: true,
        voucher_number: next.voucher_number,
        voucher_url: next.voucher_url,
        vouchers: next.vouchers,
      })
      setStep("done")
      return
    }

    if (emission === "cancelled") {
      setErrorMessage("Esta venta está cancelada.")
      setStep("error")
      return
    }

    if (emission === "emission_failed") {
      setErrorMessage("La emisión falló después del pago. Podés reintentar la confirmación.")
      setStep("error")
      return
    }

    if (emission === "emitting" || payment === "approved") {
      setStep("confirming")
      return
    }

    if (
      payment !== "not_started" &&
      (paymentReturn === "ok" || paymentReturn === "error" || paymentReturn === "pending")
    ) {
      setStep("confirming")
      return
    }

    if (
      emission === "passengers_complete" ||
      payment === "pending" ||
      payment === "rejected"
    ) {
      setStep("payment")
      return
    }

    setStep("passengers")
  }, [paymentReturn])

  useEffect(() => {
    let cancelled = false

    async function boot() {
      setStep("loading")
      setErrorMessage(null)
      try {
        if (!plan || !quotationData) {
          if (!initialSaleId) {
            throw new Error("Faltan el plan o el número de venta para retomar Universal.")
          }
          const next = await getSale(initialSaleId)
          if (cancelled) return
          applySale(next)
          setPassengers(mapSalePassengersToForm(next, fallbackAges, departureDate))
          if (next.emergency_contact) setEmergency(next.emergency_contact)
          resolveStepFromSale(next)
          if (paymentReturn) clearSaleReturnParamsFromUrl()
          return
        }

        const quoteId = resolveUniversalQuoteId(plan)
        const quote = buildUniversalQuoteSnapshot(plan, quotationData)
        const next = await openOrResumeSale({
          company: "universal",
          quoteId,
          storageKey: quoteId,
          preferredSaleId: initialSaleId,
          forceNew: !initialSaleId,
          createPayload: {
            company: "universal",
            quote_id: quoteId,
            quote,
          },
          plan,
          quotationData,
        })
        if (cancelled) return
        applySale(next)
        setPassengers(mapSalePassengersToForm(next, fallbackAges, departureDate))
        if (next.emergency_contact) setEmergency(next.emergency_contact)
        resolveStepFromSale(next)
        if (paymentReturn) clearSaleReturnParamsFromUrl()
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        setErrorMessage(message)
        setStep("error")
        toast.error("No se pudo iniciar la emisión Universal", { description: message })
      }
    }

    void boot()
    return () => {
      cancelled = true
    }
    // El alta usa el lead de esta cotización; no se vuelve a cotizar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSaleId, plan?.id])

  useEffect(() => {
    if (step !== "confirming" || !sale?.id) return
    let cancelled = false
    const saleId = sale.id

    confirmUniversalOnce(saleId)
      .then(async (result) => {
        if (cancelled) return
        if (result.payment_received) {
          const refreshed = await getSale(saleId)
          if (cancelled) return
          clearOpenSaleBySaleId(saleId)
          clearUniversalSaleContext()
          setConfirmResult({
            ...result,
            voucher_number: refreshed.voucher_number ?? result.voucher_number,
            voucher_url: refreshed.voucher_url ?? result.voucher_url,
          })
          applySale(refreshed)
          setStep("done")
          toast.success("Emisión Universal completada", {
            description: result.voucher_number
              ? `Voucher ${result.voucher_number}`
              : "Pago aprobado",
          })
          return
        }

        const refreshed = await getSale(saleId)
        if (cancelled) return
        applySale(refreshed)
        setErrorMessage(null)
        setStep("payment")
        toast.message("El pago sigue pendiente", {
          description:
            "Universal todavía no confirmó el cobro. Si el link venció, generá uno nuevo.",
        })
      })
      .catch(async (err: unknown) => {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        if (getApiErrorStatus(err) === 409) {
          try {
            const refreshed = await getSale(saleId)
            if (!cancelled) applySale(refreshed)
          } catch {
            /* seguimos con el mensaje del 409 */
          }
          if (cancelled) return
          setErrorMessage(
            message ||
              "El pago no se inició o no se puede confirmar todavía. Abrí el checkout de Universal e intentá de nuevo."
          )
          setStep("payment")
          return
        }
        setErrorMessage(message)
        setStep("error")
        toast.error("No se pudo confirmar el pago", { description: message })
      })

    return () => {
      cancelled = true
    }
  }, [step, sale?.id, applySale])

  const holderCountryId = passengers.find((passenger) => passenger.is_holder)?.country_id || "AR"
  const { countries, provinces, loadingCountries, loadingProvinces, provinceRequired } =
    useSaleLocationCatalog("universal", holderCountryId)

  const updatePassenger = (index: number, patch: Partial<PassengerForm>) => {
    setPassengers((prev) =>
      prev.map((passenger, passengerIndex) => {
        if (passengerIndex !== index) return passenger
        const next = { ...passenger, ...patch }
        if (patch.country_id && patch.country_id !== passenger.country_id) {
          next.province_id = ""
          next.province = ""
        }
        return next
      })
    )
  }

  const validatePassengers = (): boolean => {
    const errors: Record<string, string> = {}
    const documents = new Set<string>()
    if (!emergency.first_name.trim()) errors["emergency.first_name"] = "Requerido"
    if (!emergency.last_name.trim()) errors["emergency.last_name"] = "Requerido"
    if (!emergency.phone.trim()) errors["emergency.phone"] = "Requerido"
    if (!isRealEmail(emergency.email)) errors["emergency.email"] = "Email real requerido"

    const departure = sale?.departure_date || departureDate
    const quotedAges = sale?.quoted_ages?.length ? sale.quoted_ages : fallbackAges
    const agesAtDeparture: number[] = []

    passengers.forEach((passenger, index) => {
      const prefix = `p.${index}`
      if (!passenger.first_name.trim()) errors[`${prefix}.first_name`] = "Requerido"
      if (!passenger.last_name.trim()) errors[`${prefix}.last_name`] = "Requerido"
      if (!passenger.birth_date) errors[`${prefix}.birth_date`] = "Requerido"
      else if (departure) {
        const age = ageOnDate(passenger.birth_date, departure)
        if (age === null || age < 0) errors[`${prefix}.birth_date`] = "Fecha inválida"
        else agesAtDeparture.push(age)
      }
      if (!passenger.document_number.trim()) errors[`${prefix}.document_number`] = "Requerido"
      if (!isRealEmail(passenger.email)) errors[`${prefix}.email`] = "Email real requerido"

      const docKey = `${passenger.document_type}:${passenger.document_number.trim().toLowerCase()}`
      if (passenger.document_number.trim()) {
        if (documents.has(docKey)) errors[`${prefix}.document_number`] = "Documento duplicado"
        documents.add(docKey)
      }

      if (passenger.is_holder) {
        if (!passenger.phone.trim()) errors[`${prefix}.phone`] = "Requerido"
        if (!passenger.country_id.trim()) errors[`${prefix}.country_id`] = "Requerido"
        if (!passenger.province_id.trim()) errors[`${prefix}.province_id`] = "Requerido"
        if (!passenger.street.trim()) errors[`${prefix}.street`] = "Requerido"
        if (!passenger.street_number.trim()) errors[`${prefix}.street_number`] = "Requerido"
        if (!passenger.city.trim()) errors[`${prefix}.city`] = "Requerido"
      }
    })

    if (passengers.filter((passenger) => passenger.is_holder).length !== 1) {
      errors.holder = "Tiene que haber un solo titular"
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
      toast.error("Revisá los datos de los pasajeros")
      return
    }

    const countryName = (id: string) => countries.find((country) => country.id === id)?.name || ""
    const provinceName = (id: string) => provinces.find((province) => province.id === id)?.name || ""
    const payloadPassengers: SalePassenger[] = passengers.map((passenger) => {
      const base: SalePassenger = {
        is_holder: passenger.is_holder,
        first_name: passenger.first_name.trim(),
        last_name: passenger.last_name.trim(),
        birth_date: passenger.birth_date,
        document_type: passenger.document_type,
        document_number: passenger.document_number.trim(),
        email: passenger.email.trim(),
      }
      if (passenger.is_holder) {
        base.phone = passenger.phone.trim()
        base.country_id = passenger.country_id.trim()
        base.province_id = passenger.province_id.trim()
        base.country = passenger.country.trim() || countryName(passenger.country_id) || "Argentina"
        base.province = passenger.province.trim() || provinceName(passenger.province_id)
        base.street = passenger.street.trim()
        base.street_number = passenger.street_number.trim()
        base.city = passenger.city.trim()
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
      const methods =
        passengersResult.payment_methods || refreshed.payment_methods || paymentMethods
      setPaymentMethods(methods)
      setSelectedMethodId(resolvePaymentMethodId(methods, selectedMethodId))
      applySale({
        ...refreshed,
        emission_status: passengersResult.emission_status || refreshed.emission_status,
        passengers: passengersResult.passengers || refreshed.passengers,
        emergency_contact: passengersResult.emergency_contact || refreshed.emergency_contact,
        payment_methods: methods,
      })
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

  const openCheckoutInNewWindow = (url: string) => {
    const win = window.open(url, "_blank", "noopener,noreferrer")
    if (!win) {
      toast.error("No se pudo abrir el checkout", {
        description: "Permití ventanas emergentes para este sitio e intentá de nuevo.",
      })
      return false
    }
    toast.message("Checkout abierto", {
      description:
        "El pasajero paga en la pantalla de Universal. Cuando vuelva, confirmá el pago acá.",
    })
    return true
  }

  const handleCopyCheckout = async () => {
    const url = sale?.checkout_url
    if (!url) {
      toast.error("Todavía no hay link de pago para copiar")
      return
    }
    const ok = await copyCheckoutUrl(url)
    if (ok) toast.success("Link de pago copiado")
    else toast.error("No se pudo copiar el link")
  }

  const handleStartPayment = async (options?: { forceNew?: boolean }) => {
    if (!sale?.id || payingRef.current) return
    const methodId = selectedMethodId || resolvePaymentMethodId(paymentMethods)
    if (!methodId) {
      toast.error("No hay medio de pago Universal disponible")
      return
    }

    payingRef.current = true
    setBusyPayment(true)
    setErrorMessage(null)
    try {
      if (
        !options?.forceNew &&
        sale.checkout_url &&
        sale.payment_status === "pending"
      ) {
        openCheckoutInNewWindow(sale.checkout_url)
        return
      }

      const urls = buildSalePaymentReturnUrls(sale.id)
      const result = await createSalePayment(sale.id, {
        payment_method_id: methodId,
        ...urls,
      })
      const refreshed = await getSale(sale.id)
      applySale({
        ...refreshed,
        checkout_url: result.checkout_url || refreshed.checkout_url,
        payment_status: refreshed.payment_status || "pending",
      })
      openCheckoutInNewWindow(result.checkout_url)
    } catch (err) {
      const message = getApiErrorMessage(err)
      setErrorMessage(message)
      toast.error("No se pudo abrir el pago", { description: message })
    } finally {
      payingRef.current = false
      setBusyPayment(false)
    }
  }

  const handleRetryConfirm = () => {
    if (!sale?.id) return
    setErrorMessage(null)
    setStep("confirming")
  }

  const handleOpenVoucher = async () => {
    if (!sale?.id) return
    setOpeningVoucher(true)
    try {
      await openSaleVoucherPdf(sale.id, voucherLang)
    } catch (err) {
      toast.error("No se pudo abrir el voucher", { description: getApiErrorMessage(err) })
    } finally {
      setOpeningVoucher(false)
    }
  }

  if (step === "loading" || step === "confirming") {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">
            {step === "confirming"
              ? "Confirmando el pago y emitiendo el voucher…"
              : "Preparando la emisión Universal…"}
          </p>
        </CardContent>
      </Card>
    )
  }

  if (step === "error") {
    const canRetryConfirm =
      sale?.emission_status === "emission_failed" ||
      sale?.payment_status === "approved" ||
      sale?.payment_status === "pending"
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
            {canRetryConfirm && sale?.id && (
              <Button onClick={() => void handleRetryConfirm()} className="w-fit">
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
    const voucherNumber = confirmResult?.voucher_number || sale?.voucher_number
    return (
      <Card className="border-emerald-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-emerald-700">
            <CheckCircle2 className="h-5 w-5" />
            Emisión Universal completada
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {sale && (
            <p className="text-sm text-muted-foreground">
              Importe emitido:{" "}
              <span className="font-semibold text-foreground">
                {formatAmount(sale.amount, sale.currency)}
              </span>
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Hay un solo voucher para toda la venta. Todos los pasajeros viajan en esa emisión.
          </p>
          {voucherNumber && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <p className="text-xs text-muted-foreground">Nº de voucher</p>
              <p className="font-mono font-medium">{voucherNumber}</p>
            </div>
          )}
          {sale?.id && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex flex-col gap-1.5">
                <Label>Idioma del voucher</Label>
                <Select
                  value={voucherLang}
                  onValueChange={(value) => setVoucherLang(value as UniversalVoucherLang)}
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
              <Button className="w-full sm:w-auto gap-2" disabled={openingVoucher} onClick={() => void handleOpenVoucher()}>
                {openingVoucher ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ExternalLink className="h-4 w-4" />
                )}
                Ver voucher PDF
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  if (step === "payment") {
    const pending = sale?.payment_status === "pending"
    const hasCheckout = Boolean(sale?.checkout_url)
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
              Pasarela Universal
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Se abre el link de Universal en otra pestaña. El pasajero paga ahí. Cuando vuelva,
              usá “Ya pagué — confirmar”. Si el link venció, creá uno nuevo.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {sale && (
              <div className="rounded-lg border border-primary/15 bg-primary/8 p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant="outline">
                    {EMISSION_STATUS_LABELS[String(sale.emission_status)] || sale.emission_status}
                  </Badge>
                  <Badge variant="outline">
                    {PAYMENT_STATUS_LABELS[String(sale.payment_status)] || sale.payment_status}
                  </Badge>
                </div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Importe Universal
                </p>
                <p className="text-2xl font-bold">
                  {formatAmount(sale.amount, sale.currency)}
                </p>
              </div>
            )}

            {paymentMethods.length > 1 && (
              <div className="flex flex-col gap-2">
                <Label>Medio de pago</Label>
                <Select value={selectedMethodId} onValueChange={setSelectedMethodId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccioná un medio de pago" />
                  </SelectTrigger>
                  <SelectContent>
                    {paymentMethods.map((method) => (
                      <SelectItem key={method.id} value={method.id}>
                        {method.name || method.code || method.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {paymentMethods.length === 1 && selectedMethod && (
              <p className="text-sm text-muted-foreground">
                Medio:{" "}
                <span className="font-medium text-foreground">
                  {selectedMethod.name || selectedMethod.code || selectedMethod.id}
                </span>
              </p>
            )}

            {hasCheckout && pending && (
              <p className="text-xs text-muted-foreground">
                Ya hay un checkout pendiente. Se reabre el mismo link; si venció, usá “Crear nuevo
                link”.
              </p>
            )}

            <EmissionPaymentActions
              onBackToPassengers={() => setStep("passengers")}
              backDisabled={busyPayment}
            >
              {hasCheckout && pending ? (
                <>
                  <Button
                    onClick={() => void handleStartPayment()}
                    disabled={busyPayment}
                    className="gap-2"
                  >
                    {busyPayment ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ExternalLink className="h-4 w-4" />
                    )}
                    Abrir checkout
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => void handleStartPayment({ forceNew: true })}
                    disabled={busyPayment}
                    className="gap-2"
                  >
                    {busyPayment ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ExternalLink className="h-4 w-4" />
                    )}
                    Crear nuevo link
                  </Button>
                </>
              ) : (
                <Button
                  onClick={() => void handleStartPayment({ forceNew: true })}
                  disabled={busyPayment}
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
                <Button
                  variant="secondary"
                  onClick={() => void handleRetryConfirm()}
                  disabled={busyPayment}
                >
                  Ya pagué — confirmar
                </Button>
              )}
              {hasCheckout && (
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

  return (
    <div className="flex flex-col gap-4">
      {sale && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">
            {EMISSION_STATUS_LABELS[String(sale.emission_status)] || sale.emission_status}
          </Badge>
          <span className="font-semibold tabular-nums">
            {formatAmount(sale.amount, sale.currency)}
          </span>
        </div>
      )}

      {passengers.map((passenger, index) => (
        <EmissionPassengerSection
          key={index}
          title={passenger.is_holder ? "Titular" : `Pasajero ${index + 1}`}
          subtitle={
            typeof passenger.quotedAge === "number"
              ? `Edad cotizada: ${passenger.quotedAge}`
              : undefined
          }
          open={openPassengerIndex === index}
          onOpenChange={(open) => setOpenPassengerIndex(open ? index : -1)}
          hasErrors={passengerHasErrors(fieldErrors, index)}
        >
            <Field
              label="Nombre"
              error={fieldErrors[`p.${index}.first_name`]}
              value={passenger.first_name}
              onChange={(value) => updatePassenger(index, { first_name: value })}
            />
            <Field
              label="Apellido"
              error={fieldErrors[`p.${index}.last_name`]}
              value={passenger.last_name}
              onChange={(value) => updatePassenger(index, { last_name: value })}
            />
            <Field
              label="Fecha de nacimiento"
              type="date"
              error={fieldErrors[`p.${index}.birth_date`]}
              value={passenger.birth_date}
              onChange={(value) => updatePassenger(index, { birth_date: value })}
            />
            <div className="flex flex-col gap-1.5">
              <Label>Tipo de documento</Label>
              <Select
                value={passenger.document_type}
                onValueChange={(value) =>
                  updatePassenger(index, { document_type: value as SaleDocumentType })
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
              {passenger.document_type === "cuit" && (
                <p className="text-xs text-muted-foreground">
                  Universal informa el CUIT como Otros.
                </p>
              )}
            </div>
            <Field
              label="Nº de documento"
              error={fieldErrors[`p.${index}.document_number`]}
              value={passenger.document_number}
              onChange={(value) => updatePassenger(index, { document_number: value })}
            />
            <Field
              label="Email"
              type="email"
              error={fieldErrors[`p.${index}.email`]}
              value={passenger.email}
              onChange={(value) => updatePassenger(index, { email: value })}
            />
            {passenger.is_holder && (
              <>
                <Field
                  label="Teléfono"
                  error={fieldErrors[`p.${index}.phone`]}
                  value={passenger.phone}
                  onChange={(value) => updatePassenger(index, { phone: value })}
                />
                <SaleLocationSelects
                  countries={countries}
                  provinces={provinces}
                  loadingCountries={loadingCountries}
                  loadingProvinces={loadingProvinces}
                  provinceRequired={provinceRequired}
                  value={{
                    country_id: passenger.country_id,
                    country: passenger.country,
                    province_id: passenger.province_id,
                    province: passenger.province,
                  }}
                  onChange={(next) => updatePassenger(index, next)}
                  countryError={fieldErrors[`p.${index}.country_id`]}
                  provinceError={fieldErrors[`p.${index}.province_id`]}
                />
                <Field
                  label="Calle"
                  error={fieldErrors[`p.${index}.street`]}
                  value={passenger.street}
                  onChange={(value) => updatePassenger(index, { street: value })}
                />
                <Field
                  label="Número"
                  error={fieldErrors[`p.${index}.street_number`]}
                  value={passenger.street_number}
                  onChange={(value) => updatePassenger(index, { street_number: value })}
                />
                <Field
                  label="Ciudad"
                  error={fieldErrors[`p.${index}.city`]}
                  value={passenger.city}
                  onChange={(value) => updatePassenger(index, { city: value })}
                />
              </>
            )}
        </EmissionPassengerSection>
      ))}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Contacto de emergencia</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label="Nombre"
            error={fieldErrors["emergency.first_name"]}
            value={emergency.first_name}
            onChange={(value) => setEmergency((current) => ({ ...current, first_name: value }))}
          />
          <Field
            label="Apellido"
            error={fieldErrors["emergency.last_name"]}
            value={emergency.last_name}
            onChange={(value) => setEmergency((current) => ({ ...current, last_name: value }))}
          />
          <Field
            label="Teléfono"
            error={fieldErrors["emergency.phone"]}
            value={emergency.phone}
            onChange={(value) => setEmergency((current) => ({ ...current, phone: value }))}
          />
          <Field
            label="Email"
            type="email"
            error={fieldErrors["emergency.email"]}
            value={emergency.email}
            onChange={(value) => setEmergency((current) => ({ ...current, email: value }))}
          />
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Checkbox
          id="universal-promos"
          checked={receivePromotions}
          onCheckedChange={(value) => setReceivePromotions(value === true)}
        />
        <Label htmlFor="universal-promos" className="cursor-pointer text-sm font-normal">
          Quiero recibir promociones
        </Label>
      </div>

      {fieldErrors.holder && <p className="text-sm text-destructive">{fieldErrors.holder}</p>}
      {fieldErrors.ages && <p className="text-sm text-destructive">{fieldErrors.ages}</p>}

      <Button
        onClick={() => void handleSubmitPassengers()}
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
  onChange: (value: string) => void
  error?: string
  type?: string
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Input type={type} value={value} onChange={(event) => onChange(event.target.value)} />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
