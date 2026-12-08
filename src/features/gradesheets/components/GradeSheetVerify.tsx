import React from "react";
import type { GradeSheetData } from "../types";

/**
 * Small QR verification block shared by grade sheet templates.
 * The QR encodes the public verification URL issued by the academic service.
 */
export function GradeSheetVerify({
  verification,
}: {
  verification?: GradeSheetData["verification"];
}) {
  if (!verification) return null;
  const target = verification.url || verification.code;
  if (!verification.qrDataUrl && !target) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "3mm" }}>
      {verification.qrDataUrl ? (
        <img
          src={verification.qrDataUrl}
          alt=""
          style={{ width: "18mm", height: "18mm", display: "block" }}
        />
      ) : null}
      <div style={{ fontSize: "7.5pt", lineHeight: 1.35, wordBreak: "break-all" }}>
        <b>Scan to verify</b>
        <br />
        {target}
      </div>
    </div>
  );
}
