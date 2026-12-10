"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Check, Clock3, Headset, X } from "lucide-react"
import {
  confirmSalePayment,
  downloadSaleVouchersZip,
  getSale,
  openSaleVoucherPdf,
} from "@/lib/services/sales.service"
import {
  formatSaleVoucherTraveler,
  type ConfirmSalePaymentResponse,
} from "@/lib/issuance/sales-types"
import { getApiErrorStatus } from "@/lib/api"
import { getSupportWhatsAppUrl } from "@/lib/whatsapp"

type PaymentViewStatus = "ok" | "error" | "pending" | "unknown"

const COPY: Record<
  PaymentViewStatus,
  { eyebrow: string; title: string; body: string; tone: "ok" | "error" | "pending" | "unknown" }
> = {
  ok: {
    eyebrow: "Pago procesado",
    title: "¡Gracias!",
    body: "Recibimos tu pago. La agencia confirma la emisión de la asistencia y, si corresponde, te comparte el voucher. Podés cerrar esta ventana.",
    tone: "ok",
  },
  error: {
    eyebrow: "Pago rechazado",
    title: "No pudimos cobrar",
    body: "La pasarela rechazó la operación y el pago no quedó confirmado. Podés reintentar el checkout o escribir a soporte con el número de referencia.",
    tone: "error",
  },
  pending: {
    eyebrow: "Pago pendiente",
    title: "Estamos confirmando",
    body: "Tu pago quedó en revisión. Puede demorar unos minutos. Si pasa el tiempo y no se acredita, contactá a soporte con la referencia.",
    tone: "pending",
  },
  unknown: {
    eyebrow: "Resultado del pago",
    title: "No encontramos el estado",
    body: "Este enlace no trae un resultado de pago. Si acabás de pagar o viste un error, escribinos y lo revisamos juntos.",
    tone: "unknown",
  },
}

const TONE = {
  ok: {
    iconBg: "bg-emerald-50 text-emerald-600",
    ring: "bg-emerald-400/40",
    chip: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  error: {
    iconBg: "bg-[#fff1ec] text-[#e84620]",
    ring: "bg-[#e84620]/30",
    chip: "bg-[#fff1ec] text-[#c53a1a] border-[#e84620]/25",
  },
  pending: {
    iconBg: "bg-amber-50 text-amber-600",
    ring: "bg-amber-400/40",
    chip: "bg-amber-50 text-amber-800 border-amber-200",
  },
  unknown: {
    iconBg: "bg-[#eef0f8] text-[#282f78]",
    ring: "bg-[#282f78]/20",
    chip: "bg-[#eef0f8] text-[#282f78] border-[#282f78]/15",
  },
} as const

function supportMessage(status: PaymentViewStatus, saleId: string | null): string {
  const ref = saleId ? ` Referencia: ${saleId}.` : ""
  if (status === "ok") {
    return `Hola, mi pago figura como procesado y necesito ayuda.${ref}`
  }
  if (status === "error") {
    return `Hola, mi pago fue rechazado y necesito ayuda.${ref}`
  }
  if (status === "pending") {
    return `Hola, mi pago quedó pendiente y necesito ayuda.${ref}`
  }
  return `Hola, no pude ver el resultado de mi pago y necesito ayuda.${ref}`
}

function StatusIcon({ tone }: { tone: PaymentViewStatus }) {
  if (tone === "error") return <X className="h-9 w-9" strokeWidth={2.4} />
  if (tone === "pending" || tone === "unknown") return <Clock3 className="h-8 w-8" strokeWidth={2.2} />
  return <Check className="h-9 w-9" strokeWidth={2.6} />
}

export default function PagoPage() {
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState<PaymentViewStatus>("unknown")
  const [saleId, setSaleId] = useState<string | null>(null)
  const [hasSession, setHasSession] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmSalePaymentResponse | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [rejected, setRejected] = useState(false)
  const [openingVoucher, setOpeningVoucher] = useState(false)
  const [openingZip, setOpeningZip] = useState(false)

  const [encryptedUrl, setEncryptedUrl] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const payment = params.get("payment")
    const id = params.get("sale_id")
    // GoAssistance: referencia cifrada del procesador (`url` o `encrypted_url`).
    const cipher = params.get("url") || params.get("encrypted_url")
    setSaleId(id)
    setEncryptedUrl(cipher && cipher.trim() ? cipher.trim() : null)
    setStatus(
      payment === "ok" || payment === "error" || payment === "pending" ? payment : "unknown"
    )
    setHasSession(Boolean(localStorage.getItem("auth_token")))
    setReady(true)
  }, [])

  const needsLogin =
    ready && Boolean(saleId) && !hasSession && (status === "ok" || status === "error" || status === "pending")

  useEffect(() => {
    if (!ready || !saleId) return
    if (status !== "ok" && status !== "error" && status !== "pending") return

    if (!hasSession) {
      setConfirmError(
        "Iniciá sesión en el portal para confirmar el pago. Sin sesión la emisión no se libera aunque el cobro esté aprobado."
      )
      return
    }

    let cancelled = false
    confirmSalePayment(saleId, { encryptedUrl })
      .then(async (result) => {
        if (cancelled) return
        // Si el confirm trae pocos vouchers, completar con GET /sales/{id}.
        let merged = result
        if (result.payment_received) {
          try {
            const detail = await getSale(saleId)
            if (cancelled) return
            const fromDetail = detail.vouchers || []
            const fromConfirm = result.vouchers || []
            if (fromDetail.length >= fromConfirm.length && fromDetail.length > 0) {
              merged = {
                ...result,
                voucher_number: detail.voucher_number ?? result.voucher_number,
                voucher_url: detail.voucher_url ?? result.voucher_url,
                vouchers: fromDetail,
              }
            }
          } catch {
            // Mantener respuesta del confirm si el detalle falla.
          }
        }
        if (cancelled) return
        setConfirm(merged)
        setConfirmError(null)
        setRejected(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const message = err instanceof Error ? err.message : "No se pudo confirmar el pago"
        setConfirmError(message)
        if (getApiErrorStatus(err) === 409) setRejected(true)
      })

    return () => {
      cancelled = true
    }
  }, [ready, saleId, hasSession, status, encryptedUrl])

  const viewStatus: PaymentViewStatus = rejected
    ? "error"
    : confirm?.payment_received
      ? "ok"
      : confirm
        ? "pending"
        : status
  const copy = COPY[viewStatus]
  const tone = TONE[copy.tone]
  const body = needsLogin
    ? "Para confirmar el pago y emitir el voucher necesitás estar logueado en el portal. Si cerrás esta ventana sin iniciar sesión, la venta puede quedar pendiente."
    : rejected && confirmError
      ? `${confirmError} Podés volver al portal y elegir otro medio de pago.`
      : confirm && !confirm.payment_received
        ? "El pago sigue pendiente. No hace falta abrir otro cobro: desde el portal podés volver a confirmar."
        : copy.body
  const whatsappHref = getSupportWhatsAppUrl(supportMessage(viewStatus, saleId))

  return (
    <main className="pago-shell relative min-h-screen overflow-hidden text-[#1c2148]">
      <style>{`
        .pago-shell {
          background:
            radial-gradient(880px 460px at 8% -8%, rgba(232, 70, 32, 0.38), transparent 58%),
            radial-gradient(640px 420px at 108% 0%, rgba(197, 74, 50, 0.32), transparent 52%),
            radial-gradient(520px 380px at 70% 115%, rgba(255, 255, 255, 0.08), transparent 50%),
            linear-gradient(165deg, #161c52 0%, #282f78 46%, #12163c 100%);
        }
        .pago-card { animation: pago-rise 0.55s cubic-bezier(.2,.8,.2,1) both; }
        .pago-icon { animation: pago-pop 0.6s 0.12s cubic-bezier(.2,.8,.2,1) both; }
        .pago-ring { animation: pago-ring 1.8s 0.35s ease-out infinite; }
        @keyframes pago-rise {
          from { opacity: 0; transform: translateY(18px) scale(0.985); }
          to { opacity: 1; transform: none; }
        }
        @keyframes pago-pop {
          0% { opacity: 0; transform: scale(0.55); }
          70% { opacity: 1; transform: scale(1.06); }
          100% { transform: scale(1); }
        }
        @keyframes pago-ring {
          0% { transform: scale(0.92); opacity: 0.55; }
          100% { transform: scale(1.55); opacity: 0; }
        }
      `}</style>

      <div className="pointer-events-none absolute -left-24 top-16 h-72 w-72 rounded-full bg-white/5 blur-2xl" />
      <div className="pointer-events-none absolute -right-16 bottom-10 h-80 w-80 rounded-full bg-[#e84620]/20 blur-3xl" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-lg flex-col items-center justify-center px-4 py-10 sm:px-6">
        <div className="mb-6 flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-2.5 backdrop-blur-md">
          <img src="/portal/biantsinfondo.png" alt="Biant Travel" className="h-9 w-auto object-contain" />
          <span className="h-7 w-px bg-white/25" />
          <img src="/portal/biantlogosf.png" alt="Biant" className="h-9 w-auto object-contain" />
        </div>

        <section className="pago-card w-full rounded-[28px] border border-white/70 bg-white px-6 py-8 shadow-[0_30px_80px_-36px_rgba(8,12,40,0.75)] sm:px-9 sm:py-10">
          {!ready ? (
            <div className="flex flex-col items-center gap-3 py-10">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#282f78] border-t-transparent" />
              <p className="text-sm text-[#5c638a]">Leyendo el resultado del pago…</p>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center text-center">
                <div className="relative mb-5 flex h-[88px] w-[88px] items-center justify-center">
                  <span className={`pago-ring absolute inset-0 rounded-full ${tone.ring}`} />
                  <span
                    className={`pago-icon relative flex h-[72px] w-[72px] items-center justify-center rounded-full ${tone.iconBg}`}
                  >
                    <StatusIcon tone={viewStatus} />
                  </span>
                </div>

                <span
                  className={`mb-3 inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${tone.chip}`}
                >
                  {copy.eyebrow}
                </span>
                <h1 className="text-[2rem] font-extrabold leading-none tracking-tight text-[#1a2048] sm:text-4xl">
                  {needsLogin ? "Iniciá sesión para confirmar" : copy.title}
                </h1>
                <p className="mt-3 max-w-sm text-sm leading-relaxed text-[#5c638a]">{body}</p>

                {needsLogin && confirmError && (
                  <div className="mt-4 w-full rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-900">
                    {confirmError}
                  </div>
                )}

                {saleId && (
                  <div className="mt-5 w-full rounded-2xl border border-[#e6e8f2] bg-[#f7f8fc] px-4 py-3 text-left">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8b91ad]">
                      Referencia
                    </p>
                    <p className="mt-1 break-all font-mono text-sm font-medium text-[#282f78]">{saleId}</p>
                  </div>
                )}
              </div>

              {(confirm?.voucher_number || (confirm?.vouchers && confirm.vouchers.length > 0)) && (
                <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-700">
                    {(confirm.vouchers?.length || 0) > 1
                      ? `Vouchers (${confirm.vouchers!.length})`
                      : "Voucher"}
                  </p>
                  {confirm.vouchers && confirm.vouchers.length > 0 ? (
                    <ul className="mt-2 space-y-2">
                      {confirm.vouchers.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-2 text-sm text-emerald-900"
                        >
                          <div className="min-w-0">
                            <p className="font-medium truncate">
                              {formatSaleVoucherTraveler(item)}
                            </p>
                            <p className="font-mono text-xs text-emerald-800/80">
                              Voucher {item.number || item.id}
                            </p>
                          </div>
                          {saleId && hasSession && (
                            <button
                              type="button"
                              disabled={openingVoucher || openingZip}
                              onClick={() => {
                                setOpeningVoucher(true)
                                void openSaleVoucherPdf(saleId, "es", item.id)
                                  .catch((err: unknown) => {
                                    const message =
                                      err instanceof Error
                                        ? err.message
                                        : "No se pudo abrir el voucher"
                                    setConfirmError(message)
                                  })
                                  .finally(() => setOpeningVoucher(false))
                              }}
                              className="shrink-0 text-sm font-semibold text-[#282f78] underline-offset-4 hover:underline disabled:opacity-60"
                            >
                              Ver
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 font-mono text-sm font-medium text-emerald-900">
                      {confirm.voucher_number}
                    </p>
                  )}
                  {saleId && hasSession && (
                    <div className="mt-2 flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={openingVoucher || openingZip}
                        onClick={() => {
                          setOpeningVoucher(true)
                          const firstId = confirm.vouchers?.[0]?.id
                          void openSaleVoucherPdf(saleId, "es", firstId)
                            .catch((err: unknown) => {
                              const message =
                                err instanceof Error ? err.message : "No se pudo abrir el voucher"
                              setConfirmError(message)
                            })
                            .finally(() => setOpeningVoucher(false))
                        }}
                        className="inline-flex text-sm font-semibold text-[#282f78] underline-offset-4 hover:underline disabled:opacity-60"
                      >
                        {openingVoucher
                          ? "Abriendo…"
                          : (confirm.vouchers?.length || 0) > 1
                            ? "Ver primer voucher"
                            : "Ver voucher"}
                      </button>
                      {(confirm.vouchers?.length || 0) > 1 && (
                        <button
                          type="button"
                          disabled={openingVoucher || openingZip}
                          onClick={() => {
                            setOpeningZip(true)
                            void downloadSaleVouchersZip(saleId, "es")
                              .catch((err: unknown) => {
                                const message =
                                  err instanceof Error
                                    ? err.message
                                    : "No se pudo descargar el zip"
                                setConfirmError(message)
                              })
                              .finally(() => setOpeningZip(false))
                          }}
                          className="inline-flex text-sm font-semibold text-[#282f78] underline-offset-4 hover:underline disabled:opacity-60"
                        >
                          {openingZip ? "Descargando zip…" : "Descargar todos (ZIP)"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="mt-6 rounded-2xl border border-[#eceef6] bg-[#fbfbfe] p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#282f78] text-white">
                    <Headset className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[#1a2048]">¿Algo no salió bien?</p>
                    <p className="mt-0.5 text-sm leading-snug text-[#5c638a]">
                      Escribinos a soporte. Contanos qué pasó y, si lo tenés, el número de referencia.
                    </p>
                  </div>
                </div>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#128C7E] text-sm font-semibold text-white shadow-md shadow-[#128C7E]/25 transition hover:bg-[#0e7a6e]"
                >
                  <WhatsAppIcon className="h-4 w-4" />
                  Contactar soporte
                </a>
              </div>

              {needsLogin ? (
                <Link
                  href={
                    saleId
                      ? `/?sale_id=${encodeURIComponent(saleId)}&payment=${status === "unknown" ? "pending" : status}`
                      : "/"
                  }
                  className="mt-4 flex h-11 w-full items-center justify-center rounded-xl bg-[#282f78] text-sm font-semibold text-white transition hover:bg-[#1f255f]"
                >
                  Ir al portal e iniciar sesión
                </Link>
              ) : hasSession ? (
                <Link
                  href={
                    saleId && viewStatus !== "unknown"
                      ? `/?sale_id=${encodeURIComponent(saleId)}&payment=${viewStatus}`
                      : "/"
                  }
                  className="mt-4 flex h-11 w-full items-center justify-center rounded-xl border border-[#d9dced] text-sm font-semibold text-[#282f78] transition hover:bg-[#f4f5fb]"
                >
                  Volver al portal
                </Link>
              ) : null}
            </>
          )}
        </section>

        <p className="mt-6 text-center text-xs text-white/55">Biant · Asistencia al viajero</p>
      </div>
    </main>
  )
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.33.16 11.89c0 2.1.55 4.15 1.6 5.96L0 24l6.3-1.65a11.9 11.9 0 0 0 5.76 1.47h.01c6.56 0 11.89-5.33 11.89-11.9 0-3.18-1.24-6.16-3.44-8.44ZM12.07 21.8h-.01a9.9 9.9 0 0 1-5.04-1.38l-.36-.21-3.74.98 1-3.64-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.9-9.89 2.64 0 5.13 1.03 7 2.9a9.82 9.82 0 0 1 2.89 7c0 5.45-4.44 9.87-9.89 9.87Zm5.42-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.47-1.75-1.64-2.05-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z" />
    </svg>
  )
}
