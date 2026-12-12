"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileCheck2,
  FileDown,
  FileText,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  ShoppingBag,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  downloadVoucherPdf,
  getSale,
  listAgencies,
  listPendingSales,
  listSales,
  listSellers,
  type AgencyResponse,
} from "@/lib/services"
import type {
  ListSalesParams,
  SaleEmissionStatus,
  SalePaymentStatus,
  SaleResponse,
  SaleVoucherItem,
} from "@/lib/issuance/sales-types"
import { InterAssistVouchersList } from "@/components/issuance/inter-assist-vouchers-list"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { formatCalendarDateNumeric } from "@/lib/date-utils"
import { downloadSalesExcel } from "@/lib/export-sales-excel"
import { getApiErrorStatus } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useAuth } from "@/lib/auth-context"
import { SaleDetailView, type ResumeSaleRequest } from "@/components/sale-detail-view"
import { toast } from "sonner"

const PAGE_SIZE = 50

const EMISSION_LABELS: Record<string, string> = {
  product_selected: "Producto seleccionado",
  passengers_complete: "Pasajeros cargados",
  emitting: "Emitiendo",
  issued: "Emitida",
  emission_failed: "Emisión fallida",
  cancelled: "Cancelada",
}

/** Labels cortos para no romper la fila */
const EMISSION_SHORT: Record<string, string> = {
  product_selected: "Producto",
  passengers_complete: "Pasajeros",
  emitting: "Emitiendo",
  issued: "Emitida",
  emission_failed: "Fallida",
  cancelled: "Cancelada",
}

const PAYMENT_LABELS: Record<string, string> = {
  not_started: "Sin cobro",
  pending: "Pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
}

const COMPANY_OPTIONS = [
  { value: "all", label: "Compañía" },
  { value: "omint", label: "Omint" },
  { value: "inter_assist", label: "Inter Assist" },
  { value: "universal", label: "Universal" },
  { value: "cardinal", label: "Cardinal" },
  { value: "new_travel", label: "New Travel" },
  { value: "terrawind", label: "Terrawind" },
  { value: "go_assistance", label: "GoAssistance" },
] as const

const EMISSION_FILTERS: Array<{ value: SaleEmissionStatus | "all"; label: string }> = [
  { value: "all", label: "Emisión" },
  { value: "product_selected", label: "Producto seleccionado" },
  { value: "passengers_complete", label: "Pasajeros cargados" },
  { value: "emitting", label: "Emitiendo" },
  { value: "issued", label: "Emitida" },
  { value: "emission_failed", label: "Emisión fallida" },
  { value: "cancelled", label: "Cancelada" },
]

const PAYMENT_FILTERS: Array<{ value: SalePaymentStatus | "all"; label: string }> = [
  { value: "all", label: "Pago" },
  { value: "not_started", label: "Sin cobro" },
  { value: "pending", label: "Pendiente" },
  { value: "approved", label: "Aprobado" },
  { value: "rejected", label: "Rechazado" },
]

type TabKey = "sales" | "pending"

type UserFilterOption = {
  id: number
  label: string
}

type IssuancesViewProps = {
  onContinueSale?: (req: ResumeSaleRequest) => void
}

function companyLabel(slug: string): string {
  const raw = String(slug || "").toLowerCase()
  if (raw.includes("universal")) return "Universal"
  if (raw.includes("inter")) return "Inter Assist"
  if (raw.includes("new_travel") || raw.includes("newtravel")) return "New Travel"
  if (raw.includes("omint")) return "Omint"
  if (raw.includes("terra")) return "Terrawind"
  if (raw.includes("go_assistance") || raw.includes("goassistance") || raw === "go") {
    return "GoAssistance"
  }
  return slug || "—"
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

/** Compacto: 12/11/26 11:43 */
function formatCreatedAt(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const dd = String(d.getDate()).padStart(2, "0")
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const yy = String(d.getFullYear()).slice(-2)
  const hh = String(d.getHours()).padStart(2, "0")
  const mi = String(d.getMinutes()).padStart(2, "0")
  return `${dd}/${mm}/${yy} ${hh}:${mi}`
}

/** Compacto: 01/12 → 10/12 */
function formatTripDates(sale: SaleResponse): string | null {
  const from = sale.departure_date
  const to = sale.return_date
  if (!from && !to) return null
  const short = (iso: string) => {
    const full = formatCalendarDateNumeric(iso)
    // DD/MM/YYYY → DD/MM
    return full.length === 10 ? full.slice(0, 5) : full
  }
  if (from && to) return `${short(from)} → ${short(to)}`
  if (from) return short(from)
  return short(String(to))
}

function planLabel(sale: SaleResponse): string | null {
  if (sale.plan_name?.trim()) return sale.plan_name.trim()
  if (sale.plan_id != null) return `Plan ${sale.plan_id}`
  return null
}

function emissionBadgeClass(status: string): string {
  switch (status) {
    case "issued":
      return "bg-emerald-600/15 text-emerald-700 border-emerald-600/25"
    case "emitting":
      return "bg-sky-600/15 text-sky-700 border-sky-600/25"
    case "passengers_complete":
      return "bg-amber-500/15 text-amber-700 border-amber-500/25"
    case "emission_failed":
      return "bg-destructive/15 text-destructive border-destructive/25"
    case "cancelled":
      return "bg-muted text-muted-foreground border-transparent"
    case "product_selected":
    default:
      return "bg-muted/80 text-muted-foreground border-transparent"
  }
}

function paymentBadgeClass(status: string): string {
  switch (status) {
    case "approved":
      return "bg-emerald-600/15 text-emerald-700 border-emerald-600/25"
    case "pending":
      return "bg-amber-500/15 text-amber-700 border-amber-500/25"
    case "rejected":
      return "bg-destructive/15 text-destructive border-destructive/25"
    default:
      return "bg-muted/80 text-muted-foreground border-transparent"
  }
}

function isAdminRole(role: string | null | undefined): boolean {
  const normalized = String(role ?? "").toLowerCase()
  return normalized === "admin" || normalized === "1"
}

function resolveCreatedByUserId(
  selected: string,
  manual: string,
  hasOptions: boolean
): number | undefined {
  const raw = hasOptions ? selected : manual.trim()
  if (!raw || raw === "all") return undefined
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) return undefined
  return id
}

async function collectPages<T>(
  fetchPage: (offset: number) => Promise<{ items?: T[]; total?: number }>
): Promise<T[]> {
  const all: T[] = []
  let offset = 0
  for (let page = 0; page < 5; page += 1) {
    const res = await fetchPage(offset)
    const batch = res.items ?? []
    all.push(...batch)
    offset += 100
    if (batch.length < 100 || all.length >= (res.total ?? all.length)) break
  }
  return all
}

function canShowVoucher(sale: SaleResponse): boolean {
  return String(sale.emission_status) === "issued"
}

export function IssuancesView({ onContinueSale }: IssuancesViewProps) {
  const { user } = useAuth()
  const isAdmin = isAdminRole(user?.role)

  const [tab, setTab] = useState<TabKey>("sales")
  const [items, setItems] = useState<SaleResponse[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [agencies, setAgencies] = useState<AgencyResponse[]>([])
  const [userOptions, setUserOptions] = useState<UserFilterOption[]>([])
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null)

  const [company, setCompany] = useState<string>("all")
  const [emissionStatus, setEmissionStatus] = useState<SaleEmissionStatus | "all">("all")
  const [paymentStatus, setPaymentStatus] = useState<SalePaymentStatus | "all">("all")
  const [agencyId, setAgencyId] = useState<string>("all")
  const [createdByUserId, setCreatedByUserId] = useState<string>("all")
  const [manualUserId, setManualUserId] = useState("")
  const [createdFrom, setCreatedFrom] = useState("")
  const [createdTo, setCreatedTo] = useState("")
  const [openingPdfId, setOpeningPdfId] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [saleToDelete, setSaleToDelete] = useState<SaleResponse | null>(null)
  const [voucherDialog, setVoucherDialog] = useState<{
    saleId: number
    vouchers: SaleVoucherItem[]
  } | null>(null)

  const handleOpenVoucher = async (sale: SaleResponse) => {
    setOpeningPdfId(sale.id)
    try {
      const company = String(sale.company || "").toLowerCase()
      const opensPublicVoucher =
        company.includes("new_travel") ||
        company.includes("newtravel") ||
        company.includes("terrawind")

      const detail = await getSale(sale.id)
      const vouchers = detail.vouchers || []

      // Varios vouchers: lista para bajar cada PDF (y ZIP si el back lo soporta).
      if (vouchers.length > 1) {
        setVoucherDialog({ saleId: sale.id, vouchers })
        return
      }

      // New Travel y Terrawind: voucher_url público del detalle.
      if (opensPublicVoucher) {
        const publicUrl =
          (vouchers[0]?.url &&
          (vouchers[0].url.startsWith("http://") || vouchers[0].url.startsWith("https://"))
            ? vouchers[0].url
            : null) || detail.voucher_url
        if (!publicUrl) {
          toast.error("Voucher no disponible", {
            description: "Esta venta todavía no tiene voucher_url.",
          })
          return
        }
        window.open(publicUrl, "_blank", "noopener,noreferrer")
        return
      }

      if (vouchers.length === 1) {
        setVoucherDialog({ saleId: sale.id, vouchers })
        return
      }

      await downloadVoucherPdf(sale.id, "es")
    } catch (err) {
      const message = err instanceof Error ? err.message : "No se pudo abrir el voucher"
      toast.error("Error al abrir voucher", { description: message })
    } finally {
      setOpeningPdfId(null)
    }
  }

  const handleConfirmDelete = () => {
    if (!saleToDelete) return
    toast.info("Eliminar venta", {
      description: `La eliminación de la venta #${saleToDelete.id} estará disponible cuando el backend exponga el endpoint.`,
    })
    setSaleToDelete(null)
  }

  useEffect(() => {
    if (!isAdmin) return
    let cancelled = false
    void (async () => {
      try {
        const [agencyItems, sellerItems] = await Promise.all([
          collectPages((offset) => listAgencies({ limit: 100, offset })).catch(() => []),
          collectPages((offset) =>
            listSellers({ limit: 100, offset, active: false })
          ).catch(() => []),
        ])
        if (cancelled) return
        setAgencies(agencyItems)
        const options = new Map<number, UserFilterOption>()
        if (user?.id != null) {
          options.set(user.id, {
            id: user.id,
            label: user.email ? `Yo · ${user.email}` : `Usuario #${user.id}`,
          })
        }
        for (const agency of agencyItems) {
          const id = agency.user?.id
          if (id == null || options.has(id)) continue
          options.set(id, {
            id,
            label: `${agency.name} · ${agency.user?.email || `Agencia #${agency.id}`}`,
          })
        }
        for (const seller of sellerItems) {
          const id = seller.user?.id
          if (id == null || options.has(id)) continue
          const name = [seller.first_name, seller.last_name].filter(Boolean).join(" ").trim()
          const email = seller.user?.email || `Usuario #${id}`
          options.set(id, {
            id,
            label: name ? `${name} · ${email}` : email,
          })
        }
        setUserOptions(
          [...options.values()].sort((a, b) => a.label.localeCompare(b.label, "es"))
        )
      } catch {
        if (!cancelled) {
          setAgencies([])
          setUserOptions([])
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isAdmin, user?.email, user?.id])

  const buildParams = useCallback(
    (pageOffset: number): ListSalesParams => {
      const params: ListSalesParams = {
        limit: PAGE_SIZE,
        offset: pageOffset,
      }
      if (company !== "all") params.company = company
      if (paymentStatus !== "all") params.payment_status = paymentStatus
      if (agencyId !== "all") params.agency_id = Number(agencyId)
      const userId = resolveCreatedByUserId(createdByUserId, manualUserId, userOptions.length > 0)
      if (userId != null) params.created_by_user_id = userId
      if (createdFrom) params.created_from = createdFrom
      if (createdTo) params.created_to = createdTo
      if (tab === "sales" && emissionStatus !== "all") {
        params.emission_status = emissionStatus
      }
      return params
    },
    [
      agencyId,
      company,
      createdByUserId,
      createdFrom,
      createdTo,
      emissionStatus,
      manualUserId,
      paymentStatus,
      tab,
      userOptions.length,
    ]
  )

  const load = useCallback(
    async (pageOffset = 0) => {
      if (!isAdmin) {
        setForbidden(true)
        setItems([])
        setTotal(0)
        setLoading(false)
        return
      }

      setLoading(true)
      setForbidden(false)
      setListError(null)
      try {
        const params = buildParams(pageOffset)
        const data =
          tab === "pending" ? await listPendingSales(params) : await listSales(params)
        setItems(data.items ?? [])
        setTotal(data.total ?? 0)
        setOffset(data.offset ?? pageOffset)
      } catch (err: unknown) {
        const status = getApiErrorStatus(err)
        const message =
          err instanceof Error ? err.message : "No se pudieron cargar las ventas"
        setItems([])
        setTotal(0)
        setListError(message)
        if (status === 403) {
          setForbidden(true)
          toast.error("Sin permiso", { description: message })
        } else {
          toast.error("No se pudieron cargar las ventas", { description: message })
        }
      } finally {
        setLoading(false)
      }
    },
    [buildParams, isAdmin, tab]
  )

  useEffect(() => {
    void load(0)
  }, [load])

  const handleTabChange = (value: string) => {
    setTab(value as TabKey)
    setOffset(0)
    if (value === "pending") setEmissionStatus("all")
  }

  const handleApplyFilters = () => {
    setOffset(0)
    void load(0)
  }

  const handleExportExcel = async () => {
    if (exporting || forbidden) return
    setExporting(true)
    try {
      const EXPORT_PAGE = 100
      const all: SaleResponse[] = []
      let pageOffset = 0
      let expectedTotal = Number.POSITIVE_INFINITY

      while (pageOffset < expectedTotal) {
        const params: ListSalesParams = {
          ...buildParams(pageOffset),
          limit: EXPORT_PAGE,
          offset: pageOffset,
        }
        const data =
          tab === "pending" ? await listPendingSales(params) : await listSales(params)
        const batch = data.items ?? []
        expectedTotal = data.total ?? all.length + batch.length
        all.push(...batch)
        if (batch.length === 0) break
        pageOffset += batch.length
        if (batch.length < EXPORT_PAGE) break
      }

      if (all.length === 0) {
        toast.info("Nada para exportar", {
          description: "No hay ventas con los filtros actuales.",
        })
        return
      }

      downloadSalesExcel({
        sales: all,
        agencyNameById: (id) => {
          if (id == null) return ""
          const found = agencies.find((a) => a.id === id)
          return found?.name ?? `Agencia #${id}`
        },
      })
      toast.success("Excel descargado", {
        description: `${all.length} venta${all.length === 1 ? "" : "s"} exportada${all.length === 1 ? "" : "s"}.`,
      })
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "No se pudo generar el Excel"
      toast.error("Error al exportar", { description: message })
    } finally {
      setExporting(false)
    }
  }

  const pageFrom = total === 0 ? 0 : offset + 1
  const pageTo = Math.min(offset + PAGE_SIZE, total)
  const canPrev = offset > 0
  const canNext = offset + PAGE_SIZE < total

  const agencyName = (id: number | null): string | null => {
    if (id == null) return null
    const found = agencies.find((a) => a.id === id)
    return found?.name ?? `Agencia #${id}`
  }

  if (!isAdmin) {
    return (
      <div className="flex flex-col gap-4 w-full min-w-0 max-w-6xl mx-auto">
        <Header />
        <Card className="border-border">
          <CardContent className="flex flex-col items-center justify-center gap-2 py-16 text-sm text-muted-foreground px-4">
            <AlertCircle className="h-5 w-5 text-destructive" />
            <p className="font-medium text-foreground">Acceso restringido</p>
            <p className="text-center text-xs max-w-sm">
              El listado de todas las ventas está disponible solo para administradores.
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (selectedSaleId != null) {
    return (
      <SaleDetailView
        saleId={selectedSaleId}
        onBack={() => {
          setSelectedSaleId(null)
          void load(offset)
        }}
        onContinue={onContinueSale}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4 w-full min-w-0 max-w-6xl mx-auto">
      <Header />

      <Tabs value={tab} onValueChange={handleTabChange} className="w-full min-w-0">
        <TabsList className="grid w-full max-w-sm grid-cols-2 h-9">
          <TabsTrigger value="sales" className="gap-1.5 text-xs">
            <ShoppingBag className="h-3.5 w-3.5" />
            Ventas
          </TabsTrigger>
          <TabsTrigger value="pending" className="gap-1.5 text-xs">
            <FileCheck2 className="h-3.5 w-3.5" />
            Pendientes
          </TabsTrigger>
        </TabsList>

        <TabsContent value={tab} className="mt-3 space-y-3">
          <Card className="border-border overflow-hidden shadow-none">
            <CardHeader className="gap-3 pb-3 pt-4 px-4 sm:px-5 space-y-0">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="text-sm font-semibold">
                    {tab === "sales" ? "Listado de ventas" : "Emisiones pendientes"}
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    {tab === "sales"
                      ? "Sin filtro de usuario se listan todas."
                      : "Ventas aún no emitidas."}
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 shrink-0 text-muted-foreground"
                  onClick={() => void load(offset)}
                  disabled={loading}
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                  <span className="hidden sm:inline">Actualizar</span>
                </Button>
              </div>

              {/* Toolbar de filtros: una sola franja densa */}
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                <div className="grid grid-cols-2 gap-2 flex-1 min-w-0 sm:grid-cols-3 xl:grid-cols-4">
                  <Select value={company} onValueChange={setCompany}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Compañía" />
                    </SelectTrigger>
                    <SelectContent>
                      {COMPANY_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.value === "all" ? "Todas las compañías" : opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {tab === "sales" && (
                    <Select
                      value={emissionStatus}
                      onValueChange={(v) => setEmissionStatus(v as SaleEmissionStatus | "all")}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Emisión" />
                      </SelectTrigger>
                      <SelectContent>
                        {EMISSION_FILTERS.map((f) => (
                          <SelectItem key={f.value} value={f.value}>
                            {f.value === "all" ? "Todos los estados" : f.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  <Select
                    value={paymentStatus}
                    onValueChange={(v) => setPaymentStatus(v as SalePaymentStatus | "all")}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Pago" />
                    </SelectTrigger>
                    <SelectContent>
                      {PAYMENT_FILTERS.map((f) => (
                        <SelectItem key={f.value} value={f.value}>
                          {f.value === "all" ? "Todos los pagos" : f.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select value={agencyId} onValueChange={setAgencyId}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Agencia" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Todas las agencias</SelectItem>
                      {agencies.map((agency) => (
                        <SelectItem key={agency.id} value={String(agency.id)}>
                          {agency.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {userOptions.length > 0 ? (
                    <Select value={createdByUserId} onValueChange={setCreatedByUserId}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Usuario" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Todos los usuarios</SelectItem>
                        {userOptions.map((option) => (
                          <SelectItem key={option.id} value={String(option.id)}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={manualUserId}
                      onChange={(event) => setManualUserId(event.target.value)}
                      className="h-8 text-xs"
                      placeholder="ID de usuario"
                      aria-label="Usuario"
                      title="created_by_user_id"
                    />
                  )}

                  <Input
                    type="date"
                    value={createdFrom}
                    onChange={(e) => setCreatedFrom(e.target.value)}
                    className="h-8 text-xs"
                    aria-label="Desde"
                    title="Creada desde"
                  />
                  <Input
                    type="date"
                    value={createdTo}
                    onChange={(e) => setCreatedTo(e.target.value)}
                    className="h-8 text-xs"
                    aria-label="Hasta"
                    title="Creada hasta"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 shrink-0 w-full lg:w-auto"
                  onClick={handleApplyFilters}
                >
                  Filtrar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0 w-full lg:w-auto gap-1.5"
                  onClick={() => void handleExportExcel()}
                  disabled={exporting || loading || forbidden}
                >
                  {exporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileDown className="h-3.5 w-3.5" />
                  )}
                  {exporting ? "Exportando…" : "Exportar Excel"}
                </Button>
              </div>
            </CardHeader>

            <CardContent className="px-0 pb-0 border-t border-border">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cargando…
                </div>
              ) : forbidden || listError ? (
                <EmptyState
                  icon={<AlertCircle className="h-5 w-5 text-destructive" />}
                  title={forbidden ? "Sin permiso" : "No se pudo cargar el listado"}
                  description={listError || "No tenés permiso para ver este listado."}
                />
              ) : items.length === 0 ? (
                <EmptyState
                  icon={<AlertCircle className="h-5 w-5" />}
                  title="Sin resultados"
                  description="No hay ventas para los filtros seleccionados."
                />
              ) : (
                <>
                  <div className="flex flex-col divide-y divide-border md:hidden">
                    {items.map((sale) => (
                      <SaleListRow
                        key={sale.id}
                        sale={sale}
                        agencyLabel={agencyName(sale.agency_id)}
                        openingPdfId={openingPdfId}
                        onOpenVoucher={handleOpenVoucher}
                        onDelete={setSaleToDelete}
                        onOpen={() => setSelectedSaleId(sale.id)}
                      />
                    ))}
                  </div>

                  <div className="hidden md:block w-full min-w-0">
                    <Table className="table-fixed w-full">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent border-border">
                          <TableHead className="h-9 w-[36%] pl-5 text-[11px] font-medium text-muted-foreground">
                            Venta
                          </TableHead>
                          <TableHead className="h-9 w-[20%] text-[11px] font-medium text-muted-foreground">
                            Fechas
                          </TableHead>
                          <TableHead className="h-9 w-[22%] text-[11px] font-medium text-muted-foreground">
                            Estado
                          </TableHead>
                          <TableHead className="h-9 w-[14%] text-right text-[11px] font-medium text-muted-foreground">
                            Importe
                          </TableHead>
                          <TableHead className="h-9 w-[8%] text-right pr-4 text-[11px] font-medium text-muted-foreground">
                            <span className="sr-only">Acciones</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {items.map((sale) => {
                          const plan = planLabel(sale)
                          const agency = agencyName(sale.agency_id)
                          const trip = formatTripDates(sale)
                          const emission = String(sale.emission_status)
                          const payment = String(sale.payment_status)

                          return (
                            <TableRow
                              key={sale.id}
                              className="group cursor-pointer"
                              onClick={() => setSelectedSaleId(sale.id)}
                            >
                              <TableCell className="pl-5 py-2.5 min-w-0 align-middle">
                                <div className="min-w-0">
                                  <div className="flex items-baseline gap-1.5 min-w-0">
                                    <span className="text-sm font-medium text-foreground truncate">
                                      {companyLabel(sale.company)}
                                    </span>
                                    <span className="text-[11px] text-muted-foreground font-mono shrink-0">
                                      #{sale.id}
                                    </span>
                                  </div>
                                  {(plan || agency) && (
                                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                      {[plan, agency].filter(Boolean).join(" · ")}
                                    </p>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="py-2.5 min-w-0 align-middle">
                                <div className="min-w-0">
                                  <p className="text-xs text-foreground tabular-nums whitespace-nowrap">
                                    {formatCreatedAt(sale.created_at)}
                                  </p>
                                  {trip && (
                                    <p className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap mt-0.5">
                                      {trip}
                                    </p>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="py-2.5 min-w-0 align-middle">
                                <div className="flex flex-wrap gap-1">
                                  <Badge
                                    variant="outline"
                                    title={EMISSION_LABELS[emission] || emission}
                                    className={cn(
                                      "h-5 px-1.5 text-[10px] font-medium rounded-md",
                                      emissionBadgeClass(emission)
                                    )}
                                  >
                                    {EMISSION_SHORT[emission] || emission}
                                  </Badge>
                                  <Badge
                                    variant="outline"
                                    title={PAYMENT_LABELS[payment] || payment}
                                    className={cn(
                                      "h-5 px-1.5 text-[10px] font-medium rounded-md",
                                      paymentBadgeClass(payment)
                                    )}
                                  >
                                    {PAYMENT_LABELS[payment] || payment}
                                  </Badge>
                                </div>
                              </TableCell>
                              <TableCell className="py-2.5 text-right align-middle">
                                <span className="text-sm font-medium tabular-nums whitespace-nowrap">
                                  {formatAmount(sale.amount, sale.currency)}
                                </span>
                              </TableCell>
                              <TableCell
                                className="py-2.5 pr-3 text-right align-middle"
                                onClick={(event) => event.stopPropagation()}
                              >
                                <SaleRowMenu
                                  sale={sale}
                                  openingPdfId={openingPdfId}
                                  onOpenVoucher={handleOpenVoucher}
                                  onDelete={setSaleToDelete}
                                  onOpen={() => setSelectedSaleId(sale.id)}
                                />
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {!loading && !forbidden && total > 0 && (
            <div className="flex items-center justify-between gap-3 px-1">
              <p className="text-[11px] text-muted-foreground">
                {pageFrom}–{pageTo} de {total}
              </p>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0"
                  disabled={!canPrev || loading}
                  onClick={() => void load(Math.max(0, offset - PAGE_SIZE))}
                  aria-label="Anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0"
                  disabled={!canNext || loading}
                  onClick={() => void load(offset + PAGE_SIZE)}
                  aria-label="Siguiente"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog
        open={voucherDialog != null}
        onOpenChange={(open) => {
          if (!open) setVoucherDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {voucherDialog && voucherDialog.vouchers.length > 1
                ? `Vouchers (${voucherDialog.vouchers.length})`
                : "Voucher"}
            </DialogTitle>
            <DialogDescription>
              Venta #{voucherDialog?.saleId}. Abrí cada PDF o descargá todos en ZIP.
            </DialogDescription>
          </DialogHeader>
          {voucherDialog && (
            <InterAssistVouchersList
              saleId={voucherDialog.saleId}
              vouchers={voucherDialog.vouchers}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={saleToDelete != null}
        onOpenChange={(open) => {
          if (!open) setSaleToDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar esta venta?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {saleToDelete
                    ? `Vas a eliminar la venta #${saleToDelete.id} (${companyLabel(saleToDelete.company)}${planLabel(saleToDelete) ? ` · ${planLabel(saleToDelete)}` : ""}). Esta acción no se puede deshacer.`
                    : null}
                </p>
                <p className="text-[11px]">
                  El endpoint de eliminación todavía no está disponible en el backend.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleConfirmDelete}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Header() {
  return (
    <div className="flex items-start gap-2.5 min-w-0">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 shrink-0">
        <FileCheck2 className="h-4 w-4 text-primary" />
      </div>
      <div className="min-w-0">
        <h2 className="text-lg font-semibold text-foreground leading-tight">
          Todas las ventas
        </h2>
        <p className="text-xs text-muted-foreground">
          Ventas del sistema. Podés filtrar por usuario, estado, compañía y fecha.
        </p>
      </div>
    </div>
  )
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: ReactNode
  title: string
  description: string
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 py-14 px-4 text-sm text-muted-foreground">
      {icon}
      <p className="font-medium text-foreground">{title}</p>
      <p className="text-center text-xs max-w-sm">{description}</p>
    </div>
  )
}

function SaleRowMenu({
  sale,
  openingPdfId,
  onOpenVoucher,
  onDelete,
  onOpen,
}: {
  sale: SaleResponse
  openingPdfId: number | null
  onOpenVoucher: (sale: SaleResponse) => void
  onDelete: (sale: SaleResponse) => void
  onOpen: () => void
}) {
  const busy = openingPdfId === sale.id
  const showVoucher = canShowVoucher(sale)
  const company = String(sale.company || "").toLowerCase()
  const isNewTravel =
    company.includes("new_travel") ||
    company.includes("newtravel") ||
    company.includes("terrawind")

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 text-muted-foreground opacity-70 group-hover:opacity-100 data-[state=open]:opacity-100"
          aria-label={`Acciones venta #${sale.id}`}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <MoreHorizontal className="h-4 w-4" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={onOpen} className="gap-2">
          <Eye className="h-3.5 w-3.5" />
          Ver detalle
        </DropdownMenuItem>
        {showVoucher && (
          <DropdownMenuItem
            disabled={busy}
            onClick={() => onOpenVoucher(sale)}
            className="gap-2"
          >
            <FileText className="h-3.5 w-3.5" />
            {isNewTravel ? "Ver voucher" : "Ver voucher PDF"}
          </DropdownMenuItem>
        )}
        {showVoucher && <DropdownMenuSeparator />}
        <DropdownMenuItem
          onClick={() => onDelete(sale)}
          className="gap-2 text-destructive focus:text-destructive"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SaleListRow({
  sale,
  agencyLabel,
  openingPdfId,
  onOpenVoucher,
  onDelete,
  onOpen,
}: {
  sale: SaleResponse
  agencyLabel: string | null
  openingPdfId: number | null
  onOpenVoucher: (sale: SaleResponse) => void
  onDelete: (sale: SaleResponse) => void
  onOpen: () => void
}) {
  const plan = planLabel(sale)
  const trip = formatTripDates(sale)
  const emission = String(sale.emission_status)
  const payment = String(sale.payment_status)
  const busy = openingPdfId === sale.id
  const showVoucher = canShowVoucher(sale)

  return (
    <div
      className="px-4 py-3 flex flex-col gap-2 cursor-pointer"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onOpen()
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <p className="text-sm font-medium truncate">{companyLabel(sale.company)}</p>
            <span className="text-[11px] text-muted-foreground font-mono shrink-0">
              #{sale.id}
            </span>
          </div>
          {(plan || agencyLabel) && (
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              {[plan, agencyLabel].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <p className="text-sm font-medium tabular-nums shrink-0">
          {formatAmount(sale.amount, sale.currency)}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Badge
          variant="outline"
          className={cn("h-5 px-1.5 text-[10px] font-medium rounded-md", emissionBadgeClass(emission))}
        >
          {EMISSION_SHORT[emission] || emission}
        </Badge>
        <Badge
          variant="outline"
          className={cn("h-5 px-1.5 text-[10px] font-medium rounded-md", paymentBadgeClass(payment))}
        >
          {PAYMENT_LABELS[payment] || payment}
        </Badge>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] text-muted-foreground tabular-nums min-w-0 truncate">
          {formatCreatedAt(sale.created_at)}
          {trip ? ` · ${trip}` : ""}
        </div>
        <div className="flex items-center gap-0.5 shrink-0" onClick={(event) => event.stopPropagation()}>
          {showVoucher && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0"
              disabled={busy}
              onClick={() => onOpenVoucher(sale)}
              aria-label="Ver voucher"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileText className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            onClick={() => onDelete(sale)}
            aria-label="Eliminar venta"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  )
}
