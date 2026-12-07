// 📷 Scan paper report: photo of a hand-written day sheet (restaurant day sheet, Guest House day-end sheet, office
// notebook page) -> lines for the entry screen. Staff check and press Submit - this only fills the screen.
// ⚠️ Writes nothing except a fingerprint of the photo (to notice the same photo scanned again).
// Same reader as the hotel PC (app/services/rs/sheet_reader.rb) - keep the two in step.
import crypto from "node:crypto";
import express from "express";
import mongoose from "mongoose";
import { readSmart, takeRead, toImage } from "../utils/claude.js";

const router = express.Router();
const KINDS = ["rest", "gh", "office"];
const DAILY_LIMIT = Number(process.env.SHEET_AI_DAILY_LIMIT) || 150;
const SEEN = "sheetscans";

const str = (description) => (description ? { type: "string", description } : { type: "string" });
const numb = (description) => (description ? { type: "number", description } : { type: "number" });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items) => ({ type: "array", items });
const readable = { type: "string", enum: ["good", "partial", "poor", "not_this_sheet"] };
const warnings = { type: "array", items: { type: "string" }, description: "short plain-English notes for the person checking" };
const roomAmt = obj({ room: str(), amount: numb() });

const SCHEMAS = {
  rest: obj({
    readable,
    date: str("DD-MM-YYYY as written at the top, empty if not readable"),
    advances: arr(obj({ text: str("name as written"), staffId: str("id from STAFF when clearly the same person, else empty"), amount: numb(), unsure: { type: "boolean" } })),
    expenses: arr(obj({ text: str("what it is, as written"), itemId: str("id from EXPENSE ITEMS when clearly the same thing, else empty"), amount: numb(), unsure: { type: "boolean" } })),
    expenseTotal: numb("the expense total written on the sheet (e.g. 'kharch' line), 0 if not written"),
    advanceTotal: numb("the advance (upad) total written in the money summary, 0 if not written"),
    upi: numb("UPI / PhonePe / online amount, 0 if not written"),
    cash: numb("cash amount, 0 if not written"),
    card: numb("card amount, 0 if not written"),
    total: numb("total business (kul vyapar) written on the sheet, 0 if not written"),
    notes: arr(
      obj({
        text: str("the note as written"),
        kind: { type: "string", enum: ["payable", "receivable", "other"] },
        personId: str("id from PAYABLES (for payable) or RECEIVABLES (for receivable) when clearly the same, else empty"),
        amount: numb(),
        unsure: { type: "boolean" },
      })
    ),
    warnings,
  }),
  gh: obj({
    readable,
    date: str("DD-MM-YYYY from the Date box, empty if not readable"),
    header: obj({ totalAmount: numb(), totalRooms: numb(), cash: numb(), upi: numb(), due: numb(), card: numb() }),
    rooms: arr(
      obj({
        room: str("room number, e.g. 101"),
        period: { type: "string", enum: ["day", "night"] },
        idMark: str("the letter written (often circled) in the ID column, e.g. C, T, F, E, or empty"),
        pax: numb("PAX number, 0 if empty"),
        amount: numb("amount written in the DAY or NIGHT column"),
        inTime: str("IN time as written, e.g. 3:30 PM, or empty"),
        outTime: str("OUT time as written, or empty"),
        remark: str("REMARK as written"),
        mode: { type: "string", enum: ["Cash", "PPS", "PPC", "Card", "UnPaid", ""] },
        unsure: { type: "boolean" },
      })
    ),
    boxes: obj({ cash: arr(roomAmt), upi: arr(roomAmt), due: arr(roomAmt), card: arr(roomAmt) }),
    pendingJama: arr(obj({ text: str("the whole line as written"), amount: numb(), mode: str() })),
    warnings,
  }),
  office: obj({
    readable,
    days: arr(
      obj({
        date: str("DD-MM-YYYY written at the top of that page/day"),
        lines: arr(
          obj({
            side: { type: "string", enum: ["in", "out"], description: "in = left side (money received), out = right side (money paid)" },
            mode: { type: "string", enum: ["PP", "PPS", "PPC", "Cash", "Card"] },
            amount: numb(),
            text: str("name / what for, as written"),
            itemId: str("id from the IN or OUT LIST (matching the side) when clearly the same, else empty"),
            struck: { type: "boolean", description: "true if the amount or line is crossed out / cancelled" },
            fromBooks: { type: "boolean", description: "true for a money-in line that is the restaurant's or guest house's own day collection (e.g. 'Restaurant', 'Rest.', 'GH', 'Room', 'POS')" },
            unsure: { type: "boolean" },
          })
        ),
      })
    ),
    warnings,
  }),
};

const COMMON = `You read hand-written day sheets of Hotel Ashirvad (a hotel with a restaurant and guest house in Gujarat, India). Writing may be English, Hindi or Gujarati (often mixed), with Gujarati or Devanagari digits. Amounts are rupees.
Copy what is written; never invent or "fix" a number. If a number is hard to read, give your best reading and set unsure = true. Skip lines that are crossed out (or, where the schema has "struck", report them with struck = true). Read every line.
Match names to the lists given (by meaning, spelling or local name) only when clearly the same; otherwise leave the id empty. In warnings, note anything a person should check, especially totals that do not add up.
`;

const PROMPTS = {
  rest: `This is the RESTAURANT DAY SHEET ("Hotel Ashirvad", Date at the top). Left column "ઉપાડ / upad" = staff advances (name + amount). Right column "ખર્ચ / kharch" = expenses (amount = what). Below a line the right column usually has a money summary: kharch total, upad total, UPI, cash, and "kul vyapar" (total business) = kharch + upad + UPI + cash (+ card). Put those summary numbers in expenseTotal, advanceTotal, upi, cash, card, total - not in expenses. The Note box has extra lines such as money owed to a supplier (payable) or money a customer owes (receivable).
`,
  gh: `This is the GUEST HOUSE DAY-END SHEET (printed table). Columns: ROOM, ID, PAX, TYPE, RATE (printed), DAY, IN, OUT, REMARK, NIGHT, IN, OUT, REMARK. A room can have a DAY guest and a NIGHT guest: give one rooms line per filled DAY or NIGHT amount. REMARK is how it was paid: cash -> Cash, PPS / UPI / online -> PPS, card -> Card, baki / due / pending -> UnPaid. Below: boxes CASH, UPI, DUE, CARD list room + amount; give them in boxes (UPI box -> upi). The header has Total Amount, Total Room and Total / Cash / UPI / Due / Card. PENDING JAMA lists old dues received today. If a room's mode is not in its remark, take it from the box that lists that room.
`,
  office: `This is a page of the OFFICE BOOK notebook (photo of two facing pages; each page is one date, written at its top right). Each page has sections PP, PPS, PPC and Cash (sometimes Card). In each section the LEFT side = money received (in), the RIGHT side = money paid (out). "Nil" = nothing. Lines look like "17648/- Restaurant" (amount - name). The words at the bottom like "Cl. Bal" / closing are not lines - skip them. Give one days entry per page/date, left page first.
`,
};

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const clean = (v, max = 100) => String(v ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
const dateOk = (v) => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(v || ""));
  if (!m) return "";
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? v : "";
};

export const doubts = (kind, o) => {
  if (o.readable === "not_this_sheet") return [];
  const why = [];
  if (o.readable !== "good") why.push(`sheet is ${o.readable}`);
  const sum = (l) => (l || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
  if (kind === "rest") {
    if ([...(o.expenses || []), ...(o.advances || []), ...(o.notes || [])].some((x) => x.unsure)) why.push("some lines hard to read");
    if (o.expenseTotal > 0 && Math.abs(sum(o.expenses) - o.expenseTotal) > 1) why.push("expenses do not add up to the written total");
    const parts = (o.expenseTotal || 0) + (o.advanceTotal || 0) + (o.upi || 0) + (o.cash || 0) + (o.card || 0);
    if (o.total > 0 && Math.abs(parts - o.total) > 1) why.push("money summary does not add up to the total");
  } else if (kind === "gh") {
    if (!(o.rooms || []).length) why.push("no rooms read");
    if ((o.rooms || []).some((x) => x.unsure)) why.push("some lines hard to read");
    if (o.header?.totalAmount > 0 && Math.abs(sum(o.rooms) - o.header.totalAmount) > 1) why.push("rooms do not add up to the total");
  } else {
    if (!(o.days || []).length) why.push("no dates read");
    if ((o.days || []).flatMap((d) => d.lines || []).some((x) => x.unsure)) why.push("some lines hard to read");
  }
  return why;
};

const listText = (title, list) =>
  `${title} (id | name | group):\n${
    (Array.isArray(list) ? list : [])
      .slice(0, 800)
      .map((x) => [clean(x?.id, 40), clean(x?.name), clean(x?.cat, 60)].filter(Boolean).join(" | "))
      .sort()
      .join("\n") || "(none)"
  }`;

const reference = (kind, l) =>
  kind === "rest"
    ? [listText("STAFF", l.staff), listText("EXPENSE ITEMS", l.expenses), listText("PAYABLES", l.payables), listText("RECEIVABLES", l.receivables)].join("\n\n")
    : kind === "gh"
      ? listText("ROOMS (number | type | rate)", l.rooms)
      : [listText("IN LIST", l.in), listText("OUT LIST", l.out)].join("\n\n");

// keep only known ids, clean text and numbers
const tidy = (kind, o, l) => {
  const ids = (k) => new Set((Array.isArray(l[k]) ? l[k] : []).map((x) => String(x?.id || "")));
  const pick = (v, set) => (set.has(String(v || "")) ? String(v) : "");
  const w = (o.warnings || []).slice(0, 10).map((x) => clean(x, 200)).filter(Boolean);
  if (kind === "rest") {
    const st = ids("staff"), ex = ids("expenses"), people = new Set([...ids("payables"), ...ids("receivables")]);
    return {
      kind, readable: o.readable, date: dateOk(o.date),
      advances: (o.advances || []).slice(0, 60).map((x) => ({ text: clean(x.text, 80), id: pick(x.staffId, st), amount: r2(x.amount), unsure: !!x.unsure })),
      expenses: (o.expenses || []).slice(0, 80).map((x) => ({ text: clean(x.text, 80), id: pick(x.itemId, ex), amount: r2(x.amount), unsure: !!x.unsure })),
      notes: (o.notes || []).slice(0, 30).map((x) => ({ text: clean(x.text, 120), kind: String(x.kind || ""), id: pick(x.personId, people), amount: r2(x.amount), unsure: !!x.unsure })),
      expenseTotal: r2(o.expenseTotal), advanceTotal: r2(o.advanceTotal), upi: r2(o.upi), cash: r2(o.cash), card: r2(o.card), total: r2(o.total),
      warnings: w,
    };
  }
  if (kind === "gh") {
    const h = o.header || {};
    const box = (k) => ((o.boxes || {})[k] || []).slice(0, 60).map((x) => ({ room: clean(x.room, 10), amount: r2(x.amount) })).filter((x) => x.amount > 0);
    return {
      kind, readable: o.readable, date: dateOk(o.date),
      header: Object.fromEntries(["totalAmount", "totalRooms", "cash", "upi", "due", "card"].map((k) => [k, r2(h[k])])),
      rooms: (o.rooms || [])
        .slice(0, 120)
        .map((x) => ({
          room: clean(x.room, 10), period: x.period === "night" ? "night" : "day", idMark: clean(x.idMark, 4), pax: Math.trunc(Number(x.pax) || 0),
          amount: r2(x.amount), inTime: clean(x.inTime, 12), outTime: clean(x.outTime, 12), remark: clean(x.remark, 40),
          mode: ["Cash", "PPS", "PPC", "Card", "UnPaid"].includes(x.mode) ? x.mode : "", unsure: !!x.unsure,
        }))
        .filter((x) => x.room && x.amount > 0),
      boxes: { cash: box("cash"), upi: box("upi"), due: box("due"), card: box("card") },
      pendingJama: (o.pendingJama || []).slice(0, 20).map((x) => ({ text: clean(x.text, 160), amount: r2(x.amount), mode: clean(x.mode, 10) })),
      warnings: w,
    };
  }
  const inn = ids("in"), out = ids("out");
  return {
    kind, readable: o.readable,
    days: (o.days || []).slice(0, 4).map((d) => ({
      date: dateOk(d.date),
      lines: (d.lines || [])
        .slice(0, 80)
        .map((x) => {
          const side = x.side === "out" ? "out" : "in";
          return {
            side, mode: ["PP", "PPS", "PPC", "Cash", "Card"].includes(x.mode) ? x.mode : "Cash", amount: r2(x.amount), text: clean(x.text, 80),
            id: pick(x.itemId, side === "in" ? inn : out), struck: !!x.struck, fromBooks: side === "in" && !!x.fromBooks, unsure: !!x.unsure,
          };
        })
        .filter((x) => x.amount > 0),
    })),
    warnings: w,
  };
};

// POST /api/v1/scan/read { kind: rest|gh|office, photos: [data urls], lists: {...}, best }
router.post("/read", async (req, res) => {
  try {
    const kind = String(req.body?.kind || "");
    if (!KINDS.includes(kind)) return res.status(400).json({ success: false, message: "Unknown sheet" });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ success: false, code: "NO_AI", message: "AI reader is not set up" });
    const images = (Array.isArray(req.body?.photos) ? req.body.photos : []).slice(0, 4).map(toImage).filter(Boolean);
    if (!images.length) return res.status(400).json({ success: false, message: "Add a photo of the sheet" });
    const fp = crypto.createHash("sha256").update(images.map((i) => i.source.data).join("|")).digest("hex");
    const seenColl = mongoose.connection.db.collection(SEEN);
    const seen = await seenColl.findOne({ key: `${kind}:${fp}` });
    if (!takeRead("sheet", DAILY_LIMIT)) return res.status(429).json({ success: false, code: "LIMIT", message: "Today's AI reading limit is used up - enter by hand" });
    const lists = req.body?.lists && typeof req.body.lists === "object" ? req.body.lists : {};
    const r = await readSmart({
      best: req.body?.best === true,
      needsBest: (o) => doubts(kind, o),
      limitName: "sheet",
      limit: DAILY_LIMIT,
      system: [{ type: "text", text: `${COMMON}\n${PROMPTS[kind]}` }, { type: "text", text: reference(kind, lists) }],
      images,
      text: images.length > 1 ? `These ${images.length} photos are parts of the same sheet, in order. Read it.` : "Read this sheet.",
      schema: SCHEMAS[kind],
      tag: "sheet-ai",
      who: req.user?.name,
    });
    if (r.error) return res.status(r.status || 500).json({ success: false, ...r.error });
    const data = { ...tidy(kind, r.data, lists), model: r.model, escalated: r.escalated, reasons: r.reasons, seenBefore: seen ? { date: seen.date, at: seen.at, by: seen.by } : null };
    if (!seen) await seenColl.insertOne({ key: `${kind}:${fp}`, kind, date: data.date || "", at: new Date().toISOString(), by: req.user?.name || "" });
    res.status(200).json({ success: true, data });
  } catch (e) {
    console.error("[sheet-ai]", e?.message);
    res.status(500).json({ success: false, message: "Could not read it - enter by hand" });
  }
});

export default router;
