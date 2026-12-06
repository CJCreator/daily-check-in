import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";

import {
  removeCompanyLogo,
  uploadCompanyLogo,
  type CompanyProfile,
} from "@/lib/company.functions";
import { queryKeys } from "@/lib/queryKeys";

function errorMessage(err: unknown): string | undefined {
  return err instanceof Error ? err.message : undefined;
}

export function useCompanyLogo(
  setProfileDraft: Dispatch<SetStateAction<CompanyProfile | null>>,
) {
  const queryClient = useQueryClient();
  const uploadLogoFn = useServerFn(uploadCompanyLogo);
  const removeLogoFn = useServerFn(removeCompanyLogo);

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
        queryClient.invalidateQueries({ queryKey: queryKeys.companyProfile() });
        toast.success("Company logo uploaded successfully");
      }
    } catch (err: unknown) {
      setLogoError(errorMessage(err) || "Failed to upload company logo.");
      toast.error(errorMessage(err) || "Failed to upload company logo.");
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
        queryClient.invalidateQueries({ queryKey: queryKeys.companyProfile() });
        toast.success("Company logo removed");
      }
    } catch (err: unknown) {
      setLogoError(errorMessage(err) || "Failed to remove company logo.");
      toast.error(errorMessage(err) || "Failed to remove company logo.");
    } finally {
      setLogoUploading(false);
    }
  }

  return {
    logoUploading,
    logoError,
    isDragging,
    setIsDragging,
    handleLogoFileSelected,
    handleRemoveLogo,
  };
}
