import React from "react";
import type { GradeSheetData } from "../types";
import { fmtNum } from "../assembleGradeSheet";
import { getOfficialSignatureUrl } from "../../../lib/userSignature";
import { DASH, has, isNum, type PreparedSheet } from "../templateHelpers";
import { GradeSheetVerify } from "./GradeSheetVerify";

/* Class names here are styled by each template's own scoped CSS (.gs-heritage,
   .gs-transcript, .gs-register). Nothing in this file touches global styles. */

type School = GradeSheetData["school"];
type Sig = { name?: string | null; signatureUrl?: string | null } | null | undefined;

export function SchoolMark({ school }: { school: School }) {
  return (
    <div className="mark">
      {school.logoUrl ? <img src={school.logoUrl} alt="" /> : <span>{school.crestInitials || "SC"}</span>}
    </div>
  );
}

/**
 * Faint tenant-logo watermark behind a grade sheet page.
 * The page element must be `position: relative; isolation: isolate` (see
 * styles/watermark.css) so the mark stays behind the printed content.
 */
export function SheetWatermark({ school }: { school: School }) {
  if (!school.logoUrl) return null;
  return (
    <div
      className="gs-watermark"
      aria-hidden="true"
      style={
        {
          opacity: school.watermarkOpacity ?? 0.08,
          "--wm-size": `${school.watermarkSize ?? 72}%`,
        } as React.CSSProperties
      }
    >
      <img src={school.logoUrl} alt="" />
    </div>
  );
}

export function Score({
  value,
  threshold,
  color,
}: {
  value: number | null;
  threshold: number;
  color?: string;
}) {
  if (!isNum(value)) return <span className="na">{DASH}</span>;
  const fail = value < threshold;
  return (
    <span className={fail ? "sc fail" : "sc"} style={color ? { color } : undefined}>
      {fmtNum(value)}
    </span>
  );
}

export function MarksTable({ p, serial }: { p: PreparedSheet; serial?: boolean }) {
  // Wider assessment columns so a real label ("Midterm", "End-of-Term") fits.
  const aw = p.assessments.length > 4 ? 14 : p.assessments.length > 2 ? 22 : 30;
  const lead = (serial ? 1 : 0) + 1 + p.assessments.length;
  const cols =
    lead + 2 + (p.hasPosition ? 1 : 0) + (p.hasRemark ? 1 : 0);
  return (
    <table className="marks" style={{ ["--aw" as string]: `${aw}mm` } as React.CSSProperties}>
      <thead>
        <tr>
          {serial ? <th scope="col" className="c-no">No.</th> : null}
          <th scope="col" className="c-subj">Subject</th>
          {p.assessments.map((a, i) => (
            <th scope="col" className="c-as" key={`${a.id}-${i}`} title={a.label}>
              {a.shortLabel}
            </th>
          ))}
          <th scope="col" className="c-tot">Total %</th>
          <th scope="col" className="c-gr">Grade</th>
          {p.hasPosition ? <th scope="col" className="c-pos">Rank in class</th> : null}
          {p.hasRemark ? <th scope="col" className="c-rem">Remark</th> : null}
        </tr>
      </thead>
      <tbody>
        {p.rows.length === 0 ? (
          <tr className="empty">
            <td colSpan={cols}>No subject results have been recorded for this period.</td>
          </tr>
        ) : (
          p.rows.map((r, i) => (
            <tr key={`${r.subject.name}-${i}`}>
              {serial ? <td className="c-no">{i + 1}</td> : null}
              <td className="c-subj">
                <span className="subj-name">{r.subject.name}</span>
                {r.subject.code ? <span className="subj-code">{r.subject.code}</span> : null}
              </td>
              {r.scores.map((s, j) => (
                <td className="c-as" key={`${p.assessments[j].id}-${j}`}>
                  <Score value={s} threshold={p.passThreshold} />
                </td>
              ))}
              <td className="c-tot">
                <Score value={r.total} threshold={p.passThreshold} color={p.toneFor(r.total)} />
              </td>
              <td className="c-gr">
                {r.letter ? (
                  <span className="letter" style={{ color: p.toneFor(r.total) }}>
                    {r.letter}
                  </span>
                ) : (
                  <span className="na">{DASH}</span>
                )}
              </td>
              {p.hasPosition ? <td className="c-pos">{r.position ?? DASH}</td> : null}
              {p.hasRemark ? <td className="c-rem">{r.remark ?? DASH}</td> : null}
            </tr>
          ))
        )}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={serial ? 2 : 1}>Overall average</th>
          {p.assessments.map((a, j) => (
            <td className="c-as" key={`${a.id}-avg-${j}`}>
              {/* Same treatment as the assessment marks above: plain ink,
                  underlined below the pass mark. */}
              <Score value={p.assessmentAverages[j] ?? null} threshold={p.passThreshold} />
            </td>
          ))}
          <td className="c-tot">
            <Score value={p.average} threshold={p.passThreshold} color={p.toneFor(p.average)} />
          </td>
          <td className="c-gr">
            <span className="letter" style={{ color: p.toneFor(p.average) }}>
              {p.overallGrade ?? DASH}
            </span>
          </td>
          {p.hasPosition ? <td className="c-pos" /> : null}
          {p.hasRemark ? <td className="c-rem">{p.overallRemark ?? DASH}</td> : null}
        </tr>
      </tfoot>
    </table>
  );
}

export function TableNote({ p }: { p: PreparedSheet }) {
  return (
    <p className="table-note">
      All scores are percentages. Underlined scores are below the pass mark of {p.passThreshold}%.
      {p.abbreviations.length > 0
        ? ` Key: ${p.abbreviations.map((a) => `${a.shortLabel} = ${a.label}`).join(" · ")}.`
        : ""}
    </p>
  );
}

export function Kpis({ p }: { p: PreparedSheet }) {
  return (
    <div className="kpis">
      {p.kpis.map((k) => (
        <div className="kpi" key={k.key}>
          <div className="kpi-label">{k.label}</div>
          <div className="kpi-value">{k.value}</div>
          {k.sub ? <div className="kpi-sub">{k.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function Legend({ p }: { p: PreparedSheet }) {
  if (p.legend.length === 0) return null;
  return (
    <ul className="legend" aria-label="Grading key">
      {p.legend.map((b, i) => (
        <li className="band" key={`${b.letter}-${i}`}>
          <b>{b.letter}</b>
          <span className="rng">
            {b.min}–{b.max}
          </span>
          {b.remark ? <span className="rm">{b.remark}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function Remarks({ p }: { p: PreparedSheet }) {
  return (
    <div className="notes">
      <div className="note">
        <div className="note-label">Educator’s remark</div>
        <div className="note-text">{p.educatorRemark ?? DASH}</div>
      </div>
      <div className="note">
        <div className="note-label">Principal’s remark</div>
        <div className="note-text">{p.principalRemark ?? DASH}</div>
      </div>
    </div>
  );
}

export function SignatureLine({ role, sig }: { role: string; sig: Sig }) {
  const signatureUrl = getOfficialSignatureUrl(sig);
  return (
    <div className="sig">
      <div className="sig-box">
        {signatureUrl ? <img src={signatureUrl} alt={`${role} signature`} /> : null}
      </div>
      <div className="sig-line" />
      <div className="sig-role">{role}</div>
      {has(sig?.name) ? <div className="sig-name">{sig.name.trim()}</div> : null}
    </div>
  );
}

/** A dashed placeholder for a physical stamp. Never draws a fake seal. */
export function StampArea() {
  return (
    <div className="stamp">
      <span>School stamp</span>
    </div>
  );
}

/** Single adapter point for the shared QR block. */
export function VerifyBlock({ verification }: { verification: GradeSheetData["verification"] }) {
  if (!verification) return null;
  return (
    <div className="verify">
      <GradeSheetVerify verification={verification} />
    </div>
  );
}
