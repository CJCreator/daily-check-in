import { Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { CompanyProfile } from "@/lib/company.functions";

import type { useCompanyLogo } from "./useCompanyLogo";

type LogoState = ReturnType<typeof useCompanyLogo>;

export function CompanyLogoSection({
  profileDraft,
  isHr,
  logoUploading,
  logoError,
  isDragging,
  setIsDragging,
  handleLogoFileSelected,
  handleRemoveLogo,
}: { profileDraft: CompanyProfile; isHr: boolean } & LogoState) {
  return (
    // F104: Company Logo Management (HR Only)
    <div className="border-t pt-4 space-y-3">
      <div>
        <h3 className="text-xs font-semibold text-foreground">Company Logo</h3>
        <p className="text-xs text-muted-foreground">
          PNG or JPEG only, max 1 MB, dimensions between 64×64 px and 1024×1024
          px. Printed on PDF letterheads and displayed in navigation headers and
          authentication pages.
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
                <p className="text-xs text-muted-foreground">
                  PNG or JPEG (max 1 MB, 64–1024 px)
                </p>
              </div>
            </label>
          </div>

          {logoError && (
            <p
              className="text-xs text-destructive-text font-medium"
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
                  className="h-7 text-xs text-destructive-text hover:bg-destructive/10 border-destructive/30"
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
                  <span className="text-xs text-muted-foreground block">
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
                  <span className="text-xs text-muted-foreground block">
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
          Only HR Administrators can configure or upload the company logo.
        </p>
      )}
    </div>
  );
}
