import { createHash } from "crypto";
import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, type Query as FsQuery } from "firebase-admin/firestore";
import { ID, Query, finish, plan, storedField, toDoc, toStored, type Doc, type QueryDescriptor } from "./query";

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface CallerIdentity {
  userId: string;
  email: string;
  name: string;
  labels: string[];
}

function adminApp() {
  if (getApps().length) return getApp();
  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // Hosting dashboards store the key on one line with literal "\n".
      privateKey: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
    }),
  });
}

/**
 * Identifies the caller from the Firebase ID token the browser sends.
 *
 * The browser proves who it is; the server then decides what that identity is
 * allowed to see. Never trust an email or client id sent in the request body —
 * only what the verified token says.
 */
export async function getCaller(request: Request): Promise<CallerIdentity | null> {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;

  try {
    const decoded = await getAuth(adminApp()).verifyIdToken(token, true);
    return {
      userId: decoded.uid,
      email: (decoded.email || "").trim().toLowerCase(),
      name: (decoded.name as string) || "",
      labels: Array.isArray(decoded.labels) ? decoded.labels : [],
    };
  } catch {
    return null;
  }
}

function adminDatabases() {
  const db = getFirestore(adminApp());
  return {
    async listDocuments(_db: string, coll: string, queries: QueryDescriptor[] = []) {
      const p = plan(queries);
      let q: FsQuery = db.collection(coll);
      for (const f of p.filters) {
        if (f.op !== "equal") continue;
        q = Array.isArray(f.value) ? q.where(storedField(f.field), "in", f.value) : q.where(storedField(f.field), "==", f.value);
      }
      const filtered = p.filters.length > 0;
      if (!filtered) {
        if (p.order) q = q.orderBy(storedField(p.order.field), p.order.dir);
        if (p.limit !== undefined) q = q.limit(p.limit);
      }
      const snap = await q.get();
      return finish(snap.docs.map((d) => toDoc(d.id, d.data())), p, filtered);
    },

    async getDocument(_db: string, coll: string, id: string): Promise<Doc> {
      const snap = await db.collection(coll).doc(id).get();
      if (!snap.exists) throw new Error("Document with the requested ID could not be found.");
      return toDoc(snap.id, snap.data());
    },

    async createDocument(_db: string, coll: string, id: string, data: Record<string, any>): Promise<Doc> {
      const now = new Date().toISOString();
      const stored = { ...toStored(data), createdAt: now, updatedAt: now };
      await db.collection(coll).doc(id).create(stored);
      return toDoc(id, stored);
    },

    async updateDocument(_db: string, coll: string, id: string, data: Record<string, any>): Promise<Doc> {
      const ref = db.collection(coll).doc(id);
      await ref.update({ ...toStored(data), updatedAt: new Date().toISOString() });
      const snap = await ref.get();
      return toDoc(snap.id, snap.data());
    },

    async deleteDocument(_db: string, coll: string, id: string) {
      await db.collection(coll).doc(id).delete();
    },
  };
}

function adminUsers() {
  const auth = getAuth(adminApp());
  return {
    /** The auth account for an email address, or null. */
    async findByEmail(email: string): Promise<{ $id: string; email: string } | null> {
      try {
        const u = await auth.getUserByEmail(email.trim().toLowerCase());
        return { $id: u.uid, email: u.email || "" };
      } catch (err: any) {
        if (err?.code === "auth/user-not-found") return null;
        throw err;
      }
    },

    /** Creates a passwordless account (sign-in by emailed link). */
    async create(email: string, name?: string): Promise<{ $id: string }> {
      const u = await auth.createUser({ email: email.trim().toLowerCase(), displayName: name || undefined });
      return { $id: u.uid };
    },

    async delete(userId: string) {
      await auth.deleteUser(userId);
    },

    /** True at most once a minute per address; guards emailed sign-in links. */
    async claimSignInLinkSlot(email: string): Promise<boolean> {
      const db = getFirestore(adminApp());
      const ref = db.collection("sign_in_link_requests").doc(createHash("sha256").update(email.trim().toLowerCase()).digest("hex"));
      return db.runTransaction(async (tx) => {
        const last = (await tx.get(ref)).data()?.requestedAt as number | undefined;
        if (last && Date.now() - last < 60_000) return false;
        tx.set(ref, { requestedAt: Date.now() });
        return true;
      });
    },

    /** A sign-in link the server can email itself. */
    async signInLink(email: string, url: string): Promise<string> {
      return auth.generateSignInWithEmailLink(email.trim().toLowerCase(), { url, handleCodeInApp: true });
    },
  };
}

export function createAdminClient() {
  return {
    get users() {
      return adminUsers();
    },
    get databases() {
      return adminDatabases();
    },
  };
}

/** Copies a document into a plain JSON object safe to return from a Server Action. */
export function toPlain<T>(doc: unknown): T {
  return JSON.parse(JSON.stringify(doc)) as T;
}

export { ID, Query };
