"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  ShoppingBag,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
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
import { listSales } from "@/lib/services"
import type {
  ListSalesParams,
  SaleEmissionStatus,
  SalePaymentStatus,
  SaleResponse,
} from "@/lib/issuance/sales-types"
import { formatCalendarDateNumeric } from "@/lib/date-utils"
import { SaleDetailView, type ResumeSaleRequest } from "@/components/sale-detail-view"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

export type { ResumeSaleRequest }

const PAGE_SIZE = 50

const EMISSION_LABELS: Record<string, string> = {
  product_selected: "Producto seleccionado",
  passengers_complete: "Pasajeros cargados",
  emitting: "Emitiendo",
  issued: "Emitida",
  emission_failed: "Emisión fallida",
  cancelled: "Cancelada",
}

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

type MySalesViewProps = {
  onContinueSale: (req: ResumeSaleRequest) => void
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

function formatTripDates(sale: SaleResponse): string | null {
  const from = sale.departure_date
  const to = sale.return_date
  if (!from && !to) return null
  const short = (iso: string) => {
    const full = formatCalendarDateNumeric(iso)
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

export function MySalesView({ onContinueSale }: MySalesViewProps) {
  const [items, setItems] = useState<SaleResponse[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null)

  const [company, setCompany] = useState<string>("all")
  const [emissionStatus, setEmissionStatus] = useState<SaleEmissionStatus | "all">("all")
  const [paymentStatus, setPaymentStatus] = useState<SalePaymentStatus | "all">("all")
  const [createdFrom, setCreatedFrom] = useState("")
  const [createdTo, setCreatedTo] = useState("")

  const buildParams = useCallback(
    (pageOffset: number): ListSalesParams => {
      const params: ListSalesParams = {
        limit: PAGE_SIZE,
        offset: pageOffset,
      }
      if (company !== "all") params.company = company
      if (emissionStatus !== "all") params.emission_status = emissionStatus
      if (paymentStatus !== "all") params.payment_status = paymentStatus
      if (createdFrom) params.created_from = createdFrom
      if (createdTo) params.created_to = createdTo
      return params
    },
    [company, createdFrom, createdTo, emissionStatus, paymentStatus]
  )

  const load = useCallback(
    async (pageOffset = 0) => {
      setLoading(true)
      setListError(null)
      try {
        const data = await listSales(buildParams(pageOffset))
        setItems(data.items ?? [])
        setTotal(data.total ?? 0)
        setOffset(data.offset ?? pageOffset)
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "No se pudieron cargar las ventas"
        setListError(message)
        setItems([])
        setTotal(0)
        toast.error("No se pudieron cargar las ventas", { description: message })
      } finally {
        setLoading(false)
      }
    },
    [buildParams]
  )

  useEffect(() => {
    void load(0)
  }, [load])

  const pageFrom = total === 0 ? 0 : offset + 1
  const pageTo = Math.min(offset + PAGE_SIZE, total)
  const canPrev = offset > 0
  const canNext = offset + PAGE_SIZE < total
  const filtersActive =
    company !== "all" ||
    emissionStatus !== "all" ||
    paymentStatus !== "all" ||
    Boolean(createdFrom) ||
    Boolean(createdTo)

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
      <div className="flex items-start gap-2.5 min-w-0">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 shrink-0">
          <ShoppingBag className="h-4 w-4 text-primary" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground leading-tight">Mis ventas</h2>
          <p className="text-xs text-muted-foreground">
            Ventas que creaste. Elegí una fila para ver el detalle.
          </p>
        </div>
      </div>

      <Card className="border-border overflow-hidden shadow-none">
        <CardHeader className="gap-3 pb-3 pt-4 px-4 sm:px-5 space-y-0">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="text-sm font-semibold">Listado</CardTitle>
              <CardDescription className="text-[11px]">
                Filtrá por emisión, pago, compañía o fecha.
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

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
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

            <Select
              value={emissionStatus}
              onValueChange={(value) => setEmissionStatus(value as SaleEmissionStatus | "all")}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Emisión" />
              </SelectTrigger>
              <SelectContent>
                {EMISSION_FILTERS.map((filter) => (
                  <SelectItem key={filter.value} value={filter.value}>
                    {filter.value === "all" ? "Todos los estados" : filter.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={paymentStatus}
              onValueChange={(value) => setPaymentStatus(value as SalePaymentStatus | "all")}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Pago" />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_FILTERS.map((filter) => (
                  <SelectItem key={filter.value} value={filter.value}>
                    {filter.value === "all" ? "Todos los pagos" : filter.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Input
              type="date"
              value={createdFrom}
              onChange={(event) => setCreatedFrom(event.target.value)}
              className="h-8 text-xs"
              aria-label="Desde"
              title="Creada desde"
            />
            <Input
              type="date"
              value={createdTo}
              onChange={(event) => setCreatedTo(event.target.value)}
              className="h-8 text-xs"
              aria-label="Hasta"
              title="Creada hasta"
            />
          </div>
        </CardHeader>

        <CardContent className="px-0 pb-0 border-t border-border">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Cargando tus ventas…
            </div>
          ) : listError ? (
            <EmptyState
              icon={<AlertCircle className="h-5 w-5 text-destructive" />}
              title="No se pudo cargar el listado"
              description={listError}
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => void load(offset)}>
                  Reintentar
                </Button>
              }
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<ShoppingBag className="h-5 w-5" />}
              title={filtersActive ? "Sin resultados" : "Todavía no tenés ventas"}
              description={
                filtersActive
                  ? "No hay ventas para los filtros seleccionados."
                  : "Cuando inicies una emisión, va a aparecer acá."
              }
            />
          ) : (
            <>
              <div className="flex flex-col divide-y divide-border md:hidden">
                {items.map((sale) => (
                  <button
                    key={sale.id}
                    type="button"
                    className="px-4 py-3 text-left hover:bg-muted/40"
                    onClick={() => setSelectedSaleId(sale.id)}
                  >
                    <SaleSummary sale={sale} />
                  </button>
                ))}
              </div>

              <div className="hidden md:block w-full min-w-0">
                <Table className="table-fixed w-full">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent border-border">
                      <TableHead className="h-9 w-[36%] pl-5 text-[11px] font-medium text-muted-foreground">
                        Venta
                      </TableHead>
                      <TableHead className="h-9 w-[22%] text-[11px] font-medium text-muted-foreground">
                        Fechas
                      </TableHead>
                      <TableHead className="h-9 w-[24%] text-[11px] font-medium text-muted-foreground">
                        Estado
                      </TableHead>
                      <TableHead className="h-9 w-[18%] pr-5 text-right text-[11px] font-medium text-muted-foreground">
                        Importe
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((sale) => {
                      const trip = formatTripDates(sale)
                      const emission = String(sale.emission_status)
                      const payment = String(sale.payment_status)
                      return (
                        <TableRow
                          key={sale.id}
                          className="cursor-pointer"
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
                              {planLabel(sale) && (
                                <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                  {planLabel(sale)}
                                </p>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="py-2.5 min-w-0 align-middle">
                            <p className="text-xs text-foreground tabular-nums whitespace-nowrap">
                              {formatCreatedAt(sale.created_at)}
                            </p>
                            {trip && (
                              <p className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap mt-0.5">
                                {trip}
                              </p>
                            )}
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
                          <TableCell className="py-2.5 pr-5 text-right align-middle">
                            <span className="text-sm font-medium tabular-nums whitespace-nowrap">
                              {formatAmount(sale.amount, sale.currency)}
                            </span>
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

      {!loading && !listError && total > 0 && (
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
    </div>
  )
}

function SaleSummary({ sale }: { sale: SaleResponse }) {
  const plan = planLabel(sale)
  const trip = formatTripDates(sale)
  const emission = String(sale.emission_status)
  const payment = String(sale.payment_status)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <p className="text-sm font-medium truncate">{companyLabel(sale.company)}</p>
            <span className="text-[11px] text-muted-foreground font-mono shrink-0">#{sale.id}</span>
          </div>
          {plan && <p className="text-[11px] text-muted-foreground truncate mt-0.5">{plan}</p>}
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
      <p className="text-[11px] text-muted-foreground tabular-nums">
        {formatCreatedAt(sale.created_at)}
        {trip ? ` · ${trip}` : ""}
      </p>
    </div>
  )
}

function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 py-14 px-4 text-sm text-muted-foreground">
      {icon}
      <p className="font-medium text-foreground">{title}</p>
      <p className="text-center text-xs max-w-sm">{description}</p>
      {action}
    </div>
  )
}
