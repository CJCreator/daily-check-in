import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CompanyProfile } from "@/lib/company.functions";

import { CompanyLogoSection } from "./CompanyLogoSection";
import type { useCompanyLogo } from "./useCompanyLogo";

type LogoState = ReturnType<typeof useCompanyLogo>;

export function CompanyProfileTab({
  profileDraft,
  setProfileDraft,
  isHr,
  logo,
}: {
  profileDraft: CompanyProfile;
  setProfileDraft: (next: CompanyProfile) => void;
  isHr: boolean;
  logo: LogoState;
}) {
  return (
    <>
      <div className="surface p-5 text-card-foreground space-y-4">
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
          <div className="space-y-1.5">
            <Label htmlFor="tan">Company TAN</Label>
            <Input
              id="tan"
              value={profileDraft.tan ?? ""}
              placeholder="e.g. BLRA12345B"
              maxLength={10}
              onChange={(e) =>
                setProfileDraft({
                  ...profileDraft,
                  tan: e.target.value.toUpperCase() || null,
                })
              }
            />
            <p className="text-xs text-muted-foreground">Printed on Form 16.</p>
          </div>
        </div>
      </div>

      <div className="surface p-5 text-card-foreground space-y-4">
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

      <div className="surface p-5 text-card-foreground space-y-4">
        <div className="border-b pb-3">
          <h2 className="text-sm font-semibold text-foreground">
            Signatory &amp; Branding
          </h2>
          <p className="text-xs text-muted-foreground">
            Signatory details appearing at the bottom of payslips, and company
            logo displayed in headers, sign-in screens, and PDF documents.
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

        <CompanyLogoSection profileDraft={profileDraft} isHr={isHr} {...logo} />
      </div>
    </>
  );
}
