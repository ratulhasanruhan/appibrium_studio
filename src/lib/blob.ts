import type { CallerIdentity } from "@/lib/firebase/server";
import { ADMIN_ROLES } from "@/utils";

/** Blob stores are created as either private or public; ours is private. */
export const BLOB_ACCESS = (process.env.BLOB_ACCESS === "public" ? "public" : "private") as "public" | "private";

/** Files live at a path derived from their metadata document id. */
export function blobPath(id: string): string {
  return `studio_files/${id}`;
}

export function isStaff(caller: CallerIdentity | null): boolean {
  return Boolean(caller?.labels.some((l) => ADMIN_ROLES.includes(l.toLowerCase())));
}
