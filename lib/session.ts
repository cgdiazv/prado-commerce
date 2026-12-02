import { cookies } from "next/headers";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const SESSION_COOKIE = "prado_session";
export const SESSION_SEPARATOR = "::";

type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  address: string | null;
  addressType: string | null;
  plan: "STARTER" | "PRO" | "ENTERPRISE";
  subscriptionStatus?: string;
  trialStartsAt?: Date | null;
  trialPlan?: "STARTER" | "PRO" | "ENTERPRISE" | null;
  sessionVersion: number;
};

function isDatabaseConnectionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return (
      error.code === "P1000" ||
      error.code === "P1001" ||
      error.code === "P1002" ||
      error.code === "P1008" ||
      error.code === "P1017" ||
      error.code === "P2024"
    );
  }

  if (error instanceof Prisma.PrismaClientInitializationError) {
    return true;
  }

  if (error instanceof Error) {
    return /can't reach database server|database server at|authentication failed against the database server|timeout exceeded|timed out waiting for a connection|connection terminated|connection closed|too many clients|resourcerequest timed out|connection pool timeout/i.test(
      error.message,
    );
  }

  return false;
}

function isUnknownSessionSelectFieldError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /Unknown field `[^`]+` for select statement/.test(error.message)
  );
}

type ParsedSessionCookie = {
  email: string;
  sessionVersion: number;
};

function parseSessionCookieValue(rawValue: string | undefined): ParsedSessionCookie | null {
  if (!rawValue) {
    return null;
  }

  const decoded = decodeURIComponent(rawValue);
  const separatorIndex = decoded.lastIndexOf(SESSION_SEPARATOR);

  if (separatorIndex === -1) {
    return {
      email: decoded.trim().toLowerCase(),
      sessionVersion: 0,
    };
  }

  const email = decoded.slice(0, separatorIndex).trim().toLowerCase();
  const versionRaw = decoded.slice(separatorIndex + SESSION_SEPARATOR.length);
  const parsedVersion = Number.parseInt(versionRaw, 10);

  if (!email) {
    return null;
  }

  return {
    email,
    sessionVersion: Number.isNaN(parsedVersion) ? 0 : parsedVersion,
  };
}

export function buildSessionCookieValue(email: string, sessionVersion: number) {
  return `${email.toLowerCase()}${SESSION_SEPARATOR}${sessionVersion}`;
}

async function querySessionUser(email: string, sessionVersion: number): Promise<SessionUser | null> {
  try {
    const user = await prisma.merchantUser.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        name: true,
        company: true,
        phone: true,
        address: true,
        addressType: true,
        plan: true,
        subscriptionStatus: true,
        trialStartsAt: true,
        trialPlan: true,
        sessionVersion: true,
      },
    });

    if (!user) {
      return null;
    }

    if (user.sessionVersion !== sessionVersion) {
      return null;
    }

    return user;
  } catch (error) {
    if (!isUnknownSessionSelectFieldError(error)) {
      throw error;
    }

    // Backward-compatible fallback when an old in-memory Prisma client is still active during hot-reloading.
    const user = await prisma.merchantUser.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, company: true },
    });

    if (!user) {
      return null;
    }

    return {
      ...user,
      phone: null,
      address: null,
      addressType: null,
      plan: "STARTER",
      sessionVersion: 0,
    };
  }
}

async function findSessionUser(email: string, sessionVersion: number): Promise<SessionUser | null> {
  try {
    return await querySessionUser(email, sessionVersion);
  } catch (error) {
    if (!isDatabaseConnectionError(error)) {
      throw error;
    }

    // Retry once on transient connection/pool hiccups so valid sessions don't falsely return 401.
    await new Promise((resolve) => setTimeout(resolve, 250));
    return await querySessionUser(email, sessionVersion);
  }
}

export async function getCurrentUser() {
  const cookieStore = await cookies();
  const parsedCookie = parseSessionCookieValue(cookieStore.get(SESSION_COOKIE)?.value);

  if (!parsedCookie?.email) {
    return null;
  }

  try {
    return await findSessionUser(parsedCookie.email, parsedCookie.sessionVersion);
  } catch (error) {
    console.error("[SESSION_DB_ERROR]", error);
    return null;
  }
}

export function getUserEmailFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie") ?? "";
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return parseSessionCookieValue(match?.[1])?.email ?? null;
}

export async function getCurrentUserFromRequest(request: Request) {
  const cookieHeader = request.headers.get("cookie") ?? "";
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  const parsedCookie = parseSessionCookieValue(match?.[1]);

  if (!parsedCookie?.email) {
    return null;
  }

  try {
    return await findSessionUser(parsedCookie.email, parsedCookie.sessionVersion);
  } catch (error) {
    console.error("[SESSION_REQUEST_DB_ERROR]", error);
    return null;
  }
}

export const CASHIER_COOKIE = "prado_cashier";

export type CashierSessionData = {
  cashierId: string;
  cashierName: string;
  cashierEmail: string;
  cashierRole: "CASHIER" | "SUPERVISOR" | "MANAGER";
  storeId: string;
  storeName: string;
  ownerEmail?: string | null;
};

export function parseCashierCookie(rawValue: string | undefined): CashierSessionData | null {
  if (!rawValue) return null;
  try {
    const decoded = decodeURIComponent(rawValue);
    const parsed = JSON.parse(decoded);
    if (parsed && typeof parsed === "object" && parsed.cashierId && parsed.storeId) {
      return parsed as CashierSessionData;
    }
  } catch {}
  return null;
}

export async function getCurrentCashier(): Promise<CashierSessionData | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(CASHIER_COOKIE)?.value;
  return parseCashierCookie(raw);
}

export function getCurrentCashierFromRequest(request: Request): CashierSessionData | null {
  const cookieHeader = request.headers.get("cookie") ?? "";
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${CASHIER_COOKIE}=([^;]+)`));
  return parseCashierCookie(match?.[1]);
}
