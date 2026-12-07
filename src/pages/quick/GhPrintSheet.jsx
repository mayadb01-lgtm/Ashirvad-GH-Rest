// Guest House day report on A4 paper (browser print). Rendered into <body> only while printing; the rest of the app is
// hidden by the print CSS.
// Page 1 = the same layout as the hotel's paper day-end sheet (ROOM / ID / PAX / TYPE / RATE / DAY / IN / OUT / REMARK /
// NIGHT / IN / OUT / REMARK, then CASH / UPI / DUE / CARD boxes and PENDING JAMA). Page 2 = guest details.
// Grand totals only when totals are shown.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { BUSINESS } from "../../business";

dayjs.extend(customParseFormat);
// day keys are DD-MM-YYYY (some old rows YYYY-MM-DD)
const dmy = (d) => {
  const x = dayjs(d, ["DD-MM-YYYY", "YYYY-MM-DD"], true);
  return x.isValid() ? x : dayjs(d);
};

const inr = (v) => `₹${Math.round(Number(v) || 0).toLocaleString("en-IN")}`;

const CSS = `
@media screen { .gh-a4 { display: none; } }
@media print {
  @page { size: A4 landscape; margin: 8mm; }
  body > *:not(.gh-a4) { display: none !important; }
  html, body { background: #fff !important; }
  .gh-a4 { display: block; color: #000; font: 11px/1.35 Arial, Helvetica, sans-serif; }
  .gh-a4 h1 { font-size: 18px; margin: 0; }
  .gh-a4 h2 { font-size: 13px; margin: 14px 0 4px; border-bottom: 1.5px solid #000; padding-bottom: 2px; }
  .gh-a4 .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 6px; }
  .gh-a4 table { width: 100%; border-collapse: collapse; }
  .gh-a4 th, .gh-a4 td { border: 1px solid #555; padding: 3px 5px; text-align: left; vertical-align: top; }
  .gh-a4 th { background: #eee !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-size: 10px; }
  .gh-a4 td.r, .gh-a4 th.r { text-align: right; white-space: nowrap; }
  .gh-a4 tr { page-break-inside: avoid; }
  .gh-a4 .muted { color: #444; }
  .gh-a4 .sum { width: 60%; margin-top: 4px; }
  .gh-a4 .bold td { font-weight: 700; }
  .gh-a4 .sign { display: flex; justify-content: space-between; margin-top: 40px; }
  .gh-a4 .sign div { border-top: 1px solid #000; width: 40%; text-align: center; padding-top: 3px; }
  .gh-a4 .foot { margin-top: 10px; font-size: 9px; color: #444; }
  .gh-a4 .page2 { page-break-before: always; }
  .gh-a4 .pp-head { display: flex; align-items: stretch; gap: 8px; margin-bottom: 6px; }
  .gh-a4 .pp-head .brand { flex: 1.2; display: flex; flex-direction: column; justify-content: center; }
  .gh-a4 .pp-head .brand b { font-size: 22px; letter-spacing: .5px; }
  .gh-a4 .pp-head table { width: auto; flex: 1; }
  .gh-a4 .pp-head td, .gh-a4 .pp-head th { padding: 3px 8px; font-size: 12px; text-align: center; }
  .gh-a4 .pp-head td.v { font-weight: 700; min-width: 70px; }
  .gh-a4 .grid th, .gh-a4 .grid td { padding: 2px 4px; font-size: 10.5px; height: 17px; }
  .gh-a4 .grid th { text-align: center; }
  .gh-a4 .grid td.c { text-align: center; }
  .gh-a4 .grid td.n { border-left: 2px solid #000; }
  .gh-a4 .grid th.n { border-left: 2px solid #000; }
  .gh-a4 .boxes { display: flex; gap: 6px; margin-top: 6px; align-items: flex-start; }
  .gh-a4 .boxes > div { flex: 1; }
  .gh-a4 .boxes > div.jama { flex: 1.6; }
  .gh-a4 .boxes th { text-align: center; background: #555 !important; color: #fff; }
  .gh-a4 .boxes td { height: 16px; padding: 1px 4px; font-size: 10.5px; }
  .gh-a4 .boxes tr.tot td { font-weight: 700; border-top: 2px solid #000; }
}`;

const modeOf = (r) => (Array.isArray(r.split) && r.split.length ? r.split.map((x) => `${x.mode} ${inr(x.amount)}`).join(" + ") : r.modeOfPayment === "UnPaid" ? "Unpaid" : r.modeOfPayment || "—");

// money of one room line by mode (split rows give each part to its own box)
const partsOf = (r) => {
  const rate = Number(r.rate) || 0;
  if (Array.isArray(r.split) && r.split.length) return r.split.filter((x) => Number(x.amount) > 0).map((x) => ({ mode: x.mode, amount: Number(x.amount) }));
  return [{ mode: r.modeOfPayment || "UnPaid", amount: rate }];
};
// paper boxes: CASH / UPI (PPS) / DUE (unpaid) / CARD (Card, PPC)
const BOX_OF = { Cash: "cash", PPS: "upi", PP: "upi", UnPaid: "due", Card: "card", PPC: "card" };
const BOXES = [
  ["cash", "CASH"],
  ["upi", "UPI"],
  ["due", "DUE"],
  ["card", "CARD"],
];
const amt = (v) => (Number(v) ? Math.round(Number(v)).toLocaleString("en-IN") : "");
const typeMark = (t) => (t ? String(t).slice(0, 1).toUpperCase() : "");

const GhPrintSheet = ({ open, onDone, date, draft, periods, summary, showTotals, rooms, status, printedBy }) => {
  useEffect(() => {
    if (!open) return undefined;
    const after = () => onDone();
    window.addEventListener("afterprint", after);
    const t = setTimeout(() => window.print(), 150); // let the sheet render first
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", after);
    };
  }, [open, onDone]);

  if (!open) return null;

  const rows = Object.entries(draft.rooms || {})
    .map(([k, r]) => {
      const [p, roomNo] = k.split("|");
      return { ...r, period: p, roomNo };
    })
    .filter((r) => Number(r.rate) > 0 || String(r.fullname || "").trim())
    .sort((a, b) => periods.findIndex((x) => x.key === a.period) - periods.findIndex((x) => x.key === b.period) || Number(a.roomNo) - Number(b.roomNo));
  const label = (k) => periods.find((x) => x.key === k)?.label || k;
  const modeRows = (m) => Object.entries(m || {}).sort((a, b) => b[1].amt - a[1].amt);

  /* ---- page 1: paper layout ---- */
  const at = (p, no) => {
    const r = (draft.rooms || {})[`${p}|${no}`];
    return r && (Number(r.rate) > 0 || String(r.fullname || "").trim()) ? r : null;
  };
  const roomList = (rooms || []).length ? rooms : [...new Set(rows.map((r) => r.roomNo))].map((n) => ({ roomNumber: n }));
  const lines = [];
  roomList.forEach((rm) => {
    const no = rm.roomNumber;
    lines.push({ no, rm, d: at("day", no), n: at("night", no) });
    if (at("extraDay", no) || at("extraNight", no)) lines.push({ no, rm, d: at("extraDay", no), n: at("extraNight", no), extra: true });
  });
  // rooms not in the room list (old data) still print
  rows
    .filter((r) => !roomList.some((rm) => String(rm.roomNumber) === String(r.roomNo)))
    .forEach((r) => lines.push({ no: r.roomNo, rm: {}, d: r.period.endsWith("ay") ? r : null, n: r.period.endsWith("ight") ? r : null, extra: r.period.startsWith("extra") }));
  const box = { cash: [], upi: [], due: [], card: [] };
  rows.forEach((r) =>
    partsOf(r).forEach((x) => box[BOX_OF[x.mode] || "due"].push({ room: r.roomNo, amount: x.amount, note: BOX_OF[x.mode] === "card" && x.mode !== "Card" ? x.mode : "" }))
  );
  const boxSum = (k) => box[k].reduce((t, x) => t + x.amount, 0);
  const boxRows = Math.max(6, ...BOXES.map(([k]) => box[k].length), (draft.jama || []).length);
  const saleTotal = rows.reduce((t, r) => t + (Number(r.rate) || 0), 0);
  const filledRooms = rows.filter((r) => Number(r.rate) > 0).length; // paper "Total Room" = room lines (day + night)
  const remark = (r) => (r ? modeOf(r) : "");
  const cells = (r, cls) => [
    <td key="a" className={`r ${cls || ""}`}>{r ? amt(r.rate) : ""}</td>,
    <td key="i" className="c">{r?.checkInTime || ""}</td>,
    <td key="o" className="c">{r?.checkOutTime || ""}</td>,
    <td key="m">{remark(r)}</td>,
  ];

  return createPortal(
    <div className="gh-a4">
      <style>{CSS}</style>
      <div className="pp-head">
        <div className="brand">
          <b>{BUSINESS.shortName || BUSINESS.name}</b>
        </div>
        <table>
          <tbody>
            <tr>
              <th>Date</th>
              <th>Total Amount</th>
            </tr>
            <tr>
              <td className="v">{dmy(date).format("D/M/YY")}</td>
              <td className="v">{showTotals ? amt(saleTotal) : ""}</td>
            </tr>
            <tr>
              <th />
              <th>Total Room</th>
            </tr>
            <tr>
              <td />
              <td className="v">{String(filledRooms).padStart(2, "0")}</td>
            </tr>
          </tbody>
        </table>
        <table>
          <tbody>
            <tr>
              <th>Total</th>
              <th>Cash</th>
              <th>UPI</th>
              <th>Due</th>
              <th>Card</th>
            </tr>
            <tr>
              <td className="v">{showTotals ? amt(saleTotal) : ""}</td>
              {BOXES.map(([k]) => (
                <td key={k} className="v">
                  {amt(boxSum(k)) || "Nil"}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>ROOM</th>
            <th>ID</th>
            <th>PAX</th>
            <th>TYPE</th>
            <th>RATE</th>
            <th>DAY</th>
            <th>IN</th>
            <th>OUT</th>
            <th>REMARK</th>
            <th className="n">NIGHT</th>
            <th>IN</th>
            <th>OUT</th>
            <th>REMARK</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const g = l.d || l.n;
            return (
              <tr key={i}>
                <td className="c">
                  <b>{l.no}</b>
                  {l.extra ? " +" : ""}
                </td>
                <td className="c">{typeMark(g?.type)}</td>
                <td className="c">{g?.noOfPeople || ""}</td>
                <td className="c">{l.rm.roomType || ""}</td>
                <td className="r">{l.rm.roomCost ? `${l.rm.roomCost}/-` : ""}</td>
                {cells(l.d)}
                {cells(l.n, "n")}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="boxes">
        {BOXES.map(([k, title]) => (
          <div key={k}>
            <table>
              <thead>
                <tr>
                  <th colSpan={2}>{title}</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: boxRows }, (_, i) => box[k][i] || null).map((x, i) => (
                  <tr key={i}>
                    <td style={{ width: "38%" }}>{x ? `${x.room}${x.note ? ` ${x.note}` : ""}` : ""}</td>
                    <td className="r">{x ? amt(x.amount) : ""}</td>
                  </tr>
                ))}
                <tr className="tot">
                  <td />
                  <td className="r">{amt(boxSum(k))}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ))}
        <div className="jama">
          <table>
            <thead>
              <tr>
                <th colSpan={4}>PENDING JAMA</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: boxRows }, (_, i) => (draft.jama || [])[i] || null).map((j, i) => (
                <tr key={i}>
                  <td>{j?.createDate ? dmy(j.createDate).format("D/M") : ""}</td>
                  <td>{j?.roomNo || ""}</td>
                  <td className="r">{j ? amt(j.rate) : ""}</td>
                  <td>{j ? modeOf({ ...j, modeOfPayment: j.modeOfPayment || "Cash" }) : ""}</td>
                </tr>
              ))}
              <tr className="tot">
                <td colSpan={2} />
                <td className="r">{amt((draft.jama || []).reduce((t, j) => t + (Number(j.rate) || 0), 0))}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="foot">
        {status?.by ? `Submitted by ${status.by}${status?.at ? ` at ${dayjs(status.at).format("hh:mm A")}` : ""}` : "Not submitted yet (draft)"} · Printed by {printedBy || "—"} on{" "}
        {dayjs().format("DD-MM-YYYY hh:mm A")}
      </div>

      <div className="page2" />
      <div className="head">
        <div>
          <h1>{BUSINESS.shortName || BUSINESS.name} · Guest House</h1>
          <div>Daily report · guest details</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <b style={{ fontSize: 14 }}>{dmy(date).format("DD-MM-YYYY (ddd)")}</b>
          <div className="muted">
            {rows.length} room line{rows.length === 1 ? "" : "s"} · {Object.entries(summary.per || {}).map(([p, n]) => `${label(p)} ${n}`).join(" · ") || "no rooms"}
          </div>
        </div>
      </div>

      <h2>Rooms</h2>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Shift</th>
            <th>Room</th>
            <th>Guest</th>
            <th>Mobile</th>
            <th>Type</th>
            <th className="r">People</th>
            <th>In / Out</th>
            <th>Payment</th>
            <th className="r">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={10}>No rooms entered.</td>
            </tr>
          )}
          {rows.map((r, i) => (
            <tr key={`${r.period}|${r.roomNo}`}>
              <td>{i + 1}</td>
              <td>{label(r.period)}</td>
              <td>
                <b>{r.roomNo}</b>
              </td>
              <td>{r.fullname || "—"}</td>
              <td>{r.mobileNumber || ""}</td>
              <td>{r.type || ""}</td>
              <td className="r">{r.noOfPeople || ""}</td>
              <td>
                {r.checkInTime || ""}
                {r.checkOutTime ? ` → ${r.checkOutTime}` : ""}
              </td>
              <td>{modeOf(r)}</td>
              <td className="r">{inr(r.rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {(draft.jama || []).length > 0 && (
        <>
          <h2>Old dues collected today (not today's sale)</h2>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Stay date</th>
                <th>Room</th>
                <th>Guest</th>
                <th>Payment</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              {draft.jama.map((j, i) => (
                <tr key={j.id || i}>
                  <td>{i + 1}</td>
                  <td>{j.createDate ? dmy(j.createDate).format("DD-MM-YYYY") : ""}</td>
                  <td>{j.roomNo}</td>
                  <td>{j.fullname}</td>
                  <td>{modeOf({ ...j, modeOfPayment: j.modeOfPayment || "Cash" })}</td>
                  <td className="r">{inr(j.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>Money by payment mode</h2>
      <table className="sum">
        <thead>
          <tr>
            <th>Rooms · mode</th>
            <th className="r">Rooms</th>
            <th className="r">Amount</th>
          </tr>
        </thead>
        <tbody>
          {modeRows(summary.roomModes).map(([m, v]) => (
            <tr key={`r-${m}`}>
              <td>{m === "UnPaid" ? "Unpaid (to collect)" : m}</td>
              <td className="r">{v.n}</td>
              <td className="r">{inr(v.amt)}</td>
            </tr>
          ))}
          {modeRows(summary.jamaModes).map(([m, v]) => (
            <tr key={`j-${m}`}>
              <td>Old dues collected · {m}</td>
              <td className="r">{v.n}</td>
              <td className="r">{inr(v.amt)}</td>
            </tr>
          ))}
          {showTotals && (
            <>
              <tr className="bold">
                <td>Total room sale (today)</td>
                <td className="r">{summary.filled}</td>
                <td className="r">{inr(summary.total)}</td>
              </tr>
              <tr className="bold">
                <td>Received today (all modes, excl. unpaid)</td>
                <td />
                <td className="r">{inr(Object.entries(summary.byMode || {}).filter(([m]) => m !== "UnPaid").reduce((s, [, v]) => s + v.amt, 0))}</td>
              </tr>
            </>
          )}
        </tbody>
      </table>

      <div className="sign">
        <div>Receptionist</div>
        <div>Office / Owner</div>
      </div>
      <div className="foot">
        {status?.by ? `Submitted by ${status.by}${status?.at ? ` at ${dayjs(status.at).format("hh:mm A")}` : ""}` : "Not submitted yet (draft)"}
        {status?.updatedBy ? ` · Edited by ${status.updatedBy}` : ""} · Printed by {printedBy || "—"} on {dayjs().format("DD-MM-YYYY hh:mm A")}
      </div>
    </div>,
    document.body,
  );
};

export default GhPrintSheet;
