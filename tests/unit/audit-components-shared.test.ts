import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Button, buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { LoadingState } from "@/components/ui/loading-state";

const src = (p: string) =>
  readFileSync(path.resolve(process.cwd(), "src", p), "utf8");

describe("shared building blocks", () => {
  it("Button loading disables, sets aria-busy and shows a spinner", () => {
    const html = renderToStaticMarkup(
      React.createElement(Button, { loading: true }, "Save"),
    );
    expect(html).toContain("disabled");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("animate-spin");
  });

  it("Button not loading has no aria-busy", () => {
    const html = renderToStaticMarkup(React.createElement(Button, {}, "Save"));
    expect(html).not.toContain("aria-busy");
  });

  it("icon sizes keep 44px targets on phones", () => {
    expect(buttonVariants({ size: "icon" })).toContain("min-h-[44px]");
    expect(buttonVariants({ size: "icon-sm" })).toContain("max-md:h-11");
  });

  it("FieldError renders an alert with an id and nothing when empty", () => {
    const html = renderToStaticMarkup(
      React.createElement(FieldError, { id: "e1" }, "Required"),
    );
    expect(html).toContain('id="e1"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("text-destructive-text");
    expect(
      renderToStaticMarkup(React.createElement(FieldError, { id: "e" })),
    ).toBe("");
  });

  it("ToggleGroup uses radio semantics with a roving tab stop", () => {
    const html = renderToStaticMarkup(
      React.createElement(ToggleGroup<"a" | "b">, {
        label: "Period",
        value: "b",
        onValueChange: () => {},
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ],
      }),
    );
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="Period"');
    expect(html.match(/role="radio"/g)?.length).toBe(2);
    expect(html.match(/tabindex="0"/g)?.length).toBe(1);
    expect(html).toContain('aria-checked="true"');
  });

  it("loading indicators announce as status", () => {
    expect(renderToStaticMarkup(React.createElement(LoadingState))).toContain(
      'role="status"',
    );
    expect(src("components/QueryState.tsx")).toContain('role="status"');
  });

  it("ConfirmDialog supports irreversible text, typed word and safe focus", () => {
    const s = src("components/ConfirmDialog.tsx");
    expect(s).toContain("This can't be undone.");
    expect(s).toContain("typedWord");
    expect(s).toContain("cancelRef.current?.focus()");
    expect(s).toContain("toUserMessage");
  });

  it("AccessDenied offers a way back", () => {
    const s = src("components/AccessDenied.tsx");
    expect(s).toContain("Ask your HR admin");
    expect(s).toContain("Link");
  });
});
