"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ChevronDown, FileText, Loader2, Mail, MoreVertical, Pencil, Plus, Printer, Search, Store, Trash2, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageContext";

type StoreOption = { id: string; name: string; currency: string };
type Quote = {
  id: string;
  storeId: string;
  quoteNumber: number;
  customerEmail: string;
  customerName: string | null;
  customerPhone?: string | null;
  status: "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED" | "EXPIRED" | "CONVERTED";
  total: string;
  currency: string;
  validUntil: string | null;
  createdAt: string;
};

type Props = {
  initialStores: StoreOption[];
  initialQuotes: Quote[];
  selectedStoreId: string | null;
  setupError?: string | null;
};

export function QuotesDashboard({
  initialStores,
  initialQuotes,
  selectedStoreId,
  setupError = null,
}: Props) {
  const router = useRouter();
  const { language } = useLanguage();
  const isEs = language === "es";
  const [quotes, setQuotes] = useState(initialQuotes);
  const [activeStoreId, setActiveStoreId] = useState(selectedStoreId ?? "ALL");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [convertPromptQuote, setConvertPromptQuote] = useState<Quote | null>(null);
  const [isConverting, setIsConverting] = useState(false);

  const visibleQuotes = useMemo(() => {
    const query = search.trim().toLowerCase();
    return quotes.filter(
      (quote) =>
        (activeStoreId === "ALL" || quote.storeId === activeStoreId) &&
        (!query ||
          [String(quote.quoteNumber), quote.customerName ?? "", quote.customerEmail, quote.status]
            .some((value) => value.toLowerCase().includes(query))),
    );
  }, [quotes, activeStoreId, search]);

  async function updateStatus(quote: Quote, status: Quote["status"]) {
    setWorkingId(quote.id);
    setError(null);
    try {
      const response = await fetch(`/api/quotes/${quote.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not update quote");
      const updatedQuote: Quote = { ...quote, status };
      setQuotes((current) => current.map((item) => item.id === quote.id ? updatedQuote : item));

      if (status === "ACCEPTED") {
        setConvertPromptQuote(updatedQuote);
      }
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not update quote");
    } finally {
      setWorkingId(null);
    }
  }

  function convertQuote(quote: Quote) {
    setConvertPromptQuote(quote);
  }

  async function confirmConvertQuote() {
    if (!convertPromptQuote) return;
    setIsConverting(true);
    setWorkingId(convertPromptQuote.id);
    setError(null);
    try {
      const response = await fetch(`/api/quotes/${convertPromptQuote.id}/convert`, { method: "POST" });
      const result = (await response.json()) as { id?: string; error?: string };
      if (!response.ok || !result.id) throw new Error(result.error || "Could not convert quote");
      setQuotes((current) =>
        current.map((item) =>
          item.id === convertPromptQuote.id ? { ...item, status: "CONVERTED" } : item,
        ),
      );
      setConvertPromptQuote(null);
      router.push(`/dashboard/orders/${result.id}`);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not convert quote");
      setConvertPromptQuote(null);
    } finally {
      setIsConverting(false);
      setWorkingId(null);
    }
  }

  async function sendQuote(quote: Quote) {
    setWorkingId(quote.id);
    setError(null);
    try {
      const response = await fetch(`/api/quotes/${quote.id}/send`, { method: "POST" });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not send quote");
      setQuotes((current) =>
        current.map((item) => item.id === quote.id ? { ...item, status: "SENT" } : item),
      );
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not send quote");
    } finally {
      setWorkingId(null);
    }
  }

  async function deleteQuote(quote: Quote) {
    if (!window.confirm(isEs ? "¿Eliminar esta cotización?" : "Delete this quote?")) return;
    setWorkingId(quote.id);
    try {
      const response = await fetch(`/api/quotes/${quote.id}`, { method: "DELETE" });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not delete quote");
      setQuotes((current) => current.filter((item) => item.id !== quote.id));
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not delete quote");
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <section className="min-w-0 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-950">{isEs ? "Cotizaciones" : "Quotes"}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {isEs ? "Prepara precios y conviértelos en pedidos cuando el cliente acepte." : "Prepare pricing and convert quotes to orders when customers accept."}
          </p>
        </div>
        <Link
          href={`/dashboard/orders/quotes/new${activeStoreId && activeStoreId !== "ALL" ? `?storeId=${encodeURIComponent(activeStoreId)}` : ""}`}
          className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 sm:w-auto"
        >
          <Plus className="h-4 w-4" />
          {isEs ? "Nueva cotización" : "New quote"}
        </Link>
      </div>

      {setupError || error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{setupError || error}</div>
      ) : null}

      <div className="flex w-full flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="w-full shrink-0 lg:w-52">
          <div className="relative">
            <Store className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <select
              value={activeStoreId}
              onChange={(event) => setActiveStoreId(event.target.value)}
              aria-label={isEs ? "Seleccionar tienda" : "Select store"}
              className="w-full appearance-none cursor-pointer rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm font-medium text-slate-700 shadow-2xs outline-none transition hover:bg-slate-50 focus:border-slate-400"
            >
              <option value="ALL">{isEs ? "Todas las tiendas" : "All Stores"}</option>
              {initialStores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name} {store.currency ? `(${store.currency})` : ""}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
        </div>

        <label className="relative w-full min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label={isEs ? "Buscar" : "Search"}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={isEs ? "Buscar cotización o cliente..." : "Search quote or customer..."}
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-10 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-slate-400"
          />
        </label>
      </div>

      <div className="overflow-x-auto overflow-y-visible rounded-[8px] border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[840px] divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-100/80 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-3.5 py-2.5">{isEs ? "Cotización" : "Quote"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Fecha" : "Date"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Cliente" : "Customer"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Correo" : "Email"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Teléfono" : "Phone"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Tienda" : "Store"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Válida hasta" : "Valid until"}</th>
              <th className="px-3.5 py-2.5">{isEs ? "Estado" : "Status"}</th>
              <th className="px-3.5 py-2.5 text-right">{isEs ? "Total" : "Total"}</th>
              <th className="px-3.5 py-2.5 text-right">{isEs ? "Acciones" : "Actions"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {visibleQuotes.map((quote) => {
              const store = initialStores.find((item) => item.id === quote.storeId);
              const quoteHref = `/dashboard/orders/quotes/${quote.id}`;
              return (
                <tr
                  key={quote.id}
                  onClick={() => router.push(quoteHref)}
                  className="cursor-pointer transition hover:bg-slate-50/70"
                >
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    <Link
                      href={quoteHref}
                      onClick={(event) => event.stopPropagation()}
                      className="hover:text-cyan-700 hover:underline"
                    >
                      #{quote.quoteNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                    {quote.createdAt ? new Date(quote.createdAt).toLocaleDateString(isEs ? "es" : "en") : "—"}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    {quote.customerName || "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {quote.customerEmail || "—"}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-700">
                    {quote.customerPhone || "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{store?.name ?? quote.storeId}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                    {quote.validUntil ? new Date(quote.validUntil).toLocaleDateString(isEs ? "es" : "en") : "—"}
                  </td>
                  <td className="px-4 py-3">
                    {(() => {
                      const statusConfig: Record<
                        Quote["status"],
                        { label: string; badgeClass: string }
                      > = {
                        DRAFT: {
                          label: isEs ? "Borrador" : "Draft",
                          badgeClass: "border-slate-200/80 bg-slate-100 text-slate-700",
                        },
                        SENT: {
                          label: isEs ? "Enviada" : "Sent",
                          badgeClass: "border-blue-200/80 bg-blue-50 text-blue-700",
                        },
                        ACCEPTED: {
                          label: isEs ? "Convertida" : "Converted",
                          badgeClass: "border-emerald-200/80 bg-emerald-50 text-emerald-700",
                        },
                        CONVERTED: {
                          label: isEs ? "Convertida" : "Converted",
                          badgeClass: "border-emerald-200/80 bg-emerald-50 text-emerald-700",
                        },
                        REJECTED: {
                          label: isEs ? "Rechazada" : "Rejected",
                          badgeClass: "border-rose-200/80 bg-rose-50 text-rose-700",
                        },
                        EXPIRED: {
                          label: isEs ? "Vencida" : "Expired",
                          badgeClass: "border-amber-200/80 bg-amber-100/90 text-amber-900",
                        },
                      };
                      const cfg = statusConfig[quote.status] ?? statusConfig.DRAFT;
                      return (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${cfg.badgeClass}`}
                        >
                          {cfg.label}
                        </span>
                      );
                    })()}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900">{quote.currency} {Number(quote.total).toFixed(2)}</td>
                  <td className="px-4 py-3 text-right" onClick={(event) => event.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      {quote.status !== "CONVERTED" ? (
                        <>
                          <button
                            disabled={workingId === quote.id}
                            onClick={() => sendQuote(quote)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 hover:text-cyan-700 disabled:opacity-50"
                            aria-label={
                              quote.status === "DRAFT"
                                ? isEs ? "Enviar cotización" : "Send quote"
                                : isEs ? "Reenviar cotización" : "Resend quote"
                            }
                            title={
                              quote.status === "DRAFT"
                                ? isEs ? "Enviar cotización" : "Send quote"
                                : isEs ? "Reenviar cotización" : "Resend quote"
                            }
                          >
                            <Mail className="h-4 w-4" />
                          </button>
                          <div
                            className="relative"
                            onBlur={(event) => {
                              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                                setOpenMenuId((current) => current === quote.id ? null : current);
                              }
                            }}
                          >
                            <button
                              type="button"
                              disabled={workingId === quote.id}
                              onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setMenuPosition({
                                  top: rect.bottom + 4,
                                  left: Math.max(8, rect.right - 176),
                                });
                                setOpenMenuId((current) => current === quote.id ? null : quote.id);
                              }}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                              aria-label={isEs ? "Más acciones" : "More actions"}
                              aria-expanded={openMenuId === quote.id}
                              aria-haspopup="menu"
                              title={isEs ? "Más acciones" : "More actions"}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                            {openMenuId === quote.id ? (
                              <div
                                role="menu"
                                style={{
                                  top: menuPosition?.top,
                                  left: menuPosition?.left,
                                }}
                                className="fixed z-[100] mt-1 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-left shadow-xl"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    router.push(quoteHref);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Pencil className="h-4 w-4 text-slate-500" />
                                  {isEs ? "Editar cotización" : "Edit quote"}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    window.open(`/dashboard/orders/quotes/${quote.id}/print?autoPrint=true`, "_blank", "noopener,noreferrer");
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Printer className="h-4 w-4 text-slate-500" />
                                  {isEs ? "Imprimir cotización" : "Print quote"}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={workingId === quote.id}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    void convertQuote(quote);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <ArrowRightLeft className="h-4 w-4 text-cyan-600" />
                                  {isEs ? "Convertir en pedido" : "Convert to order"}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={workingId === quote.id || quote.status === "REJECTED"}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    void updateStatus(quote, "REJECTED");
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <X className="h-4 w-4 text-amber-600" />
                                  {isEs ? "Rechazada" : "Rejected"}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={workingId === quote.id}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    void deleteQuote(quote);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                >
                                  <Trash2 className="h-4 w-4" />
                                  {isEs ? "Eliminar cotización" : "Delete quote"}
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visibleQuotes.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-12 text-center">
                  <FileText className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-sm text-slate-500">{isEs ? "No hay cotizaciones." : "No quotes found."}</p>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {convertPromptQuote ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
          onClick={() => {
            if (!isConverting) setConvertPromptQuote(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="convert-quote-modal-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-50 text-cyan-700">
                  <ArrowRightLeft className="h-4 w-4" />
                </div>
                <div>
                  <h2 id="convert-quote-modal-title" className="text-base font-semibold text-slate-950">
                    {isEs ? "Convertir cotización en pedido" : "Convert quote to order"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    #{convertPromptQuote.quoteNumber} · {convertPromptQuote.customerName || convertPromptQuote.customerEmail}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isConverting}
                onClick={() => setConvertPromptQuote(null)}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                aria-label={isEs ? "Cerrar" : "Close"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <p className="text-sm leading-relaxed text-slate-600">
                {isEs
                  ? "¿Deseas convertir esta cotización en un pedido ahora? Se creará un pedido pendiente de pago y se descontará el inventario de los productos incluidos."
                  : "Would you like to convert this quote into an order now? An unpaid order will be created and inventory will be deducted for the included products."}
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isConverting}
                  onClick={() => setConvertPromptQuote(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  {isEs ? "No" : "No"}
                </button>
                <button
                  type="button"
                  disabled={isConverting}
                  onClick={() => void confirmConvertQuote()}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {isConverting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {isEs ? "Convirtiendo..." : "Converting..."}
                    </>
                  ) : (
                    isEs ? "Sí" : "Yes"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
