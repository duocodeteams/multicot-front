"use client"

/**
 * Emisión WhatsApp (Universal / Cardinal).
 * Sí crea la venta y guarda pasajeros en el backend.
 * No genera link de pago ni confirma emisión: cierra con resumen + WhatsApp.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  MessageCircle,
  CheckCircle2,
  ArrowLeft,
  AlertCircle,
  Loader2,
  Copy,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  EmissionPassengerSection,
  firstPassengerErrorIndex,
  passengerHasErrors,
} from "@/components/issuance/emission-passenger-section"
import { SaleLocationSelects } from "@/components/issuance/sale-location-selects"
import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import type {
  Sale,
  SaleCompanySlug,
  SaleDocumentType,
  SaleEmergencyContact,
  SalePassenger,
} from "@/lib/issuance/sales-types"
import { useAuth } from "@/lib/auth-context"
import { useSaleLocationCatalog } from "@/hooks/use-sale-location-catalog"
import { getApiErrorStatus } from "@/lib/api"
import {
  getSale,
  openOrResumeSale,
  postSalePassengers,
} from "@/lib/services"
import { clearOpenSaleBySaleId, persistOpenSale } from "@/lib/issuance/sale-persistence"
import {
  buildUniversalQuoteSnapshot,
  clearUniversalSaleContext,
  resolveUniversalQuoteId,
  saveUniversalSaleContext,
} from "@/lib/issuance/universal-session"
import {
  buildCardinalQuoteSnapshot,
  clearCardinalSaleContext,
  resolveCardinalQuoteId,
  saveCardinalSaleContext,
} from "@/lib/issuance/cardinal-session"
import {
  buildEmissionSummary,
  buildEmissionWhatsAppMessage,
  getEmissionWhatsAppUrl,
  type BuildEmissionWhatsAppMessageInput,
  type WhatsAppEmissionPassenger,
} from "@/lib/issuance/whatsapp-emission"

type WhatsAppSaleCompany = Extract<SaleCompanySlug, "universal" | "cardinal">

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

type Step = "loading" | "passengers" | "error"

type WhatsAppEmissionFlowProps = {
  company: WhatsAppSaleCompany
  companyLabel?: string
  /** Requeridos al abrir desde cotización. Opcionales al retomar solo con saleId. */
  plan?: SelectedPlan | null
  quotationData?: QuotationData | null
  initialSaleId?: string | null
  onSaleAmountChange?: (amount: number | null, currency?: string) => void
  onBack?: () => void
}

function quotationFromSale(sale: Sale): QuotationData {
  const trip = String(sale.trip_type || "").toLowerCase()
  const tipoViaje =
    trip.includes("multi")
      ? sale.days_range === 60
        ? "MULTI_TRIP60"
        : sale.days_range === 90
          ? "MULTI_TRIP90"
          : "MULTI_TRIP30"
      : "ONE_TRIP"

  return {
    destino: sale.destination_id != null ? String(sale.destination_id) : "",
    tipoViaje,
    desde: sale.departure_date || "",
    hasta: sale.return_date || "",
    edades: (sale.quoted_ages || []).map(String),
    origen: (sale.origin || "AR").toUpperCase(),
  }
}

function planFromSale(sale: Sale, companyLabel: string): SelectedPlan {
  const amount = Number(sale.amount)
  const safeAmount = Number.isFinite(amount) ? amount : 0
  const currency = String(sale.currency || "USD").toUpperCase()
  const exchange =
    sale.exchange_rate != null && Number.isFinite(Number(sale.exchange_rate))
      ? Number(sale.exchange_rate)
      : undefined

  return {
    id: sale.quote_id || sale.id,
    planId: sale.plan_id ?? sale.external_plan_id ?? undefined,
    name: sale.plan_name || "Plan",
    price: safeAmount,
    pricePerDay: 0,
    priceUsd: currency === "USD" ? safeAmount : undefined,
    priceArs: currency === "ARS" ? safeAmount : undefined,
    finalRateUsd: currency === "USD" ? safeAmount : undefined,
    finalRateLocal: currency === "ARS" ? safeAmount : undefined,
    exchange_rate: exchange,
    badge: null,
    coverage: [],
    maxCoverage: "—",
    empresaCotizacion: sale.company_name || companyLabel,
    tarifaTotalUnPago: safeAmount,
    tarifaNeta: safeAmount,
    totalUsd: currency === "USD" ? safeAmount : 0,
  }
}

const PLACEHOLDER_EMAIL = "correo@correo.com"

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

function isRealEmail(value: string): boolean {
  const email = value.trim().toLowerCase()
  if (!email || email === PLACEHOLDER_EMAIL) return false
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function getApiErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return "Ocurrió un error"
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

function toWhatsAppPassengers(passengers: PassengerForm[]): WhatsAppEmissionPassenger[] {
  return passengers.map((passenger) => ({
    is_holder: passenger.is_holder,
    first_name: passenger.first_name.trim(),
    last_name: passenger.last_name.trim(),
    birth_date: passenger.birth_date,
    document_type: passenger.document_type,
    document_number: passenger.document_number.trim(),
    email: passenger.email.trim(),
    phone: passenger.phone.trim(),
    country: passenger.country.trim(),
    province: passenger.province.trim(),
    street: passenger.street.trim(),
    street_number: passenger.street_number.trim(),
    city: passenger.city.trim(),
  }))
}

export function WhatsAppEmissionFlow({
  company,
  companyLabel: companyLabelProp,
  plan: planProp,
  quotationData: quotationProp,
  initialSaleId,
  onSaleAmountChange,
  onBack,
}: WhatsAppEmissionFlowProps) {
  const { user } = useAuth()
  const [step, setStep] = useState<Step>("loading")
  const [sale, setSale] = useState<Sale | null>(null)
  const [resolvedPlan, setResolvedPlan] = useState<SelectedPlan | null>(planProp ?? null)
  const [resolvedQuotation, setResolvedQuotation] = useState<QuotationData | null>(
    quotationProp ?? null
  )
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [done, setDone] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [openPassengerIndex, setOpenPassengerIndex] = useState(0)
  const [receivePromotions, setReceivePromotions] = useState(false)
  const [emergency, setEmergency] = useState<SaleEmergencyContact>({
    first_name: "",
    last_name: "",
    phone: "",
    email: "",
  })
  const [passengers, setPassengers] = useState<PassengerForm[]>([])

  const companyLabel =
    companyLabelProp ||
    resolvedPlan?.empresaCotizacion ||
    (company === "universal" ? "Universal Assistance" : "Cardinal Assistance")

  const fallbackAges = (resolvedQuotation?.edades ?? [])
    .map((age) => Number(age))
    .filter((age) => Number.isFinite(age) && age >= 0)
  const departureDate = resolvedQuotation?.desde ?? ""

  const applySale = useCallback(
    (next: Sale, planForPersist: SelectedPlan, quotationForPersist: QuotationData) => {
      setSale(next)
      const parsedAmount = Number(next.amount)
      onSaleAmountChange?.(Number.isFinite(parsedAmount) ? parsedAmount : null, next.currency)

      const quoteId =
        company === "universal"
          ? resolveUniversalQuoteId(planForPersist)
          : resolveCardinalQuoteId(planForPersist)
      const storageKey = quoteId || String(next.quote_id || next.id)
      const terminal =
        String(next.emission_status) === "issued" || String(next.emission_status) === "cancelled"
      if (terminal) {
        clearOpenSaleBySaleId(next.id)
        if (company === "universal") clearUniversalSaleContext()
        else clearCardinalSaleContext()
        return
      }

      persistOpenSale({
        company,
        quoteId: storageKey,
        storageKey,
        saleId: next.id,
        plan: planForPersist,
        quotationData: quotationForPersist,
      })
      if (company === "universal") {
        saveUniversalSaleContext({
          company: "universal",
          saleId: String(next.id),
          quoteId: storageKey,
          plan: planForPersist,
          quotationData: quotationForPersist,
        })
      } else {
        saveCardinalSaleContext({
          company: "cardinal",
          saleId: String(next.id),
          quoteId: storageKey,
          plan: planForPersist,
          quotationData: quotationForPersist,
        })
      }
    },
    [company, onSaleAmountChange]
  )

  useEffect(() => {
    let cancelled = false

    async function boot() {
      setStep("loading")
      setErrorMessage(null)
      try {
        // Retomar solo con sale_id (Mis ventas / admin): no abrir pago.
        if (initialSaleId && (!planProp || !quotationProp)) {
          const next = await getSale(initialSaleId)
          if (cancelled) return
          const label =
            companyLabelProp ||
            next.company_name ||
            (company === "universal" ? "Universal Assistance" : "Cardinal Assistance")
          const planFromResume = planFromSale(next, label)
          const quotationFromResume = quotationFromSale(next)
          setResolvedPlan(planFromResume)
          setResolvedQuotation(quotationFromResume)
          applySale(next, planFromResume, quotationFromResume)
          setPassengers(
            mapSalePassengersToForm(
              next,
              (next.quoted_ages || []).filter((age) => Number.isFinite(age)),
              next.departure_date || ""
            )
          )
          if (next.emergency_contact) setEmergency(next.emergency_contact)
          if (next.receive_promotions) setReceivePromotions(true)
          setStep("passengers")
          return
        }

        if (!planProp || !quotationProp) {
          throw new Error("Faltan el plan o la cotización para abrir la venta.")
        }

        setResolvedPlan(planProp)
        setResolvedQuotation(quotationProp)

        const quoteId =
          company === "universal"
            ? resolveUniversalQuoteId(planProp)
            : resolveCardinalQuoteId(planProp)
        if (!quoteId) {
          throw new Error("Falta el identificador del plan para abrir la venta.")
        }

        const quote =
          company === "universal"
            ? buildUniversalQuoteSnapshot(planProp, quotationProp)
            : buildCardinalQuoteSnapshot(planProp, quotationProp)

        const next = await openOrResumeSale({
          company,
          quoteId,
          storageKey: quoteId,
          preferredSaleId: initialSaleId,
          forceNew: !initialSaleId,
          createPayload:
            company === "universal"
              ? {
                  company: "universal",
                  quote_id: quoteId,
                  quote,
                }
              : {
                  company: "cardinal",
                  quote_id: quoteId,
                  quote,
                },
          plan: planProp,
          quotationData: quotationProp,
        })
        if (cancelled) return
        applySale(next, planProp, quotationProp)
        const ages = (quotationProp.edades ?? [])
          .map((age) => Number(age))
          .filter((age) => Number.isFinite(age) && age >= 0)
        setPassengers(mapSalePassengersToForm(next, ages, quotationProp.desde || ""))
        if (next.emergency_contact) setEmergency(next.emergency_contact)
        setStep("passengers")
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        setErrorMessage(message)
        setStep("error")
        toast.error(`No se pudo iniciar la venta de ${companyLabel}`, {
          description: message,
        })
      }
    }

    void boot()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company, initialSaleId, planProp?.id])

  useEffect(() => {
    const errorIndex = firstPassengerErrorIndex(fieldErrors)
    if (errorIndex !== null) setOpenPassengerIndex(errorIndex)
  }, [fieldErrors])

  const holderCountryId = passengers.find((passenger) => passenger.is_holder)?.country_id || "AR"
  const { countries, provinces, loadingCountries, loadingProvinces, provinceRequired } =
    useSaleLocationCatalog(company, holderCountryId)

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

  const validate = (): boolean => {
    const errors: Record<string, string> = {}
    const documents = new Set<string>()

    if (!emergency.first_name.trim()) errors["emergency.first_name"] = "Requerido"
    if (!emergency.last_name.trim()) errors["emergency.last_name"] = "Requerido"
    if (!emergency.phone.trim()) errors["emergency.phone"] = "Requerido"
    if (!isRealEmail(emergency.email)) errors["emergency.email"] = "Email real requerido"

    passengers.forEach((passenger, index) => {
      const prefix = `p.${index}`
      if (!passenger.first_name.trim()) errors[`${prefix}.first_name`] = "Requerido"
      if (!passenger.last_name.trim()) errors[`${prefix}.last_name`] = "Requerido"
      if (!passenger.birth_date) errors[`${prefix}.birth_date`] = "Requerido"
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
        if (provinceRequired && !passenger.province_id.trim()) {
          errors[`${prefix}.province_id`] = "Requerido"
        }
        if (!passenger.street.trim()) errors[`${prefix}.street`] = "Requerido"
        if (!passenger.street_number.trim()) errors[`${prefix}.street_number`] = "Requerido"
        if (!passenger.city.trim()) errors[`${prefix}.city`] = "Requerido"
      }
    })

    if (passengers.filter((passenger) => passenger.is_holder).length !== 1) {
      errors.holder = "Tiene que haber un solo titular"
    }

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  const messageInput = useMemo<BuildEmissionWhatsAppMessageInput | null>(() => {
    if (!resolvedPlan || !resolvedQuotation) return null
    return {
      companyLabel,
      plan: resolvedPlan,
      quotationData: resolvedQuotation,
      requester: user,
      passengers: toWhatsAppPassengers(passengers),
      emergency: {
        first_name: emergency.first_name.trim(),
        last_name: emergency.last_name.trim(),
        phone: emergency.phone.trim(),
        email: emergency.email.trim(),
      },
      receivePromotions,
    }
  }, [
    companyLabel,
    resolvedPlan,
    resolvedQuotation,
    user,
    passengers,
    emergency,
    receivePromotions,
  ])

  const summarySections = useMemo(
    () =>
      reviewOpen || done
        ? messageInput
          ? buildEmissionSummary(messageInput)
          : []
        : [],
    [reviewOpen, done, messageInput]
  )

  const whatsappMessage = useMemo(
    () =>
      reviewOpen || done
        ? messageInput
          ? buildEmissionWhatsAppMessage(messageInput)
          : ""
        : "",
    [reviewOpen, done, messageInput]
  )

  const handleRequestReview = async () => {
    if (!sale?.id) {
      toast.error("Todavía no hay una venta abierta")
      return
    }
    if (!validate()) {
      toast.error("Revisá los datos del formulario")
      return
    }

    if (!resolvedPlan || !resolvedQuotation) {
      toast.error("Faltan datos de la venta para armar la solicitud")
      return
    }

    const emissionStatus = String(sale.emission_status || "")
    const passengersAlreadySaved =
      emissionStatus === "passengers_complete" ||
      emissionStatus === "emitting" ||
      emissionStatus === "issued" ||
      emissionStatus === "emission_failed"

    // Retomar desde Mis ventas: la venta ya tiene pasajeros; no reenviar POST.
    if (passengersAlreadySaved) {
      setReviewOpen(true)
      return
    }

    const countryName = (id: string) => countries.find((item) => item.id === id)?.name || ""
    const provinceName = (id: string) => provinces.find((item) => item.id === id)?.name || ""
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

    setSubmitting(true)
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
      applySale(
        {
          ...refreshed,
          emission_status: passengersResult.emission_status || refreshed.emission_status,
          passengers: passengersResult.passengers || refreshed.passengers,
          emergency_contact: passengersResult.emergency_contact || refreshed.emergency_contact,
        },
        resolvedPlan,
        resolvedQuotation
      )
      toast.success("Venta guardada")
      setReviewOpen(true)
    } catch (err) {
      const status = getApiErrorStatus(err)
      const message = getApiErrorMessage(err)
      // Backend ya tiene pasajeros / venta no editable: seguir con WhatsApp.
      if (
        status === 403 ||
        status === 409 ||
        /pasajeros/i.test(message)
      ) {
        setReviewOpen(true)
        toast.message("La venta ya tenía los pasajeros guardados", {
          description: "Continuamos con la solicitud por WhatsApp.",
        })
        return
      }
      toast.error("No se pudieron guardar los pasajeros", {
        description: message,
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleCopyWhatsAppMessage = async () => {
    if (!messageInput) {
      toast.error("Todavía no hay datos para armar el mensaje")
      return false
    }
    const text = buildEmissionWhatsAppMessage(messageInput)
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Mensaje copiado", {
        description: "Pegalo en WhatsApp si el texto no llega con saltos de línea.",
      })
      return true
    } catch {
      toast.error("No se pudo copiar el mensaje")
      return false
    }
  }

  const handleOpenWhatsApp = async () => {
    if (!messageInput) {
      toast.error("Todavía no hay datos para armar el mensaje")
      return
    }
    const text = buildEmissionWhatsAppMessage(messageInput)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      /* si falla el clipboard igual intentamos abrir WhatsApp */
    }

    const url = getEmissionWhatsAppUrl(messageInput)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.target = "_blank"
    anchor.rel = "noopener noreferrer"
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()

    setReviewOpen(false)
    setDone(true)
    toast.success("WhatsApp abierto", {
      description:
        "Si el texto aparece en una sola línea, pegá el mensaje (ya está copiado).",
    })
  }

  if (step === "loading") {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">
            Abriendo la venta de {companyLabel}…
          </p>
        </CardContent>
      </Card>
    )
  }

  if (step === "error") {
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
          {onBack && (
            <Button variant="outline" onClick={onBack} className="w-fit">
              Volver
            </Button>
          )}
        </CardContent>
      </Card>
    )
  }

  if (done) {
    return (
      <Card className="border-emerald-500/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-emerald-700">
            <CheckCircle2 className="h-5 w-5" />
            Venta guardada · solicitud por WhatsApp
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {sale && (
            <p className="text-sm text-muted-foreground">
              Venta #{sale.id} · {formatAmount(sale.amount, sale.currency)}. No se generó link de
              pago ni emisión automática.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setReviewOpen(true)} variant="outline">
              Ver resumen
            </Button>
            <Button onClick={handleOpenWhatsApp} className="gap-2">
              <MessageCircle className="h-4 w-4" />
              Reabrir WhatsApp
            </Button>
            {onBack && (
              <Button variant="ghost" onClick={onBack}>
                Volver a resultados
              </Button>
            )}
          </div>
          <EmissionReviewDialog
            open={reviewOpen}
            onOpenChange={setReviewOpen}
            companyLabel={companyLabel}
            planName={resolvedPlan?.name || companyLabel}
            saleId={sale?.id}
            sections={summarySections}
            whatsappMessage={whatsappMessage}
            onCopyMessage={() => void handleCopyWhatsAppMessage()}
            onConfirm={() => void handleOpenWhatsApp()}
            confirmLabel="Reabrir WhatsApp"
          />
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="border-primary/20 bg-primary/5">
        <CardContent className="flex flex-col gap-2 py-3 text-sm text-muted-foreground">
          <p>
            Modo WhatsApp para{" "}
            <span className="font-medium text-foreground">{companyLabel}</span>: se guarda la venta
            y los pasajeros en el panel. No se genera pago ni emisión automática.
          </p>
          {sale && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">Venta #{sale.id}</Badge>
              <span className="font-semibold tabular-nums text-foreground">
                {formatAmount(sale.amount, sale.currency)}
              </span>
            </div>
          )}
        </CardContent>
      </Card>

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
          id="whatsapp-emission-promos"
          checked={receivePromotions}
          onCheckedChange={(value) => setReceivePromotions(value === true)}
        />
        <Label htmlFor="whatsapp-emission-promos" className="cursor-pointer text-sm font-normal">
          Quiero recibir promociones
        </Label>
      </div>

      {fieldErrors.holder && <p className="text-sm text-destructive">{fieldErrors.holder}</p>}

      <Button
        onClick={() => void handleRequestReview()}
        disabled={submitting || !sale?.id}
        className="h-11 w-full gap-2 self-stretch sm:h-10 sm:w-auto sm:self-start sticky bottom-2 z-10 shadow-md sm:static sm:shadow-none"
      >
        {submitting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <MessageCircle className="h-4 w-4" />
        )}
        Solicitar emisión por WhatsApp
      </Button>

      <EmissionReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        companyLabel={companyLabel}
        planName={resolvedPlan?.name || companyLabel}
        saleId={sale?.id}
        sections={summarySections}
        whatsappMessage={whatsappMessage}
        onCopyMessage={() => void handleCopyWhatsAppMessage()}
        onConfirm={() => void handleOpenWhatsApp()}
        confirmLabel="Abrir WhatsApp"
      />
    </div>
  )
}

function EmissionReviewDialog({
  open,
  onOpenChange,
  companyLabel,
  planName,
  saleId,
  sections,
  whatsappMessage,
  onCopyMessage,
  onConfirm,
  confirmLabel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyLabel: string
  planName: string
  saleId?: string | number | null
  sections: ReturnType<typeof buildEmissionSummary>
  whatsappMessage: string
  onCopyMessage: () => void
  onConfirm: () => void
  confirmLabel: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl gap-0 overflow-hidden p-0 sm:rounded-xl">
        <DialogHeader className="border-b border-border px-5 py-4 text-left">
          <DialogTitle>Revisá la solicitud de emisión</DialogTitle>
          <DialogDescription>
            {companyLabel} · {planName}
            {saleId != null ? ` · Venta #${saleId}` : ""}. Confirmá los datos antes de abrir
            WhatsApp.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[min(60vh,520px)] space-y-4 overflow-y-auto px-5 py-4">
          {sections.map((section) => (
            <section key={section.title} className="rounded-lg border border-border bg-muted/20 p-3">
              <h3 className="mb-2 text-sm font-semibold text-foreground">{section.title}</h3>
              {section.fields.length > 0 && (
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                  {section.fields.map((item) => (
                    <div key={`${section.title}-${item.label}`} className="min-w-0">
                      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {item.label}
                      </dt>
                      <dd className="truncate text-sm text-foreground">{item.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {section.groups?.map((group) => (
                <div
                  key={`${section.title}-${group.title}`}
                  className="mt-3 rounded-md border border-border/70 bg-background/70 p-2.5"
                >
                  <p className="mb-1.5 text-xs font-medium text-foreground">{group.title}</p>
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                    {group.fields.map((item) => (
                      <div key={`${group.title}-${item.label}`} className="min-w-0">
                        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                          {item.label}
                        </dt>
                        <dd className="truncate text-sm text-foreground">{item.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </section>
          ))}

          {whatsappMessage && (
            <section className="rounded-lg border border-border bg-background p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  Mensaje que se envía a WhatsApp
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5"
                  onClick={onCopyMessage}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copiar
                </Button>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                {whatsappMessage}
              </pre>
            </section>
          )}
        </div>

        <DialogFooter className="gap-2 border-t border-border px-5 py-4 sm:flex-row sm:justify-between">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            Volver a editar
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="secondary" onClick={onCopyMessage} className="gap-2">
              <Copy className="h-4 w-4" />
              Copiar mensaje
            </Button>
            <Button onClick={onConfirm} className="gap-2">
              <MessageCircle className="h-4 w-4" />
              {confirmLabel}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
