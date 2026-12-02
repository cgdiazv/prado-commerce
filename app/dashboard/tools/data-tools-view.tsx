"use client";

import { useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { ImportTablesPanel } from "./import-tables-panel";
import { ExportTablesPanel } from "./export-tables-panel";

type ToolsTab = "import" | "export";

export function DataToolsView({ initialTab = "import" }: { initialTab?: ToolsTab }) {
  const { language } = useLanguage();
  const isEs = language === "es";
  const [activeTab, setActiveTab] = useState<ToolsTab>(initialTab);

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
          {isEs ? "Herramientas de datos" : "Data tools"}
        </h1>
        <p className="mt-1 max-w-xl text-sm text-slate-500">
          {isEs
            ? "Importa y exporta los datos de tus tablas para migraciones, copias de seguridad y actualizaciones masivas."
            : "Import and export your table data for migrations, backups, and bulk updates."}
        </p>
      </div>

      {/* Horizontal Tabs */}
      <div className="border-b border-slate-200">
        <nav className="-mb-px flex flex-wrap gap-2" aria-label="Data tools tabs">
          {(
            [
              {
                id: "import",
                label: isEs ? "Importar tablas" : "Import tables",
              },
              {
                id: "export",
                label: isEs ? "Exportar tablas" : "Export tables",
              },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition cursor-pointer ${
                  isActive
                    ? "border-slate-900 text-slate-900"
                    : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Active Tab Content */}
      <div>
        {activeTab === "import" ? <ImportTablesPanel /> : <ExportTablesPanel />}
      </div>
    </section>
  );
}
