import type { BoardJson } from "../../../shared/board";
import { sanitizeSlug } from "./boardIO";

function csvCell(val: string | number): string {
  const s = String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerCsvDownload(csv: string, filename: string): string {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return filename;
}

export function generateBomCsv(board: BoardJson): string {
  const groups = new Map<
    string,
    { part: string; value: string; refs: string[]; size: string }
  >();

  for (const comp of board.components) {
    const key = `${comp.catalogSlug}|${comp.value}`;
    const existing = groups.get(key);
    if (existing) {
      existing.refs.push(comp.ref);
    } else {
      groups.set(key, {
        part: comp.catalogSlug,
        value: comp.value,
        refs: [comp.ref],
        size: `${comp.footprint.widthMm}x${comp.footprint.heightMm} mm`,
      });
    }
  }

  const rows: string[] = [
    ["Item", "Designators", "Part", "Value", "Footprint", "Qty"].map(csvCell).join(","),
  ];

  let idx = 1;
  for (const g of groups.values()) {
    rows.push(
      [idx++, g.refs.join(" "), g.part, g.value, g.size, g.refs.length]
        .map(csvCell)
        .join(",")
    );
  }
  return rows.join("\n") + "\n";
}

export function generateCplCsv(board: BoardJson): string {
  const bh = board.board.heightMm;
  const rows: string[] = [
    ["Designator", "Val", "Package", "Mid X", "Mid Y", "Rotation", "Layer"]
      .map(csvCell)
      .join(","),
  ];

  for (const comp of board.components) {
    rows.push(
      [
        comp.ref,
        comp.value,
        comp.catalogSlug,
        `${comp.x.toFixed(2)}mm`,
        `${(bh - comp.y).toFixed(2)}mm`,
        comp.rotation,
        comp.side === "bottom" ? "Bottom" : "Top",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return rows.join("\n") + "\n";
}

export function exportBomCsv(board: BoardJson, title: string): string {
  return triggerCsvDownload(generateBomCsv(board), `${sanitizeSlug(title)}_BOM.csv`);
}

export function exportCplCsv(board: BoardJson, title: string): string {
  return triggerCsvDownload(generateCplCsv(board), `${sanitizeSlug(title)}_CPL.csv`);
}
