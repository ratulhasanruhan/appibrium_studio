/**
 * Staff file uploads.
 *
 * The file is stored in Vercel Blob under the id the browser will use for its
 * metadata document, so a download or delete needs nothing but that id.
 */
import { NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { getCaller } from "@/lib/firebase/server";
import { BLOB_ACCESS, blobPath, isStaff } from "@/lib/blob";

export async function POST(request: Request) {
  try {
    if (!isStaff(await getCaller(request))) {
      return NextResponse.json({ success: false, error: "Not authorised." }, { status: 401 });
    }

    const form = await request.formData();
    const id = String(form.get("id") || "");
    const file = form.get("file");
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(id) || !(file instanceof File)) {
      return NextResponse.json({ success: false, error: "A file and id are required." }, { status: 400 });
    }

    await put(blobPath(id), file, {
      access: BLOB_ACCESS,
      addRandomSuffix: false,
      contentType: file.type || "application/octet-stream",
    });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[Files API] upload error:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to upload file." },
      { status: 500 }
    );
  }
}
