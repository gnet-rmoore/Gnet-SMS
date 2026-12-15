import React from "react";
import { BarChart3, Download, Table2 } from "lucide-react";
import { downloadCsv } from "../lib/reportCsv";

type Props = {
  title: string;
  takeaway?: string;
  caption?: string;
  chart: React.ReactNode;
  table?: React.ReactNode;
  csvRows?: Array<Record<string, unknown>>;
  csvName?: string;
  state?: "ready" | "loading" | "empty" | "error";
  errorMessage?: string;
};

export function ReportChartFrame({
  title,
  takeaway,
  caption,
  chart,
  table,
  csvRows,
  csvName,
  state = "ready",
  errorMessage,
}: Props) {
  const [showTable, setShowTable] = React.useState(false);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-extrabold tracking-tight text-slate-900">{title}</h3>
          {takeaway ? (
            <p className="mt-1 text-sm font-medium leading-relaxed text-slate-600">{takeaway}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {table ? (
            <button
              type="button"
              onClick={() => setShowTable((value) => !value)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
              aria-pressed={showTable}
            >
              <Table2 className="h-3.5 w-3.5" />
              {showTable ? "Chart" : "Table"}
            </button>
          ) : null}
          {csvRows?.length ? (
            <button
              type="button"
              onClick={() => downloadCsv(csvName || title, csvRows)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-4">
        {state === "loading" ? (
          <div className="h-56 animate-pulse rounded-xl bg-slate-100" />
        ) : state === "empty" ? (
          <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 text-center">
            <BarChart3 className="h-7 w-7 text-slate-300" />
            <p className="mt-2 text-sm font-bold text-slate-600">No data for this scope</p>
            <p className="text-xs text-slate-500">Try another period or clear a filter.</p>
          </div>
        ) : state === "error" ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
            {errorMessage || "This chart could not be loaded."}
          </div>
        ) : showTable && table ? (
          table
        ) : (
          <div className="h-64" role="img" aria-label={takeaway || title}>
            {chart}
          </div>
        )}
        {table && !showTable ? <div className="sr-only">{table}</div> : null}
      </div>

      {caption ? (
        <p className="mt-3 text-xs leading-relaxed text-slate-500">{caption}</p>
      ) : null}
    </section>
  );
}

export function ReportMiniTable({
  headers,
  rows,
  empty = "No records",
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
  empty?: string;
}) {
  const isNumeric = (value: React.ReactNode): boolean => {
    if (typeof value === "number") return true;
    return (
      typeof value === "string" &&
      /^-?[\d,]+(\.\d+)?%?$/.test(value.trim())
    );
  };
  const numericColumns = headers.map(
    (_, columnIndex) =>
      rows.length > 0 &&
      rows.every(
        (row) =>
          row[columnIndex] == null || row[columnIndex] === "" || isNumeric(row[columnIndex])
      )
  );
  return (
    <div className="max-h-72 overflow-auto rounded-xl border border-slate-100">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-slate-50 text-slate-500">
          <tr>
            {headers.map((header, columnIndex) => (
              <th
                key={`${header}-${columnIndex}`}
                className={`px-3 py-2 font-bold uppercase tracking-wide ${
                  numericColumns[columnIndex] ? "text-right" : ""
                }`}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={headers.length} className="px-3 py-6 text-center text-slate-500">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr key={index}>
                {row.map((value, cellIndex) => (
                  <td
                    key={cellIndex}
                    className={`px-3 py-2 ${
                      numericColumns[cellIndex]
                        ? "text-right font-mono tabular-nums text-slate-800"
                        : "text-slate-700"
                    }`}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
