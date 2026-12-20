import { NextResponse } from "next/server";
import { createAdminClient, getCaller, Query } from "@/lib/firebase/server";
import { DB_ID, COLLECTIONS } from "@/lib/firebase/collections";
import { ADMIN_ROLES } from "@/utils";

export async function POST(request: Request) {
  try {
    // This route deletes a client, their contacts and their login, using the
    // admin key. It shipped with no caller check at all, so anyone who knew or
    // guessed a client id could destroy the record from outside.
    const caller = await getCaller(request);
    const isStaff = caller?.labels.some((l) => ADMIN_ROLES.includes(l.toLowerCase()));
    if (!isStaff) {
      return NextResponse.json({ success: false, error: "Not authorised." }, { status: 401 });
    }

    const { id } = await request.json();

    if (!id) {
      return NextResponse.json({ success: false, error: "Client ID is required." }, { status: 400 });
    }

    const { databases, users } = createAdminClient();

    // 1. Fetch Client document to retrieve email
    const client = await databases.getDocument(DB_ID, COLLECTIONS.CLIENTS, id);
    const email = client.email;

    // 2. Find and delete the sign-in account by email
    if (email) {
      try {
        const authUser = await users.findByEmail(email);
        if (authUser) {
          await users.delete(authUser.$id);
          console.log(`[Delete Client API] Deleted auth user ${authUser.$id} for email ${email}`);
        }
      } catch (authErr: any) {
        console.error(`[Delete Client API] Auth user deletion error:`, authErr);
        return NextResponse.json({
          success: false,
          error: `Auth Deletion Error: ${authErr.message || "Access Denied"}. Check the Firebase service account environment variables.`
        }, { status: 500 });
      }
    }

    // 3. Delete linked Contacts
    try {
      const contactsList = await databases.listDocuments(DB_ID, COLLECTIONS.CONTACTS, [
        Query.equal("client_id", id)
      ]);
      await Promise.all(
        contactsList.documents.map((contact) =>
          databases.deleteDocument(DB_ID, COLLECTIONS.CONTACTS, contact.$id)
        )
      );
      console.log(`[Delete Client API] Deleted linked contacts for client ID ${id}`);
    } catch (contactErr: any) {
      console.error(`[Delete Client API] Linked contacts deletion warning:`, contactErr.message);
    }

    // 4. Delete Client document from DB
    await databases.deleteDocument(DB_ID, COLLECTIONS.CLIENTS, id);
    console.log(`[Delete Client API] Deleted database client record for ID ${id}`);

    return NextResponse.json({ success: true, message: "Client deleted successfully from Auth and Database." });
  } catch (error: any) {
    console.error("[Delete Client API] Error:", error);
    return NextResponse.json({ success: false, error: error.message || "An unexpected error occurred." }, { status: 500 });
  }
}
