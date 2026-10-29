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
  Calendar,
  Save,
  CheckCircle2,
  LogOut,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
import { codesQuery, isHrAdmin, meQuery, teamsQuery } from "@/lib/data";
import {
  listLeaveRules,
  saveLeaveRule,
  deleteLeaveRule,
  type LeaveRule,
} from "@/lib/leave-rules.functions";
import {
  listNotificationTemplates,
  saveNotificationTemplate,
  deleteNotificationTemplate,
  type NotificationTemplate,
} from "@/lib/templates.functions";
import {
  getFnfSettings,
  saveFnfSettings,
  listClearanceCatalog,
  saveClearanceCheckpoint,
  deleteClearanceCheckpoint,
} from "@/lib/fnf.functions";
import type { FnfSettings, ClearanceCheckpointCatalog } from "@/lib/fnf";

export const Route = createFileRoute("/_authenticated/settings_/organization")({
  head: () => ({
    meta: [
      { title: "Organization Settings — Attendance Tracker" },
      {
        name: "description",
        content:
          "Configure company profile, letterhead, payslip options, display aliases, notification templates, and leave rules.",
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
  const fetchLeaveRules = useServerFn(listLeaveRules);
  const mutateLeaveRule = useServerFn(saveLeaveRule);
  const removeLeaveRule = useServerFn(deleteLeaveRule);
  const fetchFnf = useServerFn(getFnfSettings);
  const mutateFnf = useServerFn(saveFnfSettings);
  const fetchClearanceCatalog = useServerFn(listClearanceCatalog);
  const mutateClearanceCheckpoint = useServerFn(saveClearanceCheckpoint);
  const removeClearanceCheckpoint = useServerFn(deleteClearanceCheckpoint);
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

  const { data: leaveRules = [] } = useQuery({
    queryKey: ["leave-rules"],
    queryFn: () => fetchLeaveRules(),
  });

  const { data: fnfConfig } = useQuery({
    queryKey: ["fnf-settings"],
    queryFn: () => fetchFnf(),
  });

  const { data: clearanceCatalog = [] } = useQuery({
    queryKey: ["clearance-checkpoints-catalog"],
    queryFn: () => fetchClearanceCatalog(),
  });

  const { data: codes = [] } = useQuery(codesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);

  const [fnfDraft, setFnfDraft] = useState<FnfSettings | null>(null);
  useEffect(() => {
    if (fnfConfig && !fnfDraft) setFnfDraft(fnfConfig);
  }, [fnfConfig, fnfDraft]);

  const [checkpointDraft, setCheckpointDraft] = useState<{
    id?: string;
    title: string;
    department: string;
    description: string;
    sort_order: number;
  } | null>(null);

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

  // Leave Rule Draft modal state
  const [leaveRuleDraft, setLeaveRuleDraft] = useState<{
    id?: string;
    code_id: string;
    team_id: string | null;
    monthly_allowance: number;
    annual_quota: number | null;
    max_carry_forward: number;
    requires_balance_check: boolean;
    policy_warning_threshold: number | null;
  } | null>(null);

  // Profile save mutation
  const saveProfileMutation = useMutation({
    mutationFn: async (draft: CompanyProfile) => {
      await mutateProfile({ data: draft });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company-profile"] });
      toast.success("Organization profile saved successfully");
    },
    onError: (e: Error) => toast.error(e.message),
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

  // Leave Rule save mutation
  const saveLeaveRuleMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof leaveRuleDraft>) => {
      await mutateLeaveRule({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-rules"] });
      setLeaveRuleDraft(null);
      toast.success("Leave rule saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Leave Rule delete mutation
  const deleteLeaveRuleMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeLeaveRule({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-rules"] });
      toast.success("Leave rule removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveFnfMutation = useMutation({
    mutationFn: async (d: FnfSettings) => {
      await mutateFnf({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fnf-settings"] });
      toast.success("Separation & F&F policies saved.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveCheckpointMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof checkpointDraft>) => {
      await mutateClearanceCheckpoint({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["clearance-checkpoints-catalog"],
      });
      setCheckpointDraft(null);
      toast.success("Clearance checkpoint saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteCheckpointMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeClearanceCheckpoint({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["clearance-checkpoints-catalog"],
      });
      toast.success("Clearance checkpoint removed");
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

  const teamName = (id: string | null) =>
    id
      ? (teams.find((t) => t.id === id)?.name ?? "Unknown team")
      : "All teams (org default)";
  const codeLabel = (id: string) => {
    const c = codes.find((code) => code.id === id);
    return c ? `${c.label} (${c.short_code})` : id;
  };

  return (
    <AppShell
      title="Organization Settings"
      actions={
        <Button
          size="sm"
          disabled={saveProfileMutation.isPending}
          onClick={() =>
            profileDraft && saveProfileMutation.mutate(profileDraft)
          }
          className="gap-1.5"
        >
          <Save className="size-4" />
          Save Settings
        </Button>
      }
    >
      <div className="space-y-6">
        <Tabs defaultValue="profile" className="space-y-6">
          <div className="sticky top-12 z-20 bg-background/95 backdrop-blur py-1">
            <TabsList className="grid w-full grid-cols-2 md:grid-cols-6 h-auto p-1 bg-muted/60">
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
              <TabsTrigger value="leaves" className="text-xs py-2 gap-1.5">
                <Calendar className="size-3.5" />
                Leave Rules
              </TabsTrigger>
              <TabsTrigger value="fnf" className="text-xs py-2 gap-1.5">
                <LogOut className="size-3.5" />
                Exit &amp; Settlement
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

          {/* TAB 5: LEAVE RULES */}
          <TabsContent value="leaves" className="space-y-6">
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Leave Rules &amp; Allowances
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Define monthly accruals, annual limits, carry-forward caps,
                    and policy thresholds for each leave code.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() =>
                    setLeaveRuleDraft({
                      code_id: codes[0]?.id ?? "",
                      team_id: null,
                      monthly_allowance: 1.5,
                      annual_quota: null,
                      max_carry_forward: 0,
                      requires_balance_check: true,
                      policy_warning_threshold: null,
                    })
                  }
                  className="gap-1.5"
                >
                  <Plus className="size-4" />
                  Add Leave Rule
                </Button>
              </div>

              <DataTableFrame className="rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-xs">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">
                        Leave Code
                      </th>
                      <th className="px-3 py-2 text-left font-medium">
                        Team Scope
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Monthly Accrual
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Annual Quota
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Max Carry Forward
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaveRules.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="p-4 text-center text-xs text-muted-foreground"
                        >
                          No customized leave rules configured yet. Default
                          casual leave settings apply.
                        </td>
                      </tr>
                    ) : (
                      leaveRules.map((rule) => (
                        <tr
                          key={rule.id}
                          className="border-t hover:bg-muted/30 transition-colors"
                        >
                          <td className="px-3 py-2 font-medium">
                            {codeLabel(rule.code_id)}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {teamName(rule.team_id)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-xs">
                            {rule.monthly_allowance} days
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-xs">
                            {rule.annual_quota !== null
                              ? `${rule.annual_quota} days`
                              : "Unlimited"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-xs">
                            {rule.max_carry_forward !== null
                              ? `${rule.max_carry_forward} days`
                              : "0 days"}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setLeaveRuleDraft({ ...rule })}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  deleteLeaveRuleMutation.mutate(rule.id)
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

          {/* TAB 6: EXIT & SETTLEMENT */}
          <TabsContent value="fnf" className="space-y-6">
            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Leave Encashment Policy
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Determines how accrued, unavailed leaves are valued at
                    employee separation.
                  </p>
                </div>
                {fnfDraft && (
                  <Button
                    size="sm"
                    disabled={saveFnfMutation.isPending}
                    onClick={() => saveFnfMutation.mutate(fnfDraft)}
                    className="gap-1.5"
                  >
                    <Save className="size-3.5" /> Save Policies
                  </Button>
                )}
              </div>

              {fnfDraft && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="encash-basis">Encashment Wage Basis</Label>
                    <Select
                      value={fnfDraft.encashment_wage_basis}
                      onValueChange={(val: "basic_only" | "gross_salary") =>
                        setFnfDraft({ ...fnfDraft, encashment_wage_basis: val })
                      }
                    >
                      <SelectTrigger id="encash-basis">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="basic_only">
                          Basic Wage Only (Standard Corporate)
                        </SelectItem>
                        <SelectItem value="gross_salary">
                          Gross Salary (Factories / Industrial Standard)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Base salary component applied to calculate the daily leave
                      encashment rate.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="encash-divisor">Day Divisor Formula</Label>
                    <Select
                      value={fnfDraft.encashment_divisor}
                      onValueChange={(
                        val:
                          "standard_days" | "calendar_days" | "fixed_30_days",
                      ) =>
                        setFnfDraft({ ...fnfDraft, encashment_divisor: val })
                      }
                    >
                      <SelectTrigger id="encash-divisor">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="standard_days">
                          Standard Rule Days (from Team Salary Rule)
                        </SelectItem>
                        <SelectItem value="fixed_30_days">
                          Fixed 30 Days Basis
                        </SelectItem>
                        <SelectItem value="calendar_days">
                          Actual Calendar Days in Exit Month
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Denominator used to derive per-day wage value for
                      encashment and notice recovery.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Notice Period &amp; Gratuity Standards
                </h2>
                <p className="text-xs text-muted-foreground">
                  Statutory gratuity thresholds under Payment of Gratuity Act
                  1972 and separation notice defaults.
                </p>
              </div>

              {fnfDraft && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="fnf-notice">
                      Default Notice Period (Days)
                    </Label>
                    <Input
                      id="fnf-notice"
                      type="number"
                      value={fnfDraft.default_notice_days}
                      onChange={(e) =>
                        setFnfDraft({
                          ...fnfDraft,
                          default_notice_days: Number(e.target.value),
                        })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="fnf-grat-years">
                      Gratuity Min Tenure (Years)
                    </Label>
                    <Input
                      id="fnf-grat-years"
                      type="number"
                      step="0.5"
                      value={fnfDraft.gratuity_min_years}
                      onChange={(e) =>
                        setFnfDraft({
                          ...fnfDraft,
                          gratuity_min_years: Number(e.target.value),
                        })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="fnf-grat-cap">
                      Statutory Gratuity Cap (₹)
                    </Label>
                    <Input
                      id="fnf-grat-cap"
                      type="number"
                      step="50000"
                      value={fnfDraft.gratuity_statutory_cap}
                      onChange={(e) =>
                        setFnfDraft({
                          ...fnfDraft,
                          gratuity_statutory_cap: Number(e.target.value),
                        })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="fnf-grat-mult">
                      Gratuity Days Multiplier
                    </Label>
                    <Input
                      id="fnf-grat-mult"
                      type="number"
                      value={fnfDraft.gratuity_days_multiplier}
                      onChange={(e) =>
                        setFnfDraft({
                          ...fnfDraft,
                          gratuity_days_multiplier: Number(e.target.value),
                        })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="fnf-grat-div">Gratuity Month Divisor</Label>
                    <Input
                      id="fnf-grat-div"
                      type="number"
                      value={fnfDraft.gratuity_month_divisor}
                      onChange={(e) =>
                        setFnfDraft({
                          ...fnfDraft,
                          gratuity_month_divisor: Number(e.target.value),
                        })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="fnf-alumni">
                      Alumni Vault Access (Days)
                    </Label>
                    <Input
                      id="fnf-alumni"
                      type="number"
                      value={fnfDraft.alumni_portal_days}
                      onChange={(e) =>
                        setFnfDraft({
                          ...fnfDraft,
                          alumni_portal_days: Number(e.target.value),
                        })
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Departmental Clearance Catalog
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Checkpoints automatically scaffolded when an employee enters
                    separation clearance.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() =>
                    setCheckpointDraft({
                      title: "",
                      department: "IT",
                      description: "",
                      sort_order: 10,
                    })
                  }
                  className="gap-1.5"
                >
                  <Plus className="size-3.5" /> Add Checkpoint
                </Button>
              </div>

              <DataTableFrame className="rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-xs">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">
                        Checkpoint
                      </th>
                      <th className="px-3 py-2 text-left font-medium">
                        Department
                      </th>
                      <th className="px-3 py-2 text-left font-medium">
                        Description
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Order
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {clearanceCatalog.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="p-4 text-center text-xs text-muted-foreground"
                        >
                          No clearance checkpoints in catalog.
                        </td>
                      </tr>
                    ) : (
                      clearanceCatalog.map((c) => (
                        <tr
                          key={c.id}
                          className="border-t hover:bg-muted/30 transition-colors"
                        >
                          <td className="px-3 py-2 font-medium">{c.title}</td>
                          <td className="px-3 py-2 text-xs">
                            <span className="rounded bg-muted px-1.5 py-0.5 font-medium uppercase text-[11px]">
                              {c.department}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {c.description || "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-xs">
                            {c.sort_order}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  setCheckpointDraft({
                                    id: c.id,
                                    title: c.title,
                                    department: c.department,
                                    description: c.description || "",
                                    sort_order: c.sort_order,
                                  })
                                }
                              >
                                Edit
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  deleteCheckpointMutation.mutate(c.id)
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

      {/* LEAVE RULE MODAL */}
      <Dialog
        open={!!leaveRuleDraft}
        onOpenChange={(open) => !open && setLeaveRuleDraft(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {leaveRuleDraft?.id ? "Edit Leave Rule" : "New Leave Rule"}
            </DialogTitle>
            <DialogDescription>
              Configure monthly allowances and carry-forward limits for an
              attendance code.
            </DialogDescription>
          </DialogHeader>
          {leaveRuleDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="lr-code">Attendance Code</Label>
                <Select
                  value={leaveRuleDraft.code_id}
                  onValueChange={(val) =>
                    setLeaveRuleDraft({ ...leaveRuleDraft, code_id: val })
                  }
                >
                  <SelectTrigger id="lr-code">
                    <SelectValue placeholder="Select code" />
                  </SelectTrigger>
                  <SelectContent>
                    {codes.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.label} ({c.short_code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lr-team">Team Scope</Label>
                <Select
                  value={leaveRuleDraft.team_id ?? "all"}
                  onValueChange={(val) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      team_id: val === "all" ? null : val,
                    })
                  }
                >
                  <SelectTrigger id="lr-team">
                    <SelectValue placeholder="Select team scope" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      All teams (Organization Default)
                    </SelectItem>
                    {teams.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="lr-monthly">Monthly Accrual (days)</Label>
                  <Input
                    id="lr-monthly"
                    type="number"
                    min={0}
                    step="0.5"
                    value={leaveRuleDraft.monthly_allowance}
                    onChange={(e) =>
                      setLeaveRuleDraft({
                        ...leaveRuleDraft,
                        monthly_allowance: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lr-annual">Annual Quota</Label>
                  <Input
                    id="lr-annual"
                    type="number"
                    min={0}
                    step="1"
                    placeholder="Unlimited"
                    value={leaveRuleDraft.annual_quota ?? ""}
                    onChange={(e) =>
                      setLeaveRuleDraft({
                        ...leaveRuleDraft,
                        annual_quota: e.target.value
                          ? Number(e.target.value)
                          : null,
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lr-carry">Max Carry Forward (days)</Label>
                <Input
                  id="lr-carry"
                  type="number"
                  min={0}
                  step="0.5"
                  value={leaveRuleDraft.max_carry_forward}
                  onChange={(e) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      max_carry_forward: Number(e.target.value),
                    })
                  }
                />
              </div>

              <div className="flex items-center justify-between rounded-md border p-3">
                <Label htmlFor="lr-check" className="text-sm font-normal">
                  Enforce Balance Check
                </Label>
                <Switch
                  id="lr-check"
                  checked={leaveRuleDraft.requires_balance_check}
                  onCheckedChange={(v) =>
                    setLeaveRuleDraft({
                      ...leaveRuleDraft,
                      requires_balance_check: v,
                    })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaveRuleDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                leaveRuleDraft && saveLeaveRuleMutation.mutate(leaveRuleDraft)
              }
              disabled={saveLeaveRuleMutation.isPending}
            >
              Save Rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* CLEARANCE CHECKPOINT MODAL */}
      <Dialog
        open={!!checkpointDraft}
        onOpenChange={(open) => !open && setCheckpointDraft(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {checkpointDraft?.id
                ? "Edit Clearance Checkpoint"
                : "New Clearance Checkpoint"}
            </DialogTitle>
            <DialogDescription>
              Configure an offboarding clearance item automatically assigned
              during separation.
            </DialogDescription>
          </DialogHeader>
          {checkpointDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-title">Checkpoint Title</Label>
                <Input
                  id="cp-title"
                  value={checkpointDraft.title}
                  placeholder="e.g. Laptop & Hardware Handover"
                  onChange={(e) =>
                    setCheckpointDraft({
                      ...checkpointDraft,
                      title: e.target.value,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-dept">Department</Label>
                <Select
                  value={checkpointDraft.department}
                  onValueChange={(val) =>
                    setCheckpointDraft({ ...checkpointDraft, department: val })
                  }
                >
                  <SelectTrigger id="cp-dept">
                    <SelectValue placeholder="Select Department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="IT">IT &amp; Assets</SelectItem>
                    <SelectItem value="Finance">
                      Finance &amp; Accounts
                    </SelectItem>
                    <SelectItem value="Operations">Operations</SelectItem>
                    <SelectItem value="HR">Human Resources</SelectItem>
                    <SelectItem value="Administration">
                      Administration &amp; Facilities
                    </SelectItem>
                    <SelectItem value="Legal">
                      Legal &amp; Compliance
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-desc">Description / Instructions</Label>
                <Input
                  id="cp-desc"
                  value={checkpointDraft.description}
                  placeholder="e.g. Confirm return of laptop charger, access card, and peripherals"
                  onChange={(e) =>
                    setCheckpointDraft({
                      ...checkpointDraft,
                      description: e.target.value,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-sort">Sort Order</Label>
                <Input
                  id="cp-sort"
                  type="number"
                  value={checkpointDraft.sort_order}
                  onChange={(e) =>
                    setCheckpointDraft({
                      ...checkpointDraft,
                      sort_order: Number(e.target.value) || 0,
                    })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCheckpointDraft(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                !checkpointDraft?.title || saveCheckpointMutation.isPending
              }
              onClick={() =>
                checkpointDraft &&
                saveCheckpointMutation.mutate(checkpointDraft)
              }
            >
              Save Checkpoint
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
