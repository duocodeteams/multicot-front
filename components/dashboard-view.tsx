"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/app-sidebar"
import { DashboardHeader } from "@/components/dashboard-header"
import { PromotionsBanner } from "@/components/promotions-banner"
import { PromotionsModal } from "@/components/promotions-modal"
import { WhatsAppSalesAdminBanner } from "@/components/whatsapp-sales-admin-banner"
import { useWhatsAppPendingSales } from "@/hooks/use-whatsapp-pending-sales"
import { PromotionsView } from "@/components/promotions-view"
import { QuotationForm, type QuotationData } from "@/components/quotation-form"
import { QuotationResults, QuotationResultsSkeleton } from "@/components/quotation-results"
import { SettingsView } from "@/components/settings-view"
import { AdminUsersAgencies } from "@/components/admin-users-agencies"
import { AdminCreateAgency } from "@/components/admin-create-agency"
import { AdminCreateUser } from "@/components/admin-create-user"
import { AdminManagement } from "@/components/admin-management"
import { AdminPlansManagement } from "@/components/admin-plans-management"
import { AdminPromotionsManagement } from "@/components/admin-promotions-management"
import { PlanEmissionView } from "@/components/plan-emission-view"
import type { SelectedPlan } from "@/components/plan-emission-view"
import { PlanComparisonView } from "@/components/plan-comparison-view"
import { IssuancesView } from "@/components/issuances-view"
import { MySalesView, type ResumeSaleRequest } from "@/components/my-sales-view"
import { OmintEmissionFlow } from "@/components/issuance/omint-emission-flow"
import { InterAssistEmissionFlow } from "@/components/issuance/inter-assist-emission-flow"
import { NewTravelEmissionFlow } from "@/components/issuance/new-travel-emission-flow"
import { TerrawindEmissionFlow } from "@/components/issuance/terrawind-emission-flow"
import { UniversalEmissionFlow } from "@/components/issuance/universal-emission-flow"
import { GoAssistanceEmissionFlow } from "@/components/issuance/go-assistance-emission-flow"
import type { Plan } from "@/components/quotation-results"
import { createQuote, getSale } from "@/lib/services"
import { mapQuotationDataToApi } from "@/lib/services/quotes.mapper"
import {
  clearOmintSaleContext,
  getOmintSaleContext,
  isOmintCompany,
  readOmintReturnParams,
} from "@/lib/issuance/omint-session"
import {
  clearInterAssistSaleContext,
  getInterAssistSaleContext,
  isInterAssistCompany,
  readSaleReturnParams,
  resolveInterAssistQuoteId,
} from "@/lib/issuance/inter-assist-session"
import {
  clearNewTravelSaleContext,
  getNewTravelSaleContext,
  isNewTravelCompany,
  resolveNewTravelQuoteId,
} from "@/lib/issuance/new-travel-session"
import {
  clearTerrawindSaleContext,
  getTerrawindSaleContext,
  isTerrawindCompany,
  resolveTerrawindQuoteId,
} from "@/lib/issuance/terrawind-session"
import {
  clearUniversalSaleContext,
  getUniversalSaleContext,
  isUniversalCompany,
  resolveUniversalQuoteId,
} from "@/lib/issuance/universal-session"
import {
  clearCardinalSaleContext,
  isCardinalCompany,
  resolveCardinalQuoteId,
} from "@/lib/issuance/cardinal-session"
import {
  isCardinalWhatsAppEmissionEnabled,
  isUniversalWhatsAppEmissionEnabled,
} from "@/lib/issuance/whatsapp-emission"
import {
  clearGoAssistanceSaleContext,
  getGoAssistanceSaleContext,
  isGoAssistanceCompany,
  resolveGoAssistanceQuoteId,
} from "@/lib/issuance/go-assistance-session"
import { WhatsAppEmissionFlow } from "@/components/issuance/whatsapp-emission-flow"
import {
  clearCurrentUserOpenSales,
  getOpenSaleBySaleId,
} from "@/lib/issuance/sale-persistence"
import type { SaleCompanySlug, SalePaymentReturnStatus } from "@/lib/issuance/sales-types"
import { toast } from "sonner"

type ViewState =
  | "form"
  | "loading"
  | "results"
  | "emission"
  | "comparison"
  | "promotions"
  | "my-sales"
  | "issuances"
  | "settings"
  | "admin-users-agencies"
  | "admin-create-agency"
  | "admin-create-user"
  | "admin-management"
  | "admin-plans"
  | "admin-promotions"

type ResumeCompany = SaleCompanySlug | null

function quoteIdForPlan(plan: SelectedPlan, company: ResumeCompany): string {
  if (company === "inter_assist" || isInterAssistCompany(plan.empresaCotizacion)) {
    return resolveInterAssistQuoteId(plan)
  }
  if (company === "new_travel" || isNewTravelCompany(plan.empresaCotizacion)) {
    return resolveNewTravelQuoteId(plan)
  }
  if (company === "terrawind" || isTerrawindCompany(plan.empresaCotizacion)) {
    return resolveTerrawindQuoteId(plan)
  }
  if (company === "universal" || isUniversalCompany(plan.empresaCotizacion)) {
    return resolveUniversalQuoteId(plan)
  }
  if (company === "cardinal" || isCardinalCompany(plan.empresaCotizacion)) {
    return resolveCardinalQuoteId(plan)
  }
  if (company === "go_assistance" || isGoAssistanceCompany(plan.empresaCotizacion)) {
    return resolveGoAssistanceQuoteId(plan)
  }
  return String(plan.id)
}

export function DashboardView() {
  const [view, setView] = useState<ViewState>("form")
  const [quotationData, setQuotationData] = useState<QuotationData | null>(null)
  const [quotationResponse, setQuotationResponse] = useState<any | null>(null)
  const [selectedPlan, setSelectedPlan] = useState<SelectedPlan | null>(null)
  const [plansToCompare, setPlansToCompare] = useState<Plan[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [resumeSaleId, setResumeSaleId] = useState<string | null>(null)
  const [paymentReturn, setPaymentReturn] = useState<SalePaymentReturnStatus | null>(null)
  const [resumeCompany, setResumeCompany] = useState<ResumeCompany>(null)
  const whatsappPending = useWhatsAppPendingSales()

  /**
   * Volver al inicio = abandonar emisión en curso.
   * No recuperar ventas abiertas del localStorage; Mis ventas / return URL sí retoman.
   */
  const abandonEmissionResume = () => {
    clearCurrentUserOpenSales()
    clearOmintSaleContext()
    clearInterAssistSaleContext()
    clearNewTravelSaleContext()
    clearTerrawindSaleContext()
    clearUniversalSaleContext()
    clearCardinalSaleContext()
    clearGoAssistanceSaleContext()
    setResumeSaleId(null)
    setPaymentReturn(null)
    setResumeCompany(null)
    setSelectedPlan(null)
  }

  // Al montar el dashboard sin return URL: limpiar basura de emisiones viejas en el browser.
  useEffect(() => {
    const fromOmintHelper = readOmintReturnParams()
    const fromShared = readSaleReturnParams()
    const saleIdFromUrl = fromOmintHelper.saleId || fromShared.saleId
    if (saleIdFromUrl) return
    clearCurrentUserOpenSales()
    clearOmintSaleContext()
    clearInterAssistSaleContext()
    clearNewTravelSaleContext()
    clearTerrawindSaleContext()
    clearUniversalSaleContext()
    clearCardinalSaleContext()
    clearGoAssistanceSaleContext()
  }, [])

  // Solo retomar por return URL (?sale_id=&payment=), no por localStorage al entrar al dashboard.
  useEffect(() => {
    const fromOmintHelper = readOmintReturnParams()
    const fromShared = readSaleReturnParams()
    const saleIdFromUrl = fromOmintHelper.saleId || fromShared.saleId
    const payment = fromOmintHelper.payment || fromShared.payment
    if (!saleIdFromUrl) return

    setResumeSaleId(saleIdFromUrl)
    setPaymentReturn(payment)

    const omintCtx = getOmintSaleContext()
    const interCtx = getInterAssistSaleContext()
    const newTravelCtx = getNewTravelSaleContext()
    const terrawindCtx = getTerrawindSaleContext()
    const universalCtx = getUniversalSaleContext()
    const goCtx = getGoAssistanceSaleContext()
    const stored = getOpenSaleBySaleId(saleIdFromUrl)

    if (omintCtx?.saleId === saleIdFromUrl && omintCtx.plan && omintCtx.quotationData) {
      setSelectedPlan(omintCtx.plan)
      setQuotationData(omintCtx.quotationData)
      setResumeCompany("omint")
      setView("emission")
      return
    }

    if (interCtx?.saleId === saleIdFromUrl && interCtx.plan && interCtx.quotationData) {
      setSelectedPlan(interCtx.plan)
      setQuotationData(interCtx.quotationData)
      setResumeCompany("inter_assist")
      setView("emission")
      return
    }

    if (newTravelCtx?.saleId === saleIdFromUrl && newTravelCtx.plan && newTravelCtx.quotationData) {
      setSelectedPlan(newTravelCtx.plan)
      setQuotationData(newTravelCtx.quotationData)
      setResumeCompany("new_travel")
      setView("emission")
      return
    }

    if (terrawindCtx?.saleId === saleIdFromUrl && terrawindCtx.plan && terrawindCtx.quotationData) {
      setSelectedPlan(terrawindCtx.plan)
      setQuotationData(terrawindCtx.quotationData)
      setResumeCompany("terrawind")
      setView("emission")
      return
    }

    if (universalCtx?.saleId === saleIdFromUrl && universalCtx.plan && universalCtx.quotationData) {
      setSelectedPlan(universalCtx.plan)
      setQuotationData(universalCtx.quotationData)
      setResumeCompany("universal")
      setView("emission")
      return
    }

    if (goCtx?.saleId === saleIdFromUrl && goCtx.plan && goCtx.quotationData) {
      setSelectedPlan(goCtx.plan)
      setQuotationData(goCtx.quotationData)
      setResumeCompany("go_assistance")
      setView("emission")
      return
    }

    if (stored?.saleId === saleIdFromUrl && stored.plan && stored.quotationData) {
      setSelectedPlan(stored.plan)
      setQuotationData(stored.quotationData)
      setResumeCompany(stored.company)
      setView("emission")
      return
    }

    getSale(saleIdFromUrl)
      .then((sale) => {
        const company = String(sale.company || "").toLowerCase()
        let resolved: ResumeCompany = null
        if (company.includes("universal")) resolved = "universal"
        else if (company.includes("inter")) resolved = "inter_assist"
        else if (company.includes("new_travel") || company.includes("newtravel")) {
          resolved = "new_travel"
        } else if (company.includes("terrawind") || company.includes("terra")) {
          resolved = "terrawind"
        } else if (
          company.includes("go_assistance") ||
          company.includes("goassistance") ||
          company === "go"
        ) {
          resolved = "go_assistance"
        } else if (company.includes("omint")) resolved = "omint"

        setResumeCompany(resolved)
        if (!resolved) {
          toast.error("No se pudo retomar la emisión", {
            description:
              "No reconocimos la compañía de esta venta. Abrila desde Mis ventas o Emisiones.",
          })
          setResumeSaleId(null)
          setPaymentReturn(null)
          return
        }
        setView("emission")
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : "No se pudo cargar la venta del retorno de pago"
        toast.error("No se pudo retomar la emisión", { description: message })
        setResumeSaleId(null)
        setPaymentReturn(null)
        setResumeCompany(null)
      })
  }, [])

  const handleSubmit = async (data: QuotationData) => {
    // Nueva cotización: no arrastrar una emisión anterior del mismo plan/viaje.
    abandonEmissionResume()
    setQuotationData(data)
    setView("loading")
    setIsLoading(true)

    try {
      const apiData = mapQuotationDataToApi(data)
      const response = await createQuote(apiData)
      setQuotationResponse(response)
      setView("results")
      toast.success("Cotización realizada", {
        description: "Se han encontrado opciones de asistencia",
      })
    } catch (error: any) {
      console.error("Error al cotizar:", error)
      toast.error("Error al cotizar", {
        description: error.message || "Ocurrió un error al realizar la cotización",
      })
      setView("form")
    } finally {
      setIsLoading(false)
    }
  }

  const handleBack = () => {
    abandonEmissionResume()
    setView("form")
  }

  const handleSelectPlan = (plan: SelectedPlan) => {
    const company: ResumeCompany = isOmintCompany(plan.empresaCotizacion)
      ? "omint"
      : isInterAssistCompany(plan.empresaCotizacion)
        ? "inter_assist"
        : isNewTravelCompany(plan.empresaCotizacion)
          ? "new_travel"
          : isTerrawindCompany(plan.empresaCotizacion)
            ? "terrawind"
            : isUniversalCompany(plan.empresaCotizacion)
              ? "universal"
              : isCardinalCompany(plan.empresaCotizacion)
                ? "cardinal"
                : isGoAssistanceCompany(plan.empresaCotizacion)
                  ? "go_assistance"
                  : null

    if (company === "inter_assist") {
      console.log("[Inter Assist] plan seleccionado", {
        id: plan.id,
        planId: plan.planId,
        name: plan.name,
        promocionId: plan.promocionId,
        discountPct: plan.discountPct,
        promotionName: plan.promotionName,
        priceUsd: plan.priceUsd,
        priceArs: plan.priceArs,
      })
    }

    // Desde resultados siempre se abre/crea venta nueva vía openOrResumeSale.
    // No forzar sale_id viejo (evita reabrir un voucher emitido del mismo plan).
    setSelectedPlan(plan)
    setResumeCompany(company)
    setPaymentReturn(null)
    setResumeSaleId(null)
    setView("emission")
  }

  const handleContinueSale = (req: ResumeSaleRequest) => {
    const binding = getOpenSaleBySaleId(req.saleId)
    setResumeSaleId(req.saleId)
    setResumeCompany(req.company || binding?.company || null)
    setPaymentReturn(null)
    if (binding?.plan && binding?.quotationData) {
      setSelectedPlan(binding.plan)
      setQuotationData(binding.quotationData)
    } else {
      setSelectedPlan(null)
      // Mantener quotationData previo solo si no hay binding; el resume-only flow no lo necesita
    }
    setView("emission")
  }

  const handleBackToResults = () => {
    // Vuelve a resultados: la venta incompleta puede seguir en storage para retomar checkout.
    setResumeSaleId(null)
    setPaymentReturn(null)
    setView("results")
  }

  const handleCompare = (plans: Plan[]) => {
    setPlansToCompare(plans)
    setView("comparison")
  }

  const handleBackFromComparison = () => {
    setView("results")
  }

  const handleNavigateToForm = () => {
    abandonEmissionResume()
    setView("form")
  }
  const handleNavigateToPromotions = () => setView("promotions")
  const handleNavigateToMySales = () => setView("my-sales")
  const handleNavigateToIssuances = () => setView("issuances")
  const handleNavigateToSettings = () => setView("settings")
  const handleNavigateToAdminUsersAgencies = () => setView("admin-users-agencies")
  const handleNavigateToAdminCreateAgency = () => setView("admin-create-agency")
  const handleNavigateToAdminCreateUser = () => setView("admin-create-user")
  const handleNavigateToAdminManagement = () => setView("admin-management")
  const handleNavigateToAdminPlans = () => setView("admin-plans")
  const handleNavigateToAdminPromotions = () => setView("admin-promotions")

  const showFullEmission = view === "emission" && selectedPlan && quotationData
  const showResumeOnlyEmission =
    view === "emission" && resumeSaleId && !(selectedPlan && quotationData)

  return (
    <SidebarProvider>
      <AppSidebar
        onNavigateToForm={handleNavigateToForm}
        onNavigateToPromotions={handleNavigateToPromotions}
        onNavigateToMySales={handleNavigateToMySales}
        onNavigateToIssuances={handleNavigateToIssuances}
        onNavigateToSettings={handleNavigateToSettings}
        onNavigateToAdminUsersAgencies={handleNavigateToAdminUsersAgencies}
        onNavigateToAdminCreateAgency={handleNavigateToAdminCreateAgency}
        onNavigateToAdminCreateUser={handleNavigateToAdminCreateUser}
        onNavigateToAdminManagement={handleNavigateToAdminManagement}
        onNavigateToAdminPlans={handleNavigateToAdminPlans}
        onNavigateToAdminPromotions={handleNavigateToAdminPromotions}
        currentView={view}
      />
      <SidebarInset>
        <DashboardHeader
          currentView={view}
          onNavigateToIssuances={handleNavigateToIssuances}
          whatsappPendingEnabled={whatsappPending.enabled}
          whatsappPendingCount={whatsappPending.count}
          whatsappPendingItems={whatsappPending.items}
        />
        <PromotionsModal onNavigateToPromotions={handleNavigateToPromotions} />
        <div className="flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-4 md:p-6 w-full min-w-0 max-w-full">
          {view !== "loading" && (
            <WhatsAppSalesAdminBanner
              enabled={whatsappPending.enabled}
              count={whatsappPending.count}
              items={whatsappPending.items}
              loading={whatsappPending.loading}
              onRefresh={() => void whatsappPending.refresh()}
              onNavigateToIssuances={handleNavigateToIssuances}
            />
          )}
          {view === "form" && (
            <>
              <PromotionsBanner onNavigateToPromotions={handleNavigateToPromotions} />
              <QuotationForm onSubmit={handleSubmit} isLoading={isLoading} />
            </>
          )}
          {view === "loading" && <QuotationResultsSkeleton />}
          {view === "results" && quotationData && (
            <QuotationResults
              data={quotationData}
              backendResponse={quotationResponse}
              onBack={handleBack}
              onSelectPlan={handleSelectPlan}
              onCompare={handleCompare}
            />
          )}
          {view === "comparison" && plansToCompare.length >= 2 && quotationData && (
            <PlanComparisonView
              plans={plansToCompare}
              quotationData={quotationData}
              onBack={handleBackFromComparison}
              onSelectPlan={handleSelectPlan}
            />
          )}
          {showFullEmission && (
            <PlanEmissionView
              plan={selectedPlan!}
              quotationData={quotationData!}
              onBack={handleBackToResults}
              onBackToForm={handleBack}
              quoteId={quoteIdForPlan(
                selectedPlan!,
                resumeCompany ||
                  (isOmintCompany(selectedPlan!.empresaCotizacion)
                    ? "omint"
                    : isInterAssistCompany(selectedPlan!.empresaCotizacion)
                      ? "inter_assist"
                      : isNewTravelCompany(selectedPlan!.empresaCotizacion)
                        ? "new_travel"
                        : isTerrawindCompany(selectedPlan!.empresaCotizacion)
                          ? "terrawind"
                          : isUniversalCompany(selectedPlan!.empresaCotizacion)
                            ? "universal"
                            : isCardinalCompany(selectedPlan!.empresaCotizacion)
                              ? "cardinal"
                              : isGoAssistanceCompany(selectedPlan!.empresaCotizacion)
                                ? "go_assistance"
                                : null)
              )}
              initialSaleId={resumeSaleId}
              paymentReturn={paymentReturn}
            />
          )}
          {showResumeOnlyEmission && resumeCompany === "inter_assist" && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Retomar emisión Inter Assist
                </h2>
                <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
              </div>
              <InterAssistEmissionFlow
                initialSaleId={resumeSaleId}
                paymentReturn={paymentReturn}
                onBack={handleBack}
              />
            </div>
          )}
          {showResumeOnlyEmission && resumeCompany === "new_travel" && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Retomar emisión New Travel
                </h2>
                <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
              </div>
              <NewTravelEmissionFlow
                initialSaleId={resumeSaleId}
                paymentReturn={paymentReturn}
                onBack={handleBack}
              />
            </div>
          )}
          {showResumeOnlyEmission && resumeCompany === "universal" && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Retomar emisión Universal
                </h2>
                <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
              </div>
              {isUniversalWhatsAppEmissionEnabled() ? (
                <WhatsAppEmissionFlow
                  company="universal"
                  companyLabel={selectedPlan?.empresaCotizacion || "Universal Assistance"}
                  plan={selectedPlan}
                  quotationData={quotationData}
                  initialSaleId={resumeSaleId}
                  onBack={handleBack}
                />
              ) : (
                <UniversalEmissionFlow
                  initialSaleId={resumeSaleId}
                  paymentReturn={paymentReturn}
                  onBack={handleBack}
                />
              )}
            </div>
          )}
          {showResumeOnlyEmission &&
            resumeCompany === "cardinal" &&
            isCardinalWhatsAppEmissionEnabled() && (
              <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">
                    Retomar emisión Cardinal
                  </h2>
                  <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
                </div>
                <WhatsAppEmissionFlow
                  company="cardinal"
                  companyLabel={selectedPlan?.empresaCotizacion || "Cardinal Assistance"}
                  plan={selectedPlan}
                  quotationData={quotationData}
                  initialSaleId={resumeSaleId}
                  onBack={handleBack}
                />
              </div>
            )}
          {showResumeOnlyEmission && resumeCompany === "terrawind" && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Retomar emisión Terrawind
                </h2>
                <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
              </div>
              <TerrawindEmissionFlow
                initialSaleId={resumeSaleId}
                paymentReturn={paymentReturn}
                onBack={handleBack}
              />
            </div>
          )}
          {showResumeOnlyEmission && resumeCompany === "go_assistance" && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Retomar emisión GoAssistance
                </h2>
                <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
              </div>
              <GoAssistanceEmissionFlow
                initialSaleId={resumeSaleId}
                paymentReturn={paymentReturn}
                onBack={handleBack}
              />
            </div>
          )}
          {showResumeOnlyEmission && resumeCompany === "omint" && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Retomar emisión Omint</h2>
                <p className="text-xs text-muted-foreground">Venta {resumeSaleId}</p>
              </div>
              <OmintEmissionFlow
                initialSaleId={resumeSaleId}
                paymentReturn={paymentReturn}
                onBack={handleBack}
              />
            </div>
          )}
          {showResumeOnlyEmission && !resumeCompany && (
            <div className="w-full max-w-3xl mx-auto flex flex-col gap-3 rounded-xl border border-destructive/30 bg-card p-4">
              <h2 className="text-lg font-semibold text-foreground">No se pudo retomar la emisión</h2>
              <p className="text-sm text-muted-foreground">
                Falta el contexto de la compañía para la venta {resumeSaleId}. Volvé a Mis ventas o
                Emisiones y abrí la venta desde ahí.
              </p>
              <Button variant="outline" className="w-fit" onClick={handleBack}>
                Volver al inicio
              </Button>
            </div>
          )}
          {view === "promotions" && <PromotionsView />}
          {view === "my-sales" && <MySalesView onContinueSale={handleContinueSale} />}
          {view === "issuances" && <IssuancesView onContinueSale={handleContinueSale} />}
          {view === "settings" && <SettingsView />}
          {view === "admin-users-agencies" && <AdminUsersAgencies />}
          {view === "admin-create-agency" && <AdminCreateAgency />}
          {view === "admin-create-user" && <AdminCreateUser />}
          {view === "admin-management" && <AdminManagement />}
          {view === "admin-plans" && <AdminPlansManagement />}
          {view === "admin-promotions" && <AdminPromotionsManagement />}
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
