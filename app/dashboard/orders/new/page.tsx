import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/session";
import { NewOrderForm } from "./new-order-form";

type NewOrderPageProps = {
  searchParams?: Promise<{
    storeId?: string;
  }>;
};

async function getNextOrderNumber(): Promise<number> {
  try {
    const seqRows = await prisma.$queryRaw<
      Array<{ last_value: bigint | number | null; is_called: boolean }>
    >`
      SELECT last_value, is_called
      FROM pg_sequences
      WHERE schemaname = 'public' AND sequencename = 'Order_orderNumber_seq'
    `;
    const seq = seqRows[0];
    if (seq && seq.last_value !== null && seq.last_value !== undefined) {
      const val = Number(seq.last_value);
      return seq.is_called ? val + 1 : val;
    }
  } catch {
    // Fallback below
  }

  const agg = await prisma.order.aggregate({ _max: { orderNumber: true } });
  return (agg._max.orderNumber ?? 0) + 1;
}

export default async function NewOrderPage({ searchParams }: NewOrderPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const user = await getCurrentUser();

  if (!user) {
    return (
      <NewOrderForm
        stores={[]}
        selectedStoreId={null}
        setupError="Could not verify your session. Please sign in again after database connectivity is restored."
      />
    );
  }

  try {
    const [stores, nextOrderNumber] = await Promise.all([
      prisma.store.findMany({
        where: { ownerUserId: user.id },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          currency: true,
        },
      }),
      getNextOrderNumber(),
    ]);

    const selectedStoreId = resolvedSearchParams?.storeId ?? stores[0]?.id ?? null;

    return (
      <NewOrderForm
        stores={stores}
        selectedStoreId={selectedStoreId}
        nextOrderNumber={nextOrderNumber}
      />
    );
  } catch (error) {
    console.error("[NEW_ORDER_PAGE_DB_ERROR]", error);

    return (
      <NewOrderForm
        stores={[]}
        selectedStoreId={null}
        setupError="Could not load stores. Check DATABASE_URL, run migrations, and make sure Postgres is reachable."
      />
    );
  }
}
