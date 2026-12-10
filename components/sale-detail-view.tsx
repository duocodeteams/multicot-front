"use client"

import { useEffect, useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  FileText,
  Loader2,
  XCircle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cancelSale, downloadVoucherPdf, getSale } from "@/lib/services"
import type { Sale, SaleCompanySlug, SaleVoucherItem } from "@/lib/issuance/sales-types"
import { getOpenSaleBySaleId } from "@/lib/issuance/sale-persistence"
import { InterAssistVouchersList } from "@/components/issuance/inter-assist-vouchers-list"
import { formatCalendarDateShort } from "@/lib/date-utils"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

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

const TRIP_LABELS: Record<string, string> = {
  unico_viaje: "Único viaje",
  multiviaje: "Multiviaje",
  larga_estadia: "Larga estadía",
}

const DESTINATION_LABELS: Record<string, string> = {
  "1": "Nacional",
  "2": "Latinoamérica",
  "3": "Europa",
  "4": "Resto del mundo",
  "5": "Norteamérica",
}

export type ResumeSaleRequest = {
  saleId: string
  company: SaleCompanySlug | null
}

type SaleDetailViewProps = {
  saleId: string | number
  onBack: () => void
  onContinue?: (req: ResumeSaleRequest) => void
}

function companyLabel(company: string | null | undefined): string {
  const raw = String(company || "").toLowerCase()
  if (raw.includes("universal")) return "Universal"
  if (raw.includes("inter")) return "Inter Assist"
  if (raw.includes("new_travel") || raw.includes("newtravel")) return "New Travel"
  if (raw.includes("terrawind") || raw.includes("terra")) return "Terrawind"
  if (raw.includes("go_assistance") || raw.includes("goassistance") || raw === "go") {
    return "GoAssistance"
  }
  if (raw.includes("omint")) return "Omint"
  return company || "—"
}

function resolveCompany(sale: Sale): SaleCompanySlug | null {
  const fromStore = getOpenSaleBySaleId(String(sale.id))?.company
  if (fromStore) return fromStore
  const raw = String(sale.company || "").toLowerCase()
  if (raw.includes("universal")) return "universal"
  if (raw.includes("inter")) return "inter_assist"
  if (raw.includes("new_travel") || raw.includes("newtravel")) return "new_travel"
  if (raw.includes("terrawind") || raw.includes("terra")) return "terrawind"
  if (raw.includes("go_assistance") || raw.includes("goassistance") || raw === "go") {
    return "go_assistance"
  }
  if (raw.includes("omint")) return "omint"
  return null
}

function formatAmount(amount: number | string | null | undefined, currency?: string | null) {
  const n = typeof amount === "number" ? amount : Number(amount)
  if (!Number.isFinite(n)) return null
  const cur = (currency || "USD").toUpperCase()
  return `${cur} ${new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)}`
}

function formatCreatedAt(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function formatTripDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  return formatCalendarDateShort(iso)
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
      return "bg-muted text-muted-foreground border-transparent"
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
      return "bg-muted text-muted-foreground border-transparent"
  }
}

function canCancelSale(sale: Sale): boolean {
  if (String(sale.emission_status) === "cancelled") return false
  const payment = String(sale.payment_status)
  return payment === "not_started" || payment === "rejected"
}

function canContinueSale(sale: Sale): boolean {
  const emission = String(sale.emission_status)
  return emission !== "issued" && emission !== "cancelled"
}

function isPublicVoucherSale(sale: Sale): boolean {
  const raw = String(sale.company || sale.company_name || "").toLowerCase()
  return (
    raw.includes("new_travel") ||
    raw.includes("newtravel") ||
    raw.includes("terrawind") ||
    raw.includes("terra")
  )
}

function isInterAssistSale(sale: Sale): boolean {
  const raw = String(sale.company || sale.company_name || "").toLowerCase()
  return raw.includes("inter")
}

function canShowVoucher(sale: Sale): boolean {
  if (String(sale.emission_status) !== "issued") return false
  if (isPublicVoucherSale(sale)) return Boolean(sale.voucher_url)
  return Boolean(sale.voucher_number || sale.voucher_url || sale.id)
}

export function SaleDetailView({ saleId, onBack, onContinue }: SaleDetailViewProps) {
  const [sale, setSale] = useState<Sale | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [openingPdf, setOpeningPdf] = useState(false)
  const [voucherDialog, setVoucherDialog] = useState<{
    saleId: string
    vouchers: SaleVoucherItem[]
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setSale(null)
    getSale(saleId)
      .then((data) => {
        if (!cancelled) setSale(data)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const message = err instanceof Error ? err.message : "No se pudo abrir la venta"
        setError(message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [saleId])

  const handleCancel = async () => {
    if (!sale) return
    setCancelling(true)
    try {
      const updated = await cancelSale(sale.id)
      setSale(updated)
      setConfirmCancel(false)
      toast.success("Venta cancelada", {
        description: `La venta #${updated.id} quedó cancelada.`,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "No se pudo cancelar la venta"
      toast.error("No se pudo cancelar", { description: message })
    } finally {
      setCancelling(false)
    }
  }

  const handleOpenVoucher = async () => {
    if (!sale) return
    const vouchers = sale.vouchers || []

    // Varios vouchers (o uno con metadata de viajero): mostrar la lista.
    if (vouchers.length > 1 || (isInterAssistSale(sale) && vouchers.length > 0)) {
      setVoucherDialog({ saleId: String(sale.id), vouchers })
      return
    }

    if (isPublicVoucherSale(sale)) {
      const publicUrl =
        (vouchers[0]?.url &&
        (vouchers[0].url.startsWith("http://") || vouchers[0].url.startsWith("https://"))
          ? vouchers[0].url
          : null) || sale.voucher_url
      if (!publicUrl) {
        toast.error("Voucher no disponible", {
          description: "Esta venta todavía no tiene voucher.",
        })
        return
      }
      window.open(publicUrl, "_blank", "noopener,noreferrer")
      return
    }

    setOpeningPdf(true)
    try {
      await downloadVoucherPdf(sale.id, "es", vouchers[0]?.id)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "No se pudo abrir el PDF"
      toast.error("Error al abrir voucher", { description: message })
    } finally {
      setOpeningPdf(false)
    }
  }

  const emission = String(sale?.emission_status || "")
  const payment = String(sale?.payment_status || "")
  const showCancel = sale ? canCancelSale(sale) : false
  const showContinue = sale ? canContinueSale(sale) && Boolean(onContinue) : false
  const showVoucher = sale ? canShowVoucher(sale) : false

  return (
    <div className="flex flex-col gap-4 w-full min-w-0 max-w-3xl mx-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2 min-w-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-fit gap-1 px-2 text-muted-foreground"
            onClick={onBack}
          >
            <ChevronLeft className="h-4 w-4" />
            Volver al listado
          </Button>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-foreground leading-tight">
              Venta #{sale?.id ?? saleId}
            </h2>
            <p className="text-xs text-muted-foreground">
              {sale ? companyLabel(sale.company) : "Detalle de la venta"}
            </p>
          </div>
        </div>
        {sale && (showCancel || showContinue || showVoucher) && (
          <div className="flex flex-wrap gap-2">
            {showVoucher && (
              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5"
                disabled={openingPdf}
                onClick={() => void handleOpenVoucher()}
              >
                {openingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileText className="h-3.5 w-3.5" />
                )}
                {(sale.vouchers?.length || 0) > 1
                  ? `Ver vouchers (${sale.vouchers!.length})`
                  : "Ver voucher"}
              </Button>
            )}
            {showContinue && (
              <Button
                type="button"
                size="sm"
                variant={showVoucher ? "outline" : "default"}
                className="h-8 gap-1.5"
                onClick={() =>
                  onContinue?.({
                    saleId: String(sale.id),
                    company: resolveCompany(sale),
                  })
                }
              >
                Continuar
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
            {showCancel && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-destructive hover:text-destructive"
                onClick={() => setConfirmCancel(true)}
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancelar venta
              </Button>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <Card className="border-border">
          <CardContent className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Cargando venta…
          </CardContent>
        </Card>
      ) : error ? (
        <Card className="border-border">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-16 px-4 text-sm text-muted-foreground">
            <AlertCircle className="h-5 w-5 text-destructive" />
            <p className="font-medium text-foreground text-center">No se pudo abrir la venta</p>
            <p className="text-center text-xs max-w-md">{error}</p>
            <Button type="button" variant="outline" size="sm" onClick={onBack}>
              Volver al listado
            </Button>
          </CardContent>
        </Card>
      ) : sale ? (
        <>
          <Card className="border-border">
            <CardHeader className="pb-3 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">
                  {sale.plan_name || (sale.plan_id != null ? `Plan ${sale.plan_id}` : "Venta")}
                </CardTitle>
                <Badge
                  variant="outline"
                  className={cn("h-5 px-1.5 text-[10px] font-medium", emissionBadgeClass(emission))}
                >
                  {EMISSION_LABELS[emission] || emission}
                </Badge>
                <Badge
                  variant="outline"
                  className={cn("h-5 px-1.5 text-[10px] font-medium", paymentBadgeClass(payment))}
                >
                  Pago: {PAYMENT_LABELS[payment] || payment}
                </Badge>
              </div>
              <CardDescription className="text-xs">
                {formatAmount(sale.amount, sale.currency) || "Sin importe"}
                {sale.created_at ? ` · creada ${formatCreatedAt(sale.created_at)}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
              <DetailRow label="Compañía" value={companyLabel(sale.company)} />
              <DetailRow label="Plan" value={sale.plan_name || null} />
              <DetailRow label="Importe" value={formatAmount(sale.amount, sale.currency)} />
              <DetailRow
                label="Neto"
                value={formatAmount(sale.net_amount, sale.currency)}
              />
              <DetailRow
                label="Base"
                value={formatAmount(sale.base_amount, sale.currency)}
              />
              <DetailRow label="Markup" value={sale.markup != null ? String(sale.markup) : null} />
              <DetailRow label="Salida" value={formatTripDate(sale.departure_date)} />
              <DetailRow label="Regreso" value={formatTripDate(sale.return_date)} />
              <DetailRow
                label="Tipo de viaje"
                value={
                  sale.trip_type
                    ? TRIP_LABELS[sale.trip_type] || sale.trip_type
                    : null
                }
              />
              <DetailRow
                label="Días"
                value={sale.days_range != null ? String(sale.days_range) : null}
              />
              <DetailRow label="Origen" value={sale.origin || null} />
              <DetailRow
                label="Destino"
                value={
                  sale.destination_id != null
                    ? DESTINATION_LABELS[String(sale.destination_id)] ||
                      `Destino ${sale.destination_id}`
                    : null
                }
              />
              <DetailRow
                label="Edades"
                value={
                  sale.quoted_ages?.length
                    ? sale.quoted_ages.join(", ")
                    : null
                }
              />
              <DetailRow label="Moneda" value={sale.currency || null} />
              <DetailRow
                label="Usuario"
                value={
                  sale.created_by_user_id != null
                    ? `#${sale.created_by_user_id}`
                    : null
                }
              />
              <DetailRow
                label="Agencia"
                value={sale.agency_id != null ? `#${sale.agency_id}` : null}
              />
              <DetailRow
                label="Vendedor"
                value={sale.seller_id != null ? `#${sale.seller_id}` : null}
              />
              <DetailRow
                label="Voucher"
                value={
                  (sale.vouchers?.length || 0) > 1
                    ? `${sale.vouchers!.length} vouchers`
                    : sale.voucher_number || null
                }
              />
            </CardContent>
          </Card>

          {(sale.vouchers?.length || 0) > 1 && (
            <Card className="border-border">
              <CardHeader className="pb-2 pt-4">
                <CardTitle className="text-sm">
                  Vouchers ({sale.vouchers!.length})
                </CardTitle>
                <CardDescription className="text-xs">
                  Un PDF por pasajero. Podés abrirlos uno por uno o bajar el ZIP.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <InterAssistVouchersList saleId={sale.id} vouchers={sale.vouchers!} />
              </CardContent>
            </Card>
          )}

          {sale.passengers && sale.passengers.length > 0 && (
            <Card className="border-border">
              <CardHeader className="pb-2 pt-4">
                <CardTitle className="text-sm">Pasajeros</CardTitle>
                <CardDescription className="text-xs">
                  {sale.passengers.length} pasajero{sale.passengers.length !== 1 ? "s" : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {sale.passengers.map((passenger, index) => {
                  const name = [passenger.first_name, passenger.last_name]
                    .filter(Boolean)
                    .join(" ")
                  return (
                    <div
                      key={`${passenger.document_number}-${index}`}
                      className="rounded-md border border-border px-3 py-2"
                    >
                      <p className="text-sm font-medium">
                        {name || `Pasajero ${index + 1}`}
                        {passenger.is_holder ? (
                          <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                            Titular
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {[passenger.document_type, passenger.document_number]
                          .filter(Boolean)
                          .join(" ") || "Sin documento"}
                      </p>
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          )}
        </>
      ) : null}

      <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Cancelar esta venta?</AlertDialogTitle>
            <AlertDialogDescription>
              La venta #{sale?.id ?? saleId} va a quedar con estado de emisión cancelada.
              Se puede cancelar cuando el pago no empezó o fue rechazado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Volver</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={cancelling}
              onClick={(event) => {
                event.preventDefault()
                void handleCancel()
              }}
            >
              {cancelling ? "Cancelando…" : "Cancelar venta"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
              {voucherDialog ? `Venta #${voucherDialog.saleId}` : null}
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
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1.5 last:border-0">
      <span className="text-xs text-muted-foreground shrink-0">{label}</span>
      <span className="text-sm text-foreground text-right">{value}</span>
    </div>
  )
}
