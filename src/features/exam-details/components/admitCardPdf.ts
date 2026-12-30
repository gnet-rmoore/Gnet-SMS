/**
 * Generates a PDF admit-card table for an exam.
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
export type IssuedAdmitCard = {
  id: string;
  studentId: string;
  studentName: string;
  seatNumber: string;
  venueName: string;
  code: string;
  issuedAt?: string | Date | null;
  issueVersion?: number | null;
};

export async function generateAdmitCardPdf(
  cards: IssuedAdmitCard[],
  details: {
    schoolName: string;
    examTitle: string;
    startsAt: string | Date;
    endsAt: string | Date;
  }
): Promise<Blob> {
  const QRCode = (await import("qrcode")).default;
  const doc = new jsPDF("l", "mm", "a5");
  const start = new Date(details.startsAt);
  const end = new Date(details.endsAt);

  for (const [index, card] of cards.entries()) {
    if (index) doc.addPage("a5", "l");
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, 210, 148, "F");
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 27, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(10);
    doc.text(details.schoolName || "School", 12, 10);
    doc.setFontSize(16);
    doc.text("EXAM ADMIT CARD", 12, 20);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.text(details.examTitle, 12, 40, { maxWidth: 130 });
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Sitting: ${Number.isNaN(start.getTime()) ? "—" : start.toLocaleString()} – ${Number.isNaN(end.getTime()) ? "—" : end.toLocaleTimeString()}`,
      12,
      49,
      { maxWidth: 130 }
    );

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.text("STUDENT", 12, 66);
    doc.setFontSize(14);
    doc.text(card.studentName, 12, 74, { maxWidth: 125 });
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`Student ID: ${card.studentId}`, 12, 84, { maxWidth: 125 });
    doc.text("VENUE", 12, 101);
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(card.venueName, 12, 109, { maxWidth: 120 });
    doc.text(`Seat ${card.seatNumber}`, 12, 122);
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    const issuedLabel = card.issuedAt
      ? new Date(card.issuedAt).toLocaleString()
      : "—";
    doc.text(
      `Issue ${card.issueVersion || 1} · Issued ${issuedLabel}${Number.isNaN(start.getTime()) ? "" : ` · Sitting ${start.toLocaleDateString()}`}`,
      12,
      130,
      { maxWidth: 135 }
    );
    doc.text("Present this card at check-in. Clearance is revalidated at entry.", 12, 139);

    const qr = await QRCode.toDataURL(card.code, {
      errorCorrectionLevel: "H",
      margin: 1,
      width: 240,
    });
    doc.addImage(qr, "PNG", 155, 55, 42, 42);
    // Print the full check-in code in monospace under the QR: the QR alone is
    // useless when the scanner or camera is unavailable (S-12).
    doc.setFont("courier", "bold");
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    const codeLines = doc.splitTextToSize(card.code, 42);
    doc.text(codeLines, 176, 102, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(`Card ${card.id.slice(-8).toUpperCase()}`, 176, 114, { align: "center" });
  }
  return doc.output("blob");
}
