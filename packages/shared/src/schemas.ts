import { z } from "zod";

const iso = z.string().datetime({ offset: true }).transform((s) => new Date(s));

export const eventTypeSchema = z.enum(["training", "game", "tournament"]);
export const rsvpStatusSchema = z.enum(["yes", "no", "maybe"]);

export const createEventSchema = z
  .object({
    type: eventTypeSchema,
    startsAt: iso,
    endsAt: iso,
    location: z.string().trim().min(1).max(200),
    note: z.string().trim().max(1000).optional(),
    /** Wöchentliche Serie: Anzahl Termine insgesamt (inkl. erstem), höchstens 52. */
    weeklyCount: z.number().int().min(1).max(52).default(1),
  })
  .refine((v) => v.endsAt > v.startsAt, { message: "Ende muss nach dem Beginn liegen", path: ["endsAt"] });
export type CreateEventInput = z.infer<typeof createEventSchema>;

export const updateEventSchema = z.object({
  type: eventTypeSchema.optional(),
  startsAt: iso.optional(),
  endsAt: iso.optional(),
  location: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});
export type UpdateEventInput = z.infer<typeof updateEventSchema>;

export const rsvpSchema = z.object({ status: rsvpStatusSchema });

export const inviteUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(1).max(120),
  clubRole: z.enum(["admin", "squad_manager"]).optional(),
  staff: z.array(z.object({ teamId: z.string().uuid(), role: z.enum(["head_coach", "assistant_coach", "team_manager"]) })).max(20).default([]),
  parentOfPlayerIds: z.array(z.string().uuid()).max(10).default([]),
});
export type InviteUserInput = z.infer<typeof inviteUserSchema>;
