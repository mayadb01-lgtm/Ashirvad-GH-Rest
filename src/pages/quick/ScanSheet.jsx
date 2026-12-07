// 📷 Scan paper report: photo of the hand-written day sheet -> AI reads it -> lines to check -> added to the day's entry.
// Nothing is saved here: the lines go into the screen and staff press Submit / Update as usual.
// No double entry: a line already in the entry is skipped, a submitted day is only compared, the paper date must match.
// Same file in Rad Shiva (src/pages/quick/ScanSheet.jsx) and the hotel PC back office - keep them the same.
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import toast from "react-hot-toast";
import { Alert, Box, Button, Checkbox, Chip, Stack, Typography } from "@mui/material";
import { API, EditorDialog, PickField, Q, apiError, inr, num } from "./shared";

/* ---------- photo -> small JPEG data URL ---------- */
const shrink = (file, max = 2000, q = 0.82) =>
  new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      ok(c.toDataURL("image/jpeg", q));
    };
    img.onerror = bad;
    img.src = URL.createObjectURL(file);
  });

const nk = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const near = (a, b) => Math.abs(num(a) - num(b)) <= 1;

/* a sum check line: green when it matches, red when not */
export const CheckLine = ({ label, paper, other, otherLabel = "lines" }) => {
  const ok = near(paper, other);
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 0.25 }}>
      <Typography variant="body2" sx={{ flex: 1 }}>
        {label}
      </Typography>
      <Typography variant="body2" fontWeight={700} sx={{ color: ok ? Q.good : Q.bad }}>
        {ok ? `✓ ${inr(paper)}` : `✗ paper ${inr(paper)} · ${otherLabel} ${inr(other)}`}
      </Typography>
    </Stack>
  );
};

/* ---------- step 1: photos + AI read (same for every sheet) ---------- */
export const ScanSheetDialog = ({ open, onClose, kind, title, subtitle, color = Q.ink, lists, children }) => {
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState("");
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open) {
      setPhotos([]);
      setData(null);
      setErr("");
      setBusy("");
    }
  }, [open]);
  const add = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 4 - photos.length);
    e.target.value = "";
    const urls = [];
    for (const f of files) {
      try {
        urls.push(await shrink(f));
      } catch {
        toast.error("Could not read a photo");
      }
    }
    setPhotos((p) => [...p, ...urls]);
  };
  const read = async (best = false) => {
    setBusy(best ? "Reading again with the best AI… about 20-60 seconds" : "Reading the sheet… about 15-60 seconds");
    setErr("");
    try {
      const { data: r } = await axios.post(`${API}/scan/read`, { kind, photos, lists, best }, { timeout: 240000 });
      setData(r.data);
    } catch (e) {
      setErr(apiError(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <EditorDialog open={open} onClose={onClose} title={title} subtitle={subtitle}>
      <Stack spacing={1.5}>
        {!data && (
          <>
            <Typography variant="body2" color={Q.muted}>
              Take a clear photo of the whole sheet from straight above, in good light. A long sheet can be 2 photos.
            </Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" component="label" disabled={!!busy || photos.length >= 4}>
                📷 Take photo
                <input hidden type="file" accept="image/*" capture="environment" onChange={add} />
              </Button>
              <Button variant="outlined" component="label" disabled={!!busy || photos.length >= 4}>
                🖼 Choose photo
                <input hidden type="file" accept="image/*" multiple onChange={add} />
              </Button>
            </Stack>
            {photos.length > 0 && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {photos.map((p, i) => (
                  <Box key={i} sx={{ position: "relative" }}>
                    <img src={p} alt="" style={{ height: 110, borderRadius: 6, border: `1px solid ${Q.line}` }} />
                    <Button size="small" color="error" disabled={!!busy} onClick={() => setPhotos((x) => x.filter((_, j) => j !== i))} sx={{ position: "absolute", top: 0, right: 0, minWidth: 0, bgcolor: "#fff" }}>
                      ✕
                    </Button>
                  </Box>
                ))}
              </Stack>
            )}
            <Button variant="contained" disabled={!photos.length || !!busy} onClick={() => read(false)} sx={{ bgcolor: color, fontWeight: 800, py: 1.2, "&:hover": { bgcolor: color } }}>
              {busy || "Read the sheet"}
            </Button>
          </>
        )}
        {err && <Alert severity="error">{err}</Alert>}
        {data && (
          <>
            {data.readable === "not_this_sheet" && <Alert severity="error">This photo does not look like this sheet. Check the photo.</Alert>}
            {data.seenBefore && (
              <Alert severity="warning">
                This same photo was scanned before{data.seenBefore.by ? ` by ${data.seenBefore.by}` : ""}
                {data.seenBefore.at ? ` on ${new Date(data.seenBefore.at).toLocaleString("en-IN")}` : ""}. Lines already in the entry are skipped.
              </Alert>
            )}
            {data.warnings?.length > 0 && (
              <Alert severity="info" sx={{ "& ul": { m: 0, pl: 2 } }}>
                <ul>
                  {data.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {children(data)}
            <Stack direction="row" spacing={1}>
              <Button size="small" disabled={!!busy} onClick={() => read(true)}>
                {busy ? "Reading…" : "Read again (best AI)"}
              </Button>
              <Button size="small" disabled={!!busy} onClick={() => setData(null)}>
                Other photo
              </Button>
            </Stack>
          </>
        )}
      </Stack>
    </EditorDialog>
  );
};

/* one line to check: tick, picked item, amount, status */
const LineRow = ({ r, options, getLabel, groupBy, onChange, locked }) => (
  <Box sx={{ py: 1, borderTop: `1px solid ${Q.line}`, opacity: r.dup ? 0.55 : 1 }}>
    <Stack direction="row" spacing={1} alignItems="center">
      <Checkbox size="small" checked={r.use && !r.dup && !locked} disabled={r.dup || locked || !r.pick} onChange={(e) => onChange({ use: e.target.checked })} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" color={Q.muted} noWrap>
          Paper: “{r.text}” {r.unsure && <Chip size="small" color="warning" label="check" sx={{ height: 18 }} />}
        </Typography>
      </Box>
      <Typography fontWeight={800}>{inr(r.amount)}</Typography>
    </Stack>
    {r.dup ? (
      <Typography variant="caption" color={Q.good} sx={{ pl: 5 }}>
        ✓ Already in the entry - not added again
      </Typography>
    ) : (
      !locked && (
        <Box sx={{ pl: 5 }}>
          <PickField label={r.pick ? "Matched to" : "Choose who / what (not matched)"} options={options} value={r.pick} getLabel={getLabel} groupBy={groupBy} onChange={(o) => onChange({ pick: o, use: !!o })} />
        </Box>
      )
    )}
  </Box>
);

/* ---------- Restaurant day sheet ---------- */
const REST_SECTIONS = [
  { key: "upad", title: "Staff advance (upad)", from: "advances", list: "staff", label: (o) => o?.fullname || "" },
  { key: "expenses", title: "Expenses (kharch)", from: "expenses", list: "expenses", label: (o) => o?.expenseName || "", group: (o) => o.categoryName || "" },
  { key: "pendingUsers", title: "Payables (note)", from: "payable", list: "vendors", label: (o) => o?.fullname || "", group: (o) => o.categoryName || "" },
  { key: "pending", title: "Receivables (note)", from: "receivable", list: "pending", label: (o) => o?.fullname || "" },
];
export const restScanLists = (lists) => ({
  staff: (lists?.staff || []).map((x) => ({ id: x._id, name: x.fullname })),
  expenses: (lists?.expenses || []).map((x) => ({ id: x._id, name: x.expenseName, cat: x.categoryName })),
  payables: (lists?.vendors || []).map((x) => ({ id: x._id, name: x.fullname || x.expenseName, cat: x.categoryName })),
  receivables: (lists?.pending || []).map((x) => ({ id: x._id, name: x.fullname })),
});
const asRow = (section, o, amount) =>
  section === "expenses"
    ? { amount, _id: o._id, expenseName: o.expenseName, categoryName: o.categoryName, isVendor: !!o.isVendor, fullname: "", fullname_id: "" }
    : { ...o, amount };

export const RestScanReview = ({ data, date, lists, draft, locked, onApply }) => {
  const [rows, setRows] = useState([]);
  const [money, setMoney] = useState({});
  useEffect(() => {
    const out = [];
    REST_SECTIONS.forEach((s) => {
      const src = s.from === "payable" || s.from === "receivable" ? (data.notes || []).filter((n) => n.kind === s.from) : data[s.from] || [];
      const opts = lists?.[s.list] || [];
      src.forEach((x) => {
        const pick = opts.find((o) => o._id === x.id) || null;
        const have = draft?.[s.key] || [];
        const dup = have.some((h) => near(h.amount, x.amount) && (pick ? h._id === pick._id : nk(s.label(h)) === nk(x.text)));
        out.push({ section: s.key, text: x.text, amount: x.amount, unsure: x.unsure, pick, dup, use: !!pick && !dup });
      });
    });
    setRows(out);
    // money: fill from paper only where the entry is still empty
    setMoney({ cash: !num(draft?.cash) && data.cash > 0, pp: !num(draft?.pp) && data.upi > 0, card: !num(draft?.card) && data.card > 0 });
  }, [data, draft, lists]);
  const set = (i, p) => setRows((x) => x.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const wrongDate = data.date && data.date !== date;
  const picked = rows.filter((r) => r.use && r.pick && !r.dup);
  const sumOf = (list) => list.reduce((s, x) => s + num(x.amount), 0);
  const paperMoney = [
    ["cash", "Cash", data.cash],
    ["pp", "PP (UPI)", data.upi],
    ["card", "Card", data.card],
  ];
  const apply = () => {
    const add = {};
    picked.forEach((r) => (add[r.section] = [...(add[r.section] || []), asRow(r.section, r.pick, r.amount)]));
    const m = {};
    paperMoney.forEach(([k, , v]) => money[k] && (m[k] = v));
    onApply(add, m);
  };
  return (
    <Stack spacing={1.5}>
      {!data.date && <Alert severity="warning">The date on the paper could not be read. Make sure this sheet is for {date}.</Alert>}
      {wrongDate && (
        <Alert severity="error">
          The paper is for {data.date}, but this screen is {date}. Open {data.date} first - nothing is added to a different day.
        </Alert>
      )}
      {locked && <Alert severity="info">This day is already submitted. The paper is only compared with the entry below - nothing is changed.</Alert>}
      <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 2, p: 1.25, bgcolor: "#fff" }}>
        <Typography fontWeight={800} sx={{ mb: 0.5 }}>
          Paper totals check
        </Typography>
        {data.expenseTotal > 0 && <CheckLine label="Expenses (kharch) total" paper={data.expenseTotal} other={sumOf(data.expenses)} />}
        {data.total > 0 && (
          <CheckLine label="Total business = kharch + upad + UPI + cash + card" paper={data.total} other={num(data.expenseTotal || sumOf(data.expenses)) + num(data.advanceTotal || sumOf(data.advances)) + num(data.upi) + num(data.cash) + num(data.card)} otherLabel="parts" />
        )}
      </Box>
      {REST_SECTIONS.map((s) => {
        const list = rows.map((r, i) => ({ r, i })).filter((x) => x.r.section === s.key);
        if (!list.length) return null;
        return (
          <Box key={s.key} sx={{ border: `1px solid ${Q.line}`, borderRadius: 2, px: 1.25, bgcolor: "#fff" }}>
            <Typography fontWeight={800} sx={{ pt: 1 }}>
              {s.title}
            </Typography>
            {list.map(({ r, i }) => (
              <LineRow key={i} r={r} options={lists?.[s.list] || []} getLabel={s.label} groupBy={s.group} locked={locked || wrongDate} onChange={(p) => set(i, p)} />
            ))}
          </Box>
        );
      })}
      <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 2, p: 1.25, bgcolor: "#fff" }}>
        <Typography fontWeight={800}>Money</Typography>
        {paperMoney.map(([k, label, v]) => {
          const cur = num(draft?.[k]);
          if (!v && !cur) return null;
          return (
            <Stack key={k} direction="row" alignItems="center" spacing={1}>
              <Checkbox size="small" checked={!!money[k] && !locked && !wrongDate} disabled={locked || wrongDate || !v || near(cur, v)} onChange={(e) => setMoney((m) => ({ ...m, [k]: e.target.checked }))} />
              <Typography variant="body2" sx={{ flex: 1 }}>
                {label}: paper {inr(v)}
              </Typography>
              <Typography variant="body2" fontWeight={700} sx={{ color: near(cur, v) ? Q.good : cur ? Q.bad : Q.muted }}>
                {near(cur, v) ? "✓ same in entry" : cur ? `entry ${inr(cur)}` : "entry empty"}
              </Typography>
            </Stack>
          );
        })}
      </Box>
      {!locked && !wrongDate && (
        <Button variant="contained" disabled={!picked.length && !Object.values(money).some(Boolean)} onClick={apply} sx={{ bgcolor: Q.rest, fontWeight: 800, py: 1.2, "&:hover": { bgcolor: Q.rest } }}>
          Add {picked.length} line{picked.length === 1 ? "" : "s"}
          {Object.values(money).some(Boolean) ? " + money" : ""} to {date}
        </Button>
      )}
    </Stack>
  );
};

/* ---------- Guest House day-end sheet ---------- */
const TIME_RE = /^(\d{1,2})[:.](\d{2})\s*(am|pm)$/i;
const timeOf = (t) => {
  const m = TIME_RE.exec(String(t || "").trim());
  return m ? `${String(+m[1]).padStart(2, "0")}:${m[2]} ${m[3].toUpperCase()}` : "";
};
export const ghScanLists = (rooms) => (rooms || []).map((r) => ({ id: String(r.roomNumber), name: String(r.roomNumber), cat: `${r.roomType || ""} ${r.roomCost || ""}`.trim() }));

export const GhScanReview = ({ data, date, rooms, draftRooms, locked, onApply }) => {
  const known = useMemo(() => new Set((rooms || []).map((r) => String(r.roomNumber))), [rooms]);
  const [rows, setRows] = useState([]);
  useEffect(() => {
    setRows(
      (data.rooms || []).map((x) => {
        const cur = draftRooms?.[`${x.period}|${x.room}`] || null;
        const has = cur && num(cur.rate) > 0;
        const same = has && near(cur.rate, x.amount) && (!x.mode || cur.modeOfPayment === x.mode);
        return { ...x, cur: has ? cur : null, status: !known.has(x.room) ? "unknown" : !has ? "new" : same ? "same" : "different", use: known.has(x.room) && !has };
      })
    );
  }, [data, draftRooms, known]);
  const wrongDate = data.date && data.date !== date;
  const h = data.header || {};
  const sum = (l) => (l || []).reduce((s, x) => s + num(x.amount), 0);
  const byMode = (m) => sum((data.rooms || []).filter((x) => x.mode === m));
  const picked = rows.filter((r) => r.use && r.status !== "unknown" && r.status !== "same");
  const apply = () =>
    onApply(
      picked.map((r) => ({
        period: r.period,
        roomNo: r.room,
        patch: {
          rate: r.amount,
          ...(r.mode ? { modeOfPayment: r.mode } : {}),
          ...(r.pax ? { noOfPeople: r.pax } : {}),
          ...(timeOf(r.inTime) ? { checkInTime: timeOf(r.inTime) } : {}),
          ...(timeOf(r.outTime) ? { checkOutTime: timeOf(r.outTime) } : {}),
        },
      }))
    );
  const TONE = { new: Q.ink, same: Q.good, different: Q.bad, unknown: Q.bad };
  const TEXT = { new: "not in entry yet", same: "✓ same in entry", different: "different in entry", unknown: "room not in the room list" };
  return (
    <Stack spacing={1.5}>
      {!data.date && <Alert severity="warning">The date on the paper could not be read. Make sure this sheet is for {date}.</Alert>}
      {wrongDate && <Alert severity="error">The paper is for {data.date}, but this screen is {date}. Open {data.date} first.</Alert>}
      {locked && <Alert severity="info">This day is already submitted. The paper is only compared - nothing is changed.</Alert>}
      <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 2, p: 1.25, bgcolor: "#fff" }}>
        <Typography fontWeight={800} sx={{ mb: 0.5 }}>
          Paper totals check
        </Typography>
        {h.totalAmount > 0 && <CheckLine label="Total amount = all room lines" paper={h.totalAmount} other={sum(data.rooms)} otherLabel="rooms" />}
        {h.totalAmount > 0 && <CheckLine label="Total = Cash + UPI + Due + Card" paper={h.totalAmount} other={num(h.cash) + num(h.upi) + num(h.due) + num(h.card)} otherLabel="boxes" />}
        {[
          ["Cash", "cash", "Cash"],
          ["UPI (PPS)", "upi", "PPS"],
          ["Due (unpaid)", "due", "UnPaid"],
          ["Card", "card", "Card"],
        ].map(([label, k, m]) => (num(h[k]) || byMode(m) || sum(data.boxes?.[k]) ? <CheckLine key={k} label={`${label} box = rooms marked ${label}`} paper={h[k] || sum(data.boxes?.[k])} other={byMode(m)} otherLabel="rooms" /> : null))}
      </Box>
      <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 2, px: 1.25, bgcolor: "#fff" }}>
        {rows.map((r, i) => (
          <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ py: 0.75, borderTop: i ? `1px solid ${Q.line}` : 0 }}>
            <Checkbox
              size="small"
              checked={r.use && !locked && !wrongDate && r.status !== "same" && r.status !== "unknown"}
              disabled={locked || wrongDate || r.status === "same" || r.status === "unknown"}
              onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, use: e.target.checked } : y)))}
            />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700}>
                Room {r.room} · {r.period === "night" ? "Night" : "Day"} {r.unsure && <Chip size="small" color="warning" label="check" sx={{ height: 18 }} />}
              </Typography>
              <Typography variant="caption" color={Q.muted} component="div">
                {[r.mode || r.remark, r.pax ? `${r.pax} pax` : "", r.inTime && `in ${r.inTime}`, r.outTime && `out ${r.outTime}`].filter(Boolean).join(" · ")}
              </Typography>
              <Typography variant="caption" sx={{ color: TONE[r.status] }}>
                {TEXT[r.status]}
                {r.status === "different" && r.cur ? `: ${inr(r.cur.rate)} ${r.cur.modeOfPayment || ""} (tick to use the paper)` : ""}
              </Typography>
            </Box>
            <Typography fontWeight={800}>{inr(r.amount)}</Typography>
          </Stack>
        ))}
      </Box>
      {data.pendingJama?.length > 0 && (
        <Alert severity="info">
          Pending jama on the paper (add these by hand in Jama):
          {data.pendingJama.map((j, i) => (
            <div key={i}>
              • {j.text} {j.amount ? `— ${inr(j.amount)}` : ""}
            </div>
          ))}
        </Alert>
      )}
      {!locked && !wrongDate && (
        <>
          <Typography variant="caption" color={Q.muted}>
            The paper has no guest name or mobile: rooms added from it show as incomplete until the guest details are filled.
          </Typography>
          <Button variant="contained" disabled={!picked.length} onClick={apply} sx={{ bgcolor: Q.gh, fontWeight: 800, py: 1.2, "&:hover": { bgcolor: Q.gh } }}>
            Put {picked.length} room line{picked.length === 1 ? "" : "s"} in {date}
          </Button>
        </>
      )}
    </Stack>
  );
};

/* ---------- Office notebook page -> Office Book import rows ---------- */
export const officeScanLists = (lists) => ({
  in: (lists?.in || []).map((x) => ({ id: x._id, name: x.expenseName, cat: x.categoryName })),
  out: (lists?.out || []).map((x) => ({ id: x._id, name: x.expenseName, cat: x.categoryName })),
});
// -> { rows (for the import table), books (Restaurant / GH collection lines: only checked, never added), struck }
export const officeRowsFromScan = (data, lists) => {
  const rows = [];
  const books = [];
  let struck = 0;
  (data.days || []).forEach((d) =>
    (d.lines || []).forEach((x) => {
      if (x.struck) return struck++;
      if (x.side === "in" && (x.fromBooks || /^(rest(aurant|\.)?|gh|guest\s*house|room|pos)\b/i.test(x.text.trim()))) return books.push({ date: d.date, ...x });
      const side = x.side === "in" ? "officeIn" : "officeOut";
      const item = (side === "officeIn" ? lists.in : lists.out).find((o) => o._id === x.id) || null;
      rows.push({ rowNo: rows.length + 1, date: d.date, side, item, fullname: x.text, amount: x.amount, mode: x.mode, remark: "scanned", unsure: x.unsure, scanned: true, errors: [] });
    })
  );
  return { rows, books, struck };
};

/* system day collection for the Restaurant / GH lines of the notebook (check only) */
export const useBooksCheck = (books) => {
  const [sys, setSys] = useState({});
  const dates = [...new Set(books.map((b) => b.date).filter(Boolean))].join(",");
  useEffect(() => {
    if (!dates) return;
    let live = true;
    Promise.all(
      dates.split(",").map(async (d) => {
        const [r, g] = await Promise.all([axios.get(`${API}/restEntry/get-entry/${d}`).catch(() => null), axios.get(`${API}/entry/get-entry/${d}`).catch(() => null)]);
        const rest = r?.data?.data && !Array.isArray(r.data.data) ? r.data.data : null;
        const gh = Array.isArray(g?.data?.data) ? g.data.data : [];
        const ghBy = {};
        gh.filter((e) => e.period !== "UnPaid" && e.modeOfPayment !== "UnPaid").forEach((e) => {
          const parts = Array.isArray(e.split) && e.split.length ? e.split : [{ mode: e.modeOfPayment, amount: e.rate }];
          parts.forEach((p) => (ghBy[p.mode] = (ghBy[p.mode] || 0) + num(p.amount)));
        });
        return [d, { rest: rest ? { PP: num(rest.totalPP ?? rest.pp), Cash: num(rest.totalCash ?? rest.cash), Card: num(rest.totalCard ?? rest.card) } : null, gh: gh.length ? ghBy : null }];
      })
    ).then((list) => live && setSys(Object.fromEntries(list)));
    return () => {
      live = false;
    };
  }, [dates]);
  return sys;
};

export const BooksCheck = ({ books }) => {
  const sys = useBooksCheck(books);
  if (!books.length) return null;
  // the notebook may write the same day's collection in parts (GH 6740 + 1000 + 2520): compare the sum per day + mode
  const groups = {};
  books.forEach((b) => {
    const kind = /^(gh|guest|room)/i.test(b.text.trim()) ? "gh" : "rest";
    const k = `${b.date}|${kind}|${b.mode}`;
    (groups[k] ||= { date: b.date, kind, mode: b.mode, amount: 0, parts: [] }).amount += num(b.amount);
    groups[k].parts.push(inr(b.amount));
  });
  return (
    <Alert severity="info">
      <Typography variant="body2" fontWeight={700}>
        Restaurant / GH collection lines - not added (they come from the Restaurant and GH entries), only checked:
      </Typography>
      {Object.values(groups).map((g, i) => {
        const s = sys[g.date]?.[g.kind];
        const v = s ? num(s[g.mode]) : null;
        return (
          <Typography key={i} variant="body2" sx={{ color: v === null ? Q.muted : near(v, g.amount) ? Q.good : Q.bad }}>
            {g.date} · {g.kind === "gh" ? "GH" : "Restaurant"} {g.mode} {g.parts.join(" + ")}
            {g.parts.length > 1 ? ` = ${inr(g.amount)}` : ""} →{" "}
            {v === null ? "no entry in the system for this day" : near(v, g.amount) ? "✓ same in the system" : `system ${inr(v)}`}
          </Typography>
        );
      })}
    </Alert>
  );
};

/* review of a scanned notebook page: pick the item for unmatched lines, untick what should not go in */
const OFFICE_PAY = ["Cash", "Card", "PP", "PPS", "PPC", "UnPaid"];
export const officeRowErrors = (r, date, isAdmin) => {
  const e = [];
  if (!/^\d{2}-\d{2}-\d{4}$/.test(r.date || "")) e.push("Date not read");
  if (!r.item) e.push("Choose the item");
  if (!String(r.fullname || "").trim()) e.push("Name required");
  if (!(num(r.amount) > 0)) e.push("Amount > 0");
  if (!OFFICE_PAY.includes(r.mode)) e.push("Payment mode");
  if (r.date && r.date !== date && !isAdmin) e.push("Only today's rows (staff)");
  return e;
};
export const OfficeScanReview = ({ data, lists, date, isAdmin, onUse }) => {
  const first = useMemo(() => officeRowsFromScan(data, lists), [data, lists]);
  const [rows, setRows] = useState([]);
  useEffect(() => setRows(first.rows.map((r) => ({ ...r, use: true }))), [first]);
  const set = (i, p) => setRows((x) => x.map((y, j) => (j === i ? { ...y, ...p } : y)));
  const picked = rows.filter((r) => r.use);
  const days = [...new Set(rows.map((r) => r.date))];
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color={Q.muted}>
        {days.length} day{days.length === 1 ? "" : "s"} read: {days.join(", ") || "-"}
        {first.struck ? ` · ${first.struck} struck-out line${first.struck === 1 ? "" : "s"} skipped` : ""}
      </Typography>
      <BooksCheck books={first.books} />
      <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 2, px: 1.25, bgcolor: "#fff" }}>
        {rows.map((r, i) => (
          <Box key={i} sx={{ py: 0.75, borderTop: i ? `1px solid ${Q.line}` : 0 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Checkbox size="small" checked={r.use} onChange={(e) => set(i, { use: e.target.checked })} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={700} noWrap>
                  {r.date} · {r.side === "officeIn" ? "In" : "Out"} · {r.mode || "?"} {r.unsure && <Chip size="small" color="warning" label="check" sx={{ height: 18 }} />}
                </Typography>
                <Typography variant="body2" color={Q.muted} noWrap>
                  Paper: “{r.fullname}”
                </Typography>
              </Box>
              <Typography fontWeight={800}>{inr(r.amount)}</Typography>
            </Stack>
            {r.use && (
              <Box sx={{ pl: 5, pt: 0.5 }}>
                <PickField
                  label={r.item ? "Item" : "Choose the item (not matched)"}
                  options={r.side === "officeIn" ? lists.in : lists.out}
                  value={r.item}
                  getLabel={(o) => o?.expenseName || ""}
                  groupBy={(o) => o.categoryName || ""}
                  onChange={(o) => set(i, { item: o })}
                />
              </Box>
            )}
          </Box>
        ))}
        {!rows.length && (
          <Typography sx={{ py: 1.5 }} color={Q.muted}>
            No lines to add on this page.
          </Typography>
        )}
      </Box>
      <Button
        variant="contained"
        disabled={!picked.length}
        onClick={() => onUse(picked.map(({ use, ...r }) => ({ ...r, errors: officeRowErrors(r, date, isAdmin) })))}
        sx={{ bgcolor: Q.office, fontWeight: 800, py: 1.2, "&:hover": { bgcolor: Q.office } }}
      >
        Check {picked.length} line{picked.length === 1 ? "" : "s"} for import
      </Button>
    </Stack>
  );
};
