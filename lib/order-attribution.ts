import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
export { ORDER_ATTRIBUTION_OPTIONS } from "@/lib/order-attribution-options";

export function parseOrderDateInput(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Date-only format YYYY-MM-DD
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number.parseInt(dateOnlyMatch[1], 10);
    const month = Number.parseInt(dateOnlyMatch[2], 10) - 1;
    const day = Number.parseInt(dateOnlyMatch[3], 10);
    const now = new Date();
    const isToday =
      now.getFullYear() === year &&
      now.getMonth() === month &&
      now.getDate() === day;

    if (isToday) {
      return now;
    }

    // Use noon UTC to avoid off-by-one day shifts across timezones
    const parsed = new Date(Date.UTC(year, month, day, 12, 0, 0));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function setOrderAttribution(
  orderId: string,
  attribution: string | null,
): Promise<void> {
  const cleaned = attribution?.trim() || null;
  try {
    await prisma.$executeRaw`
      UPDATE "Order"
      SET "orderAttribution" = ${cleaned}
      WHERE "id" = ${orderId}
    `;
  } catch (error) {
    console.error("[ORDER_ATTRIBUTION_WRITE_ERROR]", error);
  }
}

export async function getOrderAttributionMap(
  orderIds: string[],
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (orderIds.length === 0) return map;

  try {
    const rows = await prisma.$queryRaw<
      Array<{ id: string; orderAttribution: string | null }>
    >(
      Prisma.sql`SELECT "id", "orderAttribution" FROM "Order" WHERE "id" IN (${Prisma.join(orderIds)})`,
    );
    for (const row of rows) {
      map.set(row.id, row.orderAttribution ?? null);
    }
  } catch (error) {
    console.error("[ORDER_ATTRIBUTION_READ_ERROR]", error);
  }

  return map;
}

export async function getOrderAttribution(
  orderId: string,
): Promise<string | null> {
  const map = await getOrderAttributionMap([orderId]);
  return map.get(orderId) ?? null;
}

export async function setOrderNotes(
  orderId: string,
  notes: string | null,
): Promise<void> {
  const cleaned = notes?.trim() || null;
  try {
    await prisma.$executeRaw`
      UPDATE "Order"
      SET "notes" = ${cleaned}
      WHERE "id" = ${orderId}
    `;
  } catch (error) {
    console.error("[ORDER_NOTES_WRITE_ERROR]", error);
  }
}

export async function getOrderNotes(orderId: string): Promise<string | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ notes: string | null }>>`
      SELECT "notes" FROM "Order" WHERE "id" = ${orderId} LIMIT 1
    `;
    return rows[0]?.notes ?? null;
  } catch (error) {
    console.error("[ORDER_NOTES_READ_ERROR]", error);
    return null;
  }
}
