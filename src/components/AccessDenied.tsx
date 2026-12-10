import { Link } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";

interface AccessDeniedProps {
  title?: string;
  /** One line on why this person cannot open the page. */
  reason?: string;
  /** Where the button goes. Defaults to the home page. */
  homeTo?: string;
  homeLabel?: string;
  /** Next step shown under the reason. Pass an empty string to hide it. */
  hint?: string;
}

/** Plain panel for pages the signed-in person is not allowed to open. */
export function AccessDenied({
  title = "You don't have access to this page",
  reason = "Your role doesn't include this part of CheckInDaily.",
  homeTo = "/",
  homeLabel = "Go to home",
  hint = "Ask your HR admin if you think you should have access.",
}: AccessDeniedProps) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center"
    >
      <ShieldAlert
        className="size-8 text-muted-foreground"
        aria-hidden="true"
      />
      <h1 className="text-lg font-semibold text-foreground">{title}</h1>
      <p className="text-sm text-muted-foreground">{reason}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      <Link
        to={homeTo}
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        {homeLabel}
      </Link>
    </div>
  );
}

export default AccessDenied;
