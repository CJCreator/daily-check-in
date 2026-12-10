import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  LETTER_PLACEHOLDERS,
  validateTemplate,
  type PlaceholderInfo,
  type PlaceholderKey,
} from "@/lib/letters";
import type { LetterTemplateRow } from "@/lib/letters.functions";

import { letterTemplatesQuery, useLetterActions } from "./useLetters";

function TemplateForm({ template }: { template: LetterTemplateRow }) {
  const actions = useLetterActions();
  const [body, setBody] = useState(template.body);
  const [enabled, setEnabled] = useState(template.enabled);
  const check = validateTemplate(body);
  const dirty = body !== template.body || enabled !== template.enabled;
  const id = `template-${template.key}`;

  return (
    <section className="space-y-2 rounded-md border p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{template.label}</h2>
        <div className="flex items-center gap-2">
          <Label htmlFor={`${id}-enabled`} className="text-xs">
            Available to issue
          </Label>
          <Switch
            id={`${id}-enabled`}
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        </div>
      </div>
      <Label htmlFor={id} className="sr-only">
        {`${template.label} text`}
      </Label>
      <Textarea
        id={id}
        value={body}
        rows={14}
        onChange={(e) => setBody(e.target.value)}
        aria-invalid={!check.ok}
        aria-describedby={!check.ok ? `${id}-error` : undefined}
      />
      {!check.ok && (
        <p
          id={`${id}-error`}
          className="text-sm text-destructive-text"
          role="alert"
        >
          {check.error}
        </p>
      )}
      <Button
        size="sm"
        disabled={!dirty || !check.ok || actions.saveTemplate.isPending}
        onClick={() =>
          actions.saveTemplate.mutate({ key: template.key, body, enabled })
        }
      >
        {actions.saveTemplate.isPending ? "Saving" : "Save template"}
      </Button>
    </section>
  );
}

export function TemplateEditor() {
  const query = useQuery(letterTemplatesQuery);
  return (
    <div className="space-y-4">
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <p className="font-medium">Placeholders you can use</p>
        <ul className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          {(Object.keys(LETTER_PLACEHOLDERS) as PlaceholderKey[]).map((k) => (
            <li key={k}>
              <code>{`{{${k}}}`}</code> {LETTER_PLACEHOLDERS[k].label}
              {(LETTER_PLACEHOLDERS[k] as PlaceholderInfo).salary
                ? " (needs salary access)"
                : ""}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          A letter is one page. Separate paragraphs with a blank line.
        </p>
      </div>
      <QueryState query={query} loadingMessage="Loading templates">
        {(rows) => (
          <div className="space-y-4">
            {rows.map((t) => (
              <TemplateForm key={`${t.key}-${t.updated_at}`} template={t} />
            ))}
          </div>
        )}
      </QueryState>
    </div>
  );
}
