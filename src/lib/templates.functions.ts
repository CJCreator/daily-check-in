import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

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
  if (!roles.includes("hr_admin")) throw new Error("Only HR / Admin can manage templates.");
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
  .handler(async () => {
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
  .inputValidator(
    (input: {
      id?: string;
      title: string;
      template_type?: "welcome" | "announcement";
      subject: string;
      body: string;
    }) => {
      const title = String(input?.title ?? "").trim();
      const subject = String(input?.subject ?? "").trim();
      const body = String(input?.body ?? "").trim();
      if (!title) throw new Error("Template title is required.");
      if (!subject) throw new Error("Subject is required.");
      if (!body) throw new Error("Body content is required.");
      return {
        id: input.id ? String(input.id) : undefined,
        title,
        template_type:
          input.template_type === "welcome" ? ("welcome" as const) : ("announcement" as const),
        subject,
        body,
      };
    },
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
      const { error } = await db.from("notification_templates").update(payload).eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("notification_templates").insert(payload);
      if (error) throw new Error(error.message);
    }
    return { ok: true as const };
  });

export const deleteNotificationTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => {
    if (!input?.id) throw new Error("Template ID is required.");
    return { id: String(input.id) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { error } = await db.from("notification_templates").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
