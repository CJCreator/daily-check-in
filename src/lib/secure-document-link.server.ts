/**
 * Secure Document Link: a one-time download link HR issues on request so a former
 * employee can retrieve their own records after the Alumni Vault window has closed.
 *
 * Security model
 * - The token is 32 random bytes (base64url, 43 characters). Only its SHA-256 hash is stored, so a
 *   leaked database row cannot be turned back into a working link.
 * - A link belongs to one employee and to an explicit list of documents chosen by HR. Each document
 *   is checked against that employee when the link is issued and again when it is used.
 * - It expires (7 days by default, 30 at most), can be revoked, and is single-use: the first
 *   successful download session consumes it with a conditional update, so two requests at the
 *   same moment cannot both win.
 * - Every refusal on the public side (bad format, unknown, expired, used, revoked, anonymised,
 *   database update not applied) returns the same text, so nobody can learn whether a link existed.
 * - The token travels in the URL fragment (`#...`), which browsers never send to the server, and is
 *   then POSTed. It never appears in server logs, audit rows or query strings. GET never consumes a
 *   link, so mail scanners that open links in advance cannot use it up.
 * - Files are handed over as short-lived signed URLs from private storage with generic file names.
 *   Form 16 has no stored file, so it is rendered on the spot and embedded in the page.
 *
 * Issue, revoke and list are HR-only (people.offboard, company-wide): server functions must call the
 * `...AsHr` entry points, which check the permission and take the actor from the session. Issue,
 * use and revoke each write a critical audit row and fail without one.
 *
 * Before migration 0131: issuing is refused with a plain message; using a link shows the generic
 * refusal.
 */

import { isArchivedStatus } from "@/lib/fnf";
import { defaultCriticalAudit } from "@/lib/offboarding.server";
import { dbError } from "@/lib/server-utils.server";
import type { UserClient } from "@/lib/authz.server";

type Db = any;

type PayslipLinkRow = {
  id: string;
  employee_id: string;
  pdf_url: string | null;
  period_start: string;
};

type LetterDocumentRef = {
  storage_path: string | null;
  employee_id: string | null;
};

type LetterLinkRow = {
  id: string;
  employee_id: string;
  letter_number: string | null;
  document: LetterDocumentRef | LetterDocumentRef[] | null;
};

type LetterLink = LetterLinkRow & { storage_path: string | null };

const LINK_TABLE = "secure_document_links";
export const DEFAULT_LINK_DAYS = 7;
const MAX_LINK_DAYS = 30;
const MAX_LINK_DOCUMENTS = 50;
const SIGNED_URL_SECONDS = 600;
const PUBLIC_LINK_PATH = "/api/public/document-link";

export const LINK_UNAVAILABLE = "This link has expired or was already used.";
export const LINK_NEEDS_MIGRATION =
  "Secure Document Links can't be issued until the database update for them (migration 0131) is applied. Ask your administrator to apply it.";
export const LINK_ANONYMISED =
  "This former employee's record has been anonymised, so no documents can be shared from it.";
export const LINK_NOT_FORMER =
  "Secure Document Links are only for former employees. A current employee can download their documents from their own account.";
const LINK_NO_DOCUMENTS = "Choose at least one document to share.";
const LINK_TOO_MANY_DOCUMENTS = `Choose at most ${MAX_LINK_DOCUMENTS} documents for one link.`;
export const LINK_BAD_EXPIRY = `A link can stay open for 1 to ${MAX_LINK_DAYS} days.`;
export const LINK_ALREADY_CLOSED =
  "This link was already used, revoked or has expired, so there is nothing to revoke.";

type LinkDocument =
  | { kind: "payslip"; id: string }
  | { kind: "letter"; id: string }
  | { kind: "form16"; financialYear: string };

export type CriticalAuditEntry = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
};
export type CriticalAuditFn = (
  db: Db,
  entry: CriticalAuditEntry,
) => Promise<void>;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const FY_RE = /^(\d{4})-(\d{2})$/;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** 32 random bytes from the platform's secure generator, as 43 base64url characters. */
export function generateLinkToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

/** Lower-case hex SHA-256 of the token. This, never the token, is what the database holds. */
export async function hashLinkToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isValidFinancialYear(value: string): boolean {
  const m = FY_RE.exec(value);
  if (!m) return false;
  return (Number(m[1]) + 1) % 100 === Number(m[2]);
}

/** Validates and de-duplicates the documents HR chose. Throws a plain-English message. */
export function normaliseLinkDocuments(input: unknown): LinkDocument[] {
  if (!Array.isArray(input) || input.length === 0)
    throw new Error(LINK_NO_DOCUMENTS);
  const seen = new Set<string>();
  const out: LinkDocument[] = [];
  for (const raw of input) {
    const fields: { kind?: unknown; id?: unknown; financialYear?: unknown } =
      typeof raw === "object" && raw !== null ? raw : {};
    const kind = fields.kind;
    let doc: LinkDocument;
    if (kind === "payslip" || kind === "letter") {
      const id = String(fields.id ?? "");
      if (!UUID_RE.test(id))
        throw new Error("One of the chosen documents is not valid.");
      doc = { kind, id: id.toLowerCase() };
    } else if (kind === "form16") {
      const fy = String(fields.financialYear ?? "").trim();
      if (!isValidFinancialYear(fy))
        throw new Error("Form 16 needs a financial year such as 2025-26.");
      doc = { kind, financialYear: fy };
    } else {
      throw new Error("Only payslips, Form 16 and letters can be shared.");
    }
    const key =
      doc.kind === "form16"
        ? `form16:${doc.financialYear}`
        : `${doc.kind}:${doc.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(doc);
  }
  if (out.length > MAX_LINK_DOCUMENTS) throw new Error(LINK_TOO_MANY_DOCUMENTS);
  return out;
}

export function normaliseLinkDays(input: unknown): number {
  if (input === undefined || input === null || input === "")
    return DEFAULT_LINK_DAYS;
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LINK_DAYS)
    throw new Error(LINK_BAD_EXPIRY);
  return n;
}

/** True when an error says the links table (migration 0131) does not exist yet. */
function isMissingLinkTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    message.includes(LINK_TABLE) &&
    /does not exist|could not find/i.test(message)
  );
}

const ANONYMISED_TABLE = "pii_anonymised_employees";

/**
 * Whether the person has been anonymised (migration 0137 records it in pii_anonymised_employees;
 * public.employees has no anonymised_at column). Before 0137 the table is missing, which simply
 * means nobody has been anonymised. Any other lookup failure is "unknown", and callers refuse.
 */
async function anonymisedState(
  db: Db,
  employeeId: string,
): Promise<"anonymised" | "not_anonymised" | "unknown"> {
  const { data, error } = await db
    .from(ANONYMISED_TABLE)
    .select("employee_id")
    .eq("employee_id", employeeId)
    .maybeSingle();
  if (error) {
    const e = error as { code?: unknown; message?: unknown };
    const message = typeof e.message === "string" ? e.message : "";
    const missing =
      e.code === "42P01" ||
      e.code === "PGRST205" ||
      (message.includes(ANONYMISED_TABLE) &&
        /does not exist|could not find/i.test(message));
    return missing ? "not_anonymised" : "unknown";
  }
  return data ? "anonymised" : "not_anonymised";
}

type Resolved =
  | {
      kind: "payslip";
      id: string;
      bucket: string;
      path: string;
      fileName: string;
      label: string;
    }
  | {
      kind: "letter";
      id: string;
      bucket: string;
      path: string;
      fileName: string;
      label: string;
    }
  | { kind: "form16"; financialYear: string; fileName: string; label: string };

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function monthLabel(isoDate: string): string {
  const [y, m] = String(isoDate ?? "").split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
}

/**
 * Looks up each chosen document and keeps only those that belong to `employeeId` and have a file.
 * Returns the ones it could resolve and the count it could not.
 */
async function resolveDocuments(
  db: Db,
  employeeId: string,
  documents: LinkDocument[],
): Promise<{ resolved: Resolved[]; missing: number }> {
  const payslipIds = documents.flatMap((d) =>
    d.kind === "payslip" ? [d.id] : [],
  );
  const letterIds = documents.flatMap((d) =>
    d.kind === "letter" ? [d.id] : [],
  );

  const payslips = new Map<string, PayslipLinkRow>();
  if (payslipIds.length > 0) {
    const { data, error } = await db
      .from("payslips")
      .select("id, employee_id, pdf_url, period_start")
      .in("id", payslipIds);
    if (error) throw dbError(error, "Could not load payslips.");
    for (const p of (data ?? []) as PayslipLinkRow[])
      if (p.employee_id === employeeId && p.pdf_url)
        payslips.set(String(p.id), p);
  }

  const letters = new Map<string, LetterLink>();
  if (letterIds.length > 0) {
    const { data, error } = await db
      .from("issued_letters")
      .select(
        "id, employee_id, letter_number, document:employee_documents(storage_path, employee_id)",
      )
      .in("id", letterIds);
    if (error) throw dbError(error, "Could not load letters.");
    for (const l of (data ?? []) as LetterLinkRow[]) {
      const doc = Array.isArray(l.document) ? l.document[0] : l.document;
      if (
        l.employee_id === employeeId &&
        doc?.storage_path &&
        (!doc.employee_id || doc.employee_id === employeeId)
      )
        letters.set(String(l.id), { ...l, storage_path: doc.storage_path });
    }
  }

  const resolved: Resolved[] = [];
  let missing = 0;
  for (const d of documents) {
    if (d.kind === "payslip") {
      const p = payslips.get(d.id);
      if (!p) {
        missing += 1;
        continue;
      }
      const ym = String(p.period_start ?? "").slice(0, 7);
      resolved.push({
        kind: "payslip",
        id: d.id,
        bucket: "payslips",
        path: String(p.pdf_url),
        fileName: `payslip-${ym || "period"}.pdf`,
        label: `Payslip for ${monthLabel(p.period_start)}`,
      });
    } else if (d.kind === "letter") {
      const l = letters.get(d.id);
      if (!l) {
        missing += 1;
        continue;
      }
      const safeNumber = String(l.letter_number ?? "").replace(
        /[^A-Za-z0-9_-]+/g,
        "-",
      );
      const ext =
        /\.[A-Za-z0-9]{2,5}$/.exec(String(l.storage_path))?.[0] ?? ".pdf";
      resolved.push({
        kind: "letter",
        id: d.id,
        bucket: "employee-documents",
        path: String(l.storage_path),
        fileName: `letter-${safeNumber || "document"}${ext}`,
        label: `Letter ${l.letter_number ?? ""}`.trim(),
      });
    } else {
      resolved.push({
        kind: "form16",
        financialYear: d.financialYear,
        fileName: `Form16-${d.financialYear}.pdf`,
        label: `Form 16 for ${d.financialYear}`,
      });
    }
  }
  return { resolved, missing };
}

export type ShareableDocument = LinkDocument & { label: string };

/** The person's own documents HR can put on a link: payslips with a file, letters and Form 16. */
export async function listShareableDocuments(
  db: Db,
  employeeId: string,
): Promise<ShareableDocument[]> {
  const { data: slips, error: slipErr } = await db
    .from("payslips")
    .select("id, pdf_url, period_start")
    .eq("employee_id", employeeId)
    .order("period_start", { ascending: false });
  if (slipErr) throw dbError(slipErr, "Could not load payslips.");
  const { data: letters, error: letterErr } = await db
    .from("issued_letters")
    .select("id, letter_number, document_id")
    .eq("employee_id", employeeId)
    .order("issued_at", { ascending: false });
  if (letterErr) throw dbError(letterErr, "Could not load letters.");

  const paid = ((slips ?? []) as PayslipLinkRow[]).filter((p) => p.pdf_url);
  const years = new Set(
    paid.map((p) => {
      const [y, m] = p.period_start.split("-").map(Number) as [number, number];
      const start = m >= 4 ? y : y - 1;
      return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
    }),
  );
  return [
    ...paid.map((p) => ({
      kind: "payslip" as const,
      id: p.id,
      label: `Payslip for ${monthLabel(p.period_start)}`,
    })),
    ...[...years].map((financialYear) => ({
      kind: "form16" as const,
      financialYear,
      label: `Form 16 for ${financialYear}`,
    })),
    ...(
      (letters ?? []) as {
        id: string;
        letter_number: string | null;
        document_id: string | null;
      }[]
    )
      .filter((l) => l.document_id)
      .map((l) => ({
        kind: "letter" as const,
        id: l.id,
        label: `Letter ${l.letter_number ?? ""}`.trim(),
      })),
  ];
}

type IssueLinkInput = {
  employeeId: string;
  documents: unknown;
  expiresInDays?: unknown;
  actorUserId: string;
};

type IssueLinkResult = {
  ok: true;
  linkId: string;
  /** Shown to HR once. It is not stored anywhere and cannot be shown again. */
  token: string;
  /** Path plus fragment, e.g. /api/public/document-link#<token>. Prefix the site address. */
  linkPath: string;
  expiresAt: string;
  documentCount: number;
};

export async function issueSecureDocumentLink(
  db: Db,
  input: IssueLinkInput,
  deps: {
    audit?: CriticalAuditFn;
    now?: () => Date;
    newToken?: () => string;
  } = {},
): Promise<IssueLinkResult> {
  const audit = deps.audit ?? defaultCriticalAudit;
  const now = (deps.now ?? (() => new Date()))();
  if (!input.actorUserId) throw new Error("Sign in to issue a document link.");
  if (!UUID_RE.test(String(input.employeeId ?? "")))
    throw new Error("Employee not found.");
  const documents = normaliseLinkDocuments(input.documents);
  const days = normaliseLinkDays(input.expiresInDays);

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", input.employeeId)
    .maybeSingle();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  if (!employee) throw new Error("Employee not found.");
  const anonymised = await anonymisedState(db, input.employeeId);
  if (anonymised === "anonymised") throw new Error(LINK_ANONYMISED);
  if (anonymised === "unknown")
    throw new Error("Could not check this employee's record. Try again.");
  if (employee.deleted_at)
    throw new Error("This employee record has been deleted.");
  if (!isArchivedStatus(employee.offboarding_status))
    throw new Error(LINK_NOT_FORMER);

  const { resolved, missing } = await resolveDocuments(
    db,
    employee.id,
    documents,
  );
  if (missing > 0)
    throw new Error(
      missing === 1
        ? "One of the chosen documents does not belong to this person or has no file."
        : `${missing} of the chosen documents do not belong to this person or have no file.`,
    );

  const token = (deps.newToken ?? generateLinkToken)();
  if (!isWellFormedToken(token)) throw new Error("Could not create a link.");
  const tokenHash = await hashLinkToken(token);
  const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();

  const { data: row, error: insErr } = await db
    .from(LINK_TABLE)
    .insert({
      employee_id: employee.id,
      token_hash: tokenHash,
      documents,
      issued_by: input.actorUserId,
      issued_at: now.toISOString(),
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  if (insErr) {
    if (isMissingLinkTable(insErr)) throw new Error(LINK_NEEDS_MIGRATION);
    throw dbError(insErr, "Could not create the document link.");
  }
  const linkId = String(row.id);

  try {
    await audit(db, {
      actorUserId: input.actorUserId,
      action: "secure_document_link_issued",
      entityType: LINK_TABLE,
      entityId: linkId,
      metadata: {
        linkId,
        employeeId: employee.id,
        expiresAt,
        days,
        documents: resolved.map((d) =>
          d.kind === "form16"
            ? { kind: d.kind, financialYear: d.financialYear }
            : { kind: d.kind, id: d.id },
        ),
      },
    });
  } catch (err) {
    // No audit row, no link: remove it so an unaudited link can never be used.
    await db.from(LINK_TABLE).delete().eq("id", linkId);
    throw err;
  }

  return {
    ok: true,
    linkId,
    token,
    linkPath: `${PUBLIC_LINK_PATH}#${token}`,
    expiresAt,
    documentCount: resolved.length,
  };
}

export async function revokeSecureDocumentLink(
  db: Db,
  input: { linkId: string; actorUserId: string; reason?: string | null },
  deps: { audit?: CriticalAuditFn; now?: () => Date } = {},
): Promise<{ ok: true }> {
  const audit = deps.audit ?? defaultCriticalAudit;
  const nowIso = (deps.now ?? (() => new Date()))().toISOString();
  if (!input.actorUserId) throw new Error("Sign in to revoke a document link.");
  if (!UUID_RE.test(String(input.linkId ?? "")))
    throw new Error("Document link not found.");
  const reason = input.reason
    ? String(input.reason).trim().slice(0, 500) || null
    : null;

  const { data: link, error: getErr } = await db
    .from(LINK_TABLE)
    .select("id, employee_id, consumed_at, revoked_at, expires_at")
    .eq("id", input.linkId)
    .maybeSingle();
  if (getErr) {
    if (isMissingLinkTable(getErr)) throw new Error(LINK_NEEDS_MIGRATION);
    throw dbError(getErr, "Could not load the document link.");
  }
  if (!link) throw new Error("Document link not found.");

  const { data: rows, error: updErr } = await db
    .from(LINK_TABLE)
    .update({
      revoked_at: nowIso,
      revoked_by: input.actorUserId,
      revoke_reason: reason,
    })
    .eq("id", input.linkId)
    .is("revoked_at", null)
    .is("consumed_at", null)
    .gt("expires_at", nowIso)
    .select("id");
  if (updErr) throw dbError(updErr, "Could not revoke the document link.");
  if (!rows || rows.length === 0) throw new Error(LINK_ALREADY_CLOSED);

  try {
    await audit(db, {
      actorUserId: input.actorUserId,
      action: "secure_document_link_revoked",
      entityType: LINK_TABLE,
      entityId: String(link.id),
      metadata: { linkId: link.id, employeeId: link.employee_id, reason },
    });
  } catch (err) {
    await db
      .from(LINK_TABLE)
      .update({ revoked_at: null, revoked_by: null, revoke_reason: null })
      .eq("id", input.linkId)
      .eq("revoked_at", nowIso);
    throw err;
  }
  return { ok: true };
}

type LinkSummary = {
  id: string;
  issuedAt: string;
  issuedBy: string;
  expiresAt: string;
  documentCount: number;
  state: "open" | "used" | "revoked" | "expired";
  usedAt: string | null;
  revokedAt: string | null;
};

type LinkRow = {
  id: string;
  issued_at: string;
  issued_by: string;
  expires_at: string;
  documents: unknown[] | null;
  revoked_at: string | null;
  consumed_at: string | null;
};

/** Links issued for one employee, newest first, for HR. Never returns the hash. */
export async function listSecureDocumentLinks(
  db: Db,
  employeeId: string,
  now: Date = new Date(),
): Promise<{ available: boolean; links: LinkSummary[] }> {
  const { data, error } = await db
    .from(LINK_TABLE)
    .select(
      "id, issued_at, issued_by, expires_at, documents, consumed_at, revoked_at",
    )
    .eq("employee_id", employeeId)
    .order("issued_at", { ascending: false });
  if (error) {
    if (isMissingLinkTable(error)) return { available: false, links: [] };
    throw dbError(error, "Could not load document links.");
  }
  const nowIso = now.toISOString();
  return {
    available: true,
    links: ((data ?? []) as LinkRow[]).map((r) => ({
      id: String(r.id),
      issuedAt: r.issued_at,
      issuedBy: r.issued_by,
      expiresAt: r.expires_at,
      documentCount: Array.isArray(r.documents) ? r.documents.length : 0,
      state: r.revoked_at
        ? "revoked"
        : r.consumed_at
          ? "used"
          : String(r.expires_at) <= nowIso
            ? "expired"
            : "open",
      usedAt: r.consumed_at ?? null,
      revokedAt: r.revoked_at ?? null,
    })),
  };
}

type RedeemedFile =
  | { label: string; fileName: string; url: string }
  | { label: string; fileName: string; base64: string; contentType: string };

type RedeemResult =
  | {
      ok: true;
      files: RedeemedFile[];
      unavailable: number;
      expiresInMinutes: number;
    }
  | { ok: false; message: string };

const REFUSED: RedeemResult = { ok: false, message: LINK_UNAVAILABLE };

type RedeemDeps = {
  audit?: CriticalAuditFn;
  now?: () => Date;
  renderForm16?: (
    db: Db,
    employeeId: string,
    financialYear: string,
  ) => Promise<{ bytes: Uint8Array }>;
};

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Uses a link: checks it, prepares every file, then consumes the link. Only the request whose
 * conditional update wins gets the files. Any failure before that leaves the link unused, so the
 * person can try again. Every refusal is the same generic message.
 */
export async function redeemSecureDocumentLink(
  db: Db,
  token: unknown,
  deps: RedeemDeps = {},
): Promise<RedeemResult> {
  if (!isWellFormedToken(token)) return REFUSED;
  const audit = deps.audit ?? defaultCriticalAudit;
  const nowIso = (deps.now ?? (() => new Date()))().toISOString();
  const tokenHash = await hashLinkToken(token);

  const { data: link, error } = await db
    .from(LINK_TABLE)
    .select(
      "id, employee_id, documents, issued_by, expires_at, consumed_at, revoked_at",
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error || !link) return REFUSED;
  if (link.consumed_at || link.revoked_at) return REFUSED;
  if (!link.expires_at || String(link.expires_at) <= nowIso) return REFUSED;

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", link.employee_id)
    .maybeSingle();
  if (empErr || !employee || employee.deleted_at) return REFUSED;
  if ((await anonymisedState(db, link.employee_id)) !== "not_anonymised")
    return REFUSED;

  let documents: LinkDocument[];
  try {
    documents = normaliseLinkDocuments(link.documents);
  } catch {
    return REFUSED;
  }

  let files: RedeemedFile[] = [];
  let unavailable = 0;
  try {
    const { resolved, missing } = await resolveDocuments(
      db,
      employee.id,
      documents,
    );
    unavailable = missing;
    for (const d of resolved) {
      if (d.kind === "form16") {
        try {
          const render =
            deps.renderForm16 ??
            (await import("@/lib/form16.server")).renderForm16;
          const { bytes } = await render(db, employee.id, d.financialYear);
          files.push({
            label: d.label,
            fileName: d.fileName,
            base64: toBase64(bytes),
            contentType: "application/pdf",
          });
        } catch {
          unavailable += 1;
        }
        continue;
      }
      const { data: signed, error: signErr } = await db.storage
        .from(d.bucket)
        .createSignedUrl(d.path, SIGNED_URL_SECONDS, { download: d.fileName });
      if (signErr || !signed?.signedUrl) {
        unavailable += 1;
        continue;
      }
      files.push({
        label: d.label,
        fileName: d.fileName,
        url: signed.signedUrl,
      });
    }
  } catch {
    return REFUSED;
  }
  // Nothing to hand over: keep the link unused so HR can look into it.
  if (files.length === 0) return REFUSED;

  const { data: won, error: useErr } = await db
    .from(LINK_TABLE)
    .update({ consumed_at: nowIso })
    .eq("id", link.id)
    .is("consumed_at", null)
    .is("revoked_at", null)
    .gt("expires_at", nowIso)
    .select("id");
  if (useErr || !won || won.length === 0) return REFUSED;

  try {
    await audit(db, {
      // There is no signed-in user. The former employee's own login id is recorded when there is
      // one, otherwise the HR user who issued the link (metadata says which).
      actorUserId: String(employee.user_id ?? link.issued_by),
      action: "secure_document_link_used",
      entityType: LINK_TABLE,
      entityId: String(link.id),
      metadata: {
        linkId: link.id,
        employeeId: employee.id,
        actor: employee.user_id ? "former_employee" : "issuer_on_behalf",
        filesHandedOver: files.length,
        unavailable,
      },
    });
  } catch {
    // No audit row, no files: put the link back so it can be used once the audit works again.
    await db
      .from(LINK_TABLE)
      .update({ consumed_at: null })
      .eq("id", link.id)
      .eq("consumed_at", nowIso);
    files = [];
    return REFUSED;
  }

  return {
    ok: true,
    files,
    unavailable,
    expiresInMinutes: Math.floor(SIGNED_URL_SECONDS / 60),
  };
}

/** The signed-in caller, as a server function sees it: their own client and their user id. */
type HrSession = { supabase: unknown; userId: string };

export const LINK_HR_ONLY = "Only HR can manage Secure Document Links.";

type SessionDeps = {
  /** Service-role client. Defaults to admin(); tests pass a fake. */
  db?: Db;
  audit?: CriticalAuditFn;
  now?: () => Date;
};

/**
 * HR-only gate: people.offboard held company-wide (a manager's team-scoped grant never passes).
 * Runs before the service-role client is even loaded.
 */
async function hrDb(session: HrSession, deps: SessionDeps): Promise<Db> {
  if (!session?.userId) throw new Error("Sign in to manage document links.");
  const { requireOrgPermission } = await import("@/lib/authz.server");
  await requireOrgPermission(
    session.supabase as UserClient,
    "people.offboard",
    LINK_HR_ONLY,
  );
  if (deps.db) return deps.db;
  const { admin } = await import("@/lib/server-utils.server");
  return admin();
}

/** Server functions call this. The actor always comes from the session, never from the request. */
export async function issueSecureDocumentLinkAsHr(
  session: HrSession,
  input: Omit<IssueLinkInput, "actorUserId">,
  deps: SessionDeps = {},
): Promise<IssueLinkResult> {
  const db = await hrDb(session, deps);
  return issueSecureDocumentLink(
    db,
    { ...input, actorUserId: session.userId },
    deps,
  );
}

export async function revokeSecureDocumentLinkAsHr(
  session: HrSession,
  input: { linkId: string; reason?: string | null },
  deps: SessionDeps = {},
): Promise<{ ok: true }> {
  const db = await hrDb(session, deps);
  return revokeSecureDocumentLink(
    db,
    { ...input, actorUserId: session.userId },
    deps,
  );
}

export async function listSecureDocumentLinksAsHr(
  session: HrSession,
  employeeId: string,
  deps: SessionDeps = {},
): Promise<{ available: boolean; links: LinkSummary[] }> {
  const db = await hrDb(session, deps);
  return listSecureDocumentLinks(
    db,
    employeeId,
    (deps.now ?? (() => new Date()))(),
  );
}

export async function listShareableDocumentsAsHr(
  session: HrSession,
  employeeId: string,
  deps: SessionDeps = {},
): Promise<ShareableDocument[]> {
  const db = await hrDb(session, deps);
  return listShareableDocuments(db, employeeId);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function page(body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>Your documents</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;color:#111;line-height:1.5}
h1{font-size:1.4rem}button{font-size:1rem;padding:.6rem 1.2rem;border-radius:.4rem;border:0;background:#111;color:#fff;cursor:pointer}
ul{padding-left:1.2rem}li{margin:.4rem 0}a{color:#0b57d0}.note{color:#555;font-size:.9rem}
</style>
</head>
<body>
${body}
</body>
</html>`;
}

/** GET: a confirm page. It reads the token from the fragment and posts it; it never uses the link. */
export function renderConfirmPage(): string {
  return page(`<h1>Download your documents</h1>
<p>Your HR team sent you a one-time link to download your documents. It works once.</p>
<form method="post" action="${PUBLIC_LINK_PATH}" id="f">
<input type="hidden" name="token" id="t" value="">
<button type="submit">Show my documents</button>
</form>
<p class="note">Keep this page open until every file has downloaded. The download links stop working after ${Math.floor(SIGNED_URL_SECONDS / 60)} minutes.</p>
<script>
(function(){var h=location.hash.replace(/^#/,"");document.getElementById("t").value=h;
if(history.replaceState){history.replaceState(null,"",location.pathname);}})();
</script>`);
}

export function renderRefusedPage(message: string = LINK_UNAVAILABLE): string {
  return page(`<h1>Link not available</h1>
<p>${escapeHtml(message)}</p>
<p class="note">Ask your former employer's HR team for a new link if you still need your documents.</p>`);
}

export function renderFilesPage(
  result: Extract<RedeemResult, { ok: true }>,
): string {
  const items = result.files
    .map((f) =>
      "url" in f
        ? `<li><a href="${escapeHtml(f.url)}" download="${escapeHtml(f.fileName)}" rel="noreferrer noopener">${escapeHtml(f.label)}</a></li>`
        : `<li><a href="data:${escapeHtml(f.contentType)};base64,${f.base64}" download="${escapeHtml(f.fileName)}">${escapeHtml(f.label)}</a></li>`,
    )
    .join("\n");
  const missing =
    result.unavailable > 0
      ? `<p class="note">${result.unavailable === 1 ? "One document is" : `${result.unavailable} documents are`} not available right now. Ask HR to send it again.</p>`
      : "";
  return page(`<h1>Your documents</h1>
<p>This link has now been used and will not open again. Download each file below within ${result.expiresInMinutes} minutes.</p>
<ul>
${items}
</ul>
${missing}`);
}
