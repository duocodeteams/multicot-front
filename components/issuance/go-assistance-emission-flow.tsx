"use client"

/**
 * Flujo GoAssistance: create con quote snapshot → pasajeros + condición fiscal →
 * medios dinámicos GO → checkout_url → confirm (+ encrypted_url si viene).
 * Sin simulate.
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
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toast } from "sonner"
import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import type {
  Sale,
  SaleCatalogItem,
  SaleDocumentType,
  SaleEmergencyContact,
  SalePassenger,
  SalePassengersResponse,
  SalePaymentMethod,
  SalePaymentReturnStatus,
} from "@/lib/issuance/sales-types"
import { GO_ASSISTANCE_CUIT_FISCAL_IDS } from "@/lib/issuance/go-assistance-types"
import {
  buildGoAssistanceQuoteSnapshot,
  clearGoAssistanceReturnParamsFromUrl,
  goAssistanceStorageKey,
  readGoEncryptedUrlFromLocation,
  resolveGoAssistanceQuoteId,
  saveGoAssistanceSaleContext,
} from "@/lib/issuance/go-assistance-session"
import {
  buildSalePaymentReturnUrls,
  confirmSalePayment,
  createSalePayment,
  getSale,
  getSaleFiscalConditions,
  openOrResumeSale,
  openSaleVoucherPdf,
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
  gender: "" | "m" | "f"
  email: string
  phone: string
  country_id: string
  province_id: string
  street: string
  street_number: string
  city: string
  quotedAge?: number
}

type GoAssistanceEmissionFlowProps = {
  quoteId?: string
  plan?: SelectedPlan | null
  quotationData?: QuotationData | null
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
    country_id: "",
    province_id: "",
    street: "",
    street_number: "",
    city: "",
    quotedAge,
  }
}

function suggestedBirthDate(age: number, departureDate: string): string {
  const dep = departureDate ? new Date(departureDate) : new Date()
  if (Number.isNaN(dep.getTime())) {
    const y = new Date().getFullYear() - age
    return `${y}-01-01`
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
      gender: p.gender === "m" || p.gender === "f" ? p.gender : "",
      email: p.email ?? "",
      phone: p.phone ?? "",
      country_id: p.country_id ?? "",
      province_id: p.province_id ?? "",
      street: p.street ?? "",
      street_number: p.street_number ?? "",
      city: p.city ?? "",
    }))
  }

  const ages = sale.quoted_ages?.length ? sale.quoted_ages : fallbackAges
  if (ages.length === 0) return [blankPassenger(true)]

  return ages.slice(0, 5).map((age, index) => ({
    ...blankPassenger(index === 0, age),
    birth_date: suggestedBirthDate(age, departureDate || sale.departure_date || ""),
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

function financingLabel(dues?: number | null, id?: string) {
  const n = dues ?? (id ? Number(id) : NaN)
  if (!Number.isFinite(n)) return id || "Cuotas"
  return `${n} cuota${n === 1 ? "" : "s"}`
}

const PAYMENT_GROUP_ORDER = [
  "Tarjeta de Crédito",
  "Tarjeta de Débito",
  "Pago Offline",
] as const

const PAYMENT_GROUP_LABELS: Record<string, string> = {
  "Tarjeta de Crédito": "Tarjeta de crédito",
  "Tarjeta de Débito": "Tarjeta de débito",
  "Pago Offline": "Efectivo / offline",
}

function paymentGroupKey(method: SalePaymentMethod): string {
  return (method.group || "").trim() || "Otros"
}

function paymentGroupLabel(group: string): string {
  return PAYMENT_GROUP_LABELS[group] || group
}

function paymentMethodLabel(method: SalePaymentMethod): string {
  const name = (method.name || method.code || "Medio de pago").trim()
  const provider = (method.provider || "").trim()
  const withProvider = provider && !name.toLowerCase().includes(provider.toLowerCase())
    ? `${name} · ${provider}`
    : name
  return method.requires_financing ? `${withProvider} (con cuotas)` : withProvider
}

function groupPaymentMethods(
  methods: SalePaymentMethod[]
): { group: string; label: string; methods: SalePaymentMethod[] }[] {
  const buckets = new Map<string, SalePaymentMethod[]>()
  for (const method of methods) {
    const key = paymentGroupKey(method)
    const list = buckets.get(key)
    if (list) list.push(method)
    else buckets.set(key, [method])
  }

  const orderedKeys = [
    ...PAYMENT_GROUP_ORDER.filter((key) => buckets.has(key)),
    ...[...buckets.keys()]
      .filter((key) => !(PAYMENT_GROUP_ORDER as readonly string[]).includes(key))
      .sort((a, b) => a.localeCompare(b, "es")),
  ]

  return orderedKeys.map((group) => ({
    group,
    label: paymentGroupLabel(group),
    methods: buckets.get(group) || [],
  }))
}

export function GoAssistanceEmissionFlow({
  quoteId,
  plan,
  quotationData,
  initialSaleId,
  paymentReturn,
  onSaleAmountChange,
  onBack,
}: GoAssistanceEmissionFlowProps) {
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
  const [fiscalConditions, setFiscalConditions] = useState<SaleCatalogItem[]>([])
  const [situacionFiscalId, setSituacionFiscalId] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [openPassengerIndex, setOpenPassengerIndex] = useState(0)

  useEffect(() => {
    const errorIndex = firstPassengerErrorIndex(fieldErrors)
    if (errorIndex !== null) setOpenPassengerIndex(errorIndex)
  }, [fieldErrors])

  const [paymentMethods, setPaymentMethods] = useState<SalePaymentMethod[]>([])
  const [selectedMethodId, setSelectedMethodId] = useState("")
  const [selectedFinancingId, setSelectedFinancingId] = useState("")

  const [submittingPassengers, setSubmittingPassengers] = useState(false)
  const [submittingPayment, setSubmittingPayment] = useState(false)
  const [encryptedUrl, setEncryptedUrl] = useState<string | null>(null)
  // Ref sync: el boot limpia ?url= de la barra; el confirm no puede depender solo del state.
  const encryptedUrlRef = useRef<string | null>(null)

  const rememberEncryptedUrl = useCallback((value: string | null | undefined) => {
    const next = value?.trim() || null
    if (!next) return
    encryptedUrlRef.current = next
    setEncryptedUrl(next)
  }, [])

  const [confirmResult, setConfirmResult] = useState<{
    payment_received: boolean
    voucher_number?: string | null
    voucher_url?: string | null
  } | null>(null)
  const [openingVoucher, setOpeningVoucher] = useState(false)

  const fallbackAges = (quotationData?.edades ?? [])
    .map((a) => Number(a))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .slice(0, 5)
  const departureDate = quotationData?.desde ?? ""

  const selectedMethod = useMemo(
    () => paymentMethods.find((m) => m.id === selectedMethodId) || null,
    [paymentMethods, selectedMethodId]
  )
  const groupedPaymentMethods = useMemo(
    () => groupPaymentMethods(paymentMethods),
    [paymentMethods]
  )

  const requiresCuit = GO_ASSISTANCE_CUIT_FISCAL_IDS.has(situacionFiscalId)

  const applySale = useCallback(
    (next: Sale) => {
      setSale(next)
      const parsedAmount = Number(next.amount)
      onSaleAmountChange?.(
        Number.isFinite(parsedAmount) ? parsedAmount : null,
        next.currency
      )
      if (next.payment_methods?.length) {
        setPaymentMethods(next.payment_methods)
      }
      if (next.fiscal_conditions?.length) {
        setFiscalConditions(next.fiscal_conditions)
      }

      const resolvedQuoteId =
        quoteId ||
        next.quote_id ||
        (plan ? resolveGoAssistanceQuoteId(plan) : "") ||
        ""
      const resolvedPlan =
        plan ||
        ({
          id: resolvedQuoteId || String(next.id),
          name: next.plan_name || "Plan GoAssistance",
          price: Number(next.amount) || 0,
          pricePerDay: Number(next.amount) || 0,
          priceArs: Number(next.amount) || 0,
          badge: null,
          coverage: [],
          maxCoverage: "—",
          empresaCotizacion: next.company_name || "GoAssistance",
          tarifaTotalUnPago: Number(next.amount) || 0,
          tarifaNeta: Number(next.amount) || 0,
          totalUsd: Number(next.amount) || 0,
        } satisfies SelectedPlan)
      const resolvedQuotation =
        quotationData ||
        ({
          destino: "",
          tipoViaje: "",
          desde: next.departure_date || "",
          hasta: "",
          edades: (next.quoted_ages || []).map(String),
          origen: "AR",
        } satisfies QuotationData)

      const terminal =
        String(next.emission_status) === "issued" ||
        String(next.emission_status) === "cancelled"
      if (resolvedQuoteId && !terminal) {
        const quote = quotationData
          ? buildGoAssistanceQuoteSnapshot(resolvedPlan, resolvedQuotation)
          : null
        persistOpenSale({
          company: "go_assistance",
          quoteId: resolvedQuoteId,
          storageKey: quote
            ? goAssistanceStorageKey(resolvedQuoteId, quote)
            : resolvedQuoteId,
          saleId: next.id,
          plan: resolvedPlan,
          quotationData: resolvedQuotation,
        })
        saveGoAssistanceSaleContext({
          company: "go_assistance",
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

      if (
        returnStatus === "ok" ||
        returnStatus === "pending" ||
        next.payment_status === "pending"
      ) {
        setStep("confirming")
        return
      }

      if (returnStatus === "error") {
        setErrorMessage(
          "El pago no se completó. Podés reintentar el checkout de GoAssistance."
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
          throw new Error(
            "Falta plan/cotización o sale_id para iniciar la emisión GoAssistance"
          )
        }

        // Solo aceptar cipher real de GO (`url` / `encrypted_url`). Nunca el href completo.
        rememberEncryptedUrl(readGoEncryptedUrlFromLocation())

        let next: Sale

        if (plan && quotationData) {
          const resolvedQuoteId = quoteId || resolveGoAssistanceQuoteId(plan)
          const quote = buildGoAssistanceQuoteSnapshot(plan, quotationData)
          next = await openOrResumeSale({
            company: "go_assistance",
            quoteId: resolvedQuoteId,
            storageKey: goAssistanceStorageKey(resolvedQuoteId, quote),
            preferredSaleId: initialSaleId,
            forceNew: !initialSaleId,
            createPayload: {
              company: "go_assistance",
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

        let fiscal = next.fiscal_conditions || []
        if (!fiscal.length) {
          try {
            fiscal = await getSaleFiscalConditions(next.id)
          } catch {
            fiscal = []
          }
        }
        if (!cancelled) {
          setFiscalConditions(fiscal)
          if (fiscal.length === 1) setSituacionFiscalId(fiscal[0].id)
        }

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
        if (next.payment_methods?.length) {
          setPaymentMethods(next.payment_methods)
        }

        resolveStepFromSale(next, paymentReturn)
        if (paymentReturn) clearGoAssistanceReturnParamsFromUrl()
      } catch (err) {
        if (cancelled) return
        const message = getApiErrorMessage(err)
        setErrorMessage(message)
        setStep("error")
        toast.error("No se pudo iniciar la emisión GoAssistance", {
          description: message,
        })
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
        const cipher =
          encryptedUrlRef.current ||
          encryptedUrl ||
          readGoEncryptedUrlFromLocation()
        if (cipher) rememberEncryptedUrl(cipher)
        if (!cipher?.trim()) {
          if (cancelled) return
          setErrorMessage(
            "Falta la referencia de pago de GoAssistance. Volvé desde el link de pago (no confirmes solo desde esta pestaña) e intentá de nuevo."
          )
          setStep("payment")
          toast.error("No se pudo confirmar el pago", {
            description:
              "GO no devolvió la referencia cifrada. Completá el checkout y regresá con el link de retorno.",
          })
          return
        }
        const result = await confirmSalePayment(sale!.id, {
          encryptedUrl: cipher,
        })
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
            description:
              "GoAssistance todavía no confirmó el cobro. Si ya pagaste, esperá un momento o volvé desde el link de retorno.",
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

  // Autoselección de cuotas: si hay una sola, mandarla igual.
  useEffect(() => {
    if (!selectedMethod) {
      setSelectedFinancingId("")
      return
    }
    const options = selectedMethod.financing || []
    if (options.length === 1) {
      setSelectedFinancingId(options[0].id)
      return
    }
    if (
      selectedFinancingId &&
      !options.some((f) => f.id === selectedFinancingId)
    ) {
      setSelectedFinancingId("")
    }
  }, [selectedMethod, selectedFinancingId])

  // RI / Monotributo → sugerir CUIT en todos los pasajeros.
  useEffect(() => {
    if (!requiresCuit) return
    setPassengers((prev) =>
      prev.map((p) =>
        p.document_type === "cuit" ? p : { ...p, document_type: "cuit" }
      )
    )
  }, [requiresCuit])

  const holderCountryId = passengers.find((p) => p.is_holder)?.country_id || ""
  const {
    countries,
    provinces,
    loadingCountries,
    loadingProvinces,
    provinceRequired,
  } = useSaleLocationCatalog("go_assistance", holderCountryId)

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

  const validatePassengers = (): boolean => {
    const errors: Record<string, string> = {}
    const docs = new Set<string>()

    if (!situacionFiscalId) {
      errors.situacion_fiscal_id = "Elegí la condición fiscal"
    }

    if (!emergency.first_name.trim()) errors["emergency.first_name"] = "Requerido"
    if (!emergency.last_name.trim()) errors["emergency.last_name"] = "Requerido"
    if (!emergency.phone.trim()) errors["emergency.phone"] = "Requerido"

    passengers.forEach((p, index) => {
      const prefix = `p.${index}`
      if (!p.first_name.trim()) errors[`${prefix}.first_name`] = "Requerido"
      if (!p.last_name.trim()) errors[`${prefix}.last_name`] = "Requerido"
      if (!p.birth_date) errors[`${prefix}.birth_date`] = "Requerido"
      if (!p.document_number.trim()) errors[`${prefix}.document_number`] = "Requerido"

      if (requiresCuit && p.document_type !== "cuit") {
        errors[`${prefix}.document_type`] = "RI / Monotributo requiere CUIT"
      }

      const docKey = `${p.document_type}:${p.document_number.trim()}`
      if (p.document_number.trim()) {
        if (docs.has(docKey)) {
          errors[`${prefix}.document_number`] = "Documento duplicado"
        }
        docs.add(docKey)
      }

      if (p.is_holder) {
        if (!p.email.trim()) errors[`${prefix}.email`] = "Requerido"
        if (!p.phone.trim()) errors[`${prefix}.phone`] = "Requerido"
        if (!p.country_id) errors[`${prefix}.country_id`] = "Requerido"
        if (provinceRequired && !p.province_id) {
          errors[`${prefix}.province_id`] = "Requerido"
        }
        if (!p.street.trim()) errors[`${prefix}.street`] = "Requerido"
        if (!p.street_number.trim()) errors[`${prefix}.street_number`] = "Requerido"
        if (!p.city.trim()) errors[`${prefix}.city`] = "Requerido"
      }
    })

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
      }
      if (p.gender === "m" || p.gender === "f") {
        base.gender = p.gender
      }
      if (p.is_holder) {
        base.email = p.email.trim()
        base.phone = p.phone.trim()
        base.country_id = p.country_id
        if (p.province_id) {
          base.province_id = p.province_id
          base.province = provinceName(p.province_id)
        }
        base.country = countryName(p.country_id)
        base.street = p.street.trim()
        base.street_number = p.street_number.trim()
        base.city = p.city.trim()
      }
      return base
    })

    setSubmittingPassengers(true)
    try {
      const passengersResult = (await postSalePassengers(sale.id, {
        situacion_fiscal_id: situacionFiscalId,
        receive_promotions: receivePromotions,
        emergency_contact: {
          first_name: emergency.first_name.trim(),
          last_name: emergency.last_name.trim(),
          phone: emergency.phone.trim(),
          email: emergency.email.trim() || "",
        },
        passengers: payloadPassengers,
      })) as SalePassengersResponse
      const refreshed = await getSale(sale.id)
      const methods =
        passengersResult.payment_methods || refreshed.payment_methods || []
      const nextFiscal =
        passengersResult.fiscal_conditions ||
        refreshed.fiscal_conditions ||
        fiscalConditions
      applySale({
        ...refreshed,
        emission_status:
          passengersResult.emission_status || refreshed.emission_status,
        payment_methods: methods,
        passengers: passengersResult.passengers || refreshed.passengers,
        emergency_contact:
          passengersResult.emergency_contact || refreshed.emergency_contact,
        fiscal_conditions: nextFiscal,
      })
      setPaymentMethods(methods)
      if (nextFiscal.length) {
        setFiscalConditions(nextFiscal)
      }
      setSelectedMethodId("")
      setSelectedFinancingId("")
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
        description:
          "Permití ventanas emergentes para este sitio e intentá de nuevo.",
      })
      return false
    }
    toast.message("Checkout abierto", {
      description:
        "Cuando termines de pagar en GoAssistance, volvé acá y confirmá el pago.",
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

  const handleStartPayment = async () => {
    if (!sale?.id) return
    if (!selectedMethodId) {
      toast.error("Elegí un medio de pago")
      return
    }

    const financingOptions = selectedMethod?.financing || []
    const needsFinancingPicker =
      Boolean(selectedMethod?.requires_financing) || financingOptions.length > 1
    if (needsFinancingPicker && !selectedFinancingId) {
      toast.error("Elegí las cuotas")
      return
    }

    // Si hay una sola cuota (aunque sea 1), mandarla igual.
    const financingId =
      selectedFinancingId ||
      (financingOptions.length === 1 ? financingOptions[0].id : undefined)

    setSubmittingPayment(true)
    try {
      if (sale.checkout_url && sale.payment_status === "pending") {
        openCheckoutInNewWindow(sale.checkout_url)
        return
      }

      const urls = buildSalePaymentReturnUrls(sale.id)
      const body: Parameters<typeof createSalePayment>[1] = {
        payment_method_id: selectedMethodId,
        ...urls,
      }
      if (financingId) {
        body.financing_id = financingId
      }

      const result = await createSalePayment(sale.id, body)
      const refreshed = await getSale(sale.id)
      applySale(refreshed)
      openCheckoutInNewWindow(result.checkout_url)
    } catch (err) {
      toast.error("No se pudo abrir el pago", {
        description: getApiErrorMessage(err),
      })
    } finally {
      setSubmittingPayment(false)
    }
  }

  const handleRetryConfirm = async () => {
    if (!sale?.id) return
    const cipher =
      encryptedUrlRef.current || encryptedUrl || readGoEncryptedUrlFromLocation()
    rememberEncryptedUrl(cipher)
    if (!cipher?.trim()) {
      toast.error("Falta la referencia de pago", {
        description:
          "Completá el checkout de GoAssistance y volvé con el link de retorno antes de confirmar.",
      })
      return
    }
    setStep("confirming")
  }

  if (step === "loading" || step === "confirming") {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">
            {step === "confirming"
              ? "Confirmando pago con GoAssistance…"
              : "Preparando emisión GoAssistance…"}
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

  const handleOpenVoucher = async () => {
    if (!sale?.id) return
    const publicUrl = confirmResult?.voucher_url || sale.voucher_url
    if (
      publicUrl &&
      (publicUrl.startsWith("http://") || publicUrl.startsWith("https://"))
    ) {
      window.open(publicUrl, "_blank", "noopener,noreferrer")
      return
    }
    setOpeningVoucher(true)
    try {
      await openSaleVoucherPdf(sale.id, "es")
    } catch (err) {
      toast.error("No se pudo abrir el voucher", {
        description: getApiErrorMessage(err),
      })
    } finally {
      setOpeningVoucher(false)
    }
  }

  if (step === "done") {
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
              Total cobrado por GoAssistance:{" "}
              <span className="font-semibold text-foreground">
                {formatAmount(sale.amount, sale.currency)}
              </span>
            </p>
          )}
          {(confirmResult?.voucher_number || sale?.voucher_number) && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <p className="text-xs text-muted-foreground">Nº de voucher</p>
              <p className="font-mono font-medium">
                {confirmResult?.voucher_number || sale?.voucher_number}
              </p>
            </div>
          )}
          {sale?.id && (
            <Button
              className="w-full sm:w-auto gap-2"
              onClick={() => void handleOpenVoucher()}
              disabled={openingVoucher}
            >
              {openingVoucher ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              {openingVoucher ? "Abriendo…" : "Ver voucher"}
            </Button>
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
              Medio de pago GoAssistance
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              El link de pago de GO se abre en otra pestaña. Al volver, confirmá el pago
              acá. Si el retorno no trae la referencia, abrí de nuevo el checkout y
              regresá con el link de pago.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {sale && (
              <div className="rounded-lg bg-primary/8 border border-primary/15 p-3">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Importe GoAssistance
                </p>
                <p className="text-2xl font-bold">
                  {formatAmount(sale.amount, sale.currency)}
                </p>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label>Método de pago</Label>
              <Select
                value={selectedMethodId}
                onValueChange={(v) => {
                  setSelectedMethodId(v)
                  setSelectedFinancingId("")
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Seleccioná un medio de pago" />
                </SelectTrigger>
                <SelectContent>
                  {groupedPaymentMethods.map((section) => (
                    <SelectGroup key={section.group}>
                      <SelectLabel>{section.label}</SelectLabel>
                      {section.methods.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {paymentMethodLabel(m)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {selectedMethod?.group && (
                <p className="text-xs text-muted-foreground">
                  {paymentGroupLabel(paymentGroupKey(selectedMethod))}
                  {selectedMethod.provider
                    ? ` · procesa ${selectedMethod.provider}`
                    : ""}
                </p>
              )}
              {paymentMethods.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No hay medios de pago web disponibles para esta venta.
                </p>
              )}
            </div>

            {selectedMethod &&
              ((selectedMethod.financing || []).length > 0 ||
                selectedMethod.requires_financing) && (
                <div className="flex flex-col gap-2">
                  <Label>Cuotas</Label>
                  <Select
                    value={selectedFinancingId}
                    onValueChange={setSelectedFinancingId}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccioná cuotas" />
                    </SelectTrigger>
                    <SelectContent>
                      {(selectedMethod.financing || []).map((f) => (
                        <SelectItem key={f.id} value={f.id}>
                          {financingLabel(f.dues, f.id)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

            {sale?.checkout_url && sale.payment_status === "pending" && (
              <p className="text-xs text-muted-foreground">
                Ya hay un checkout pendiente. Se reutilizará la misma URL (no se abre
                otro cobro).
              </p>
            )}

            <EmissionPaymentActions
              onBackToPassengers={() => setStep("passengers")}
              backDisabled={submittingPayment}
            >
              <Button
                onClick={() => void handleStartPayment()}
                disabled={submittingPayment || paymentMethods.length === 0}
                className="gap-2"
              >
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

  // passengers step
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

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Condición fiscal</CardTitle>
          <p className="text-xs text-muted-foreground">
            Corresponde a la condición fiscal de quien va a pagar (no necesariamente
            de los pasajeros). Obligatoria para emitir con GoAssistance. RI /
            Monotributo suelen exigir CUIT.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Label>Situación fiscal de quien paga</Label>
          <Select value={situacionFiscalId} onValueChange={setSituacionFiscalId}>
            <SelectTrigger>
              <SelectValue placeholder="Seleccioná la condición de quien paga" />
            </SelectTrigger>
            <SelectContent>
              {fiscalConditions.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fieldErrors.situacion_fiscal_id && (
            <p className="text-xs text-destructive">
              {fieldErrors.situacion_fiscal_id}
            </p>
          )}
          {fiscalConditions.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No se recibió el catálogo fiscal. Probá retomar la venta o contactá
              soporte.
            </p>
          )}
        </CardContent>
      </Card>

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
                  updatePassenger(index, {
                    document_type: v as SaleDocumentType,
                  })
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
              {fieldErrors[`p.${index}.document_type`] && (
                <p className="text-xs text-destructive">
                  {fieldErrors[`p.${index}.document_type`]}
                </p>
              )}
            </div>
            <Field
              label="Nº de documento"
              error={fieldErrors[`p.${index}.document_number`]}
              value={p.document_number}
              onChange={(v) => updatePassenger(index, { document_number: v })}
            />
            <div className="flex flex-col gap-1.5">
              <Label>Género (opcional)</Label>
              <Select
                value={p.gender || "unset"}
                onValueChange={(v) =>
                  updatePassenger(index, {
                    gender: v === "unset" ? "" : (v as "m" | "f"),
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Sin especificar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">Sin especificar</SelectItem>
                  <SelectItem value="m">Masculino</SelectItem>
                  <SelectItem value="f">Femenino</SelectItem>
                </SelectContent>
              </Select>
            </div>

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
                    country: "",
                    province_id: p.province_id,
                    province: "",
                  }}
                  onChange={(next) =>
                    updatePassenger(index, {
                      country_id: next.country_id ?? p.country_id,
                      province_id:
                        next.province_id !== undefined
                          ? next.province_id
                          : p.province_id,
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
            label="Email (opcional)"
            type="email"
            error={fieldErrors["emergency.email"]}
            value={emergency.email}
            onChange={(v) => setEmergency((e) => ({ ...e, email: v }))}
          />
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Checkbox
          id="go-promos"
          checked={receivePromotions}
          onCheckedChange={(v) => setReceivePromotions(v === true)}
        />
        <Label htmlFor="go-promos" className="text-sm font-normal cursor-pointer">
          Quiero recibir promociones
        </Label>
      </div>

      {fieldErrors.holder && (
        <p className="text-sm text-destructive">{fieldErrors.holder}</p>
      )}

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
