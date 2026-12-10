"use client"

import { useState } from "react"
import { Download, ExternalLink, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  formatSaleVoucherTraveler,
  type SaleVoucherItem,
} from "@/lib/issuance/sales-types"
import {
  downloadSaleVouchersZip,
  openSaleVoucherPdf,
} from "@/lib/services/sales.service"
import { toast } from "sonner"

type Props = {
  saleId: string | number
  vouchers: SaleVoucherItem[]
  lang?: string
}

function isPublicVoucherUrl(url: string | null | undefined): boolean {
  const value = String(url || "").trim().toLowerCase()
  return value.startsWith("http://") || value.startsWith("https://")
}

/** Lista vouchers (nombre/DNI) + Ver PDF / ZIP. */
export function InterAssistVouchersList({
  saleId,
  vouchers,
  lang = "es",
}: Props) {
  const [busyId, setBusyId] = useState<number | "zip" | null>(null)
  if (!vouchers.length) return null

  const canZip = vouchers.length > 1 && vouchers.some((item) => !isPublicVoucherUrl(item.url))

  const openOne = async (item: SaleVoucherItem) => {
    setBusyId(item.id)
    try {
      if (isPublicVoucherUrl(item.url)) {
        window.open(String(item.url).trim(), "_blank", "noopener,noreferrer")
        return
      }
      await openSaleVoucherPdf(saleId, lang, item.id)
    } catch (err) {
      const message = err instanceof Error ? err.message : "No se pudo abrir el voucher"
      toast.error("Error al abrir voucher", { description: message })
    } finally {
      setBusyId(null)
    }
  }

  const openZip = async () => {
    setBusyId("zip")
    try {
      await downloadSaleVouchersZip(saleId, lang)
      toast.success("Zip de vouchers descargado")
    } catch (err) {
      const message = err instanceof Error ? err.message : "No se pudo descargar el zip"
      toast.error("Error al descargar vouchers", { description: message })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-3 w-full">
      <ul className="divide-y divide-border rounded-lg border border-border overflow-hidden">
        {vouchers.map((item) => {
          const traveler = formatSaleVoucherTraveler(item)
          const numberLabel = String(item.number || item.id)
          const showNumberAside = traveler !== numberLabel

          return (
            <li
              key={`${item.id}-${item.number}`}
              className="flex items-center justify-between gap-3 px-3 py-2.5 bg-card"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{traveler}</p>
                {showNumberAside && (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    Nº {numberLabel}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 gap-1.5 shrink-0"
                disabled={busyId != null}
                onClick={() => void openOne(item)}
              >
                {busyId === item.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                )}
                Ver PDF
              </Button>
            </li>
          )
        })}
      </ul>
      {canZip && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="w-full gap-1.5 h-9"
          disabled={busyId != null}
          onClick={() => void openZip()}
        >
          {busyId === "zip" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          Descargar todos (ZIP)
        </Button>
      )}
    </div>
  )
}
