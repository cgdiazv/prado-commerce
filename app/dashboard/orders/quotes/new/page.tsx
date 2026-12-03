import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/session";
import { QuoteForm } from "./quote-form";

type Props = { searchParams?: Promise<{ storeId?: string }> };

async function getNextQuoteNumber(): Promise<number> {
  try {
    const seqRows = await prisma.$queryRaw<
      Array<{ last_value: bigint | number | null; is_called: boolean }>
    >`
      SELECT last_value, is_called
      FROM pg_sequences
      WHERE schemaname = 'public' AND sequencename = 'Quote_quoteNumber_seq'
    `;
    const seq = seqRows[0];
    if (seq && seq.last_value !== null && seq.last_value !== undefined) {
      const val = Number(seq.last_value);
      return seq.is_called ? val + 1 : val;
    }
  } catch {
    // Fallback below
  }

  const agg = await prisma.quote.aggregate({ _max: { quoteNumber: true } });
  return (agg._max.quoteNumber ?? 0) + 1;
}

export default async function NewQuotePage({ searchParams }: Props) {
  const user = await getCurrentUser();
  const params = searchParams ? await searchParams : undefined;
  if (!user) return <QuoteForm stores={[]} selectedStoreId={null} setupError="Could not verify your session." />;

  let stores: Array<{ id: string; name: string; currency: string }> = [];
  let selectedStoreId: string | null = null;
  let nextQuoteNumber: number | null = null;
  let setupError: string | null = null;

  try {
    const [fetchedStores, fetchedNextNumber] = await Promise.all([
      prisma.store.findMany({
        where: { ownerUserId: user.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, currency: true },
      }),
      getNextQuoteNumber(),
    ]);
    stores = fetchedStores;
    nextQuoteNumber = fetchedNextNumber;
    selectedStoreId = stores.some((store) => store.id === params?.storeId)
      ? params!.storeId!
      : stores[0]?.id ?? null;
  } catch (error) {
    console.error("[NEW_QUOTE_PAGE_ERROR]", error);
    setupError = "Could not load stores.";
  }

  return (
    <QuoteForm
      stores={stores}
      selectedStoreId={selectedStoreId}
      nextQuoteNumber={nextQuoteNumber}
      setupError={setupError}
    />
  );
}
