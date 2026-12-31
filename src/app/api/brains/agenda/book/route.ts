import { z } from "zod";
import { parseBody } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";
import {
  createSessionBooking,
  rescheduleForConversation,
} from "@/server/agenda/service";
import { requireBrainAuth } from "@/server/brains/auth";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  conversationId: z.string().min(1),
  startUtc: z.string().min(1),
  notes: z.string().nullish(),
});

const rescheduleSchema = z.object({
  conversationId: z.string().min(1),
  startUtc: z.string().min(1),
});

export async function POST(req: Request) {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  try {
    const result = await createSessionBooking({
      organizationId: auth.organizationId,
      conversationId: body.data.conversationId,
      startUtc: body.data.startUtc,
      notes: body.data.notes ?? null,
      source: "ai",
      requireOffer: true,
    });
    return Response.json(bookingPayload(result), { status: 201 });
  } catch (err) {
    return bookingErrorResponse(err);
  }
}

export async function PATCH(req: Request) {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const body = await parseBody(req, rescheduleSchema);
  if (!body.ok) return body.response;

  try {
    const result = await rescheduleForConversation({
      organizationId: auth.organizationId,
      conversationId: body.data.conversationId,
      startUtc: body.data.startUtc,
    });
    return Response.json(bookingPayload(result));
  } catch (err) {
    return bookingErrorResponse(err);
  }
}
