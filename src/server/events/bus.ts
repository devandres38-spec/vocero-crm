import { EventEmitter } from "node:events";

/**
 * Bus de eventos in-process por organización (contrato sse.md).
 * Publicar SIEMPRE después del commit de BD. Una instancia = un proceso,
 * así que un EventEmitter es suficiente (sin colas externas — Constitución II).
 */

export type SseEvent =
  | { type: "message.new"; data: { conversationId: string; message: unknown } }
  | {
      type: "message.status";
      data: {
        conversationId: string;
        messageId: string;
        status: string;
        /** Motivo del fallo, presente solo cuando status = "failed". */
        error?: string | null;
      };
    }
  /**
   * 044 — El adjunto de un mensaje terminó de descargarse (o falló): sin
   * esto la burbuja se quedaba en «descargando…» hasta recargar.
   */
  | {
      type: "message.media";
      data: { conversationId: string; messageId: string; media: unknown };
    }
  /** 074 — Un mensaje se editó (texto o pie): se pinta el nuevo y la marca. */
  | {
      type: "message.updated";
      data: {
        conversationId: string;
        messageId: string;
        text: string | null;
        /** Pie nuevo si lo editado fue el de un adjunto; si no, null. */
        caption: string | null;
        editedAt: string;
        originalText: string | null;
      };
    }
  /**
   * #196 — Quien lo mandó borró un mensaje en WhatsApp: la burbuja deja de
   * enseñar el contenido.
   */
  | {
      type: "message.deleted";
      data: { conversationId: string; messageId: string; deletedAt: string };
    }
  | { type: "conversation.updated"; data: { conversation: unknown } }
  /** 026 — alguien del equipo eliminó la conversación: se quita de la bandeja. */
  | {
      type: "conversation.deleted";
      data: { conversationId: string; contactId: string; contactDeleted: boolean };
    }
  /** 050 — una nota interna nueva o borrada: el hilo abierto la pinta o la quita. */
  | { type: "note.new"; data: { conversationId: string; note: unknown } }
  /** 072 — Cambiaron las reacciones de un mensaje (del cliente o del equipo). */
  | {
      type: "reaction.updated";
      data: { conversationId: string; messageId: string; reactions: unknown };
    }
  | { type: "note.deleted"; data: { conversationId: string; noteId: string } }
  /** 085 — Se programó, salió o se canceló un seguimiento de esa conversación. */
  | { type: "followup.updated"; data: { conversationId: string } }
  /** 015 — algo cambió en la agenda: la pantalla de Citas se refresca sola. */
  | { type: "booking.updated"; data: { bookingId: string } }
  /** Cotizaciones — creación, emisión, envío, respuesta del cliente o anulación. */
  | {
      type: "quote.updated";
      data: {
        quoteId: string;
        contactId: string | null;
        conversationId: string | null;
      };
    }
  | {
      type: "lab.run";
      data: {
        runId: string;
        status: string;
        progress: { done: number; total: number };
        score?: number | null;
      };
    };

// atajo: bus SSE en memoria de un solo proceso (Constitución II), si se escala a múltiples réplicas migrar a Postgres LISTEN/NOTIFY o Redis pub/sub
type ActiveStream = {
  userId: string;
  organizationId: string;
  close: () => void;
};

const globalForBus = globalThis as unknown as {
  __voceroBus?: EventEmitter;
  __voceroSseStreams?: Set<ActiveStream>;
};

function getBus(): EventEmitter {
  if (!globalForBus.__voceroBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(200);
    globalForBus.__voceroBus = bus;
  }
  return globalForBus.__voceroBus;
}

function getStreams(): Set<ActiveStream> {
  if (!globalForBus.__voceroSseStreams) {
    globalForBus.__voceroSseStreams = new Set();
  }
  return globalForBus.__voceroSseStreams;
}

export function publish(organizationId: string, event: SseEvent): void {
  getBus().emit(`org:${organizationId}`, event);
}

export function subscribe(
  organizationId: string,
  listener: (event: SseEvent) => void
): () => void {
  const bus = getBus();
  const channel = `org:${organizationId}`;
  bus.on(channel, listener);
  return () => bus.off(channel, listener);
}

/** Registra un stream SSE vivo para poder cerrarlo de inmediato al suspender. */
export function registerStream(
  key: { userId: string; organizationId: string },
  close: () => void
): () => void {
  const entry: ActiveStream = { ...key, close };
  const streams = getStreams();
  streams.add(entry);
  return () => {
    streams.delete(entry);
  };
}

/** Cierra de inmediato los streams SSE abiertos de un usuario en este proceso. */
export function closeStreamsForUser(userId: string): number {
  const streams = getStreams();
  let closed = 0;
  for (const entry of [...streams]) {
    if (entry.userId === userId) {
      streams.delete(entry);
      closed++;
      entry.close();
    }
  }
  return closed;
}

/** Cierra de inmediato los streams SSE abiertos de una organización en este proceso. */
export function closeStreamsForOrganization(organizationId: string): number {
  const streams = getStreams();
  let closed = 0;
  for (const entry of [...streams]) {
    if (entry.organizationId === organizationId) {
      streams.delete(entry);
      closed++;
      entry.close();
    }
  }
  return closed;
}
