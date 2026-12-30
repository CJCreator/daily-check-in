/** Why the database refused a second request for a date. Before migration 0170 it allows one a day. */
export function duplicateRequestMessage(slot: string): string {
  const taken = "This day already has a request.";
  return slot === "full_day"
    ? taken
    : `${taken} If it is for the other half, ask your admin to apply update 0170.`;
}
