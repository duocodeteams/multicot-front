"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { getSaleCountries, getSaleProvinces } from "@/lib/services"
import type { SaleCatalogItem, SaleCompanySlug } from "@/lib/issuance/sales-types"

function getApiErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return "Ocurrió un error"
}

/**
 * Catálogo país/provincia para el formulario de pasajeros.
 * Cambia el prefijo de API según company (omint | inter_assist | new_travel | terrawind | go_assistance).
 *
 * Terrawind no tiene provincias. El titular igual manda province_id: países de
 * residencia y provincias salen del catálogo que ya usa New Travel (Georef en AR).
 * Los destinos SETW siguen en GET /v1/sales/terrawind/countries.
 *
 * Universal y GoAssistance no publican catálogo de residencia. Países y
 * provincias salen del catálogo de Inter Assist (cca2 + Georef en AR).
 */
export function useSaleLocationCatalog(
  company: SaleCompanySlug,
  countryId: string
) {
  const [countries, setCountries] = useState<SaleCatalogItem[]>([])
  const [provinces, setProvinces] = useState<SaleCatalogItem[]>([])
  const [loadingCountries, setLoadingCountries] = useState(true)
  const [loadingProvinces, setLoadingProvinces] = useState(false)
  const residenceCompany: SaleCompanySlug =
    company === "terrawind"
      ? "new_travel"
      : company === "universal" ||
          company === "cardinal" ||
          company === "go_assistance"
        ? "inter_assist"
        : company

  useEffect(() => {
    let cancelled = false
    async function loadCountries() {
      setLoadingCountries(true)
      try {
        const items = await getSaleCountries(residenceCompany)
        if (!cancelled) setCountries(items)
      } catch (err) {
        if (!cancelled) {
          setCountries([])
          toast.error("No se pudieron cargar los países", {
            description: getApiErrorMessage(err),
          })
        }
      } finally {
        if (!cancelled) setLoadingCountries(false)
      }
    }
    void loadCountries()
    return () => {
      cancelled = true
    }
  }, [residenceCompany])

  useEffect(() => {
    if (!countryId) {
      setProvinces([])
      setLoadingProvinces(false)
      return
    }
    let cancelled = false
    async function loadProvinces() {
      setLoadingProvinces(true)
      try {
        const items = await getSaleProvinces(countryId, residenceCompany)
        if (!cancelled) setProvinces(items)
      } catch (err) {
        if (!cancelled) {
          setProvinces([])
          toast.error("No se pudieron cargar las provincias", {
            description: getApiErrorMessage(err),
          })
        }
      } finally {
        if (!cancelled) setLoadingProvinces(false)
      }
    }
    void loadProvinces()
    return () => {
      cancelled = true
    }
  }, [residenceCompany, countryId])

  // Omint siempre exige provincia. Terrawind también: el titular manda province_id
  // (catálogo AR de New Travel). GO exige provincia en el titular (Georef local).
  // IA/New Travel solo si AR o el catálogo trae items.
  const provinceRequired =
    company === "omint" ||
    company === "terrawind" ||
    company === "universal" ||
    company === "cardinal" ||
    company === "go_assistance" ||
    countryId === "AR" ||
    provinces.length > 0

  return {
    countries,
    provinces,
    loadingCountries,
    loadingProvinces,
    provinceRequired,
  }
}
