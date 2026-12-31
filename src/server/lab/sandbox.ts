import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { guardarMedia } from "@/lib/storage/medios";

/**
 * Sandbox del Laboratorio: la respuesta del agente a una conversación de
 * prueba se GUARDA en el hilo y no se envía a ningún lado.
 *
 * La usan el agente incluido (`pipeline.ts`) y, desde la 033, cualquier
 * cerebro que conteste por `POST /api/bot/messages`. El envío real sigue
 * siendo imposible para `is_test`: `sendText` lanza `sandbox_violation`, y no
 * se toca.
 */
export async function guardarRespuestaDePrueba(params: {
  organizationId: string;
  conversationId: string;
  text: string;
}): Promise<{ messageId: string }> {
  const db = getDb();
  const messageId = newId("message");
  await db.insert(schema.message).values({
    id: messageId,
    organizationId: params.organizationId,
    conversationId: params.conversationId,
    direction: "out",
    type: "text",
    text: params.text,
    status: "sent",
    aiGenerated: true,
    origin: "ai",
  });
  await db
    .update(schema.conversation)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(schema.conversation.id, params.conversationId),
        eq(schema.conversation.organizationId, params.organizationId)
      )
    );
  return { messageId };
}

/**
 * Sandbox del Laboratorio para adjuntos enviados por Nea (fichas con imagen o
 * catálogos PDF): persiste el `media_asset` y el mensaje en el hilo de prueba
 * sin tocar jamás Graph API.
 */
export async function guardarMediaDePrueba(params: {
  organizationId: string;
  conversationId: string;
  kind: "image" | "document";
  file: { data: Buffer; mimeType: string; fileName?: string };
  caption?: string;
}): Promise<{ messageId: string }> {
  const db = getDb();
  const assetId = newId("mediaAsset");
  const messageId = newId("message");
  const storagePath = await guardarMedia(
    params.organizationId,
    assetId,
    params.file.data,
    params.file.mimeType
  );
  await db.insert(schema.mediaAsset).values({
    id: assetId,
    organizationId: params.organizationId,
    kind: params.kind,
    mimeType: params.file.mimeType,
    fileName: params.file.fileName ?? null,
    fileSize: params.file.data.byteLength,
    caption: params.caption ?? null,
    storagePath,
    fetchStatus: "available",
  });
  await db.insert(schema.message).values({
    id: messageId,
    organizationId: params.organizationId,
    conversationId: params.conversationId,
    direction: "out",
    type: params.kind,
    text: null,
    status: "sent",
    aiGenerated: true,
    origin: "ai",
    mediaAssetId: assetId,
  });
  await db
    .update(schema.conversation)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(schema.conversation.id, params.conversationId),
        eq(schema.conversation.organizationId, params.organizationId)
      )
    );
  return { messageId };
}
