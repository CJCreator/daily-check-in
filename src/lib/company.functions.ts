import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

export type CompanyProfile = {
  id: number;
  legal_name: string;
  brand_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  cin: string | null;
  gstin: string | null;
  pan: string | null;
  signatory_name: string | null;
  signatory_designation: string | null;
  logo_url: string | null;
  logo_pdf_url: string | null;
  payslip_title: string;
  other_deductions_label: string;
  payslip_disclaimer: string | null;
  show_late_arrivals: boolean;
  show_comp_off: boolean;
  display_aliases: Record<string, string>;
  // F40 (decision D5): configurable optional-holiday claim quota, default 2.
  optional_holiday_quota: number;
  tax_verification_cutoff_date?: string | null;
  updated_at: string;
};

export const getCompanyProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // F3: this returns CIN/GSTIN/PAN and the full legal profile — HR-only.
    // (Previously any signed-in employee could read the company's tax IDs
    // through this endpoint; migration 0033's column revoke only protected
    // direct table reads, not this service-role-backed server function.)
    await requirePermission(
      context.supabase,
      "settings.manage",
      "Only HR / Admin can configure company profile.",
    );
    const db = await admin();
    const { data, error } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load company profile.");
    if (!data) {
      // Seed fallback default
      return {
        id: 1,
        legal_name: "Acme Corporation",
        brand_name: null,
        address_line1: null,
        address_line2: null,
        city: null,
        state: null,
        pincode: null,
        cin: null,
        gstin: null,
        pan: null,
        signatory_name: null,
        signatory_designation: null,
        logo_url: null,
        logo_pdf_url: null,
        payslip_title: "PAYSLIP",
        other_deductions_label: "Other deductions",
        payslip_disclaimer:
          "This is a computer-generated document and does not require a physical signature.",
        show_late_arrivals: true,
        show_comp_off: true,
        display_aliases: {},
        optional_holiday_quota: 2,
        tax_verification_cutoff_date: "02-15",
        updated_at: new Date().toISOString(),
      } as CompanyProfile;
    }
    return {
      ...data,
      logo_pdf_url: data.logo_pdf_url ?? null,
      display_aliases: (data.display_aliases as Record<string, string>) ?? {},
      tax_verification_cutoff_date:
        data.tax_verification_cutoff_date ?? "02-15",
    } as CompanyProfile;
  });

export const saveCompanyProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Partial<CompanyProfile>) => {
    const legalName = String(input?.legal_name ?? "").trim();
    if (!legalName) throw new Error("Company Legal Name is required.");
    return {
      legal_name: legalName,
      brand_name: input.brand_name ? String(input.brand_name).trim() : null,
      address_line1: input.address_line1
        ? String(input.address_line1).trim()
        : null,
      address_line2: input.address_line2
        ? String(input.address_line2).trim()
        : null,
      city: input.city ? String(input.city).trim() : null,
      state: input.state ? String(input.state).trim() : null,
      pincode: input.pincode ? String(input.pincode).trim() : null,
      cin: input.cin ? String(input.cin).trim() : null,
      gstin: input.gstin ? String(input.gstin).trim() : null,
      pan: input.pan ? String(input.pan).trim() : null,
      signatory_name: input.signatory_name
        ? String(input.signatory_name).trim()
        : null,
      signatory_designation: input.signatory_designation
        ? String(input.signatory_designation).trim()
        : null,
      payslip_title: String(input.payslip_title || "PAYSLIP").trim(),
      other_deductions_label: String(
        input.other_deductions_label || "Other deductions",
      ).trim(),
      payslip_disclaimer: input.payslip_disclaimer
        ? String(input.payslip_disclaimer).trim()
        : null,
      show_late_arrivals: input.show_late_arrivals !== false,
      show_comp_off: input.show_comp_off !== false,
      display_aliases: input.display_aliases ?? {},
      optional_holiday_quota:
        input.optional_holiday_quota !== undefined &&
        input.optional_holiday_quota !== null
          ? Math.max(0, Math.round(Number(input.optional_holiday_quota)))
          : 2,
      tax_verification_cutoff_date: input.tax_verification_cutoff_date
        ? String(input.tax_verification_cutoff_date).trim()
        : null,
    };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "settings.manage",
      "Only HR / Admin can configure company profile.",
    );
    const db = await admin();
    // F104: saveCompanyProfile explicitly ignores any client-supplied logo_url
    // or logo_pdf_url to prevent pointing the app at arbitrary external URLs.
    // Client-supplied logo fields are dropped; the validator never copies them, so this is a guard.
    const {
      logo_url: _clientLogoUrl,
      logo_pdf_url: _clientLogoPdfUrl,
      ...profilePayload
    }: typeof data & { logo_url?: unknown; logo_pdf_url?: unknown } = data;

    const { error } = await db.from("company_profile").upsert({
      id: 1,
      ...profilePayload,
      updated_at: new Date().toISOString(),
    });
    if (error) throw dbError(error, "Could not save company profile.");
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "company_profile_saved",
      entityType: "company_profile",
      entityId: "1",
      // Field names only: the profile holds PAN, GSTIN and CIN, which are not copied into the log.
      metadata: { fields: Object.keys(profilePayload) },
    });
    return { ok: true as const };
  });

/**
 * F104 (decision D13): HR-only server function for uploading company branding logo.
 * Validates magic bytes (PNG/JPEG only), size <= 1MB, dimensions 64-1024px.
 * Stores versioned object in 'branding' bucket, updates logo_url and logo_pdf_url,
 * and writes audit log.
 */
export const uploadCompanyLogo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      fileBase64: string;
      fileName: string;
      pdfVariantBase64?: string | null;
    }) => {
      if (!input?.fileBase64) throw new Error("No image data provided.");
      return {
        fileBase64: String(input.fileBase64),
        fileName: String(input.fileName || "logo.png"),
        pdfVariantBase64: input.pdfVariantBase64
          ? String(input.pdfVariantBase64)
          : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "settings.manage",
      "Only HR / Admin can configure company profile.",
    );
    const db = await admin();
    const userId = context.userId;

    const { validateLogoBytes } = await import("@/lib/logo-validation");
    const buffer = Buffer.from(data.fileBase64, "base64");
    const validation = validateLogoBytes(buffer);

    const ext = validation.format === "png" ? "png" : "jpg";
    const mimeType = validation.format === "png" ? "image/png" : "image/jpeg";
    const timestamp = Date.now();
    const objectName = `logo-${timestamp}.${ext}`;

    const { error: uploadError } = await db.storage
      .from("branding")
      .upload(objectName, buffer, {
        contentType: mimeType,
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Failed to upload logo image: ${uploadError.message}`);
    }

    const { data: urlData } = db.storage
      .from("branding")
      .getPublicUrl(objectName);
    const logoUrl = urlData.publicUrl;

    let logoPdfUrl = logoUrl;
    if (data.pdfVariantBase64) {
      try {
        const pdfBuf = Buffer.from(data.pdfVariantBase64, "base64");
        const pdfValidation = validateLogoBytes(pdfBuf);
        if (pdfValidation.format === "jpeg") {
          const pdfObjName = `logo-pdf-${timestamp}.jpg`;
          const { error: pdfUploadErr } = await db.storage
            .from("branding")
            .upload(pdfObjName, pdfBuf, {
              contentType: "image/jpeg",
              upsert: true,
            });
          if (!pdfUploadErr) {
            logoPdfUrl = db.storage.from("branding").getPublicUrl(pdfObjName)
              .data.publicUrl;
          }
        }
      } catch {
        // Fall back to main logoUrl
      }
    }

    // Retrieve previous profile to delete old objects if any
    const { data: existing, error: existingErr } = await db
      .from("company_profile")
      .select("logo_url, logo_pdf_url")
      .eq("id", 1)
      .maybeSingle();
    if (existingErr)
      throw dbError(existingErr, "Could not load company profile.");

    const { error: updateError } = await db
      .from("company_profile")
      .update({
        logo_url: logoUrl,
        logo_pdf_url: logoPdfUrl,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);

    if (updateError) {
      throw new Error(`Failed to save logo URL: ${updateError.message}`);
    }

    // Clean up old logo storage objects
    if (existing?.logo_url) {
      const match = /\/branding\/([^/?#]+)/.exec(existing.logo_url);
      if (match?.[1] && match[1] !== objectName) {
        await db.storage
          .from("branding")
          .remove([match[1]])
          .catch(() => {});
      }
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "upload_company_logo",
      entityType: "company_profile",
      entityId: "1",
      metadata: {
        logoUrl,
        logoPdfUrl,
        width: validation.width,
        height: validation.height,
        sizeBytes: validation.sizeBytes,
        format: validation.format,
      },
    });

    return { ok: true as const, logoUrl, logoPdfUrl };
  });

/**
 * F104 (decision D13): HR-only server function for removing company branding logo.
 * Deletes objects from 'branding' bucket, clears logo_url/logo_pdf_url, writes audit log.
 */
export const removeCompanyLogo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requirePermission(
      context.supabase,
      "settings.manage",
      "Only HR / Admin can configure company profile.",
    );
    const db = await admin();
    const userId = context.userId;

    const { data: existing, error: existingErr } = await db
      .from("company_profile")
      .select("logo_url, logo_pdf_url")
      .eq("id", 1)
      .maybeSingle();
    if (existingErr)
      throw dbError(existingErr, "Could not load company profile.");

    if (existing?.logo_url) {
      const match = /\/branding\/([^/?#]+)/.exec(existing.logo_url);
      if (match?.[1]) {
        await db.storage
          .from("branding")
          .remove([match[1]])
          .catch(() => {});
      }
    }
    if (existing?.logo_pdf_url) {
      const matchPdf = /\/branding\/([^/?#]+)/.exec(existing.logo_pdf_url);
      if (matchPdf?.[1]) {
        await db.storage
          .from("branding")
          .remove([matchPdf[1]])
          .catch(() => {});
      }
    }

    const { error: updateError } = await db
      .from("company_profile")
      .update({
        logo_url: null,
        logo_pdf_url: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);

    if (updateError) {
      throw new Error(`Failed to clear company logo: ${updateError.message}`);
    }

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: userId,
      action: "remove_company_logo",
      entityType: "company_profile",
      entityId: "1",
    });

    return { ok: true as const };
  });
