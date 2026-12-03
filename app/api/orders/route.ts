import { after, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUserFromRequest, getCurrentCashierFromRequest } from "@/lib/session";
import { syncPaidOrderToShipStation } from "@/lib/shipstation";
import { calculateTax } from "@/lib/tax";
import {
  getOrderAttributionMap,
  parseOrderDateInput,
  setOrderAttribution,
  setOrderNotes,
} from "@/lib/order-attribution";

function parseAmount(value: unknown): number {
  const numericValue =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseFloat(value)
        : Number.NaN;

  if (!Number.isFinite(numericValue) || numericValue < 0) {
    throw new Error("Invalid amount");
  }

  return Math.round(numericValue * 100) / 100;
}

type OrderItemInput = {
  title: string;
  price: number;
  quantity: number;
  variantId?: string | null;
};

function parseItems(value: unknown): OrderItemInput[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const parsed: OrderItemInput[] = [];

  for (const item of value) {
    if (!item || typeof item !== "object") {
      continue;
    }

    const candidate = item as {
      title?: unknown;
      price?: unknown;
      quantity?: unknown;
      variantId?: unknown;
    };

    const title = String(candidate.title ?? "").trim();
    const price = parseAmount(candidate.price ?? Number.NaN);
    const quantity =
      typeof candidate.quantity === "number"
        ? Math.trunc(candidate.quantity)
        : Number.parseInt(String(candidate.quantity ?? ""), 10);

    if (!title || !Number.isFinite(quantity) || quantity < 1) {
      continue;
    }

    parsed.push({
      title,
      price,
      quantity,
      variantId: typeof candidate.variantId === "string" ? candidate.variantId : null,
    });
  }

  return parsed;
}

function resolveCustomerName(order: {
  customer?: { firstName: string | null; lastName: string | null } | null;
  shippingAddress?: unknown;
  billingAddress?: unknown;
}): string | null {
  const fromCustomer = [order.customer?.firstName, order.customer?.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (fromCustomer) return fromCustomer;

  for (const addr of [order.shippingAddress, order.billingAddress]) {
    if (addr && typeof addr === "object" && !Array.isArray(addr)) {
      const a = addr as { firstName?: unknown; lastName?: unknown; name?: unknown };
      const full = [
        typeof a.firstName === "string" ? a.firstName.trim() : "",
        typeof a.lastName === "string" ? a.lastName.trim() : "",
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
      if (full) return full;
      if (typeof a.name === "string" && a.name.trim()) return a.name.trim();
    }
  }

  return null;
}

function serializeOrder(order: {
  id: string;
  storeId: string;
  orderNumber: number;
  customerEmail: string;
  customer?: { firstName: string | null; lastName: string | null } | null;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "CANCELLED";
  paymentStatus: "UNPAID" | "PARTIAL" | "PAID" | "REFUNDED" | "FAILED";
  fulfillmentStatus?: "UNFULFILLED" | "SHIPPED";
  paymentProvider?: string | null;
  paymentMethod?: string | null;
  trackingNumber?: string | null;
  shippingAddress?: unknown;
  billingAddress?: unknown;
  items?: Array<{
    id?: string;
    variantId?: string | null;
    title?: string;
    price?: { toString(): string } | number | string;
    quantity: number;
  }>;
  subtotal: { toString(): string };
  tax: { toString(): string };
  shipping: { toString(): string };
  total: { toString(): string };
  currency: string;
  createdAt: Date;
}, orderAttribution?: string | null) {
  const itemsCount = Array.isArray(order.items)
    ? order.items.reduce((sum, item) => sum + item.quantity, 0)
    : 0;
  const serializedItems = Array.isArray(order.items)
    ? order.items
        .filter((item) => typeof item.title === "string")
        .map((item) => ({
          id: item.id ?? "",
          variantId: item.variantId ?? null,
          title: item.title ?? "",
          price: item.price !== undefined ? item.price.toString() : "0",
          quantity: item.quantity,
        }))
    : [];
  const shippingNum = Number(order.shipping.toString());
  const isPos = order.paymentProvider === "pos";
  const channel = orderAttribution?.trim() || (isPos ? "POS" : "Online Store");
  const deliveryMethod = isPos
    ? "In-Store Pickup"
    : shippingNum <= 0
      ? "Free Shipping"
      : "Standard Shipping";
  const fulfillmentStatus = order.fulfillmentStatus ?? "UNFULFILLED";
  const deliveryStatus =
    fulfillmentStatus === "SHIPPED" || order.status === "COMPLETED"
      ? order.trackingNumber
        ? "In transit"
        : "Delivered"
      : order.trackingNumber
        ? "Tracking added"
        : "";

  return {
    id: order.id,
    storeId: order.storeId,
    orderNumber: order.orderNumber,
    customerEmail: order.customerEmail,
    customerName: resolveCustomerName(order),
    status: order.status,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus,
    channel,
    itemsCount,
    items: serializedItems,
    deliveryStatus,
    deliveryMethod,
    tags: [] as string[],
    subtotal: order.subtotal.toString(),
    tax: order.tax.toString(),
    shipping: order.shipping.toString(),
    total: order.total.toString(),
    currency: order.currency,
    createdAt: order.createdAt.toISOString(),
  };
}

export async function GET(request: Request) {
  try {
    const user = await getCurrentUserFromRequest(request);
    const cashier = getCurrentCashierFromRequest(request);

    if (!user && !cashier) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("storeId");

    if (cashier && storeId && storeId !== cashier.storeId) {
      return NextResponse.json(
        { error: "Forbidden: You are only authorized to view orders for your assigned store." },
        { status: 403 },
      );
    }

    const targetStoreId = cashier?.storeId || storeId;

    if (!targetStoreId) {
      return NextResponse.json({ error: "storeId is required" }, { status: 400 });
    }

    if (targetStoreId === "ALL") {
      if (!user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }

      const ownedStores = await prisma.store.findMany({
        where: { ownerUserId: user.id },
        select: { id: true },
      });
      const storeIds = ownedStores.map((s) => s.id);

      const orders = await prisma.order.findMany({
        where: { storeId: { in: storeIds } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          storeId: true,
          orderNumber: true,
          customerEmail: true,
          customer: {
            select: {
              firstName: true,
              lastName: true,
            },
          },
          status: true,
          paymentStatus: true,
          fulfillmentStatus: true,
          paymentProvider: true,
          paymentMethod: true,
          trackingNumber: true,
          shippingAddress: true,
          billingAddress: true,
          subtotal: true,
          tax: true,
          shipping: true,
          total: true,
          currency: true,
          createdAt: true,
          items: {
            select: {
              id: true,
              variantId: true,
              title: true,
              price: true,
              quantity: true,
            },
          },
        },
      });

      const attributionMap = await getOrderAttributionMap(orders.map((o) => o.id));
      return NextResponse.json(
        orders.map((order) => serializeOrder(order, attributionMap.get(order.id))),
      );
    }

    const ownedStore = await prisma.store.findFirst({
      where: cashier
        ? { id: cashier.storeId }
        : { id: targetStoreId, ownerUserId: user!.id },
      select: { id: true },
    });

    if (!ownedStore) {
      return NextResponse.json({ error: "Store not found" }, { status: 404 });
    }

    const orders = await prisma.order.findMany({
      where: { storeId: targetStoreId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        storeId: true,
        orderNumber: true,
        customerEmail: true,
        customer: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
        status: true,
        paymentStatus: true,
        fulfillmentStatus: true,
        paymentProvider: true,
        paymentMethod: true,
        trackingNumber: true,
        shippingAddress: true,
        billingAddress: true,
        subtotal: true,
        tax: true,
        shipping: true,
        total: true,
        currency: true,
        createdAt: true,
        items: {
          select: {
            id: true,
            variantId: true,
            title: true,
            price: true,
            quantity: true,
          },
        },
      },
    });

    const attributionMap = await getOrderAttributionMap(orders.map((o) => o.id));
    return NextResponse.json(
      orders.map((order) => serializeOrder(order, attributionMap.get(order.id))),
    );
  } catch (error) {
    console.error("[ORDERS_GET_ERROR]", error);
    return NextResponse.json({ error: "Failed to fetch orders" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUserFromRequest(request);
    const cashier = getCurrentCashierFromRequest(request);

    if (!user && !cashier) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();

    const storeId = String(body?.storeId || "").trim();
    if (cashier && storeId && storeId !== cashier.storeId) {
      return NextResponse.json(
        { error: "Forbidden: Cashiers can only create orders in their assigned store." },
        { status: 403 },
      );
    }

    const customerEmail = String(body?.customerEmail || "").trim().toLowerCase();
    const currency = String(body?.currency || "USD").trim().toUpperCase();
    const status = String(body?.status || "PENDING").trim().toUpperCase();
    const paymentStatus = String(body?.paymentStatus || "UNPAID").trim().toUpperCase();
    const shippingAddress = body?.shippingAddress ?? null;
    const billingAddress = body?.billingAddress ?? null;
    const parsedOrderDate = parseOrderDateInput(body?.orderDate ?? body?.createdAt);
    const orderAttribution =
      typeof body?.orderAttribution === "string" && body.orderAttribution.trim()
        ? body.orderAttribution.trim().slice(0, 120)
        : null;
    const notes =
      typeof body?.notes === "string" && body.notes.trim()
        ? body.notes.trim()
        : null;

    if (!storeId || !customerEmail) {
      return NextResponse.json({ error: "storeId and customerEmail are required" }, { status: 400 });
    }

    const validStatus = ["PENDING", "PROCESSING", "COMPLETED", "CANCELLED"] as const;
    const validPaymentStatus = ["UNPAID", "PARTIAL", "PAID", "REFUNDED", "FAILED"] as const;

    if (!validStatus.includes(status as (typeof validStatus)[number])) {
      return NextResponse.json({ error: "Invalid order status" }, { status: 400 });
    }

    if (!validPaymentStatus.includes(paymentStatus as (typeof validPaymentStatus)[number])) {
      return NextResponse.json({ error: "Invalid payment status" }, { status: 400 });
    }

    const parsedItems = parseItems(body?.items);
    const subtotal = parsedItems.length
      ? Math.round(
          parsedItems.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100,
        ) / 100
      : parseAmount(body?.subtotal ?? 0);
    const shipping = parseAmount(body?.shipping ?? 0);

    if (parsedItems.length === 0 && (body?.items !== undefined || subtotal === 0)) {
      return NextResponse.json(
        { error: "Add at least one line item or provide a valid subtotal" },
        { status: 400 },
      );
    }

    const ownedStore = await prisma.store.findFirst({
      where: cashier
        ? { id: cashier.storeId }
        : { id: storeId, ownerUserId: user!.id },
      select: { id: true, taxSettings: true },
    });

    if (!ownedStore) {
      return NextResponse.json({ error: "Store not found" }, { status: 404 });
    }

    const customer = await prisma.customer.upsert({
      where: {
        storeId_email: {
          storeId,
          email: customerEmail,
        },
      },
      update: {
        shippingAddress: shippingAddress ?? undefined,
        billingAddress: billingAddress ?? undefined,
      },
      create: {
        storeId,
        email: customerEmail,
        shippingAddress: shippingAddress ?? undefined,
        billingAddress: billingAddress ?? undefined,
      },
      select: { id: true, shippingAddress: true, taxExempt: true },
    });

    const variantIds = parsedItems
      .map((item) => item.variantId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    const variants = variantIds.length > 0
      ? await prisma.productVariant.findMany({
          where: { id: { in: variantIds } },
          select: {
            id: true,
            costPrice: true,
            product: { select: { storeId: true, taxable: true, taxCategoryCode: true } },
          },
        })
      : [];

    if (variants.some((variant) => variant.product.storeId !== storeId)) {
      return NextResponse.json({ error: "Order items must belong to the selected store." }, { status: 400 });
    }
    if (new Set(variantIds).size !== variants.length) {
      return NextResponse.json({ error: "One or more selected order products could not be found." }, { status: 400 });
    }

    const variantMap = new Map(variants.map((variant) => [variant.id, variant]));
    const addressValue = body?.taxDestination ?? shippingAddress ?? customer.shippingAddress;
    let taxDestination: Record<string, unknown> = {};
    if (typeof addressValue === "string") {
      try {
        const parsed: unknown = JSON.parse(addressValue);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          taxDestination = parsed as Record<string, unknown>;
        }
      } catch {
        taxDestination = {};
      }
    } else if (typeof addressValue === "object" && addressValue !== null && !Array.isArray(addressValue)) {
      taxDestination = addressValue as Record<string, unknown>;
    }
    const calculatedTax = calculateTax(
      ownedStore.taxSettings,
      { country: taxDestination.country, region: taxDestination.state ?? taxDestination.region },
      parsedItems.map((item) => {
        const variant = item.variantId ? variantMap.get(item.variantId) : undefined;
        return {
          price: item.price,
          quantity: item.quantity,
          taxable: variant?.product.taxable ?? true,
          taxCategoryCode: variant?.product.taxCategoryCode,
        };
      }),
      shipping,
      customer.taxExempt,
    );
    const tax = variantIds.length > 0
      ? calculatedTax.total
      : parseAmount(body?.tax ?? 0);
    const hasCatalogItems = variantIds.length > 0;
    const taxIncluded = hasCatalogItems && calculatedTax.pricesIncludeTax;
    const taxToAdd = hasCatalogItems
      ? calculatedTax.additionalTax
      : taxIncluded
        ? 0
        : tax;
    const total = Math.round((subtotal + shipping + taxToAdd) * 100) / 100;

    const createdOrder = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          storeId,
          customerId: customer.id,
          customerEmail,
          status: status as "PENDING" | "PROCESSING" | "COMPLETED" | "CANCELLED",
          paymentStatus: paymentStatus as "UNPAID" | "PAID" | "REFUNDED" | "FAILED",
          subtotal,
          tax,
          taxIncluded,
          shipping,
          total,
          currency: currency.length === 3 ? currency : "USD",
          shippingAddress: shippingAddress ?? undefined,
          billingAddress: billingAddress ?? undefined,
          ...(parsedOrderDate ? { createdAt: parsedOrderDate } : {}),
          ...(parsedItems.length
            ? {
                items: {
                  create: parsedItems.map((item, index) => ({
                    title: item.title,
                    price: item.price,
                    quantity: item.quantity,
                    variantId: item.variantId,
                    tax: variantIds.length > 0 ? calculatedTax.lineTaxes[index] : 0,
                    costPrice: item.variantId ? (variantMap.get(item.variantId)?.costPrice ?? null) : null,
                  })),
                },
              }
            : {}),
        },
        select: {
          id: true,
          storeId: true,
          orderNumber: true,
          customerEmail: true,
          status: true,
          paymentStatus: true,
          fulfillmentStatus: true,
          paymentProvider: true,
          paymentMethod: true,
          trackingNumber: true,
          shippingAddress: true,
          billingAddress: true,
          subtotal: true,
          tax: true,
          shipping: true,
          total: true,
          currency: true,
          createdAt: true,
          items: {
            select: {
              id: true,
              variantId: true,
              title: true,
              price: true,
              quantity: true,
            },
          },
        },
      });

      // Decrement inventory only for variants fulfilled from stock
      for (const item of parsedItems) {
        if (item.variantId && item.quantity > 0) {
          await tx.productVariant.updateMany({
            where: {
              id: item.variantId,
              stockStatus: "IN_STOCK",
            },
            data: {
              inventory: {
                decrement: item.quantity,
              },
            },
          });
        }
      }

      return order;
    });

    if (orderAttribution) {
      await setOrderAttribution(createdOrder.id, orderAttribution);
    }
    if (notes) {
      await setOrderNotes(createdOrder.id, notes);
    }

    if (createdOrder.paymentStatus === "PAID") {
      after(() => syncPaidOrderToShipStation(createdOrder.id).catch((error) => {
        console.error("[SHIPSTATION_ORDER_SYNC_ERROR]", error);
      }));
    }

    return NextResponse.json(serializeOrder(createdOrder, orderAttribution), { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "Invalid amount") {
      return NextResponse.json(
        { error: "subtotal and shipping must be valid non-negative numbers" },
        { status: 400 },
      );
    }

    console.error("[ORDERS_POST_ERROR]", error);
    return NextResponse.json({ error: "Failed to create order" }, { status: 500 });
  }
}
