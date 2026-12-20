import { NextResponse } from "next/server";
import { createAdminClient, Query } from "@/lib/firebase/server";
import { DB_ID, COLLECTIONS } from "@/lib/firebase/collections";
import { sendEmail } from "@/services/email";

/**
 * Emails a sign-in link.
 *
 * Firebase's own sender is capped at a handful of sign-in emails per day on
 * the free plan, so the link is generated here and sent through our mailer.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const url = String(body.url || "");
    if (!email || !url) {
      return NextResponse.json({ success: false, error: "Email and URL are required." }, { status: 400 });
    }

    // Links may only land back on this app.
    const allowed = [new URL(request.url).origin];
    if (process.env.NEXT_PUBLIC_APP_URL) allowed.push(new URL(process.env.NEXT_PUBLIC_APP_URL.trim()).origin);
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {}
    if (!allowed.includes(origin)) {
      return NextResponse.json({ success: false, error: "Invalid redirect URL." }, { status: 400 });
    }

    // Only known people get mail, so this cannot be used to email strangers.
    const { users, databases } = createAdminClient();
    let known = Boolean(await users.findByEmail(email));
    if (!known) {
      const clients = await databases.listDocuments(DB_ID, COLLECTIONS.CLIENTS, [Query.equal("email", email), Query.limit(1)]);
      known = clients.documents.length > 0;
    }
    // Same answer either way, so the response does not reveal who has an account.
    if (!known || !(await users.claimSignInLinkSlot(email))) return NextResponse.json({ success: true });

    const link = await users.signInLink(email, url);
    const sent = await sendEmail({
      to: email,
      subject: "Your Appibrium Studio sign-in link",
      html: `<p>Use the link below to sign in to Appibrium Studio:</p><p><a href="${link}">Sign in to Appibrium Studio</a></p><p>If you did not request this, you can ignore this email.</p>`,
    });
    if (!sent.success) throw new Error(sent.error || "Sign-in link email failed.");

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[Sign-in Link API] Error:", error);
    return NextResponse.json({ success: false, error: "Could not send the sign-in link." }, { status: 500 });
  }
}
