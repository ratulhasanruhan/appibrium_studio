import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  isSignInWithEmailLink,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signOut,
  updatePassword as fbUpdatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from "firebase/auth";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit as fsLimit,
  type QueryConstraint,
} from "firebase/firestore";
import { ID, Query, finish, plan, storedField, toDoc, toStored, type Doc, type QueryDescriptor } from "./query";
import { DB_ID, COLLECTIONS } from "./collections";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Created on first use so that prerendering never initialises Firebase.
function firebaseApp() {
  return getApps().length
    ? getApp()
    : initializeApp({
        apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
        authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
        projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
      });
}
const getAuthInstance = () => getAuth(firebaseApp());
const getDb = () => getFirestore(firebaseApp());

const MAGIC_EMAIL_KEY = "magicLinkEmail";

export interface SessionUser {
  $id: string;
  email: string;
  name: string;
  labels: string[];
}

async function currentUser() {
  const auth = getAuthInstance();
  await auth.authStateReady();
  if (!auth.currentUser) throw new Error("No active session.");
  return auth.currentUser;
}

// ─── Auth ──────────────────────────────────────────────────────────────── //
export const account = {
  /** The signed-in user; rejects when nobody is signed in. */
  async get(): Promise<SessionUser> {
    const user = await currentUser();
    const { claims } = await user.getIdTokenResult();
    return {
      $id: user.uid,
      email: user.email || "",
      name: user.displayName || "",
      labels: Array.isArray(claims.labels) ? (claims.labels as string[]) : [],
    };
  },

  async createEmailPasswordSession(email: string, password: string) {
    await signInWithEmailAndPassword(getAuthInstance(), email.trim(), password);
  },

  async deleteSession(_session?: "current") {
    void _session;
    await signOut(getAuthInstance());
  },

  async createJWT(): Promise<{ jwt: string }> {
    const user = await currentUser();
    return { jwt: await user.getIdToken() };
  },

  async updatePassword(newPassword: string, oldPassword?: string) {
    const user = await currentUser();
    if (oldPassword && user.email) {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, oldPassword));
    }
    await fbUpdatePassword(user, newPassword);
  },

  /** Emails a link for choosing a new password. */
  async sendPasswordReset(email: string) {
    await sendPasswordResetEmail(getAuthInstance(), email.trim().toLowerCase());
  },

  /** Emails a sign-in link that lands on `url`. */
  async createMagicURLToken(_userId: string, email: string, url: string) {
    const clean = email.trim().toLowerCase();
    const res = await fetch("/api/auth/sign-in-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: clean, url }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error || "Could not send the sign-in link.");
    window.localStorage.setItem(MAGIC_EMAIL_KEY, clean);
  },

  /** True when the current URL is a sign-in link that still needs completing. */
  isMagicLink(): boolean {
    return typeof window !== "undefined" && isSignInWithEmailLink(getAuthInstance(), window.location.href);
  },

  /**
   * Completes a sign-in link. The address is remembered from the request; on
   * a different device the visitor is asked to confirm it.
   */
  async completeMagicLink(email?: string) {
    const address =
      email ||
      window.localStorage.getItem(MAGIC_EMAIL_KEY) ||
      window.prompt("Please confirm the email address this link was sent to") ||
      "";
    if (!address) throw new Error("Email address is required to complete sign-in.");
    await signInWithEmailLink(getAuthInstance(), address, window.location.href);
    window.localStorage.removeItem(MAGIC_EMAIL_KEY);
  },
};

// ─── Firestore ─────────────────────────────────────────────────────────── //
export const databases = {
  async listDocuments(_db: string, coll: string, queries: QueryDescriptor[] = []) {
    const p = plan(queries);
    const constraints: QueryConstraint[] = [];
    const equals = p.filters.filter((f) => f.op === "equal");
    for (const f of equals) {
      constraints.push(
        Array.isArray(f.value) ? where(storedField(f.field), "in", f.value) : where(storedField(f.field), "==", f.value)
      );
    }
    const filtered = p.filters.length > 0;
    if (!filtered) {
      if (p.order) constraints.push(orderBy(storedField(p.order.field), p.order.dir));
      if (p.limit !== undefined) constraints.push(fsLimit(p.limit));
    }
    const snap = await getDocs(query(collection(getDb(), coll), ...constraints));
    return finish(snap.docs.map((d) => toDoc(d.id, d.data())), p, filtered);
  },

  async getDocument(_db: string, coll: string, id: string): Promise<Doc> {
    const snap = await getDoc(doc(getDb(), coll, id));
    if (!snap.exists()) throw new Error("Document with the requested ID could not be found.");
    return toDoc(snap.id, snap.data());
  },

  async createDocument(_db: string, coll: string, id: string, data: Record<string, any>): Promise<Doc> {
    const now = new Date().toISOString();
    const stored = { ...toStored(data), createdAt: now, updatedAt: now };
    await setDoc(doc(getDb(), coll, id), stored);
    return toDoc(id, stored);
  },

  async updateDocument(_db: string, coll: string, id: string, data: Record<string, any>): Promise<Doc> {
    const ref = doc(getDb(), coll, id);
    await updateDoc(ref, { ...toStored(data), updatedAt: new Date().toISOString() });
    const snap = await getDoc(ref);
    return toDoc(snap.id, snap.data());
  },

  async deleteDocument(_db: string, coll: string, id: string) {
    await deleteDoc(doc(getDb(), coll, id));
  },
};

export { ID, Query, DB_ID, COLLECTIONS };
export type { Doc };
