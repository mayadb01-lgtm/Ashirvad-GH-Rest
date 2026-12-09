// 📥 Bulk scan (owner dashboard): many photos or a PDF at once -> each page read by the AI -> checked -> put into its own day.
// Same no-overlap rules as the one-page scan: a submitted day is only compared, a line already in the day is skipped,
// a photo scanned before / two pages of the same day / unmatched names stop the page until a person checks it.
// Restaurant + GH pages fill that day's shared draft (staff open the day and press Submit as usual).
// Office pages go into the Office Book of their day (owner import, duplicates skipped); today's page stays on the Office screen.
// Same file in Rad Shiva (src/pages/quick/BulkScanPage.jsx) and the hotel PC back office - keep them the same.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import toast from "react-hot-toast";
import { Alert, Box, Button, Chip, LinearProgress, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { API, EditorDialog, Q, apiError, inr, num } from "./shared";
import {
  BooksCheck,
  GhScanReview,
  OfficeScanReview,
  RestScanReview,
  ghBuild,
  ghInit,
  ghProblems,
  ghScanLists,
  officeRowErrors,
  officeRowsFromScan,
  officeScanLists,
  restBuild,
  restInit,
  restProblems,
  restScanLists,
  shrink,
} from "./ScanSheet";

dayjs.extend(customParseFormat);
const DMY = "DD-MM-YYYY";
const okDate = (d) => dayjs(d || "", DMY, true).isValid();
const todayStr = () => dayjs().format(DMY);
const KIND = {
  rest: { label: "Restaurant day sheets", one: "Restaurant", color: Q.rest },
  gh: { label: "GH day-end sheets", one: "GH", color: Q.gh },
  office: { label: "Office Book notebook pages", one: "Office", color: Q.office },
};
const EMPTY = {
  rest: { cash: 0, card: 0, pp: 0, computer: 0, upad: [], pending: [], pendingUsers: [], expenses: [] },
  gh: { rooms: {}, jama: [] },
};
const near = (a, b) => Math.abs(num(a) - num(b)) <= 1;
const lineKey = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const PARALLEL = 3;

/* ---------- PDF -> one picture per page (Mozilla pdf.js, loaded only when a PDF is added) ---------- */
let pdfjsReady = null;
const loadPdfjs = () =>
  (pdfjsReady ||= (async () => {
    const lib = await import("pdfjs-dist");
    const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    lib.GlobalWorkerOptions.workerSrc = worker;
    return lib;
  })());
const pdfPages = async (file, onPage) => {
  const lib = await loadPdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const v = page.getViewport({ scale: Math.min(3, 2000 / Math.max(v1.width, v1.height)) });
    const c = document.createElement("canvas");
    c.width = Math.round(v.width);
    c.height = Math.round(v.height);
    await page.render({ canvasContext: c.getContext("2d"), viewport: v }).promise;
    out.push(c.toDataURL("image/jpeg", 0.82));
    onPage?.(i, pdf.numPages);
  }
  return out;
};

/* ---------- names / rooms the AI matches to ---------- */
const loadLists = async (kind) => {
  if (kind === "gh") {
    const { data } = await axios.get(`${API}/room`);
    return { rooms: [...(data.data || [])].sort((a, b) => a.roomNumber - b.roomNumber) };
  }
  const [cats, pend, staff, oc] = await Promise.all([
    axios.get(`${API}/restCategory/get-categories`),
    axios.get(`${API}/restPending/get-all-pending-users`),
    axios.get(`${API}/restStaff/get-staff-id-name-mobile`),
    kind === "office" ? axios.get(`${API}/officeBook/get-categories`) : Promise.resolve({ data: { data: [] } }),
  ]);
  const rest = cats.data.data || [];
  const flat = (list, vendorOnly = false) =>
    list.flatMap((c) =>
      (c.expense || []).filter((x) => (vendorOnly ? x?.isVendor : true)).map((x) => ({ _id: x._id, expenseName: x.expenseName, categoryName: c.categoryName, isVendor: !!x?.isVendor }))
    );
  if (kind === "office") {
    const office = oc.data.data || [];
    const pendingAsExpense = (pend.data.data || []).map((p) => ({ _id: p._id, expenseName: p.fullname, categoryName: "Pending", isVendor: false }));
    return { in: [...flat(office.filter((c) => c.categoryName !== "Pending")), ...flat(rest, true), ...pendingAsExpense], out: flat(rest) };
  }
  return {
    staff: (staff.data.data || []).map((x) => ({ _id: x._id, fullname: x.fullname, mobileNumber: x.mobileNumber || 0, category: x.category || "" })),
    pending: (pend.data.data || []).filter((x) => x.category === "Pending").map((x) => ({ _id: x._id, fullname: x.fullname, mobileNumber: x.mobileNumber || 0, category: x.category })),
    vendors: rest.flatMap((c) =>
      (c.expense || [])
        .filter((x) => x?.isVendor)
        .map((x) => ({
          _id: x._id,
          fullname: x.fullname || x.expenseName,
          mobileNumber: x.mobileNumber || 0,
          category: x.category || "",
          expenseName: x.expenseName,
          isVendor: true,
          categoryName: c.categoryName,
          categoryDescription: c.categoryDescription || "",
        }))
    ),
    expenses: flat(rest),
  };
};
const scanLists = (kind, lists) => (kind === "rest" ? restScanLists(lists) : kind === "gh" ? { rooms: ghScanLists(lists.rooms) } : officeScanLists(lists));

/* ---------- the day as it is now: submitted entry (compare only) or the draft ---------- */
// restLocal: the Restaurant screen keeps its draft on this device only (Rad Shiva) -> read / write that one
let restLocal = false;
const localKey = (date) => `qe-rest-${date}`;
const getDraft = async (kind, date) => {
  if (kind === "rest" && restLocal) {
    try {
      return { ...EMPTY.rest, ...(JSON.parse(localStorage.getItem(localKey(date)) || "null") || {}) };
    } catch {
      return { ...EMPTY.rest };
    }
  }
  const { data } = await axios.get(`${API}/quick/draft/${kind}/${date}`).catch(() => ({ data: {} }));
  return { ...EMPTY[kind], ...(data?.data?.draft || {}) };
};
const dayState = async (kind, date) => {
  if (kind === "rest") {
    const { data } = await axios.get(`${API}/restEntry/get-entry/${date}`);
    const d = data.data && !Array.isArray(data.data) && data.data._id ? data.data : null;
    if (d)
      return {
        submitted: true,
        draft: { cash: d.totalCash || 0, card: d.totalCard || 0, pp: d.totalPP || 0, upad: d.upad || [], pending: d.pending || [], pendingUsers: d.pendingUsers || [], expenses: d.expenses || [] },
      };
    return { submitted: false, draft: await getDraft("rest", date) };
  }
  const { data } = await axios.get(`${API}/entry/get-entry/${date}`);
  const entries = Array.isArray(data.data) ? data.data : [];
  if (entries.length) {
    const rooms = {};
    entries.filter((e) => e.period !== "UnPaid").forEach((e) => (rooms[`${e.period}|${e.roomNo}`] = e));
    return { submitted: true, draft: { rooms, jama: [] } };
  }
  return { submitted: false, draft: await getDraft("gh", date) };
};
const putDraft = async (kind, date, change) => {
  const cur = await getDraft(kind, date);
  if (kind === "rest" && restLocal) return localStorage.setItem(localKey(date), JSON.stringify(change(cur)));
  await axios.put(`${API}/quick/draft/${kind}/${date}`, { draft: change(cur), at: Date.now() });
};

/* ---------- write one page into its day ---------- */
const writeRest = async (date, add, money) => {
  const st = await dayState("rest", date);
  if (st.submitted) throw new Error(`${date} is already submitted - open that day to change it`);
  let skipped = 0;
  let added = 0;
  await putDraft("rest", date, (cur) => {
    const next = { ...cur, ...money };
    Object.entries(add).forEach(([sec, rows]) => {
      const have = [...(cur[sec] || [])];
      rows.forEach((r) => {
        if (have.some((h) => h._id && h._id === r._id && near(h.amount, r.amount))) return skipped++; // already in the day
        have.push({ ...r, _k: lineKey() });
        added++;
      });
      next[sec] = have;
    });
    return next;
  });
  return `${added} line${added === 1 ? "" : "s"}${Object.keys(money).length ? " + money" : ""} put in ${date}${skipped ? ` (${skipped} already there)` : ""}${restLocal ? " on this device - open Restaurant for that day here and Submit" : " - open that day and Submit"}`;
};
const writeGh = async (date, list) => {
  const st = await dayState("gh", date);
  if (st.submitted) throw new Error(`${date} is already submitted - open that day to change it`);
  await putDraft("gh", date, (cur) => {
    const rooms = { ...(cur.rooms || {}) };
    list.forEach(({ period, roomNo, patch }) => {
      const k = `${period}|${roomNo}`;
      rooms[k] = { ...(rooms[k] || {}), ...patch };
    });
    return { ...cur, rooms };
  });
  return `${list.length} room line${list.length === 1 ? "" : "s"} put in ${date} - add guest names, then Submit`;
};
// office rows -> their days (owner import, duplicates skipped). Today / future pages are not imported here.
const writeOffice = async (rows) => {
  const today = todayStr();
  const later = rows.filter((r) => !dayjs(r.date, DMY, true).isBefore(dayjs(today, DMY), "day"));
  const go = rows.filter((r) => !later.includes(r));
  let msg = "";
  if (go.length) {
    const { data } = await axios.post(`${API}/import/office-rows`, {
      rows: go.map((r) => ({
        date: r.date,
        section: r.side,
        _id: r.item._id,
        expenseName: r.item.expenseName,
        categoryName: r.item.categoryName,
        isVendor: !!r.item.isVendor,
        fullname: r.fullname,
        amount: num(r.amount),
        modeOfPayment: r.mode,
        remark: "scanned",
      })),
    });
    const s = data.summary || {};
    msg = `${s.created || 0} line${s.created === 1 ? "" : "s"} saved on ${s.days || 0} day(s)${s.skipped ? `, ${s.skipped} already there` : ""}`;
  }
  if (later.length) msg += `${msg ? " · " : ""}${later.length} line${later.length === 1 ? "" : "s"} of today: add them on the Office screen (📷 Scan notebook page)`;
  return msg || "Nothing to put in";
};

/* ---------- checks for one read page ---------- */
const officeProblems = (data, rows) => {
  const out = [];
  if (!(data.days || []).length) out.push("no dates read");
  if (data.readable === "not_this_sheet") out.push("not an Office Book page");
  const noItem = rows.filter((r) => !r.item).length;
  if (noItem) out.push(`${noItem} line${noItem === 1 ? "" : "s"} without an item`);
  if (rows.some((r) => r.unsure)) out.push("hard-to-read line");
  if (rows.some((r) => !okDate(r.date))) out.push("a date not read");
  return out;
};
const officeReady = (rows) => rows.filter((r) => r.item && !r.unsure && !officeRowErrors(r, todayStr(), true).length);

const BulkScanPage = ({ kinds = ["rest", "gh"], restOnDevice = false }) => {
  restLocal = restOnDevice;
  const [kind, setKind] = useState(kinds[0]);
  const [lists, setLists] = useState(null);
  const [items, setItems] = useState([]); // { id, name, img, state: waiting|reading|read|error|done, data, err, date, day, msg }
  const [adding, setAdding] = useState("");
  const [open, setOpen] = useState(null); // id being checked
  const [busyAll, setBusyAll] = useState(false);
  const running = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const color = KIND[kind].color;

  useEffect(() => {
    setLists(null);
    setItems([]);
    loadLists(kind)
      .then(setLists)
      .catch((e) => toast.error(`Could not load the name lists: ${apiError(e)}`));
  }, [kind]);

  const patch = useCallback((id, p) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...(typeof p === "function" ? p(x) : p) } : x))), []);

  // the day of a rest / gh page: submitted or not, and what is already in it
  const loadDay = useCallback(
    async (id, date) => {
      if (kind === "office" || !okDate(date)) return patch(id, { day: null });
      patch(id, { day: { loading: true } });
      try {
        patch(id, { day: await dayState(kind, date) });
      } catch (e) {
        patch(id, { day: { error: apiError(e) } });
      }
    },
    [kind, patch]
  );

  /* add photos / PDFs */
  const addFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    const fresh = [];
    for (const f of files) {
      try {
        if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
          setAdding(`Opening ${f.name}…`);
          const pages = await pdfPages(f, (i, n) => setAdding(`${f.name}: page ${i} of ${n}…`));
          pages.forEach((img, i) => fresh.push({ name: `${f.name} · page ${i + 1}`, img }));
        } else if (f.type.startsWith("image/")) {
          setAdding(`Reading ${f.name}…`);
          fresh.push({ name: f.name, img: await shrink(f) });
        }
      } catch (err) {
        toast.error(`${f.name}: ${err.message || "could not open"}`);
      }
    }
    setAdding("");
    if (!fresh.length) return;
    setItems((list) => [...list, ...fresh.map((x, i) => ({ ...x, id: `p${Date.now().toString(36)}${i}`, state: "waiting" }))]);
  };

  /* read pages, a few at a time */
  const readOne = useCallback(
    async (it, best = false) => {
      patch(it.id, { state: "reading", err: "" });
      try {
        const { data: r } = await axios.post(`${API}/scan/read`, { kind, photos: [it.img], lists: scanLists(kind, lists), best }, { timeout: 240000 });
        const data = r.data;
        const date = kind === "office" ? "" : data.date || "";
        patch(it.id, { state: "read", data, date });
        loadDay(it.id, date);
      } catch (e) {
        patch(it.id, { state: "error", err: apiError(e) });
      }
    },
    [kind, lists, patch, loadDay]
  );
  useEffect(() => {
    if (!lists) return;
    const waiting = items.filter((x) => x.state === "waiting");
    const free = PARALLEL - running.current;
    waiting.slice(0, Math.max(0, free)).forEach((it) => {
      running.current++;
      readOne(it).finally(() => {
        running.current--;
        setItems((l) => [...l]); // wake the queue
      });
    });
  }, [items, lists, readOne]);

  /* what each read page needs */
  const view = useMemo(() => {
    const byDate = {};
    items.forEach((x) => x.state !== "done" && x.data && okDate(x.date) && (byDate[x.date] ||= []).push(x.id));
    return items.map((x, n) => {
      if (!x.data) return { ...x, n: n + 1 };
      let problems = [];
      let ready = null; // what goes in without a review
      if (kind === "office") {
        const o = officeRowsFromScan(x.data, lists);
        problems = officeProblems(x.data, o.rows);
        ready = { rows: officeReady(o.rows), total: o.rows.length };
      } else {
        const d = { ...x.data, date: x.date };
        if (!okDate(x.date)) problems.push("date not read - type it");
        if (x.day?.loading) problems.push("checking the day…");
        if (x.day?.error) problems.push(x.day.error);
        if (x.day?.submitted) problems.push("day already submitted - only compared");
        const draft = x.day?.draft || EMPTY[kind];
        if (kind === "rest") {
          const i = restInit(d, lists, draft);
          problems = [...problems, ...restProblems(d, i).filter((p) => p !== "date not read")];
          ready = restBuild(i.rows, i.money, i.moneyAmt);
        } else {
          const rows = ghInit(d, lists.rooms, draft.rooms);
          problems = [...problems, ...ghProblems(d, rows).filter((p) => p !== "date not read")];
          ready = ghBuild(rows);
        }
        const twin = (byDate[x.date] || []).filter((id) => id !== x.id);
        if (twin.length) problems.push(`same date as page ${twin.map((id) => items.findIndex((y) => y.id === id) + 1).join(", ")} - keep one`);
      }
      if (x.data.seenBefore) problems.push("this photo was scanned before");
      return { ...x, n: n + 1, problems, ready };
    });
  }, [items, kind, lists]);

  const putIn = async (v, built) => {
    try {
      const msg =
        kind === "rest" ? await writeRest(v.date, built.add, built.money) : kind === "gh" ? await writeGh(v.date, built) : await writeOffice(built.rows);
      patch(v.id, { state: "done", msg });
      return true;
    } catch (e) {
      toast.error(`Page ${v.n}: ${apiError(e)}`);
      return false;
    }
  };
  const readyAll = view.filter((v) => v.state === "read" && !v.problems.length);
  const putAll = async () => {
    setBusyAll(true);
    let n = 0;
    for (const v of readyAll) if (await putIn(v, v.ready)) n++;
    setBusyAll(false);
    if (n) toast.success(`${n} page${n === 1 ? "" : "s"} put in`, { duration: 5000 });
  };

  const counts = { all: items.length, wait: items.filter((x) => x.state === "waiting" || x.state === "reading").length, done: items.filter((x) => x.state === "done").length };
  const cur = view.find((v) => v.id === open) || null;

  return (
    <Box sx={{ maxWidth: 980, mx: "auto", p: { xs: 1.5, md: 3 } }}>
      <Typography variant="h5" fontWeight={900}>
        📥 Bulk scan
      </Typography>
      <Typography variant="body2" color={Q.muted} sx={{ mb: 2 }}>
        Add many photos or a PDF at once. Each page is read by the AI, checked against that day, and put into its own day. Nothing goes into a submitted day.
      </Typography>

      {kinds.length > 1 && (
        <ToggleButtonGroup exclusive value={kind} onChange={(e, v) => v && !counts.wait && setKind(v)} size="small" sx={{ mb: 2, flexWrap: "wrap" }}>
          {kinds.map((k) => (
            <ToggleButton key={k} value={k} sx={{ fontWeight: 800 }}>
              {KIND[k].label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}

      {kind === "rest" && restOnDevice && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Restaurant pages go into this device's Restaurant draft of each day. Open Restaurant for that day on this same device, check, and press Submit. Do not
          also enter the same day on the hotel PC.
        </Alert>
      )}
      <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 3, p: 2, bgcolor: "#fff", mb: 2 }}>
        <Typography fontWeight={800} sx={{ mb: 1 }}>
          1. Add pages: {KIND[kind].label}
        </Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          <Button variant="contained" component="label" disabled={!lists || !!adding} sx={{ bgcolor: color, fontWeight: 800, "&:hover": { bgcolor: color } }}>
            🖼 Choose photos / PDF
            <input hidden type="file" multiple accept="image/*,application/pdf,.pdf" onChange={addFiles} />
          </Button>
          <Button variant="outlined" component="label" disabled={!lists || !!adding} sx={{ fontWeight: 800, color, borderColor: color }}>
            📷 Take photo
            <input hidden type="file" accept="image/*" capture="environment" onChange={addFiles} />
          </Button>
          {!lists && <Typography variant="body2" color={Q.muted}>Loading names…</Typography>}
          {adding && <Typography variant="body2" color={Q.muted}>{adding}</Typography>}
        </Stack>
        <Typography variant="caption" color={Q.muted} component="div" sx={{ mt: 1 }}>
          One page = one sheet ({kind === "office" ? "a notebook photo of two facing pages is fine" : "one day"}). Pages are read {PARALLEL} at a time, about 20-40 seconds each.
        </Typography>
      </Box>

      {items.length > 0 && (
        <Box sx={{ border: `1px solid ${Q.line}`, borderRadius: 3, p: 2, bgcolor: "#fff" }}>
          <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
            <Typography fontWeight={800} sx={{ flex: 1 }}>
              2. Check and put in
            </Typography>
            <Chip size="small" label={`${counts.all} page${counts.all === 1 ? "" : "s"}`} />
            {counts.wait > 0 && <Chip size="small" color="info" label={`${counts.wait} reading`} />}
            {counts.done > 0 && <Chip size="small" color="success" label={`${counts.done} put in`} />}
          </Stack>
          {counts.wait > 0 && <LinearProgress sx={{ mb: 1 }} />}
          <Button
            fullWidth
            variant="contained"
            disabled={busyAll || !readyAll.length}
            onClick={putAll}
            sx={{ bgcolor: color, fontWeight: 800, py: 1.2, mb: 1.5, "&:hover": { bgcolor: color } }}
          >
            {busyAll ? "Putting in…" : readyAll.length ? `Put in all ${readyAll.length} page${readyAll.length === 1 ? "" : "s"} that need no check` : "No page is ready yet - open the pages marked 'Check'"}
          </Button>
          {view.map((v) => (
            <PageRow key={v.id} v={v} kind={kind} color={color} onOpen={() => setOpen(v.id)} onRemove={() => setItems((l) => l.filter((x) => x.id !== v.id))} onRetry={() => readOne(v)} onDate={(d) => (patch(v.id, { date: d }), okDate(d) && loadDay(v.id, d))} />
          ))}
        </Box>
      )}

      <EditorDialog open={!!cur} onClose={() => setOpen(null)} title={cur ? `Page ${cur.n} · ${cur.name}` : ""} subtitle={cur ? `${KIND[kind].one}${cur.date ? ` · ${cur.date}` : ""}` : ""}>
        {cur && cur.data && (
          <Stack spacing={1.5}>
            <img src={cur.img} alt="" style={{ width: "100%", maxHeight: 260, objectFit: "contain", borderRadius: 8, border: `1px solid ${Q.line}` }} />
            {cur.data.warnings?.length > 0 && (
              <Alert severity="info" sx={{ "& ul": { m: 0, pl: 2 } }}>
                <ul>
                  {cur.data.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {cur.state === "done" ? (
              <Alert severity="success">{cur.msg}</Alert>
            ) : kind === "office" ? (
              <>
                <OfficeScanReview
                  data={cur.data}
                  lists={lists}
                  date={todayStr()}
                  isAdmin
                  onUse={async (rows) => {
                    const ok = rows.filter((r) => !r.errors.length);
                    if (ok.length < rows.length) toast.error(`${rows.length - ok.length} line(s) still need an item / amount / mode - not put in`);
                    if (ok.length && (await putIn(cur, { rows: ok }))) setOpen(null);
                  }}
                />
              </>
            ) : !okDate(cur.date) ? (
              <Alert severity="warning">Type the date of this page first (in the list).</Alert>
            ) : kind === "rest" ? (
              <RestScanReview
                data={{ ...cur.data, date: cur.date }}
                date={cur.date}
                lists={lists}
                draft={cur.day?.draft || EMPTY.rest}
                locked={!!cur.day?.submitted}
                onApply={async (add, money) => (await putIn(cur, { add, money })) && setOpen(null)}
              />
            ) : (
              <GhScanReview
                data={{ ...cur.data, date: cur.date }}
                date={cur.date}
                rooms={lists.rooms}
                draftRooms={cur.day?.draft?.rooms || {}}
                locked={!!cur.day?.submitted}
                onApply={async (list) => (await putIn(cur, list)) && setOpen(null)}
              />
            )}
            {cur.state !== "done" && (
              <Button size="small" onClick={() => (readOne(cur, true), setOpen(null))}>
                Read this page again (best AI)
              </Button>
            )}
          </Stack>
        )}
      </EditorDialog>
    </Box>
  );
};

/* one page in the list */
const PageRow = ({ v, kind, color, onOpen, onRemove, onRetry, onDate }) => {
  const s = v.state;
  const summary = (() => {
    if (!v.data) return "";
    if (kind === "office") {
      const days = (v.data.days || []).map((d) => d.date).filter(Boolean);
      return `${days.join(", ") || "no date"} · ${v.ready?.total || 0} line${v.ready?.total === 1 ? "" : "s"}`;
    }
    if (kind === "rest") return `cash ${inr(v.data.cash)} · UPI ${inr(v.data.upi)} · ${(v.data.expenses || []).length + (v.data.advances || []).length} lines`;
    return `${(v.data.rooms || []).length} room lines · total ${inr(v.data.header?.totalAmount || (v.data.rooms || []).reduce((t, x) => t + num(x.amount), 0))}`;
  })();
  return (
    <Box sx={{ py: 1, borderTop: `1px solid ${Q.line}`, opacity: s === "done" ? 0.7 : 1 }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <img src={v.img} alt="" style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 6, border: `1px solid ${Q.line}` }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={800} noWrap>
            {v.n}. {kind !== "office" && v.date ? `${v.date} · ` : ""}
            <Typography component="span" variant="body2" color={Q.muted}>
              {v.name}
            </Typography>
          </Typography>
          {s === "waiting" && <Typography variant="caption" color={Q.muted}>Waiting…</Typography>}
          {s === "reading" && <Typography variant="caption" color={Q.muted}>Reading…</Typography>}
          {s === "error" && <Typography variant="caption" color={Q.bad}>{v.err}</Typography>}
          {s === "done" && <Typography variant="caption" color={Q.good} component="div">✓ {v.msg}</Typography>}
          {s === "read" && (
            <>
              <Typography variant="caption" color={Q.muted} component="div">
                {summary}
              </Typography>
              {v.problems.length ? (
                <Typography variant="caption" color={Q.bad} component="div">
                  Check: {v.problems.join(" · ")}
                </Typography>
              ) : (
                <Typography variant="caption" color={Q.good} component="div">
                  ✓ Ready{kind === "office" ? ` - ${v.ready.rows.length} line${v.ready.rows.length === 1 ? "" : "s"}` : ""}
                </Typography>
              )}
            </>
          )}
          {s === "read" && kind !== "office" && !okDate(v.date) && (
            <TextField size="small" placeholder="DD-MM-YYYY" value={v.date || ""} onChange={(e) => onDate(e.target.value.trim())} sx={{ mt: 0.5, width: 150 }} />
          )}
        </Box>
        {s === "read" && (
          <Button size="small" variant={v.problems.length ? "contained" : "outlined"} onClick={onOpen} sx={{ fontWeight: 800, ...(v.problems.length ? { bgcolor: color, "&:hover": { bgcolor: color } } : { color, borderColor: color }) }}>
            {v.problems.length ? "Check" : "View"}
          </Button>
        )}
        {s === "done" && (
          <Button size="small" onClick={onOpen}>
            View
          </Button>
        )}
        {s === "error" && (
          <Button size="small" onClick={onRetry}>
            Try again
          </Button>
        )}
        {s !== "reading" && s !== "done" && (
          <Button size="small" color="error" onClick={onRemove} sx={{ minWidth: 0 }}>
            ✕
          </Button>
        )}
      </Stack>
      {s === "read" && kind === "office" && <BooksLine data={v.data} />}
    </Box>
  );
};
// Restaurant / GH collection lines of a notebook page: only compared with the system
const BooksLine = ({ data }) => {
  const books = useMemo(() => officeRowsFromScan(data, { in: [], out: [] }).books, [data]);
  if (!books.length) return null;
  return (
    <Box sx={{ pl: 8, pt: 0.5 }}>
      <BooksCheck books={books} />
    </Box>
  );
};

export default BulkScanPage;
