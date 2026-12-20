"use server";

/**
 * Admin-only CRM operations. Kept in a separate "use server" file (rather than
 * services/crm.ts) so that only this narrow surface goes through the Server
 * Action pipeline and touches the Firebase service account — everything else in
 * crm.ts runs directly against the public client-side SDK, matching the rest
 * of the app's services.
 */

import { createAdminClient, toPlain, ID, Query } from "@/lib/firebase/server";
import { DB_ID, COLLECTIONS } from "@/lib/firebase/collections";
import { normalizeBDPhone } from "@/utils";
import type { Client, ActionResult } from "@/types";

export async function createClient(
  data: Omit<Client, "$id" | "$createdAt" | "$updatedAt">
): Promise<ActionResult<Client>> {
  try {
    // This runs on the server with no user session, so every call here must go
    // through the admin client — the browser SDK would be treated as a guest
    // and rejected by the staff-only collection permissions.
    const { users, databases } = createAdminClient();
    const cleanEmail = data.email.trim().toLowerCase();

    // 1. Ensure the sign-in account exists (or create it) FIRST
    try {
      if (!(await users.findByEmail(cleanEmail))) {
        // No password: clients sign in with an emailed link.
        await users.create(cleanEmail, data.name);
        console.log("[CRM Server] Created auth user for:", cleanEmail);
      } else {
        console.log("[CRM Server] Auth user already exists for:", cleanEmail);
      }
    } catch (authErr: any) {
      console.error("[CRM Server] Auth creation failed:", authErr);
      return {
        success: false,
        error: `Auth Error: ${authErr.message || "Access Denied"}. Check the Firebase service account environment variables.`
      };
    }

    // 2. Create the client document
    const clientData = {
      ...data,
      email: cleanEmail,
    };
    const res = await databases.createDocument(DB_ID, COLLECTIONS.CLIENTS, ID.unique(), clientData);
    const clientId = res.$id;

    // 3. Create contact document as Primary Contact
    try {
      await databases.createDocument(DB_ID, COLLECTIONS.CONTACTS, ID.unique(), {
        client_id: clientId,
        first_name: data.name,
        last_name: "",
        email: cleanEmail,
        phone: data.phone || undefined,
        role: "Primary Contact",
        is_primary: true,
      });
      console.log("[CRM Server] Successfully created linked Contact record.");
    } catch (contactErr: any) {
      console.error("[CRM Server] Linked contact creation warning:", contactErr.message);
    }

    return { success: true, data: toPlain<Client>(res) };
  } catch (error: any) {
    console.error("[CRM] createClient error:", error);
    return { success: false, error: error.message || "Failed to create client" };
  }
}
