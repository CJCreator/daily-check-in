import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Removes one anonymised person's kept tax proofs: the files, then their list. Returns why it
 * could not, leaving them listed, or null when done.
 */
export async function removeKeptProofs(
  db: SupabaseClient,
  employeeId: string,
  actorUserId: string,
): Promise<string | null> {
  const failed = (step: string, message: string) => {
    console.error(`[pii-retention] ${step} failed`, employeeId, message);
    return "Could not remove their tax proofs. They are still listed; try again.";
  };
  const { data, error } = await db.rpc("pii_proof_files_to_remove", {
    _employee_id: employeeId,
  });
  if (error) return failed("list proof files", error.message);
  const paths = ((data ?? []) as { storage_path: string }[]).map(
    (file) => file.storage_path,
  );
  if (paths.length > 0) {
    const { error: removeError } = await db.storage
      .from("employee-documents")
      .remove(paths);
    if (removeError) return failed("remove proof files", removeError.message);
  }
  const { error: clearError } = await db.rpc("pii_remove_kept_proofs", {
    _employee_id: employeeId,
    _actor: actorUserId,
  });
  return clearError ? failed("clear proof list", clearError.message) : null;
}
