import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Resultado del pago | Biant",
  description: "Estado de tu pago de asistencia al viajero",
}

export default function PagoLayout({ children }: { children: React.ReactNode }) {
  return children
}
