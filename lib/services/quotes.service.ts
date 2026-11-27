/**
 * Servicio de Cotizaciones
 * Endpoints relacionados con la creación y gestión de cotizaciones
 */

import { apiClient } from "../api"
import type { CreateQuoteRequest, CreateQuoteResponse } from "./types"

/**
 * Crear Cotización
 * Obtiene cotizaciones de todas las compañías disponibles
 */
export async function createQuote(data: CreateQuoteRequest): Promise<CreateQuoteResponse> {
  console.log("[cotización] request:", data)
  const response = await apiClient.post<CreateQuoteResponse>("/v1/quotes", data)
  console.log(
    "[cotización] planes promocion_id:",
    (response.data.plans || []).map((plan) => ({
      plan_id: plan.plan_id,
      company: plan.company,
      promocion_id: plan.promocion_id ?? null,
      discount_pct: plan.discount_pct ?? null,
      promotion_name: plan.promotion_name ?? null,
    }))
  )
  return response.data
}
