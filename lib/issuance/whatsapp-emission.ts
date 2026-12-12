import type { QuotationData } from "@/components/quotation-form"
import type { SelectedPlan } from "@/lib/issuance/types"
import { getSupportWhatsAppUrl } from "@/lib/whatsapp"

const DESTINATION_LABELS: Record<string, string> = {
  "1001": "Europa",
  "1004": "Norteamérica",
  "1000": "Latinoamérica",
  "1003": "Resto del Mundo",
  "1002": "Nacional",
}

const TRIP_TYPE_LABELS: Record<string, string> = {
  ONE_TRIP: "Un viaje",
  MULTI_TRIP30: "Multi 30 días",
  MULTI_TRIP60: "Multi 60 días",
  MULTI_TRIP90: "Multi 90 días",
}

function envFlagTrue(value: string | undefined): boolean {
  return String(value ?? "")
    .trim()
    .toLowerCase() === "true"
}

export function isUniversalWhatsAppEmissionEnabled(): boolean {
  return envFlagTrue(process.env.NEXT_PUBLIC_UNIVERSAL_WHATSAPP_EMISSION)
}

export function isCardinalWhatsAppEmissionEnabled(): boolean {
  return envFlagTrue(process.env.NEXT_PUBLIC_CARDINAL_WHATSAPP_EMISSION)
}

function formatMoney(value: number | undefined | null, currency: string): string | null {
  if (value === undefined || value === null || !Number.isFinite(value)) return null
  return `${currency} ${new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)}`
}

function formatExchangeRate(value: number | undefined | null): string | null {
  if (value === undefined || value === null || !Number.isFinite(value)) return null
  // 1 = solo ARS, 2 = solo USD (marcadores del cotizador)
  if (value === 1 || value === 2) return null
  return new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(value)
}

export type WhatsAppEmissionRequester = {
  id?: number | string | null
  email?: string | null
  nombre?: string | null
  userName?: string | null
  telefono?: string | null
  agency_id?: number | null
  agenciaId?: number | null
}

export type WhatsAppEmissionPassenger = {
  is_holder: boolean
  first_name: string
  last_name: string
  birth_date: string
  document_type: string
  document_number: string
  email: string
  phone?: string
  country?: string
  province?: string
  street?: string
  street_number?: string
  city?: string
}

export type WhatsAppEmissionEmergency = {
  first_name: string
  last_name: string
  phone: string
  email: string
}

export type BuildEmissionWhatsAppMessageInput = {
  companyLabel: string
  plan: SelectedPlan
  quotationData: QuotationData
  requester: WhatsAppEmissionRequester | null
  passengers: WhatsAppEmissionPassenger[]
  emergency: WhatsAppEmissionEmergency
  receivePromotions?: boolean
}

export type EmissionSummaryField = {
  label: string
  value: string
}

export type EmissionSummarySection = {
  title: string
  fields: EmissionSummaryField[]
  /** Subbloques (p. ej. cada pasajero). */
  groups?: Array<{ title: string; fields: EmissionSummaryField[] }>
}

function field(
  label: string,
  value: string | number | null | undefined
): EmissionSummaryField | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  return { label, value: text }
}

function compactFields(
  items: Array<EmissionSummaryField | null | undefined>
): EmissionSummaryField[] {
  return items.filter((item): item is EmissionSummaryField => Boolean(item))
}

export function buildEmissionSummary(
  input: BuildEmissionWhatsAppMessageInput
): EmissionSummarySection[] {
  const { companyLabel, plan, quotationData, requester, passengers, emergency } = input
  const agencyId = requester?.agency_id ?? requester?.agenciaId

  const destination =
    DESTINATION_LABELS[quotationData.destino] || quotationData.destino || "—"
  const tripType =
    TRIP_TYPE_LABELS[quotationData.tipoViaje] || quotationData.tipoViaje || "—"

  const usd =
    formatMoney(plan.finalRateUsd ?? plan.priceUsd ?? plan.totalUsd, "USD") ||
    formatMoney(plan.price, plan.priceUsd !== undefined ? "USD" : "ARS")
  const ars = formatMoney(plan.finalRateLocal ?? plan.priceArs, "ARS")
  const exchange = formatExchangeRate(plan.exchange_rate)

  const passengerGroups = passengers.map((passenger, index) => {
    const role = passenger.is_holder ? "Titular" : `Pasajero ${index + 1}`
    const fields = compactFields([
      field("Nombre", `${passenger.first_name} ${passenger.last_name}`.trim()),
      field("Nacimiento", passenger.birth_date),
      field(
        "Documento",
        `${passenger.document_type.toUpperCase()} ${passenger.document_number}`.trim()
      ),
      field("Email", passenger.email),
      passenger.is_holder ? field("Teléfono", passenger.phone) : null,
      passenger.is_holder ? field("País", passenger.country) : null,
      passenger.is_holder ? field("Provincia", passenger.province) : null,
      passenger.is_holder
        ? field(
            "Dirección",
            [passenger.street, passenger.street_number].filter(Boolean).join(" ") || null
          )
        : null,
      passenger.is_holder ? field("Ciudad", passenger.city) : null,
    ])
    return { title: role, fields }
  })

  return [
    {
      title: "Solicitador",
      fields: compactFields([
        field("Nombre", requester?.nombre || requester?.userName),
        field("Email", requester?.email),
        field("Teléfono", requester?.telefono),
        field("Usuario ID", requester?.id),
        field("Agencia ID", agencyId),
      ]),
    },
    {
      title: "Viaje",
      fields: compactFields([
        field("Destino", destination),
        field("Origen", quotationData.origen || "AR"),
        field("Tipo de viaje", tripType),
        field("Salida", quotationData.desde),
        field("Regreso", quotationData.hasta || "N/A (multiviaje)"),
        field("Edades cotizadas", quotationData.edades.join(", ")),
      ]),
    },
    {
      title: "Plan y tarifa",
      fields: compactFields([
        field("Compañía", companyLabel || plan.empresaCotizacion),
        field("Plan", plan.name),
        field("Producto", plan.productName),
        field("Tarifa USD", usd),
        field("Tarifa ARS", ars),
        field("Tipo de cambio", exchange),
        field(
          "Cobertura máx.",
          plan.maxCoverage && plan.maxCoverage !== "—" ? plan.maxCoverage : null
        ),
      ]),
    },
    {
      title: "Formulario",
      fields: compactFields([
        field(
          "Promociones",
          input.receivePromotions ? "Quiere recibir promociones" : null
        ),
      ]),
      groups: [
        ...passengerGroups,
        {
          title: "Contacto de emergencia",
          fields: compactFields([
            field("Nombre", `${emergency.first_name} ${emergency.last_name}`.trim()),
            field("Teléfono", emergency.phone),
            field("Email", emergency.email),
          ]),
        },
      ],
    },
  ]
}

/** Quita * _ ~ que rompen el formato de WhatsApp. */
function waSafe(value: string): string {
  return value
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function formatWaDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return value
  return `${match[3]}/${match[2]}/${match[1]}`
}

/** Una línea por campo. Sin bullets unicode (se aplastan en varios clientes). */
function waField(label: string, value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const text = waSafe(String(value))
  if (!text) return null
  return `${waSafe(label)}: ${text}`
}

function waBlock(title: string, lines: Array<string | null | undefined>): string {
  const body = lines.filter((line): line is string => Boolean(line))
  return [`*${waSafe(title)}*`, ...body].join("\n")
}

/**
 * Mensaje para WhatsApp: ASCII-safe, un campo por línea, bloques separados.
 * Sin emojis ni guiones tipográficos (rompen encoding / saltos en el link).
 */
export function buildEmissionWhatsAppMessage(input: BuildEmissionWhatsAppMessageInput): string {
  const { companyLabel, plan, quotationData, requester, passengers, emergency } = input
  const agencyId = requester?.agency_id ?? requester?.agenciaId
  const company = waSafe(companyLabel || plan.empresaCotizacion)
  const planName = waSafe(plan.name)

  const destination =
    DESTINATION_LABELS[quotationData.destino] || quotationData.destino || "-"
  const tripType =
    TRIP_TYPE_LABELS[quotationData.tipoViaje] || quotationData.tipoViaje || "-"

  const usd =
    formatMoney(plan.finalRateUsd ?? plan.priceUsd ?? plan.totalUsd, "USD") ||
    formatMoney(plan.price, plan.priceUsd !== undefined ? "USD" : "ARS")
  const ars = formatMoney(plan.finalRateLocal ?? plan.priceArs, "ARS")
  const exchange = formatExchangeRate(plan.exchange_rate)

  const pushField = (lines: string[], value: string | null) => {
    if (value) lines.push(value)
  }

  const lines: string[] = [
    "Hola, solicito emision",
    "",
    `Compania: ${company}`,
    `Plan: ${planName}`,
    "",
    "---",
    "",
    waBlock("Solicitador", [
      waField("Nombre", requester?.nombre || requester?.userName),
      waField("Email", requester?.email),
      waField("Telefono", requester?.telefono),
      waField("Usuario ID", requester?.id),
      waField("Agencia ID", agencyId),
    ]),
    "",
    "---",
    "",
    waBlock("Viaje", [
      waField("Destino", destination),
      waField("Origen", quotationData.origen || "AR"),
      waField("Tipo de viaje", tripType),
      waField("Salida", formatWaDate(quotationData.desde)),
      waField(
        "Regreso",
        quotationData.hasta ? formatWaDate(quotationData.hasta) : "N/A (multiviaje)"
      ),
      waField("Edades", quotationData.edades.join(", ")),
    ]),
    "",
    "---",
    "",
    waBlock("Plan y tarifa", [
      waField("Compania", company),
      waField("Plan", planName),
      waField("Producto", plan.productName),
      waField("Tarifa USD", usd),
      waField("Tarifa ARS", ars),
      waField("Tipo de cambio", exchange),
      waField(
        "Cobertura max.",
        plan.maxCoverage && plan.maxCoverage !== "—" ? plan.maxCoverage : null
      ),
    ]),
    "",
    "---",
    "",
    "*Formulario*",
  ]

  passengers.forEach((passenger, index) => {
    const role = passenger.is_holder ? "Titular" : `Pasajero ${index + 1}`
    lines.push("")
    lines.push(`*${waSafe(role)}*`)
    pushField(lines, waField("Nombre", `${passenger.first_name} ${passenger.last_name}`.trim()))
    pushField(lines, waField("Nacimiento", formatWaDate(passenger.birth_date)))
    pushField(
      lines,
      waField(
        "Documento",
        `${passenger.document_type.toUpperCase()} ${passenger.document_number}`.trim()
      )
    )
    pushField(lines, waField("Email", passenger.email))
    if (passenger.is_holder) {
      pushField(lines, waField("Telefono", passenger.phone))
      pushField(lines, waField("Pais", passenger.country))
      pushField(lines, waField("Provincia", passenger.province))
      pushField(
        lines,
        waField(
          "Direccion",
          [passenger.street, passenger.street_number].filter(Boolean).join(" ") || null
        )
      )
      pushField(lines, waField("Ciudad", passenger.city))
    }
  })

  lines.push("")
  lines.push("*Contacto de emergencia*")
  pushField(
    lines,
    waField("Nombre", `${emergency.first_name} ${emergency.last_name}`.trim())
  )
  pushField(lines, waField("Telefono", emergency.phone))
  pushField(lines, waField("Email", emergency.email))
  if (input.receivePromotions) {
    pushField(lines, waField("Promociones", "Si"))
  }

  return lines.join("\n")
}

export function getEmissionWhatsAppUrl(input: BuildEmissionWhatsAppMessageInput): string {
  return getSupportWhatsAppUrl(buildEmissionWhatsAppMessage(input))
}

export function getEmissionWhatsAppMessage(
  input: BuildEmissionWhatsAppMessageInput
): string {
  return buildEmissionWhatsAppMessage(input)
}
