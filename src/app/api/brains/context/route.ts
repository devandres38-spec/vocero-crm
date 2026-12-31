import { and, asc, eq } from "drizzle-orm";
import { apiError } from "@/lib/api";
import { herramientasEfectivas, rolDe } from "@/lib/agent-roles";
import { sectorDe } from "@/lib/agent-sectores";
import { resolveAiProvider } from "@/lib/ai/provider";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isMockEnabled } from "@/lib/env";
import { citasParaContexto } from "@/server/agenda/context";
import { businessTimezone } from "@/server/analytics/period";
import { anuncioDelContacto } from "@/server/attribution/store";
import { serializeFicha } from "@/server/bot/ficha";
import { siguientesDelLead } from "@/server/bot/stage";
import { requireBrainAuth } from "@/server/brains/auth";
import { getBranding } from "@/server/branding";
import { getCatalogSummaryForBrain } from "@/server/catalog/store";
import { getQuotesSummaryForBrain } from "@/server/quotes/brain-quotes";
import { windowMsFor } from "@/server/channels/capabilities";
import { isWindowOpen, windowRemainingMs } from "@/server/inbox/window";

export const dynamic = "force-dynamic";

/**
 * Contexto multi-organización para Nea (`GET /api/brains/context?conversationId=...`).
 *
 * A diferencia de `/api/bot/context`, nunca acepta `waIdentity`: el alcance de
 * un cerebro está acotado estrictamente a su organización autenticada y a la
 * conversación despachada. Incluye `agent`, `knowledge` y `llm` (`/api/brains/llm`)
 * para que Nea atienda a múltiples tenants sin guardar llaves propias.
 */
export async function GET(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;
  const { organizationId } = auth;

  const url = new URL(req.url);
  const conversationId = url.searchParams.get("conversationId")?.trim();
  if (!conversationId) {
    return apiError(422, "invalid", "Falta conversationId");
  }

  const db = getDb();
  const rows = await db
    .select({ conversation: schema.conversation, contact: schema.contact })
    .from(schema.conversation)
    .innerJoin(
      schema.contact,
      eq(schema.conversation.contactId, schema.contact.id)
    )
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, conversationId)
      )
    )
    .limit(1);

  const contact = rows[0]?.contact;
  const conversation = rows[0]?.conversation;
  if (!contact || !conversation) {
    return apiError(404, "not_found", "Conversación no encontrada");
  }

  const [
    leadRows,
    booking,
    anuncio,
    profiles,
    kb,
    ia,
    branding,
    timezone,
    catalog,
    quotes,
  ] = await Promise.all([
    db
      .select({ lead: schema.lead, stage: schema.pipelineStage })
      .from(schema.lead)
      .innerJoin(
        schema.pipelineStage,
        eq(schema.lead.stageId, schema.pipelineStage.id)
      )
      .where(
        and(
          eq(schema.lead.organizationId, organizationId),
          eq(schema.lead.contactId, contact.id)
        )
      )
      .limit(1),
    citasParaContexto(organizationId, contact.id),
    anuncioDelContacto(organizationId, contact.id),
    db
      .select()
      .from(schema.agentProfile)
      .where(scoped(schema.agentProfile.organizationId, organizationId))
      .limit(1),
    db
      .select()
      .from(schema.kbEntry)
      .where(scoped(schema.kbEntry.organizationId, organizationId))
      .orderBy(asc(schema.kbEntry.createdAt)),
    resolveAiProvider(organizationId, { allowEnvFallback: isMockEnabled() }),
    getBranding(organizationId),
    businessTimezone(organizationId),
    getCatalogSummaryForBrain(organizationId, auth.slug, conversation.channel),
    getQuotesSummaryForBrain(organizationId, conversation.id),
  ]);

  const nextStages = leadRows[0]
    ? await siguientesDelLead(organizationId, leadRows[0].lead.stageId)
    : [];
  const profile = profiles[0] ?? null;

  return Response.json({
    contact: {
      id: contact.id,
      name: contact.name,
      identity: contact.waIdentity,
      waIdentity: contact.waIdentity,
      channel: contact.channel,
      phone: contact.phone,
      ficha: serializeFicha(contact),
    },
    conversation: {
      id: conversation.id,
      aiEnabled: conversation.aiEnabled && !conversation.handoffAt,
      handoffAt: conversation.handoffAt?.toISOString() ?? null,
      windowOpen: isWindowOpen(
        conversation.lastInboundAt,
        new Date(),
        windowMsFor(conversation.channel)
      ),
      windowRemainingMs: windowRemainingMs(
        conversation.lastInboundAt,
        new Date(),
        windowMsFor(conversation.channel)
      ),
    },
    lead: leadRows[0]
      ? {
          id: leadRows[0].lead.id,
          stageName: leadRows[0].stage.name,
          nextStages,
        }
      : null,
    adOrigen: anuncio
      ? {
          headline: anuncio.headline,
          body: anuncio.body,
          sourceType: anuncio.sourceType,
          sourceUrl: anuncio.sourceUrl,
          hasCtwaClid: anuncio.hasCtwaClid,
          capturedAt: anuncio.capturedAt,
        }
      : null,
    agent: profile
      ? {
          name: profile.name,
          tone: profile.tone ?? null,
          instructions: profile.instructions ?? null,
          escalationRules: profile.escalationRules ?? null,
          greeting: profile.greeting ?? null,
          role: rolDe(profile.role).clave,
          sector: sectorDe(profile.sector).clave,
          tools: herramientasEfectivas(profile.tools),
        }
      : null,
    knowledge: kb.map((entry) => ({
      id: entry.id,
      kind: "qa" as const,
      question: entry.question,
      answer: entry.answer,
    })),
    llm:
      ia.ok && ia.provider.model
        ? { path: "/api/brains/llm", model: ia.provider.model }
        : null,
    organization: {
      country: branding.country ?? null,
      timezone,
      currency: branding.currency,
    },
    ...(booking ? { booking } : {}),
    ...(catalog ? { catalog } : {}),
    ...(quotes ? { quotes } : {}),
  });
}
