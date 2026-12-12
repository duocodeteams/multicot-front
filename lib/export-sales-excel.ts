import * as XLSX from "xlsx"
import type { SaleResponse } from "@/lib/issuance/sales-types"
import { formatCalendarDateNumeric } from "@/lib/date-utils"

const EMISSION_LABELS: Record<string, string> = {
  product_selected: "Producto seleccionado",
  passengers_complete: "Pasajeros cargados",
  emitting: "Emitiendo",
  issued: "Emitida",
  emission_failed: "Emisión fallida",
  cancelled: "Cancelada",
}

const PAYMENT_LABELS: Record<string, string> = {
  not_started: "Sin cobro",
  pending: "Pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
}

function companyLabel(slug: string): string {
  const raw = String(slug || "").toLowerCase()
  if (raw.includes("universal")) return "Universal"
  if (raw.includes("cardinal")) return "Cardinal"
  if (raw.includes("inter")) return "Inter Assist"
  if (raw.includes("new_travel") || raw.includes("newtravel")) return "New Travel"
  if (raw.includes("omint")) return "Omint"
  if (raw.includes("terra")) return "Terrawind"
  if (raw.includes("go_assistance") || raw.includes("goassistance") || raw === "go") {
    return "GoAssistance"
  }
  return slug || ""
}

function formatCreatedAt(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function formatAmount(amount: number | string | null | undefined): number | "" {
  const n = typeof amount === "number" ? amount : Number(amount)
  return Number.isFinite(n) ? n : ""
}

export type ExportSalesExcelOptions = {
  sales: SaleResponse[]
  agencyNameById?: (agencyId: number | null) => string
  fileName?: string
}

/** Genera y descarga un .xlsx con el listado de ventas (admin). */
export function downloadSalesExcel({
  sales,
  agencyNameById,
  fileName,
}: ExportSalesExcelOptions) {
  const rows = sales.map((sale) => ({
    ID: sale.id,
    Compañía: companyLabel(sale.company),
    Plan: sale.plan_name || (sale.plan_id != null ? `Plan ${sale.plan_id}` : ""),
    Importe: formatAmount(sale.amount),
    Moneda: (sale.currency || "").toUpperCase(),
    Emisión: EMISSION_LABELS[String(sale.emission_status)] || sale.emission_status,
    Pago: PAYMENT_LABELS[String(sale.payment_status)] || sale.payment_status,
    Agencia:
      agencyNameById?.(sale.agency_id) ||
      (sale.agency_id != null ? `Agencia #${sale.agency_id}` : ""),
    "Usuario ID": sale.created_by_user_id ?? "",
    "Seller ID": sale.seller_id ?? "",
    Origen: sale.origin || "",
    Destino: sale.destination_id ?? "",
    "Tipo viaje": sale.trip_type || "",
    "Días": sale.days_range ?? "",
    Salida: sale.departure_date ? formatCalendarDateNumeric(sale.departure_date) : "",
    Regreso: sale.return_date ? formatCalendarDateNumeric(sale.return_date) : "",
    Edades: Array.isArray(sale.quoted_ages) ? sale.quoted_ages.join(", ") : "",
    Creada: formatCreatedAt(sale.created_at),
  }))

  const sheet = XLSX.utils.json_to_sheet(rows)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, "Ventas")

  const stamp = new Date()
  const yyyy = stamp.getFullYear()
  const mm = String(stamp.getMonth() + 1).padStart(2, "0")
  const dd = String(stamp.getDate()).padStart(2, "0")
  const name = fileName || `ventas_${yyyy}-${mm}-${dd}.xlsx`

  XLSX.writeFile(book, name)
}
