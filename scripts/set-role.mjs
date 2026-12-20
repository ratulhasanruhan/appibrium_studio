/**
 * Grants or clears a user's role labels (stored as the `labels` custom claim).
 *
 *   npm run set-role -- someone@example.com admin        # staff
 *   npm run set-role -- someone@example.com              # no labels → client
 *
 * The user must sign out and back in for the change to take effect.
 */
import { getAuth } from "firebase-admin/auth";
import { firebaseAdmin, loadEnv } from "./env.mjs";

loadEnv();
const [email, ...labels] = process.argv.slice(2);
if (!email) {
  console.error("Usage: npm run set-role -- <email> [label ...]");
  process.exit(1);
}
const auth = getAuth(firebaseAdmin());
const user = await auth.getUserByEmail(email.trim().toLowerCase());
await auth.setCustomUserClaims(user.uid, { ...(user.customClaims || {}), labels: labels.map((l) => l.toLowerCase()) });
console.log(`${user.email}: labels = [${labels.join(", ")}]`);
