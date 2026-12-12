/** Número de soporte WhatsApp (mismo para ayuda y cotizaciones grupales). */
export function getSupportPhone(): string {
  return (process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? "").replace(/\D/g, "")
}

/**
 * URL de WhatsApp con texto prearmado.
 * api.whatsapp.com preserva mejor los saltos de línea que wa.me en varios clientes.
 */
export function getSupportWhatsAppUrl(message: string): string {
  const phone = getSupportPhone()
  // WhatsApp espera CRLF o LF; encodeURIComponent convierte \n en %0A.
  const normalized = message.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const text = encodeURIComponent(normalized)
  return phone
    ? `https://api.whatsapp.com/send?phone=${phone}&text=${text}`
    : `https://api.whatsapp.com/send?text=${text}`
}
