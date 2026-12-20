import { NextResponse } from "next/server";
import { del, get } from "@vercel/blob";
import { getCaller } from "@/lib/firebase/server";
import { BLOB_ACCESS, blobPath, isStaff } from "@/lib/blob";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  if (!isStaff(await getCaller(request))) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }
  const { id } = await params;
  try {
    const result = await get(blobPath(id), { access: BLOB_ACCESS });
    if (!result || result.statusCode !== 200) {
      return NextResponse.json({ error: "File not found." }, { status: 404 });
    }
    return new Response(result.stream, {
      headers: {
        "Content-Type": result.blob.contentType,
        "Content-Length": String(result.blob.size),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: unknown) {
    console.error("[Files API] download error:", error);
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!isStaff(await getCaller(request))) {
    return NextResponse.json({ success: false, error: "Not authorised." }, { status: 401 });
  }
  const { id } = await params;
  try {
    await del(blobPath(id));
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[Files API] delete error:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to delete file." },
      { status: 500 }
    );
  }
}
