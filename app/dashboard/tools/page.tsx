import { DataToolsView } from "./data-tools-view";

type ToolsPageProps = {
  searchParams?: Promise<{ tab?: string }>;
};

export default async function ToolsPage({ searchParams }: ToolsPageProps) {
  const resolved = searchParams ? await searchParams : undefined;
  const initialTab = resolved?.tab === "export" ? "export" : "import";
  return <DataToolsView initialTab={initialTab} />;
}
