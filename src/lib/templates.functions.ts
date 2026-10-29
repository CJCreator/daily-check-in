import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function requireHr(context: any) {
  const { supabase, userId } = context;
  const { data: roleRows, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  if (!roles.includes("hr_admin"))
    throw new Error("Only HR / Admin can manage templates.");
}

export type NotificationTemplate = {
  id: string;
  title: string;
  template_type: "welcome" | "announcement";
  subject: string;
  body: string;
  created_at: string;
  updated_at: string;
};

export const listNotificationTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireHr(context);
    const db = await admin();
    const { data, error } = await db
      .from("notification_templates")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as NotificationTemplate[];
  });

export const saveNotificationTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z
        .object({
          id: z.string().min(1).optional(),
          title: fields.requiredText("Template title"),
          template_type: z.enum(["welcome", "announcement"]).optional(),
          subject: fields.requiredText("Subject"),
          body: fields.requiredText("Body content"),
        })
        .transform((v) => ({
          ...v,
          template_type:
            v.template_type === "welcome"
              ? ("welcome" as const)
              : ("announcement" as const),
        })),
    ),
  )
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const payload = {
      title: data.title,
      template_type: data.template_type,
      subject: data.subject,
      body: data.body,
      updated_at: new Date().toISOString(),
    };
    if (data.id) {
      const { error } = await db
        .from("notification_templates")
        .update(payload)
        .eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("notification_templates").insert(payload);
      if (error) throw new Error(error.message);
    }
    return { ok: true as const };
  });

export const deleteNotificationTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ id: fields.id("Template ID") })))
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { error } = await db
      .from("notification_templates")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
