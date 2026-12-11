"use client"

/**
 * Flujo Terrawind: snapshot ARS → pasajeros (gender) → checkout Nave → confirm al volver.
 * Mismo patrón que New Travel. No usa simulate ni el quote_id compuesto de Omint.
 */

import { useCallback, useEffect, useState } from "react"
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
import type {
  Sale,
  SaleDocumentType,
  SaleEmergencyContact,
  SalePassenger,
  SalePaymentReturnStatus,
} from "@/lib/issuance/sales-types"
import {
  TERRAWIND_DOCUMENT_LABELS,
  TERRAWIND_PAYMENT_METHOD_ID,
  normalizeTerrawindDocumentType,
  normalizeTerrawindGender,
  type TerrawindDocumentTypeItem,
  type TerrawindGender,
} from "@/lib/issuance/terrawind-types"
import {
  ageOnDate,
  buildTerrawindQuoteSnapshot,
  clearTerrawindReturnParamsFromUrl,
  resolveTerrawindQuoteId,
  saveTerrawindSaleContext,
  suggestedBirthDate,
  terrawindStorageKey,
} from "@/lib/issuance/terrawind-session"
import {
  buildSalePaymentReturnUrls,
  confirmSalePayment,
  createSalePayment,
  getSale,
  getSaleDocumentTypes,
  openOrResumeSale,
  postSalePassengers,
} from "@/lib/services"
import { persistOpenSale } from "@/lib/issuance/sale-persistence"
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
  gender: TerrawindGender | ""
  email: string
  phone: string
  country_id: string
  province_id: string
  street: string
  street_number: string
  city: string
  /** Edad cotizada (referencia UI y validación a la fecha de salida) */
  quotedAge?: number
}

type TerrawindEmissionFlowProps = {
  quoteId?: string
  plan?: SelectedPlan | null
  quotationData?: QuotationData | null
  /** Retomar venta existente (return URL o session) */
  initialSaleId?: string | null
  paymentReturn?: SalePaymentReturnStatus | null
  onSaleAmountChange?: (amount: number | null, currency?: string) => void
  onBack?: () => void
}

function blankPassenger(isHolder: boolean, quotedAge?: number): PassengerForm {
  return {
    is_holder: isHolder,
    first_name: "",
    last_name: "",
    birth_date: "",
    document_type: "dni",
    document_number: "",
    gender: "",
    email: "",
    phone: "",
    country_id: isHolder ? "AR" : "",
    province_id: "",
    street: "",
    street_number: "",
    city: "",
    quotedAge,
  }
}

function mapSalePassengersToForm(
  sale: Sale,
  fallbackAges: number[],
  departureDate: string
): PassengerForm[] {
  if (sale.passengers && sale.passengers.length > 0) {
    return sale.passengers.map((p, index) => ({
      is_holder: Boolean(p.is_holder),
      first_name: p.first_name ?? "",
      last_name: p.last_name ?? "",
      birth_date: p.birth_date ?? "",
      document_type: normalizeTerrawindDocumentType(p.document_type) || "dni",
      document_number: p.document_number ?? "",
      gender: normalizeTerrawindGender(p.gender),
      email: p.email ?? "",
      phone: p.phone ?? "",
      country_id: p.country_id || (p.is_holder ? "AR" : ""),
      province_id: p.province_id ?? "",
      street: p.street ?? "",
      street_number: p.street_number ?? "",
      city: p.city ?? "",
    }))
  }

  const ages = sale.quoted_ages?.length ? sale.quoted_ages : fallbackAges
  const departure = departureDate || sale.departure_date || ""
  if (ages.length === 0) return [blankPassenger(true)]

  return ages.map((age, index) => ({
    ...blankPassenger(index === 0, age),
    birth_date: suggestedBirthDate(age, departure),
  }))
}

const EMISSION_STATUS_LABELS: Record<string, string> = {
  product_selected: "Producto seleccionado",
  passengers_complete: "Pasajeros cargados",
  issued: "Emitido",
  emission_failed: "Emisión fallida",
}

function formatAmount(amount: number | string | null | undefined, currency?: string) {
  const n = typeof amount === "number" ? amount : Number(amount)
  if (!Number.isFinite(n)) return "—"
  const cur = (currency || "ARS").toUpperCase()
  const formatted = new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)
  return `${cur} ${formatted}`
}

function emissionStatusLabel(status?: string | null) {
  if (!status) return ""
  return EMISSION_STATUS_LABELS[status] || status
}

function getApiErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return "Ocurrió un error"
}

function sameAgeMultiset(left: number[], right: number[]): boolean {
  if (left.length !== right.length) return false
  const a = [...left].sort((x, y) => x - y)
  const b = [...right].sort((x, y) => x - y)
  return a.every((n, i) => n === b[i])
}

export function TerrawindEmissionFlow({
  quoteId,
  plan,
  quotationData,
  initialSaleId,
  paymentReturn,
  onSaleAmountChange,
  onBack,
}: TerrawindEmissionFlowProps) {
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
  const [submittingPayment, setSubmittingPayment] = useState(false)
  const [documentTypes, setDocumentTypes] = useState<
    { id: SaleDocumentType; name: string }[]
  >([])

  const [confirmResult, setConfirmResult] = useState<{
    payment_received: boolean
    voucher_number?: string | null
    voucher_url?: string | null
  } | null>(null)

  const fallbackAges = (quotationData?.edades ?? [])
    .map((a) => Number(a))
    .filter((n) => Number.isFinite(n) && n >= 0)
  const departureDate = quotationData?.desde ?? ""

  const applySale = useCallback(
    (next: Sale) => {
      setSale(next)
      const parsedAmount = Number(next.amount)
      onSaleAmountChange?.(
        Number.isFinite(parsedAmount) ? parsedAmount : null,
        next.currency || "ARS"
      )
      const resolvedQuoteId =
        quoteId ||
        next.quote_id ||
        (plan ? safeQuoteId(plan) : "") ||
        ""
      const resolvedPlan =
        plan ||
        ({
          id: resolvedQuoteId || String(next.id),
          name: next.plan_name || "Plan Terrawind",
          price: Number(next.amount) || 0,
          pricePerDay: Number(next.amount) || 0,
          priceArs: Number(next.amount) || 0,
          badge: null,
          coverage: [],
          maxCoverage: "—",
          empresaCotizacion: next.company_name || "Terrawind",
          tarifaTotalUnPago: Number(next.amount) || 0,
          tarifaNeta: Number(next.amount) || 0,
          totalUsd: 0,
        } satisfies SelectedPlan)
      const resolvedQuotation =
        quotationData ||
        ({
          destino: "",
          tipoViaje: "",
          desde: next.departure_date || "",
          hasta: next.return_date || "",
          edades: (next.quoted_ages || []).map(String),
          origen: next.origin || "AR",
        } satisfies QuotationData)

      const terminal =
        String(next.emission_status) === "issued" ||
        String(next.emission_status) === "cancelled"
      if (resolvedQuoteId && !terminal) {
        const quote =
          quotationData && plan
            ? safeSnapshot(plan, quotationData)
            : null
        persistOpenSale({
          company: "terrawind",
          quoteId: resolvedQuoteId,
          storageKey: quote
            ? terrawindStorageKey(resolvedQuoteId, quote)
            : resolvedQuoteId,
          saleId: next.id,
          plan: resolvedPlan,
          quotationData: resolvedQuotation,
        })
        saveTerrawindSaleContext({
          company: "terrawind",
          saleId: String(next.id),
          quoteId: resolvedQuoteId,
          plan: resolvedPlan,
          quotationData: resolvedQuotation,
        })
      }
    },
    [onSaleAmountChange, plan, quotationData, quoteId]
  )

  const resolveStepFromSale = useCallback(
    (next: Sale, returnStatus?: SalePaymentReturnStatus | null) => {
      if (next.emission_status === "issued") {
        setConfirmResult({
          payment_received: true,
          voucher_number: next.voucher_number,
          voucher_url: next.voucher_url,
        })
        setStep("done")
        return
      }

      if (returnStatus === "ok" || returnStatus === "pending" || next.payment_status === "pending") {
        setStep("confirming")
        return
      }

      if (returnStatus === "error") {
        setErrorMessage(
          "El pago no se completó en Nave. Podés reintentar el checkout."
        )
        if (next.emission_status === "passengers_complete") {
          setStep("payment")
        } else {
          setStep("passengers")
        }
        return
      }

      if (next.emission_status === "passengers_complete") {
        setStep("payment")
        return
      }

      if (next.emission_status === "emission_failed") {
        setErrorMessage("La emisión falló. Revisá los datos o contactá soporte.")
        setStep("error")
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
        if (!initialSaleId && !(plan && quotationData)) {
          throw new Error("Falta plan/cotización o sale_id para iniciar la emisión Terrawind")
        }

        let next: Sale

        if (plan && quotationData) {
          const resolvedQuoteId = (quoteId || resolveTerrawindQuoteId(plan)).trim()
          if (!resolvedQuoteId || resolvedQuoteId.includes("|")) {
            throw new Error("Falta el product_id SETW del plan Terrawind")
          }
          const quote = buildTerrawindQuoteSnapshot(plan, quotationData)
          next = await openOrResumeSale({
            company: "terrawind",
            quoteId: resolvedQuoteId,
            storageKey: terrawindStorageKey(resolvedQuoteId, quote),
            preferredSaleId: initialSaleId,
            forceNew: !initialSaleId,
            createPayload: {
              company: "terrawind",
              quote_id: resolvedQuoteId,
              quote,
            },
            plan,
            quotationData,
          })
        } else {
          next = await getSale(initialSaleId!)
        }

        if (cancelled) return
        applySale(next)

        void getSaleDocumentTypes("terrawind")
          .then((items) => {
            if (cancelled) return
            const mapped = mapDocumentCatalog(items)
            if (mapped.length) setDocumentTypes(mapped)
          })
          .catch(() => {
            /* labels locales */
          })

        const ages = next.quoted_ages?.length ? next.quoted_ages : fallbackAges
        setPassengers(mapSalePassengersToForm(next, ages, departureDate))
        if (next.emergency_contact) {
          setEmergency({
            first_name: next.emergency_contact.first_name || "",
            last_name: next.emergency_contact.last_name || "",
            phone: next.emergency_contact.phone || "",
            email: next.emergency_contact.email || "",
          })
        }
        if (typeof next.receive_promotions === "boolean") {
          setReceivePromotions(next.receive_promotions)
        }

        resolveStepFromSale(next, paymentReturn)
        if (paymentReturn) clearTerrawindReturnParamsFromUrl()
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        setErrorMessage(message)
        setStep("error")
        toast.error("No se pudo iniciar la emisión Terrawind", { description: message })
      }
    }

    boot()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSaleId, quoteId])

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
          applySale(refreshed)
          setStep("done")
          toast.success("Emisión confirmada", {
            description: result.voucher_number
              ? `Voucher ${result.voucher_number}`
              : "Pago recibido",
          })
        } else {
          const refreshed = await getSale(sale!.id)
          if (cancelled) return
          applySale(refreshed)
          setStep("payment")
          toast.message("Pago pendiente", {
            description: "Nave todavía no confirmó el cobro. No hace falta abrir otro checkout.",
          })
        }
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        setErrorMessage(message)
        setStep("payment")
        toast.error("No se pudo confirmar el pago", { description: message })
      }
    }

    runConfirm()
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
  } = useSaleLocationCatalog("terrawind", holderCountryId)

  const updatePassenger = (index: number, patch: Partial<PassengerForm>) => {
    setPassengers((prev) =>
      prev.map((p, i) => {
        if (i !== index) return p
        const next = { ...p, ...patch }
        if (patch.country_id && patch.country_id !== p.country_id) {
          next.province_id = ""
        }
        return next
      })
    )
  }

  const quotedAges = sale?.quoted_ages?.length ? sale.quoted_ages : fallbackAges
  const departureForAges = sale?.departure_date || departureDate

  const validatePassengers = (): boolean => {
    const errors: Record<string, string> = {}
    const docs = new Set<string>()

    if (!emergency.first_name.trim()) errors["emergency.first_name"] = "Requerido"
    if (!emergency.last_name.trim()) errors["emergency.last_name"] = "Requerido"
    if (!emergency.phone.trim()) errors["emergency.phone"] = "Requerido"
    if (!emergency.email.trim()) errors["emergency.email"] = "Requerido"

    if (quotedAges.length > 0 && passengers.length !== quotedAges.length) {
      errors.ages = "La cantidad de pasajeros tiene que coincidir con la cotización"
    }

    const computedAges: number[] = []

    passengers.forEach((p, index) => {
      const prefix = `p.${index}`
      if (!p.first_name.trim()) errors[`${prefix}.first_name`] = "Requerido"
      if (!p.last_name.trim()) errors[`${prefix}.last_name`] = "Requerido"
      if (!p.birth_date) errors[`${prefix}.birth_date`] = "Requerido"
      if (!p.gender) errors[`${prefix}.gender`] = "Requerido"
      if (!p.document_number.trim()) errors[`${prefix}.document_number`] = "Requerido"
      if (!p.email.trim()) errors[`${prefix}.email`] = "Requerido"
      if (!p.phone.trim()) errors[`${prefix}.phone`] = "Requerido"

      if (p.birth_date && departureForAges) {
        const age = ageOnDate(p.birth_date, departureForAges)
        if (age === null || age < 0) {
          errors[`${prefix}.birth_date`] = "Fecha inválida"
        } else {
          computedAges.push(age)
          if (typeof p.quotedAge === "number" && age !== p.quotedAge) {
            errors[`${prefix}.birth_date`] =
              `A la fecha de salida tiene que tener ${p.quotedAge} años`
          }
        }
      }

      const docKey = `${p.document_type}:${p.document_number.trim().toLowerCase()}`
      if (p.document_number.trim()) {
        if (docs.has(docKey)) {
          errors[`${prefix}.document_number`] = "Documento duplicado"
        }
        docs.add(docKey)
      }

      if (p.is_holder) {
        if (!p.country_id) errors[`${prefix}.country_id`] = "Requerido"
        if (!p.province_id) errors[`${prefix}.province_id`] = "Requerido"
        if (!p.street.trim()) errors[`${prefix}.street`] = "Requerido"
        if (!p.street_number.trim()) errors[`${prefix}.street_number`] = "Requerido"
        if (!p.city.trim()) errors[`${prefix}.city`] = "Requerido"
      }
    })

    if (
      !errors.ages &&
      quotedAges.length > 0 &&
      computedAges.length === passengers.length &&
      !sameAgeMultiset(computedAges, quotedAges)
    ) {
      errors.ages = "Las edades a la fecha de salida no coinciden con la cotización"
    }

    const holders = passengers.filter((p) => p.is_holder)
    if (holders.length !== 1) {
      errors.holder = "Debe haber exactamente un titular"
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
        gender: p.gender as TerrawindGender,
        email: p.email.trim(),
        phone: p.phone.trim(),
      }
      if (p.is_holder) {
        base.country_id = p.country_id
        base.province_id = p.province_id
        base.province = provinceName(p.province_id)
        base.country = countryName(p.country_id)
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
        emission_status:
          passengersResult.emission_status || refreshed.emission_status,
        passengers: passengersResult.passengers || refreshed.passengers,
        emergency_contact:
          passengersResult.emergency_contact || refreshed.emergency_contact,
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

  const handleStartPayment = async () => {
    if (!sale?.id) return

    // Hay que abrir la ventana en el click, antes del await: si no, el navegador
    // bloquea el popup. Con "noopener", window.open devuelve null aunque la pestaña
    // se haya abierto, y un fallback con location.assign se llevaba el portal.
    const checkoutWindow = window.open("about:blank", "_blank")
    if (!checkoutWindow) {
      toast.error("No se pudo abrir el checkout", {
        description: "Permití ventanas emergentes para este sitio e intentá de nuevo.",
      })
      return
    }

    const goToCheckout = (url: string) => {
      checkoutWindow.location.href = url
      try {
        checkoutWindow.opener = null
      } catch {
        /* la ventana de pago ya no es accesible desde el portal */
      }
      toast.message("Checkout abierto", {
        description: "Se abrió en otra ventana. Esta queda en el portal para confirmar el pago.",
      })
    }

    setSubmittingPayment(true)
    try {
      if (sale.checkout_url && sale.payment_status === "pending") {
        goToCheckout(sale.checkout_url)
        return
      }

      const urls = buildSalePaymentReturnUrls(sale.id)
      const result = await createSalePayment(sale.id, {
        payment_method_id: TERRAWIND_PAYMENT_METHOD_ID,
        ...urls,
      })
      const refreshed = await getSale(sale.id)
      applySale(refreshed)
      goToCheckout(result.checkout_url)
    } catch (err) {
      checkoutWindow.close()
      toast.error("No se pudo abrir el pago", {
        description: getApiErrorMessage(err),
      })
    } finally {
      setSubmittingPayment(false)
    }
  }

  const handleRetryConfirm = async () => {
    if (!sale?.id) return
    setStep("confirming")
  }

  if (step === "loading" || step === "confirming") {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">
            {step === "confirming"
              ? "Confirmando el pago con Nave…"
              : "Preparando emisión Terrawind…"}
          </p>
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
    const voucherUrl = confirmResult?.voucher_url || sale?.voucher_url
    return (
      <Card className="border-emerald-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-emerald-700">
            <CheckCircle2 className="h-5 w-5" />
            Emisión completada
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {sale && (
            <p className="text-sm text-muted-foreground">
              Total cobrado:{" "}
              <span className="font-semibold text-foreground">
                {formatAmount(sale.amount, sale.currency)}
              </span>
            </p>
          )}
          {voucherNumber && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <p className="text-xs text-muted-foreground">Nº de voucher</p>
              <p className="font-mono font-medium">{voucherNumber}</p>
            </div>
          )}
          {voucherUrl ? (
            <a href={voucherUrl} target="_blank" rel="noopener noreferrer">
              <Button className="w-full sm:w-auto gap-2">
                <ExternalLink className="h-4 w-4" />
                Ver voucher
              </Button>
            </a>
          ) : (
            <p className="text-xs text-muted-foreground">
              El voucher estará disponible en cuanto Terrawind lo publique en la venta.
            </p>
          )}
        </CardContent>
      </Card>
    )
  }

  if (step === "payment") {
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
              Pago con Nave
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              El cobro lo procesa Nave. El checkout se abre en otra ventana para que no
              salgas del portal. Cuando termines, usá “Ya pagué — confirmar”.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {sale && (
              <div className="rounded-lg bg-primary/8 border border-primary/15 p-3">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Importe
                </p>
                <p className="text-2xl font-bold">{formatAmount(sale.amount, sale.currency)}</p>
              </div>
            )}

            {sale?.checkout_url && sale.payment_status === "pending" && (
              <p className="text-xs text-muted-foreground">
                Ya hay un checkout pendiente. Se reutilizará la misma URL (no se abre otro cobro).
              </p>
            )}

            <EmissionPaymentActions
              onBackToPassengers={() => setStep("passengers")}
              backDisabled={submittingPayment}
            >
              <Button onClick={() => void handleStartPayment()} disabled={submittingPayment} className="gap-2">
                {submittingPayment ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ExternalLink className="h-4 w-4" />
                )}
                {submittingPayment ? "Generando link…" : "Ir a pagar"}
              </Button>
              {sale?.payment_status === "pending" && (
                <Button
                  variant="secondary"
                  onClick={() => void handleRetryConfirm()}
                  disabled={submittingPayment}
                >
                  Ya pagué — confirmar
                </Button>
              )}
              {sale?.checkout_url && (
                <Button
                  variant="outline"
                  onClick={() => void handleCopyCheckout()}
                  disabled={submittingPayment}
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
        <div className="flex items-center gap-2 flex-wrap text-sm">
          <Badge variant="outline">{emissionStatusLabel(sale.emission_status)}</Badge>
          <span className="font-semibold tabular-nums">
            {formatAmount(sale.amount, sale.currency)}
          </span>
        </div>
      )}

      {fieldErrors.ages && (
        <p className="text-sm text-destructive">{fieldErrors.ages}</p>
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
              <Label>Género</Label>
              <Select
                value={p.gender || undefined}
                onValueChange={(v) =>
                  updatePassenger(index, { gender: v as TerrawindGender })
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Seleccioná" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="m">Masculino</SelectItem>
                  <SelectItem value="f">Femenino</SelectItem>
                </SelectContent>
              </Select>
              {fieldErrors[`p.${index}.gender`] && (
                <p className="text-xs text-destructive">{fieldErrors[`p.${index}.gender`]}</p>
              )}
            </div>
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
                  {documentTypes.length > 0
                    ? documentTypes.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.name}
                        </SelectItem>
                      ))
                    : (
                        <>
                          <SelectItem value="dni">{TERRAWIND_DOCUMENT_LABELS.dni}</SelectItem>
                          <SelectItem value="passport">
                            {TERRAWIND_DOCUMENT_LABELS.passport}
                          </SelectItem>
                          <SelectItem value="cuit">{TERRAWIND_DOCUMENT_LABELS.cuit}</SelectItem>
                        </>
                      )}
                </SelectContent>
              </Select>
            </div>
            <Field
              label="Nº de documento"
              error={fieldErrors[`p.${index}.document_number`]}
              value={p.document_number}
              onChange={(v) => updatePassenger(index, { document_number: v })}
            />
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

            {p.is_holder && (
              <>
                <SaleLocationSelects
                  countries={countries}
                  provinces={provinces}
                  loadingCountries={loadingCountries}
                  loadingProvinces={loadingProvinces}
                  provinceRequired={provinceRequired}
                  value={{
                    country_id: p.country_id,
                    country: "",
                    province_id: p.province_id,
                    province: "",
                  }}
                  onChange={(next) =>
                    updatePassenger(index, {
                      country_id: next.country_id ?? p.country_id,
                      province_id:
                        next.province_id !== undefined ? next.province_id : p.province_id,
                    })
                  }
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
          id="tw-promos"
          checked={receivePromotions}
          onCheckedChange={(v) => setReceivePromotions(v === true)}
        />
        <Label htmlFor="tw-promos" className="text-sm font-normal cursor-pointer">
          Quiero recibir promociones
        </Label>
      </div>

      {fieldErrors.holder && (
        <p className="text-sm text-destructive">{fieldErrors.holder}</p>
      )}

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

function mapDocumentCatalog(items: TerrawindDocumentTypeItem[]) {
  const seen = new Set<SaleDocumentType>()
  const mapped: { id: SaleDocumentType; name: string }[] = []
  for (const item of items) {
    const id =
      normalizeTerrawindDocumentType(item.id) ||
      normalizeTerrawindDocumentType(item.name) ||
      normalizeTerrawindDocumentType(item.code)
    if (!id || seen.has(id)) continue
    seen.add(id)
    mapped.push({ id, name: item.name || TERRAWIND_DOCUMENT_LABELS[id] })
  }
  return mapped
}

function safeQuoteId(plan: SelectedPlan): string {
  try {
    return resolveTerrawindQuoteId(plan)
  } catch {
    return ""
  }
}

function safeSnapshot(plan: SelectedPlan, quotationData: QuotationData) {
  try {
    return buildTerrawindQuoteSnapshot(plan, quotationData)
  } catch {
    return null
  }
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
