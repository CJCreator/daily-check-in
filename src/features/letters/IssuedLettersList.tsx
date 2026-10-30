import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { formatLetterDate, LETTER_TYPE_INFO } from "@/lib/letters";

import { issuedLettersQuery, useOpenLetter } from "./useLetters";

export function IssuedLettersList() {
  const query = useQuery(issuedLettersQuery);
  const open = useOpenLetter();
  return (
    <QueryState
      query={query}
      empty={{
        icon: FileText,
        heading: "No letters issued yet",
        subtext: "Letters you issue appear here with their numbers.",
      }}
      loadingMessage="Loading issued letters"
    >
      {(rows) => (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Number</th>
                <th className="px-3 py-2">Employee</th>
                <th className="px-3 py-2">Letter</th>
                <th className="px-3 py-2">Issued</th>
                <th className="px-3 py-2 text-right">Download</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-2 font-medium">{r.letter_number}</td>
                  <td className="px-3 py-2">{r.employee_name}</td>
                  <td className="px-3 py-2">
                    {LETTER_TYPE_INFO[r.template_key].label}
                  </td>
                  <td className="px-3 py-2">{formatLetterDate(r.issued_at)}</td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!r.document_id}
                      onClick={() => void open(r.id)}
                      aria-label={`Download ${r.letter_number}`}
                    >
                      Download
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </QueryState>
  );
}
