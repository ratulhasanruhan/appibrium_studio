import { account, databases, DB_ID, COLLECTIONS, ID, Query } from "@/lib/firebase/client";
import type { FileMetadata, ActionResult } from "@/types";

export async function getFilesMetadata(): Promise<FileMetadata[]> {
  try {
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.FILES_METADATA, [
      Query.orderDesc("$createdAt"),
      Query.limit(100),
    ]);
    return res.documents as unknown as FileMetadata[];
  } catch (error) {
    console.error("[Files] getFilesMetadata error:", error);
    return [];
  }
}

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function uploadFile(
  file: File,
  clientId?: string,
  projectId?: string
): Promise<ActionResult<FileMetadata>> {
  try {
    // Vercel rejects request bodies above 4.5 MB before they reach the route.
    if (file.size > MAX_UPLOAD_BYTES) throw new Error("Files must be 4 MB or smaller.");

    // 1. Upload to storage
    const fileId = ID.unique();
    const form = new FormData();
    form.append("id", fileId);
    form.append("file", file);
    const uploadRes = await fetch("/api/files", { method: "POST", headers: await bearer(), body: form });
    if (!uploadRes.ok) {
      const body = await uploadRes.json().catch(() => null);
      throw new Error(body?.error || "Failed to upload file.");
    }

    // 2. Insert metadata document
    const metadata: Record<string, any> = {
      name: file.name,
      mime_type: file.type,
      size_bytes: file.size,
      category: "document",
      version: 1,
      uploaded_by: "Admin",
    };

    if (clientId) metadata.client_id = clientId;
    if (projectId) metadata.project_id = projectId;

    const docRes = await databases.createDocument(DB_ID, COLLECTIONS.FILES_METADATA, fileId, metadata);
    return { success: true, data: docRes as unknown as FileMetadata };
  } catch (error: any) {
    console.error("[Files] uploadFile error:", error);
    return { success: false, error: error.message || "Failed to upload file." };
  }
}

export async function deleteFile(id: string): Promise<ActionResult<void>> {
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(id)}`, { method: "DELETE", headers: await bearer() });
    if (!res.ok) throw new Error("Failed to delete file.");
    await databases.deleteDocument(DB_ID, COLLECTIONS.FILES_METADATA, id);
    return { success: true };
  } catch (error: any) {
    console.error("[Files] deleteFile error:", error);
    return { success: false, error: error.message || "Failed to delete file." };
  }
}

/** Downloads go through our API, which needs the staff token a plain link cannot carry. */
export async function downloadFile(id: string, name: string): Promise<ActionResult<void>> {
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(id)}`, { headers: await bearer() });
    if (!res.ok) throw new Error("File not found.");
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    return { success: true };
  } catch (error: unknown) {
    console.error("[Files] downloadFile error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to download file." };
  }
}

async function bearer(): Promise<Record<string, string>> {
  const { jwt } = await account.createJWT();
  return { Authorization: `Bearer ${jwt}` };
}
