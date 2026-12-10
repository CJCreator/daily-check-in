import { Save } from "lucide-react";

import { Button } from "@/components/ui/button";

import { PROFILE_TAB_LABEL, type ProfileTab } from "./profile-tabs";

export function TabSaveBar({
  tab,
  dirty,
  pending,
  onSave,
}: {
  tab: ProfileTab;
  dirty: boolean;
  pending: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-3 border-t pt-4">
      <span className="text-xs text-muted-foreground" aria-live="polite">
        {dirty ? "Unsaved changes" : "No changes to save"}
      </span>
      <Button
        size="sm"
        disabled={pending || !dirty}
        onClick={() => onSave()}
        className="gap-1.5"
      >
        <Save className="size-4" />
        {PROFILE_TAB_LABEL[tab].save}
      </Button>
    </div>
  );
}
