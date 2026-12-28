import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { upsertFicha } from "@/server/bot/ficha";
import { requireBrainAuth } from "@/server/brains/auth";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  ficha: z.record(z.string(), z.unknown()),
});

export async function PUT(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const rows = await getDb()
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        auth.organizationId,
        eq(schema.conversation.id, body.data.conversationId)
      )
    )
    .limit(1);
  if (!rows[0]) return apiError(404, "not_found", "Conversación no encontrada");

  const result = await upsertFicha({
    organizationId: auth.organizationId,
    contactId: rows[0].contactId,
    ficha: body.data.ficha,
  });
  if (!result) return apiError(404, "not_found", "Contacto no encontrado");
  return Response.json(result);
}
