import { useQuery } from "@tanstack/react-query";

import { Empty, Panel } from "@/components/home/HomeBits";
import { validateChain } from "@/lib/approval";
import { chainsQuery, codesQuery, rolesQuery } from "@/lib/data";
import { ROLE_LABEL } from "@/lib/roles";

/** Read-only warnings about approval routes — editing stays with HR / Admin. */
export function ChainIssues() {
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);

  const codeById = new Map(codes.map((c) => [c.id, c]));
  const rolesInUse = new Set(roleRows.map((r) => r.role));

  const issues: { code: string; message: string }[] = [];
  for (const chain of chains) {
    const label = codeById.get(chain.code_id)?.short_code ?? "Code";
    const check = validateChain(chain.stages);
    if (!check.ok) {
      issues.push({ code: label, message: check.message ?? "This route is invalid." });
      continue;
    }
    for (const stage of chain.stages) {
      if (!rolesInUse.has(stage.approver_role)) {
        issues.push({
          code: label,
          message: `Stage ${stage.stage_order} waits on a ${ROLE_LABEL[stage.approver_role]} — nobody holds that role.`,
        });
      }
    }
  }

  return (
    <Panel title="Approval route warnings">
      <ul className="space-y-1.5 text-sm">
        {issues.map((issue, i) => (
          <li key={i} className="flex gap-2">
            <span className="rounded border px-1.5 text-[11px] font-semibold leading-5">{issue.code}</span>
            <span className="text-muted-foreground">{issue.message}</span>
          </li>
        ))}
      </ul>
      {issues.length === 0 && <Empty>Every approval route looks healthy.</Empty>}
    </Panel>
  );
}
