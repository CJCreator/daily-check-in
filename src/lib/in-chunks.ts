/**
 * An `.in()` filter goes into the request address, and the server refuses one that is too long.
 * These ask in groups. Rows come back group by group, in the order of `ids`.
 */
export const IN_CHUNK_SIZE = 200;

/** The first group that fails fails the whole read: no partial answer. */
export async function inChunks<Id, T, E>(
  ids: readonly Id[],
  run: (chunk: Id[]) => PromiseLike<{ data: T[] | null; error: E | null }>,
  size: number = IN_CHUNK_SIZE,
): Promise<{ data: T[] | null; error: E | null }> {
  const unique = [...new Set(ids)];
  const data: T[] = [];
  for (let i = 0; i < unique.length; i += size) {
    const result = await run(unique.slice(i, i + size));
    if (result.error) return { data: null, error: result.error };
    data.push(...(result.data ?? []));
  }
  return { data, error: null };
}

/** The same for a loader that throws on failure, such as a paged `fetchAll`. */
export async function collectInChunks<Id, T>(
  ids: readonly Id[],
  load: (chunk: Id[]) => Promise<readonly T[]>,
  size: number = IN_CHUNK_SIZE,
): Promise<T[]> {
  const { data } = await inChunks(
    ids,
    async (chunk) => ({ data: [...(await load(chunk))], error: null }),
    size,
  );
  return data ?? [];
}
