/** Publishes firestore.rules to the Firebase project. Usage: npm run deploy-rules */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSecurityRules } from "firebase-admin/security-rules";
import { firebaseAdmin, loadEnv } from "./env.mjs";

loadEnv();
const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "firestore.rules"), "utf-8");
await getSecurityRules(firebaseAdmin()).releaseFirestoreRulesetFromSource(source);
console.log("Firestore rules published.");
