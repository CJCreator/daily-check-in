import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Building2,
  FileText,
  Mail,
  Shield,
  Sliders,
  Plus,
  Trash2,
  Save,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getCompanyProfile,
  saveCompanyProfile,
  uploadCompanyLogo,
  removeCompanyLogo,
  type CompanyProfile,
} from "@/lib/company.functions";
import { isHrAdmin, meQuery } from "@/lib/data";
import {
  listNotificationTemplates,
  saveNotificationTemplate,
  deleteNotificationTemplate,
} from "@/lib/templates.functions";

export const Route = createFileRoute("/_authenticated/settings_/organization")({
  head: () => ({
    meta: [
      { title: "Organization Settings — Attendance Tracker" },
      {
        name: "description",
        content:
          "Configure company profile, letterhead, payslip options, display aliases and notification templates.",
      },
      { property: "og:title", content: "Organization Settings" },
      {
        property: "og:description",
        content:
          "Maintain legal entity details, payslip formatting, and organization policies.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OrganizationSettingsPage,
});

type ProfileTab = "profile" | "payslip" | "aliases";

const PROFILE_TAB_FIELDS: Record<
  ProfileTab,
  readonly (keyof CompanyProfile)[]
> = {
  profile: [
    "legal_name",
    "brand_name",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "pincode",
    "cin",
    "gstin",
    "pan",
    "signatory_name",
    "signatory_designation",
  ],
  payslip: [
    "payslip_title",
    "other_deductions_label",
    "payslip_disclaimer",
    "show_late_arrivals",
    "show_comp_off",
    "optional_holiday_quota",
  ],
  aliases: ["display_aliases"],
};

const PROFILE_TAB_LABEL: Record<
  ProfileTab,
  { name: string; save: string; success: string }
> = {
  profile: {
    name: "Company profile",
    save: "Save Company Profile",
    success: "Company profile saved",
  },
  payslip: {
    name: "Payslip template",
    save: "Save Payslip Template",
    success: "Payslip template saved",
  },
  aliases: {
    name: "Display aliases",
    save: "Save Display Aliases",
    success: "Display aliases saved",
  },
};

function isProfileTabDirty(
  tab: ProfileTab,
  saved: CompanyProfile | undefined,
  draft: CompanyProfile | null,
): boolean {
  if (!saved || !draft) return false;
  return PROFILE_TAB_FIELDS[tab].some(
    (key) => JSON.stringify(saved[key]) !== JSON.stringify(draft[key]),
  );
}

function OrganizationSettingsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = isHrAdmin(me?.roles ?? []);

  // Server functions
  const fetchProfile = useServerFn(getCompanyProfile);
  const mutateProfile = useServerFn(saveCompanyProfile);
  const fetchTemplates = useServerFn(listNotificationTemplates);
  const mutateTemplate = useServerFn(saveNotificationTemplate);
  const removeTemplate = useServerFn(deleteNotificationTemplate);
  const uploadLogoFn = useServerFn(uploadCompanyLogo);
  const removeLogoFn = useServerFn(removeCompanyLogo);

  // Queries
  const { data: profile, isLoading: profileLoading } = useQuery({
    queryKey: ["company-profile"],
    queryFn: () => fetchProfile(),
  });

  const { data: templates = [] } = useQuery({
    queryKey: ["notification-templates"],
    queryFn: () => fetchTemplates(),
  });

  // Profile Draft state
  const [profileDraft, setProfileDraft] = useState<CompanyProfile | null>(null);

  useEffect(() => {
    if (profile) {
      if (!profileDraft) {
        setProfileDraft(profile);
      } else if (
        profile.logo_url !== profileDraft.logo_url ||
        profile.logo_pdf_url !== profileDraft.logo_pdf_url
      ) {
        setProfileDraft((prev) =>
          prev
            ? {
                ...prev,
                logo_url: profile.logo_url,
                logo_pdf_url: profile.logo_pdf_url,
              }
            : null,
        );
      }
    }
  }, [profile, profileDraft]);

  const [logoUploading, setLogoUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  async function handleLogoFileSelected(file: File) {
    setLogoError(null);
    if (!file) return;

    if (file.type !== "image/png" && file.type !== "image/jpeg") {
      setLogoError(
        "Invalid file format. Only PNG and JPEG images are allowed.",
      );
      return;
    }

    if (file.size > 1024 * 1024) {
      setLogoError(
        `File size (${(file.size / 1024).toFixed(1)} KB) exceeds the maximum allowed limit of 1 MB.`,
      );
      return;
    }

    setLogoUploading(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]!);
      }
      const fileBase64 = btoa(binary);

      let pdfVariantBase64: string | null = null;
      if (file.type === "image/png") {
        try {
          const img = new Image();
          const url = URL.createObjectURL(file);
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () =>
              reject(new Error("Failed to load image preview"));
            img.src = url;
          });
          URL.revokeObjectURL(url);

          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
            pdfVariantBase64 = dataUrl.split(",")[1] ?? null;
          }
        } catch {
          // If canvas conversion fails, server will use main logo
        }
      }

      const res = await uploadLogoFn({
        data: {
          fileBase64,
          fileName: file.name,
          pdfVariantBase64,
        },
      });

      if (res.ok) {
        setProfileDraft((prev) =>
          prev
            ? {
                ...prev,
                logo_url: res.logoUrl,
                logo_pdf_url: res.logoPdfUrl,
              }
            : null,
        );
        queryClient.invalidateQueries({ queryKey: ["company-profile"] });
        queryClient.invalidateQueries({ queryKey: ["company_profile"] });
        toast.success("Company logo uploaded successfully");
      }
    } catch (err: any) {
      setLogoError(err.message || "Failed to upload company logo.");
      toast.error(err.message || "Failed to upload company logo.");
    } finally {
      setLogoUploading(false);
    }
  }

  async function handleRemoveLogo() {
    setLogoError(null);
    setLogoUploading(true);
    try {
      const res = await removeLogoFn();
      if (res.ok) {
        setProfileDraft((prev) =>
          prev
            ? {
                ...prev,
                logo_url: null,
                logo_pdf_url: null,
              }
            : null,
        );
        queryClient.invalidateQueries({ queryKey: ["company-profile"] });
        queryClient.invalidateQueries({ queryKey: ["company_profile"] });
        toast.success("Company logo removed");
      }
    } catch (err: any) {
      setLogoError(err.message || "Failed to remove company logo.");
      toast.error(err.message || "Failed to remove company logo.");
    } finally {
      setLogoUploading(false);
    }
  }

  // Template Draft modal state
  const [templateDraft, setTemplateDraft] = useState<{
    id?: string;
    title: string;
    template_type: "welcome" | "announcement";
    subject: string;
    body: string;
  } | null>(null);

  // Each tab saves only its own fields, merged onto the last saved profile.
  const saveProfileMutation = useMutation({
    mutationFn: async (tab: ProfileTab) => {
      if (!profile || !profileDraft) return tab;
      const merged = { ...profile } as Record<string, unknown>;
      for (const key of PROFILE_TAB_FIELDS[tab]) {
        merged[key] = profileDraft[key];
      }
      await mutateProfile({ data: merged as CompanyProfile });
      return tab;
    },
    onSuccess: (tab) => {
      queryClient.invalidateQueries({ queryKey: ["company-profile"] });
      toast.success(PROFILE_TAB_LABEL[tab].success);
    },
    onError: (e: Error, tab) =>
      toast.error(`${PROFILE_TAB_LABEL[tab].name}: ${e.message}`),
  });

  // Template save mutation
  const saveTemplateMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof templateDraft>) => {
      await mutateTemplate({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-templates"] });
      setTemplateDraft(null);
      toast.success("Notification template saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Template delete mutation
  const deleteTemplateMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeTemplate({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-templates"] });
      toast.success("Notification template deleted");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isHr) {
    return (
      <AppShell title="Organization Settings">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can configure organization settings.
        </p>
      </AppShell>
    );
  }

  if (profileLoading || !profileDraft) {
    return (
      <AppShell title="Organization Settings">
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Loading organization profile...
        </div>
      </AppShell>
    );
  }

  const tabSaveBar = (tab: ProfileTab) => {
    const dirty = isProfileTabDirty(tab, profile, profileDraft);
    return (
      <div className="flex items-center justify-end gap-3 border-t pt-4">
        {dirty && (
          <span className="text-xs text-muted-foreground">Unsaved changes</span>
        )}
        <Button
          size="sm"
          disabled={saveProfileMutation.isPending || !dirty}
          onClick={() => saveProfileMutation.mutate(tab)}
          className="gap-1.5"
        >
          <Save className="size-4" />
          {PROFILE_TAB_LABEL[tab].save}
        </Button>
      </div>
    );
  };

  return (
    <AppShell title="Organization Settings">
      <div className="space-y-6">
        <Tabs defaultValue="profile" className="space-y-6">
          <div className="sticky top-12 z-20 bg-background/95 backdrop-blur py-1">
            <TabsList className="grid w-full grid-cols-2 md:grid-cols-4 h-auto p-1 bg-muted/60">
              <TabsTrigger value="profile" className="text-xs py-2 gap-1.5">
                <Building2 className="size-3.5" />
                Company Profile
              </TabsTrigger>
              <TabsTrigger value="payslip" className="text-xs py-2 gap-1.5">
                <FileText className="size-3.5" />
                Payslip Template
              </TabsTrigger>
              <TabsTrigger value="aliases" className="text-xs py-2 gap-1.5">
                <Sliders className="size-3.5" />
                Display Aliases
              </TabsTrigger>
              <TabsTrigger value="templates" className="text-xs py-2 gap-1.5">
                <Mail className="size-3.5" />
                Email Templates
              </TabsTrigger>
            </TabsList>
          </div>

          {/* TAB 1: COMPANY PROFILE */}
          <TabsContent value="profile" className="space-y-6">
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Legal &amp; Statutory Identity
                </h2>
                <p className="text-xs text-muted-foreground">
                  Authoritative company credentials printed at the top of every
                  generated payslip PDF letterhead.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="legal-name">Legal Entity Name *</Label>
                  <Input
                    id="legal-name"
                    value={profileDraft.legal_name}
                    placeholder="e.g. Acme Technologies India Private Limited"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        legal_name: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="brand-name">Brand / Operating Name</Label>
                  <Input
                    id="brand-name"
                    value={profileDraft.brand_name ?? ""}
                    placeholder="e.g. Acme Corp (optional)"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        brand_name: e.target.value || null,
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="cin">CIN (Corporate Identity No.)</Label>
                  <Input
                    id="cin"
                    value={profileDraft.cin ?? ""}
                    placeholder="e.g. U72200KA2020PTC123456"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        cin: e.target.value || null,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="gstin">GSTIN</Label>
                  <Input
                    id="gstin"
                    value={profileDraft.gstin ?? ""}
                    placeholder="e.g. 29ABCDE1234F1Z5"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        gstin: e.target.value || null,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pan">Company PAN</Label>
                  <Input
                    id="pan"
                    value={profileDraft.pan ?? ""}
                    placeholder="e.g. ABCDE1234F"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        pan: e.target.value || null,
                      })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Registered Office Address
                </h2>
                <p className="text-xs text-muted-foreground">
                  Printed in the letterhead header block.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="addr1">Address Line 1</Label>
                  <Input
                    id="addr1"
                    value={profileDraft.address_line1 ?? ""}
                    placeholder="Suite / Floor / Building Name"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        address_line1: e.target.value || null,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="addr2">Address Line 2</Label>
                  <Input
                    id="addr2"
                    value={profileDraft.address_line2 ?? ""}
                    placeholder="Street / Landmark / Locality"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        address_line2: e.target.value || null,
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="city">City</Label>
                  <Input
                    id="city"
                    value={profileDraft.city ?? ""}
                    placeholder="e.g. Bengaluru"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        city: e.target.value || null,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="state">State</Label>
                  <Input
                    id="state"
                    value={profileDraft.state ?? ""}
                    placeholder="e.g. Karnataka"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        state: e.target.value || null,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pincode">PIN Code</Label>
                  <Input
                    id="pincode"
                    value={profileDraft.pincode ?? ""}
                    placeholder="e.g. 560001"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        pincode: e.target.value || null,
                      })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Signatory &amp; Branding
                </h2>
                <p className="text-xs text-muted-foreground">
                  Signatory details appearing at the bottom of payslips, and
                  company logo displayed in headers, sign-in screens, and PDF
                  documents.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="signatory-name">Signatory Name</Label>
                  <Input
                    id="signatory-name"
                    value={profileDraft.signatory_name ?? ""}
                    placeholder="e.g. Jane Doe"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        signatory_name: e.target.value || null,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signatory-desig">Signatory Designation</Label>
                  <Input
                    id="signatory-desig"
                    value={profileDraft.signatory_designation ?? ""}
                    placeholder="e.g. Head of People Operations"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        signatory_designation: e.target.value || null,
                      })
                    }
                  />
                </div>
              </div>

              {/* F104: Company Logo Management (HR Only) */}
              <div className="border-t pt-4 space-y-3">
                <div>
                  <h3 className="text-xs font-semibold text-foreground">
                    Company Logo
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    PNG or JPEG only, max 1 MB, dimensions between 64×64 px and
                    1024×1024 px. Printed on PDF letterheads and displayed in
                    navigation headers and authentication pages.
                  </p>
                </div>

                {isHr ? (
                  <div className="space-y-4">
                    {/* Upload / Drag & Drop area */}
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDragging(false);
                        const file = e.dataTransfer.files?.[0];
                        if (file) handleLogoFileSelected(file);
                      }}
                      className={`relative flex flex-col items-center justify-center rounded-md border-2 border-dashed p-4 transition-colors ${
                        isDragging
                          ? "border-primary bg-primary/5"
                          : "border-border hover:bg-muted/30"
                      }`}
                    >
                      <input
                        type="file"
                        id="company-logo-input"
                        aria-label="Upload company logo"
                        accept="image/png,image/jpeg"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleLogoFileSelected(file);
                          e.target.value = "";
                        }}
                        disabled={logoUploading}
                      />
                      <label
                        htmlFor="company-logo-input"
                        className="flex flex-col items-center cursor-pointer space-y-2 text-center"
                      >
                        <div className="rounded-full bg-muted p-2 text-muted-foreground">
                          <Upload className="size-4" />
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-xs font-medium text-foreground hover:underline">
                            {logoUploading
                              ? "Uploading..."
                              : "Click to upload or drag & drop"}
                          </span>
                          <p className="text-[11px] text-muted-foreground">
                            PNG or JPEG (max 1 MB, 64–1024 px)
                          </p>
                        </div>
                      </label>
                    </div>

                    {logoError && (
                      <p
                        className="text-xs text-destructive font-medium"
                        role="alert"
                      >
                        {logoError}
                      </p>
                    )}

                    {/* Previews and Remove button if logo exists */}
                    {profileDraft.logo_url && (
                      <div className="rounded-md border bg-muted/20 p-3 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-foreground">
                            Current Logo &amp; Live Previews
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs text-destructive hover:bg-destructive/10 border-destructive/30"
                            onClick={handleRemoveLogo}
                            disabled={logoUploading}
                          >
                            <Trash2 className="size-3 mr-1" />
                            Remove Logo
                          </Button>
                        </div>

                        <div className="flex flex-wrap items-center gap-6 pt-1">
                          {/* Header preview: 20x20 / 24x24 */}
                          <div className="space-y-1">
                            <span className="text-[11px] text-muted-foreground block">
                              Header Bar (20×20 px)
                            </span>
                            <div className="flex items-center gap-2 rounded border bg-card px-2.5 py-1.5 shadow-sm">
                              <img
                                src={profileDraft.logo_url}
                                alt=""
                                className="size-5 rounded object-contain"
                              />
                              <span className="text-xs font-semibold text-foreground">
                                {profileDraft.brand_name ||
                                  profileDraft.legal_name ||
                                  "Company"}
                              </span>
                            </div>
                          </div>

                          {/* Sign-in card preview: 32x32 / 48x48 */}
                          <div className="space-y-1">
                            <span className="text-[11px] text-muted-foreground block">
                              Sign-in Card (32×32 px)
                            </span>
                            <div className="flex items-center gap-2 rounded border bg-card px-3 py-2 shadow-sm">
                              <img
                                src={profileDraft.logo_url}
                                alt={
                                  profileDraft.brand_name ||
                                  profileDraft.legal_name ||
                                  "Company Logo"
                                }
                                className="size-8 rounded object-contain"
                              />
                              <span className="text-sm font-semibold text-foreground">
                                {profileDraft.brand_name ||
                                  profileDraft.legal_name ||
                                  "Attendance & Payroll"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    Only HR Administrators can configure or upload the company
                    logo.
                  </p>
                )}
              </div>
            </div>
            {tabSaveBar("profile")}
          </TabsContent>

          {/* TAB 2: PAYSLIP TEMPLATE */}
          <TabsContent value="payslip" className="space-y-6">
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Payslip Document Parameters
                </h2>
                <p className="text-xs text-muted-foreground">
                  Customizable labels and footnote disclaimers on employee
                  payslips.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="payslip-title">Document Title</Label>
                  <Input
                    id="payslip-title"
                    value={profileDraft.payslip_title}
                    placeholder="PAYSLIP"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        payslip_title: e.target.value,
                      })
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Header title rendered on the payslip (e.g. PAYSLIP or SALARY
                    SLIP).
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="other-deductions">
                    Custom Deductions Line Label
                  </Label>
                  <Input
                    id="other-deductions"
                    value={profileDraft.other_deductions_label}
                    placeholder="Other deductions"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        other_deductions_label: e.target.value,
                      })
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Description for manual/variable deductions line item.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="disclaimer">
                  Payslip Footnote / Legal Disclaimer
                </Label>
                <textarea
                  id="disclaimer"
                  rows={3}
                  value={profileDraft.payslip_disclaimer ?? ""}
                  placeholder="This is a computer-generated document and does not require a physical signature."
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      payslip_disclaimer: e.target.value || null,
                    })
                  }
                  className="w-full rounded-md border bg-background p-2.5 text-sm"
                />
              </div>

              <div className="border-t pt-4 space-y-3">
                <h3 className="text-xs font-semibold text-foreground">
                  Line-Item Visibility Toggles
                </h3>
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <Label
                      htmlFor="toggle-late"
                      className="text-sm font-normal"
                    >
                      Show Late Arrivals Count
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Displays employee late check-in count and deduction
                      calculation on the payslip.
                    </p>
                  </div>
                  <Switch
                    id="toggle-late"
                    checked={profileDraft.show_late_arrivals}
                    onCheckedChange={(v) =>
                      setProfileDraft({
                        ...profileDraft,
                        show_late_arrivals: v,
                      })
                    }
                  />
                </div>

                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <Label
                      htmlFor="toggle-comp"
                      className="text-sm font-normal"
                    >
                      Show Comp-Off Leave Balances
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Displays earned compensatory off balance alongside casual
                      leave on the payslip.
                    </p>
                  </div>
                  <Switch
                    id="toggle-comp"
                    checked={profileDraft.show_comp_off}
                    onCheckedChange={(v) =>
                      setProfileDraft({ ...profileDraft, show_comp_off: v })
                    }
                  />
                </div>

                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <Label
                      htmlFor="optional-holiday-quota"
                      className="text-sm font-normal"
                    >
                      Optional Holiday Quota (per year)
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      How many optional holidays an employee may claim per year.
                      Claims still go through the normal approval chain.
                    </p>
                  </div>
                  <Input
                    id="optional-holiday-quota"
                    type="number"
                    min={0}
                    step={1}
                    className="w-20"
                    value={profileDraft.optional_holiday_quota}
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        optional_holiday_quota: Math.max(
                          0,
                          Math.round(Number(e.target.value) || 0),
                        ),
                      })
                    }
                  />
                </div>
              </div>
            </div>

            {/* Live Letterhead Preview */}
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-3">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Live Letterhead Preview
                </h2>
                <p className="text-xs text-muted-foreground">
                  Authoritative typographic preview of how your company
                  letterhead renders on generated PDF payslips.
                </p>
              </div>

              <div className="rounded-md border bg-muted/20 p-6 font-sans">
                <div className="border-b-2 border-foreground pb-4 space-y-1">
                  <div className="text-xl font-bold tracking-tight text-foreground">
                    {profileDraft.legal_name || "Company Legal Name"}
                  </div>
                  {profileDraft.brand_name && (
                    <div className="text-xs font-medium text-muted-foreground">
                      ({profileDraft.brand_name})
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground pt-1">
                    {[
                      profileDraft.address_line1,
                      profileDraft.address_line2,
                      profileDraft.city,
                      profileDraft.state,
                      profileDraft.pincode,
                    ]
                      .filter(Boolean)
                      .join(", ") || "Registered Office Address"}
                  </div>
                  <div className="flex flex-wrap gap-x-4 text-[11px] text-muted-foreground pt-1">
                    {profileDraft.cin && <span>CIN: {profileDraft.cin}</span>}
                    {profileDraft.gstin && (
                      <span>GSTIN: {profileDraft.gstin}</span>
                    )}
                    {profileDraft.pan && <span>PAN: {profileDraft.pan}</span>}
                  </div>
                </div>

                <div className="py-4 text-center">
                  <span className="rounded bg-muted px-3 py-1 text-xs font-bold uppercase tracking-wider text-foreground">
                    {profileDraft.payslip_title || "PAYSLIP"}
                  </span>
                </div>

                <div className="border-t border-dashed pt-4 flex justify-between items-end text-xs text-muted-foreground">
                  <div className="max-w-md italic">
                    {profileDraft.payslip_disclaimer ||
                      "Computer generated document."}
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-foreground">
                      {profileDraft.signatory_name || "Authorized Signatory"}
                    </div>
                    <div>
                      {profileDraft.signatory_designation ||
                        "Signatory Designation"}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            {tabSaveBar("payslip")}
          </TabsContent>

          {/* TAB 3: DISPLAY ALIASES */}
          <TabsContent value="aliases" className="space-y-6">
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Role &amp; Team Terminology
                </h2>
                <p className="text-xs text-muted-foreground">
                  Customize the display labels for roles and organizational
                  units across UI cards and tables.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="alias-lead">Team Lead Display Label</Label>
                  <Input
                    id="alias-lead"
                    value={profileDraft.display_aliases?.["team_lead"] ?? ""}
                    placeholder="Team Lead (e.g. Lead Engineer, Shift Supervisor)"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        display_aliases: {
                          ...profileDraft.display_aliases,
                          team_lead: e.target.value,
                        },
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="alias-mgr">Manager Display Label</Label>
                  <Input
                    id="alias-mgr"
                    value={profileDraft.display_aliases?.["manager"] ?? ""}
                    placeholder="Manager (e.g. Reporting Manager, Department Head)"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        display_aliases: {
                          ...profileDraft.display_aliases,
                          manager: e.target.value,
                        },
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="alias-hr">HR / Admin Display Label</Label>
                  <Input
                    id="alias-hr"
                    value={profileDraft.display_aliases?.["hr_admin"] ?? ""}
                    placeholder="HR / Admin (e.g. People Operations)"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        display_aliases: {
                          ...profileDraft.display_aliases,
                          hr_admin: e.target.value,
                        },
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="alias-team">Team Display Label</Label>
                  <Input
                    id="alias-team"
                    value={profileDraft.display_aliases?.["team"] ?? ""}
                    placeholder="Team (e.g. Department, Division, Unit)"
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        display_aliases: {
                          ...profileDraft.display_aliases,
                          team: e.target.value,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </div>
            {tabSaveBar("aliases")}
          </TabsContent>

          {/* TAB 4: NOTIFICATION TEMPLATES */}
          <TabsContent value="templates" className="space-y-6">
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Notification Templates
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Reusable announcement and welcome email templates for
                    employee communications.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() =>
                    setTemplateDraft({
                      title: "",
                      template_type: "announcement",
                      subject: "",
                      body: "",
                    })
                  }
                  className="gap-1.5"
                >
                  <Plus className="size-4" />
                  Add Template
                </Button>
              </div>

              <DataTableFrame className="rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-xs">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Title</th>
                      <th className="px-3 py-2 text-left font-medium">Type</th>
                      <th className="px-3 py-2 text-left font-medium">
                        Subject
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {templates.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="p-4 text-center text-xs text-muted-foreground"
                        >
                          No notification templates configured. Click &quot;Add
                          Template&quot; to create one.
                        </td>
                      </tr>
                    ) : (
                      templates.map((t) => (
                        <tr
                          key={t.id}
                          className="border-t hover:bg-muted/30 transition-colors"
                        >
                          <td className="px-3 py-2 font-medium">{t.title}</td>
                          <td className="px-3 py-2 text-xs">
                            <span className="rounded bg-muted px-1.5 py-0.5 font-medium uppercase text-[11px]">
                              {t.template_type}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {t.subject}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setTemplateDraft({ ...t })}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  deleteTemplateMutation.mutate(t.id)
                                }
                              >
                                Delete
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </DataTableFrame>
            </div>
          </TabsContent>
        </Tabs>

        {/* Global Compliance & Financial Standard Banner */}
        <div className="rounded-md border border-border/80 bg-muted/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
            <span>
              <strong>Fixed Domestic Currency:</strong> Indian Rupee (INR ₹) •{" "}
              <strong>Operational Timezone:</strong> Asia/Kolkata (IST)
            </span>
          </div>
          <div className="text-[11px]">
            Compliant with Indian statutory payroll standards (PF, ESI, PT).
          </div>
        </div>
      </div>

      {/* NOTIFICATION TEMPLATE MODAL */}
      <Dialog
        open={!!templateDraft}
        onOpenChange={(open) => !open && setTemplateDraft(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {templateDraft?.id
                ? "Edit Notification Template"
                : "New Notification Template"}
            </DialogTitle>
            <DialogDescription>
              Create or modify a reusable template for employee notifications.
            </DialogDescription>
          </DialogHeader>
          {templateDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="t-title">Template Title</Label>
                <Input
                  id="t-title"
                  value={templateDraft.title}
                  placeholder="e.g. Monthly Town Hall Reminder"
                  onChange={(e) =>
                    setTemplateDraft({
                      ...templateDraft,
                      title: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-type">Type</Label>
                <Select
                  value={templateDraft.template_type}
                  onValueChange={(val: "welcome" | "announcement") =>
                    setTemplateDraft({ ...templateDraft, template_type: val })
                  }
                >
                  <SelectTrigger id="t-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="announcement">
                      General Announcement
                    </SelectItem>
                    <SelectItem value="welcome">Welcome Onboarding</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-subj">Subject Line</Label>
                <Input
                  id="t-subj"
                  value={templateDraft.subject}
                  placeholder="Subject line for email"
                  onChange={(e) =>
                    setTemplateDraft({
                      ...templateDraft,
                      subject: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-body">Email Body</Label>
                <textarea
                  id="t-body"
                  rows={5}
                  value={templateDraft.body}
                  placeholder="Message text..."
                  onChange={(e) =>
                    setTemplateDraft({ ...templateDraft, body: e.target.value })
                  }
                  className="w-full rounded-md border bg-background p-2 text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                templateDraft && saveTemplateMutation.mutate(templateDraft)
              }
              disabled={saveTemplateMutation.isPending}
            >
              Save Template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
