"use client"

import { useState } from "react"
import { AlertCircle, ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { QuotationData } from "@/components/quotation-form"
import { OmintEmissionFlow } from "@/components/issuance/omint-emission-flow"
import { InterAssistEmissionFlow } from "@/components/issuance/inter-assist-emission-flow"
import { NewTravelEmissionFlow } from "@/components/issuance/new-travel-emission-flow"
import { TerrawindEmissionFlow } from "@/components/issuance/terrawind-emission-flow"
import { GoAssistanceEmissionFlow } from "@/components/issuance/go-assistance-emission-flow"
import { PlanSummarySidebar } from "@/components/issuance/plan-summary-sidebar"
import { normalizeCompanyCode } from "@/lib/issuance/schema-utils"
import { isOmintCompany } from "@/lib/issuance/omint-session"
import { isInterAssistCompany } from "@/lib/issuance/inter-assist-session"
import { isNewTravelCompany } from "@/lib/issuance/new-travel-session"
import { isTerrawindCompany } from "@/lib/issuance/terrawind-session"
import { isUniversalCompany } from "@/lib/issuance/universal-session"
import { isGoAssistanceCompany } from "@/lib/issuance/go-assistance-session"
import { isCardinalCompany } from "@/lib/issuance/cardinal-session"
import {
  isCardinalWhatsAppEmissionEnabled,
  isUniversalWhatsAppEmissionEnabled,
} from "@/lib/issuance/whatsapp-emission"
import { UniversalEmissionFlow } from "@/components/issuance/universal-emission-flow"
import { WhatsAppEmissionFlow } from "@/components/issuance/whatsapp-emission-flow"
import type { SalePaymentReturnStatus } from "@/lib/issuance/sales-types"
import type { SelectedPlan } from "@/lib/issuance/types"

export type { SelectedPlan }

type PlanEmissionViewProps = {
  plan: SelectedPlan
  quotationData: QuotationData
  onBack: () => void
  onBackToForm?: () => void
  /** Omint: quotationId|productId. Inter Assist: plan_id. */
  quoteId?: string
  initialSaleId?: string | null
  paymentReturn?: SalePaymentReturnStatus | null
}

/** Fallback portal mientras no haya API de emisión para esa compañía */
const portalUrls: Record<string, string> = {
  cardinalassistance: "https://evoucher.cardinalassistance.com/bo/login",
  universalassistance: "https://ar.ec.universal-assistance.com/Emision/Login",
  newtravelassistance: "https://newtravelassistance.page/app/pages/login.php",
  goassistance: "https://back.goassistance.com/v3/Ingresar?ReturnUrl=%2Fv3%2F",
  interassist: "https://interassist.com/auth/login",
  interassistance: "https://interassist.com/auth/login",
  inter: "https://interassist.com/auth/login",
  omint: "https://core.omintassistance.com.ar/Account/Login",
  omintassistance: "https://core.omintassistance.com.ar/Account/Login",
  omintassist: "https://core.omintassistance.com.ar/Account/Login",
}

export function PlanEmissionView({
  plan,
  quotationData,
  onBack,
  onBackToForm,
  quoteId,
  initialSaleId,
  paymentReturn,
}: PlanEmissionViewProps) {
  const companyKey = normalizeCompanyCode(plan.empresaCotizacion)
  const portalUrl = portalUrls[companyKey]
  const omint = isOmintCompany(plan.empresaCotizacion)
  const interAssist = isInterAssistCompany(plan.empresaCotizacion)
  const newTravel = isNewTravelCompany(plan.empresaCotizacion)
  const terrawind = isTerrawindCompany(plan.empresaCotizacion)
  const universal = isUniversalCompany(plan.empresaCotizacion)
  const cardinal = isCardinalCompany(plan.empresaCotizacion)
  const goAssistance = isGoAssistanceCompany(plan.empresaCotizacion)
  const universalWhatsApp = universal && isUniversalWhatsAppEmissionEnabled()
  const cardinalWhatsApp = cardinal && isCardinalWhatsAppEmissionEnabled()
  const whatsappEmission = universalWhatsApp || cardinalWhatsApp
  const hasApiEmission =
    omint ||
    interAssist ||
    newTravel ||
    terrawind ||
    (universal && !universalWhatsApp) ||
    goAssistance
  const hasPanelEmission = hasApiEmission || whatsappEmission
  const resolvedQuoteId = quoteId || String(plan.id)

  const [saleAmount, setSaleAmount] = useState<number | null>(null)
  const [saleCurrency, setSaleCurrency] = useState<string | undefined>(undefined)

  const subtitle = !hasPanelEmission
    ? "Esta compañía todavía no tiene emisión disponible en el panel"
    : whatsappEmission
      ? `${plan.empresaCotizacion} · Formulario y solicitud por WhatsApp`
      : omint
        ? `${plan.empresaCotizacion} · Completá los datos para emitir`
        : goAssistance
          ? `${plan.empresaCotizacion} · Pasajeros, condición fiscal y checkout`
          : `${plan.empresaCotizacion} · Pasajeros, checkout y voucher`

  return (
    <div className="w-full max-w-6xl mx-auto flex flex-col gap-4">
      <div className="flex items-center gap-2 sm:gap-3">
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="h-10 shrink-0 gap-1.5 px-2.5 sm:px-3"
          aria-label="Volver a resultados"
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden sm:inline text-xs">Resultados</span>
        </Button>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground leading-tight truncate">
            {plan.name}
          </h2>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
      </div>

      <PlanSummarySidebar
        plan={plan}
        quotationData={quotationData}
        portalUrl={hasPanelEmission ? undefined : portalUrl}
        saleAmount={hasPanelEmission ? saleAmount : null}
        saleCurrency={saleCurrency}
        variant="compact"
      />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
        <div className="min-w-0 flex flex-col gap-4">
          {whatsappEmission ? (
            <WhatsAppEmissionFlow
              company={universalWhatsApp ? "universal" : "cardinal"}
              companyLabel={plan.empresaCotizacion}
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : omint ? (
            <OmintEmissionFlow
              quoteId={resolvedQuoteId}
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              paymentReturn={paymentReturn}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : interAssist ? (
            <InterAssistEmissionFlow
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              paymentReturn={paymentReturn}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : newTravel ? (
            <NewTravelEmissionFlow
              quoteId={resolvedQuoteId}
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              paymentReturn={paymentReturn}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : universal ? (
            <UniversalEmissionFlow
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              paymentReturn={paymentReturn}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : terrawind ? (
            <TerrawindEmissionFlow
              quoteId={resolvedQuoteId}
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              paymentReturn={paymentReturn}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : goAssistance ? (
            <GoAssistanceEmissionFlow
              quoteId={resolvedQuoteId}
              plan={plan}
              quotationData={quotationData}
              initialSaleId={initialSaleId}
              paymentReturn={paymentReturn}
              onSaleAmountChange={(amount, currency) => {
                setSaleAmount(amount)
                setSaleCurrency(currency)
              }}
              onBack={onBack}
            />
          ) : (
            <Card className="border-destructive/30">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertCircle className="h-4 w-4 text-destructive" />
                  Emisión no disponible
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">
                  No hay flujo de emisión conectado para{" "}
                  <span className="font-medium text-foreground">{plan.empresaCotizacion}</span>.
                  Elegí otra compañía o contactá a soporte.
                </p>
                <Button variant="outline" className="w-fit" onClick={onBack}>
                  Volver a resultados
                </Button>
              </CardContent>
            </Card>
          )}

          <div className="flex flex-col gap-2 justify-center pb-2 sm:flex-row sm:justify-start">
            <Button
              variant="outline"
              onClick={onBack}
              className="h-11 w-full gap-2 sm:h-10 sm:w-auto"
            >
              <ArrowLeft className="h-4 w-4" />
              Volver a resultados
            </Button>
            {onBackToForm && (
              <Button
                variant="ghost"
                onClick={onBackToForm}
                className="h-11 w-full text-muted-foreground hover:text-foreground gap-2 sm:h-10 sm:w-auto"
              >
                Abandonar e ir al inicio
              </Button>
            )}
          </div>
        </div>

        <div className="hidden lg:block">
          <PlanSummarySidebar
            plan={plan}
            quotationData={quotationData}
            portalUrl={hasPanelEmission ? undefined : portalUrl}
            saleAmount={hasPanelEmission ? saleAmount : null}
            saleCurrency={saleCurrency}
            variant="sidebar"
          />
        </div>
      </div>
    </div>
  )
}
