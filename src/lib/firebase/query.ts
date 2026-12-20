/**
 * Query descriptors shared by the browser and server data layers.
 *
 * Documents keep the shape the app was written against: `$id`, `$createdAt`
 * and `$updatedAt` alongside the stored fields. In Firestore the two
 * timestamps live in `createdAt` / `updatedAt` (ISO strings).
 */
export type QueryDescriptor =
  | { op: "equal"; field: string; value: unknown }
  | { op: "startsWith"; field: string; value: string }
  | { op: "order"; field: string; dir: "asc" | "desc" }
  | { op: "limit"; value: number };

export const Query = {
  equal: (field: string, value: unknown): QueryDescriptor => ({ op: "equal", field, value }),
  startsWith: (field: string, value: string): QueryDescriptor => ({ op: "startsWith", field, value }),
  orderAsc: (field: string): QueryDescriptor => ({ op: "order", field, dir: "asc" }),
  orderDesc: (field: string): QueryDescriptor => ({ op: "order", field, dir: "desc" }),
  limit: (value: number): QueryDescriptor => ({ op: "limit", value }),
};

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export const ID = {
  unique(): string {
    const bytes = new Uint8Array(20);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  },
};

export function storedField(field: string): string {
  if (field === "$createdAt") return "createdAt";
  if (field === "$updatedAt") return "updatedAt";
  return field;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Doc = Record<string, any> & { $id: string; $createdAt: string; $updatedAt: string };

export function toDoc(id: string, data: Record<string, any> | undefined): Doc {
  const { createdAt = "", updatedAt = "", ...rest } = data || {};
  return { ...rest, $id: id, $createdAt: createdAt, $updatedAt: updatedAt || createdAt };
}

/** Strips `$`-prefixed metadata and undefined values before writing. */
export function toStored(data: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith("$") || v === undefined) continue;
    out[k] = v;
  }
  return out;
}

export interface PlannedQuery {
  filters: Extract<QueryDescriptor, { op: "equal" | "startsWith" }>[];
  order?: Extract<QueryDescriptor, { op: "order" }>;
  limit?: number;
}

export function plan(queries: QueryDescriptor[] = []): PlannedQuery {
  const p: PlannedQuery = { filters: [] };
  for (const q of queries) {
    if (q.op === "equal" || q.op === "startsWith") p.filters.push(q);
    else if (q.op === "order") p.order = q;
    else p.limit = q.value;
  }
  return p;
}

/**
 * Filtered queries are sorted and trimmed here rather than in Firestore, which
 * would need a composite index for every filter + sort pairing the app uses.
 */
export function finish(docs: Doc[], p: PlannedQuery, sortInMemory: boolean): { documents: Doc[]; total: number } {
  let out = docs;
  const prefix = p.filters.filter((f) => f.op === "startsWith");
  for (const f of prefix) {
    out = out.filter((d) => typeof d[f.field] === "string" && d[f.field].startsWith(f.value));
  }
  if (sortInMemory) {
    const field = p.order?.field ?? "$createdAt";
    const sign = p.order?.dir === "desc" ? -1 : 1;
    out = [...out].sort((a, b) => (a[field] < b[field] ? -sign : a[field] > b[field] ? sign : 0));
  }
  const total = out.length;
  if (p.limit !== undefined) out = out.slice(0, p.limit);
  return { documents: out, total };
}
