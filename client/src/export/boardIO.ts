import type { BoardJson } from "../../../shared/board";

export function sanitizeSlug(title: string): string {
  return (
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "ece_board"
  );
}

/** Validates an imported board JSON object and returns a clean BoardJson or throws a friendly error. */
export function parseImportedBoardJson(rawText: string): { board: BoardJson; title?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Invalid JSON file. Could not parse contents.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("JSON must contain a board object.");
  }

  const obj = parsed as Record<string, unknown>;
  // Support both raw BoardJson and wrapped { title, boardJson } exports
  const maybeTitle = typeof obj.title === "string" ? obj.title : undefined;
  const candidate = (obj.boardJson && typeof obj.boardJson === "object"
    ? obj.boardJson
    : obj) as Record<string, unknown>;

  const boardMeta = candidate.board as Record<string, unknown> | undefined;
  const widthMm =
    boardMeta && typeof boardMeta.widthMm === "number" && Number.isFinite(boardMeta.widthMm)
      ? Math.min(300, Math.max(20, boardMeta.widthMm))
      : 82;
  const heightMm =
    boardMeta && typeof boardMeta.heightMm === "number" && Number.isFinite(boardMeta.heightMm)
      ? Math.min(300, Math.max(20, boardMeta.heightMm))
      : 56;
  const gridMm =
    boardMeta && typeof boardMeta.gridMm === "number" && Number.isFinite(boardMeta.gridMm)
      ? boardMeta.gridMm
      : 1.27;

  const solderMaskColor =
    boardMeta &&
    typeof boardMeta.solderMaskColor === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(boardMeta.solderMaskColor)
      ? boardMeta.solderMaskColor
      : undefined;
  const silkscreenText =
    boardMeta && typeof boardMeta.silkscreenText === "string"
      ? boardMeta.silkscreenText.slice(0, 40)
      : undefined;

  if (!Array.isArray(candidate.components)) {
    throw new Error("Invalid board JSON: missing 'components' array.");
  }

  const validTraces = Array.isArray(candidate.traces)
    ? (candidate.traces as BoardJson["traces"]).filter(
        (tr) =>
          tr &&
          typeof tr.id === "string" &&
          (tr.layer === "top" || tr.layer === "bottom") &&
          typeof tr.widthMm === "number" &&
          Number.isFinite(tr.widthMm) &&
          Array.isArray(tr.points) &&
          tr.points.length >= 2 &&
          tr.points.every(
            (p) => p && typeof p.x === "number" && Number.isFinite(p.x) && typeof p.y === "number" && Number.isFinite(p.y)
          )
      )
    : [];

  const validVias = Array.isArray(candidate.vias)
    ? (candidate.vias as BoardJson["vias"]).filter(
        (v) =>
          v &&
          typeof v.id === "string" &&
          typeof v.x === "number" &&
          Number.isFinite(v.x) &&
          typeof v.y === "number" &&
          Number.isFinite(v.y) &&
          typeof v.outerDiameterMm === "number" &&
          typeof v.drillDiameterMm === "number"
      )
    : [];

  const board: BoardJson = {
    schemaVersion: 1,
    units: "mm",
    board: {
      widthMm,
      heightMm,
      gridMm: Number.isFinite(gridMm) && gridMm >= 0 ? gridMm : 1.27,
      layers: 2,
      ...(solderMaskColor ? { solderMaskColor } : {}),
      ...(silkscreenText !== undefined ? { silkscreenText } : {}),
    },
    components: candidate.components as BoardJson["components"],
    traces: validTraces,
    vias: validVias,
  };

  for (const comp of board.components) {
    if (
      !comp ||
      typeof comp.id !== "string" ||
      typeof comp.catalogSlug !== "string" ||
      typeof comp.x !== "number" ||
      !Number.isFinite(comp.x) ||
      typeof comp.y !== "number" ||
      !Number.isFinite(comp.y) ||
      !comp.footprint ||
      !Array.isArray(comp.footprint.pads) ||
      !comp.footprint.pads.every(
        (p) =>
          p &&
          typeof p.id === "string" &&
          typeof p.x === "number" &&
          Number.isFinite(p.x) &&
          typeof p.y === "number" &&
          Number.isFinite(p.y)
      )
    ) {
      throw new Error("Invalid component or pad entry inside JSON file.");
    }
  }

  return { board, title: maybeTitle };
}

export function exportBoardJson(board: BoardJson, title: string): string {
  const filename = `${sanitizeSlug(title)}.json`;
  const payload = {
    title,
    exportedAt: new Date().toISOString(),
    app: "ECE Studio",
    boardJson: board,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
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

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
