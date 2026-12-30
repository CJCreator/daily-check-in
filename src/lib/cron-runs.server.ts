type RunRow = {
  job_name: string;
  status: "running" | "success" | "failure";
  items_processed: number;
  started_at: string;
  completed_at?: string;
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

type RunPatcher = {
  from: (table: "cron_job_runs") => {
    update: (patch: Partial<RunRow>) => RunMatch;
  };
};

type RunMatch = {
  eq: (column: string, value: string) => RunMatch;
  select: (columns: "id") => PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>;
};

/** Written before the job runs, so one that dies half way leaves a "running" row behind. */
export async function startCronRun(
  client: unknown,
  jobName: string,
  startedAt: string,
): Promise<void> {
  await recordCronRun(client, {
    job_name: jobName,
    status: "running",
    items_processed: 0,
    started_at: startedAt,
  });
}

/** Closes the row startCronRun wrote, or writes the whole run if there is none. Never throws. */
export async function finishCronRun(
  client: unknown,
  row: RunRow,
): Promise<void> {
  try {
    const { data, error } = await (client as RunPatcher)
      .from("cron_job_runs")
      .update(row)
      .eq("job_name", row.job_name)
      .eq("started_at", row.started_at)
      .eq("status", "running")
      .select("id");
    if (!error && data?.length) return;
    if (error)
      console.error(
        `cron_job_runs update failed for ${row.job_name}:`,
        error.message,
      );
  } catch (err) {
    console.error(`cron_job_runs update threw for ${row.job_name}:`, err);
  }
  await recordCronRun(client, row);
}
