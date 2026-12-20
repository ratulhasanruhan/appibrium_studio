/**
 * One-off migration: Appwrite → Firebase (Firestore + Auth) and Vercel Blob.
 *
 * Appwrite is only ever read. Every step is idempotent — document ids, user
 * ids and file ids are preserved, so re-running overwrites the same records.
 *
 *   node scripts/migrate-appwrite-to-firebase.mjs            # export, import, verify
 *   node scripts/migrate-appwrite-to-firebase.mjs --export   # export to migration-backup/ only
 *   node scripts/migrate-appwrite-to-firebase.mjs --verify   # compare only, write nothing
 *
 * Needs APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY (read scopes),
 * the FIREBASE_* service account variables, and BLOB_READ_WRITE_TOKEN for files.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { firebaseAdmin, loadEnv, requireEnv } from "./env.mjs";

loadEnv();
const env = (...names) => names.map((n) => process.env[n]).find(Boolean);

const ENDPOINT = (env("APPWRITE_ENDPOINT", "NEXT_PUBLIC_APPWRITE_ENDPOINT") || "https://cloud.appwrite.io/v1").replace(/\/$/, "");
const PROJECT = env("APPWRITE_PROJECT_ID", "NEXT_PUBLIC_APPWRITE_PROJECT_ID");
const DB = env("APPWRITE_DATABASE_ID", "NEXT_PUBLIC_APPWRITE_DATABASE_ID") || "appibrium_studio";
const BUCKET = env("APPWRITE_BUCKET_ID", "NEXT_PUBLIC_APPWRITE_BUCKET_ID") || "studio_files";
const BLOB_ACCESS = process.env.BLOB_ACCESS === "public" ? "public" : "private";

const mode = process.argv.includes("--export") ? "export" : process.argv.includes("--verify") ? "verify" : "all";
const BACKUP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migration-backup");

if (!PROJECT || !process.env.APPWRITE_API_KEY) requireEnv("APPWRITE_PROJECT_ID", "APPWRITE_API_KEY");

// ─── Appwrite (read only) ──────────────────────────────────────────────── //
async function appwrite(pathname, queries = [], raw = false) {
  const url = new URL(ENDPOINT + pathname);
  for (const q of queries) url.searchParams.append("queries[]", JSON.stringify(q));
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: { "X-Appwrite-Project": PROJECT, "X-Appwrite-Key": process.env.APPWRITE_API_KEY },
    });
    if (res.ok) return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      await new Promise((r) => setTimeout(r, attempt * 2000));
      continue;
    }
    throw new Error(`Appwrite GET ${pathname} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

/** Walks a list endpoint to the end with cursor pagination. */
async function listAll(pathname, key) {
  const items = [];
  let total = 0;
  for (let cursor; ; ) {
    const queries = [{ method: "limit", values: [100] }];
    if (cursor) queries.push({ method: "cursorAfter", values: [cursor] });
    const page = await appwrite(pathname, queries);
    total = page.total;
    items.push(...page[key]);
    if (page[key].length < 100) break;
    cursor = page[key][page[key].length - 1].$id;
  }
  if (items.length !== total || new Set(items.map((i) => i.$id)).size !== items.length) {
    throw new Error(`${pathname}: fetched ${items.length} items but Appwrite reports ${total}`);
  }
  return items;
}

/** Appwrite document → what the app stores in Firestore. */
function toStored(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (!k.startsWith("$")) out[k] = v;
  out.createdAt = doc.$createdAt;
  out.updatedAt = doc.$updatedAt;
  return out;
}

function save(name, data) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(BACKUP_DIR, name), JSON.stringify(data, null, 2), { mode: 0o600 });
}

// ─── Export ────────────────────────────────────────────────────────────── //
console.log(`Reading Appwrite project ${PROJECT} (${ENDPOINT})…`);
const collections = await listAll(`/databases/${DB}/collections`, "collections");
const data = {};
for (const c of collections) {
  data[c.$id] = await listAll(`/databases/${DB}/collections/${c.$id}/documents`, "documents");
  save(`collection-${c.$id}.json`, data[c.$id]);
  console.log(`  ${c.$id.padEnd(20)} ${data[c.$id].length} documents`);
}
const users = await listAll("/users", "users");
save("users.json", users);
console.log(`  ${"(auth users)".padEnd(20)} ${users.length}`);

let files = [];
try {
  files = await listAll(`/storage/buckets/${BUCKET}/files`, "files");
} catch (err) {
  // Only a bucket that does not exist counts as "no files".
  if (!/→ 404:/.test(err.message)) throw err;
  console.warn(`  Bucket "${BUCKET}" does not exist; no files to copy.`);
}
save("files.json", files);
console.log(`  ${"(files)".padEnd(20)} ${files.length}`);
for (const f of files) {
  const target = path.join(BACKUP_DIR, "files", f.$id);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, await appwrite(`/storage/buckets/${BUCKET}/files/${f.$id}/download`, [], true), { mode: 0o600 });
}
console.log(`Backup written to ${BACKUP_DIR}`);
if (mode === "export") process.exit(0);

// ─── Import ────────────────────────────────────────────────────────────── //
const app = firebaseAdmin();
const db = getFirestore(app);
const auth = getAuth(app);
const problems = [];

if (mode === "all") {
  for (const [coll, docs] of Object.entries(data)) {
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      for (const d of docs.slice(i, i + 400)) batch.set(db.collection(coll).doc(d.$id), toStored(d));
      await batch.commit();
    }
  }
  console.log("Firestore import done.");

  // Firebase can verify bcrypt hashes as-is; other Appwrite hash formats
  // cannot be carried over, so those accounts keep everything but the password.
  const hasBcrypt = (u) => Boolean(u.password) && u.hash === "bcrypt";
  const record = (u, withPhone) => ({
    uid: u.$id,
    email: u.email || undefined,
    emailVerified: Boolean(u.emailVerification),
    displayName: u.name || undefined,
    phoneNumber: withPhone && u.phone ? u.phone : undefined,
    disabled: u.status === false,
    customClaims: { labels: (u.labels || []).map((l) => String(l).toLowerCase()) },
    metadata: { creationTime: new Date(u.registration || u.$createdAt).toUTCString() },
    ...(hasBcrypt(u) ? { passwordHash: Buffer.from(u.password) } : {}),
  });
  const groups = [
    [users.filter(hasBcrypt), { hash: { algorithm: "BCRYPT" } }],
    [users.filter((u) => !hasBcrypt(u)), undefined],
  ];
  for (const [group, options] of groups) {
    for (let i = 0; i < group.length; i += 500) {
      const slice = group.slice(i, i + 500);
      const result = await auth.importUsers(slice.map((u) => record(u, true)), options);
      for (const e of result.errors) {
        // Usually a phone number Firebase rejects or one shared by two accounts.
        const retry = await auth.importUsers([record(slice[e.index], false)], options);
        if (retry.errors.length) problems.push(`user ${slice[e.index].email}: ${retry.errors[0].error.message}`);
        else console.warn(`  ${slice[e.index].email}: imported without phone number (${e.error.message})`);
      }
    }
  }
  console.log("Auth import done.");

  if (files.length) {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      problems.push(`${files.length} files not uploaded: BLOB_READ_WRITE_TOKEN is not set`);
    } else {
      const { put } = await import("@vercel/blob");
      for (const f of files) {
        await put(`studio_files/${f.$id}`, fs.readFileSync(path.join(BACKUP_DIR, "files", f.$id)), {
          access: BLOB_ACCESS,
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: f.mimeType || "application/octet-stream",
        });
      }
      console.log("File upload done.");
    }
  }
}

// ─── Verify ────────────────────────────────────────────────────────────── //
console.log("\nVerifying…");
const report = [];
for (const [coll, docs] of Object.entries(data)) {
  const snap = await db.collection(coll).get();
  const stored = new Map(snap.docs.map((d) => [d.id, d.data()]));
  let mismatched = 0;
  for (const d of docs) {
    if (!isDeepStrictEqual(stored.get(d.$id), toStored(d))) {
      mismatched++;
      if (mismatched <= 3) problems.push(`${coll}/${d.$id}: ${stored.has(d.$id) ? "content differs" : "missing in Firestore"}`);
    }
  }
  report.push({ what: coll, appwrite: docs.length, firebase: snap.size, mismatched });
}

const fbUsers = new Map();
for (let token; ; ) {
  const page = await auth.listUsers(1000, token);
  for (const u of page.users) fbUsers.set(u.uid, u);
  if (!(token = page.pageToken)) break;
}
const noPassword = [];
let userMismatch = 0;
for (const u of users) {
  const f = fbUsers.get(u.$id);
  const labels = (u.labels || []).map((l) => String(l).toLowerCase());
  if (!f || (f.email || "") !== (u.email || "").toLowerCase() || !isDeepStrictEqual(f.customClaims?.labels || [], labels)) {
    userMismatch++;
    problems.push(`user ${u.email} (${u.$id}): ${f ? "email or labels differ" : "missing in Firebase Auth"}`);
  }
  if (u.password && u.hash !== "bcrypt") noPassword.push(`${u.email} (${u.hash})`);
}
report.push({ what: "(auth users)", appwrite: users.length, firebase: users.filter((u) => fbUsers.has(u.$id)).length, mismatched: userMismatch });

if (files.length && process.env.BLOB_READ_WRITE_TOKEN) {
  const { head } = await import("@vercel/blob");
  let ok = 0;
  let bad = 0;
  for (const f of files) {
    try {
      const h = await head(`studio_files/${f.$id}`);
      if (h.size === f.sizeOriginal) ok++;
      else { bad++; problems.push(`file ${f.$id} (${f.name}): size ${h.size} ≠ ${f.sizeOriginal}`); }
    } catch {
      bad++;
      problems.push(`file ${f.$id} (${f.name}): missing in Blob`);
    }
  }
  report.push({ what: "(files)", appwrite: files.length, firebase: ok, mismatched: bad });
}

console.table(report);
save("report.json", { report, problems, passwordsNotCarriedOver: noPassword });
if (noPassword.length) {
  console.log(`\n${noPassword.length} account(s) have a password Firebase cannot import; they need a password reset or an emailed sign-in link:`);
  for (const line of noPassword) console.log(`  ${line}`);
}
if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log("\nEverything in Appwrite is present and identical in Firebase.");
