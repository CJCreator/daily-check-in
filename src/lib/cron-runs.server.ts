type RunRow = {
  job_name: string;
  status: "success" | "failure";
  items_processed: number;
  started_at: string;
  completed_at: string;
  error_message?: string;
};

type RunWriter = {
  from: (table: "cron_job_runs") => {
    insert: (row: RunRow) => PromiseLike<{ error: { message: string } | null }>;
  };
};

/**
 * Record a scheduled-job run in `cron_job_runs`. Supabase resolves failed inserts with an
 * `error` instead of throwing, so it is checked here — otherwise a rejected history write
 * goes unnoticed and the health page under-reports what is running. Never throws: a failed
 * history write must not turn a successful job into a failure.
 */
export async function recordCronRun(
  client: unknown,
  row: RunRow,
): Promise<boolean> {
  try {
    const { error } = await (client as RunWriter)
      .from("cron_job_runs")
      .insert(row);
    if (error) {
      console.error(
        `cron_job_runs insert failed for ${row.job_name}:`,
        error.message,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error(`cron_job_runs insert threw for ${row.job_name}:`, err);
    return false;
  }
}
