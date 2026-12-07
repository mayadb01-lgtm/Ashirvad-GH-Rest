import express from "express";
import process from "process";
const app = express();
import cookieParser from "cookie-parser";
import bodyParser from "body-parser";
import cors from "cors";
import dotenv from "dotenv";

app.use(
  cors({
    origin: [process.env.CLIENT_URL, "http://localhost:5173"],
    credentials: true,
  })
);

app.use(express.json({ limit: "10mb" })); // bulk import ke liye limit badhayi
app.use(cookieParser());
app.get("/test", (req, res) => {
  res.send("Hello World!");
});
app.use(bodyParser.urlencoded({ extended: true }));

// Environment variables
if (process.env.NODE_ENV !== "PRODUCTION") {
  dotenv.config({ path: "./.env" });
}

// Import routes
import user from "./controller/user.js";
import admin from "./controller/admin.js";
import entry from "./controller/entry.js";
import restEntry from "./controller/restEntry.js";
import restStaff from "./controller/restStaff.js";
import restCategory from "./controller/restCategory.js";
import pendingRestAggregation from "./controller/pendingRestAggregation.js";
import restPending from "./controller/restPending.js";
import officeBook from "./controller/officeBook.js";
import room from "./controller/room.js";
import staffSalary from "./controller/staffSalary.js";
import vendor from "./controller/vendor.js";
import dataImport from "./controller/import.js";
import backup from "./controller/backup.js";
import { apiGate } from "./middleware/security.js";
import owner from "./controller/owner.js";
import insights from "./controller/insights.js";
import officeTypes from "./controller/officeTypes.js";
import restDues from "./controller/restDues.js";
import counterCash from "./controller/counterCash.js";
import banquet from "./controller/banquet.js";
import guestRegister from "./controller/guestRegister.js";
import purchase from "./controller/purchase.js";
import roomCharges from "./controller/roomCharges.js";
import invoice from "./controller/invoice.js";
import { stayRouter, bookingRouter } from "./controller/stays.js";
import quickEntry from "./controller/quickEntry.js";
import staffAccounts from "./controller/staffAccounts.js";
import forecast from "./controller/forecast.js";
import performance from "./controller/performance.js";
import group from "./controller/group.js";
import rasoi from "./controller/rasoi.js";
import jobs from "./controller/jobs.js";
import hotelPcPull from "./controller/hotelPcPull.js";
import bizGraph from "./controller/bizGraph.js";
import staffInsights from "./controller/staffInsights.js";
import dashLock from "./controller/dashLock.js";
import sheetReader from "./controller/sheetReader.js";

// Use routes
// 🔒 Har API ke liye login zaroori (public list security.js mein)
app.set("trust proxy", 1);
app.use("/api/v1", apiGate);

app.use("/api/v1/user", user);
app.use("/api/v1/admin", admin);
app.use("/api/v1/entry", entry);
app.use("/api/v1/restEntry", restEntry);
app.use("/api/v1/restStaff", restStaff);
app.use("/api/v1/restCategory", restCategory);
app.use("/api/v1/aggregation", pendingRestAggregation);
app.use("/api/v1/vendor", vendor);
app.use("/api/v1/restPending", restPending);
app.use("/api/v1/officeBook", officeBook);
app.use("/api/v1/room", room);
app.use("/api/v1/staffSalary", staffSalary);
app.use("/api/v1/import", dataImport);
app.use("/api/v1/owner", owner); // read-only owner report
app.use("/api/v1/guest-register", guestRegister); // govt guest register (alag collection)
app.use("/api/v1/purchase", purchase); // restaurant purchase bills (alag collection)
app.use("/api/v1/scan", sheetReader); // 📷 photo of a paper day sheet -> lines for the entry screen (saves nothing)
app.use("/api/v1/room-charges", roomCharges); // food bill + extra charges (alag collection)
app.use("/api/v1/invoice", invoice); // GST / Non-GST invoice (alag collection + numbering)
app.use("/api/v1/stay", stayRouter); // continue stay + checkout (alag collection)
app.use("/api/v1/booking", bookingRouter); // advance booking (alag collection)
app.use("/api/v1/banquet", banquet); // Banquet: package, booking, bill (naye collections)
app.use("/api/v1/counter", counterCash); // GH baaki Office mein + counter cash Office ko (naye collections)
app.use("/api/v1/rest-dues", restDues); // restaurant: purana udhaar wasool (naya collection)
app.use("/api/v1/office-types", officeTypes); // owner: Office category ka type (sirf reports ke liye, naya collection)
app.use("/api/v1/insights", insights); // read-only: cashflow, GH growth, kharch control, data check
app.use("/api/v1/backup", backup);
app.use("/api/v1/quick", quickEntry); // mobile/PC quick entry helpers (read-only)
app.use("/api/v1/staff-accounts", staffAccounts); // owner: staff ka department / band-chalu
app.use("/api/v1/forecast", forecast); // read-only: aage ka andaza + important dates (sirf owner/admin)
app.use("/api/v1/dash-lock", dashLock); // dashboard ka alag password (sirf Super Admin)
app.use("/api/v1/staff-insights", staffInsights); // staff ranking: din-wise hazri (kitchen_staff_days) + advance + salary (padhta)
app.use("/api/v1/biz", bizGraph); // naye graphs + sales goals (daily read-only, goals alag collection)
app.use("/api/v1/performance", performance); // read-only: saal vs saal performance (sirf owner/admin)
app.use("/api/v1/group", group); // read-only: sab hotels ka ek dashboard (summary key se)
// Hotel PC data: Rad Shiva PULLS it (Super Admin button "Import from cashier PC"); nothing is pushed in from outside.
// The old inbound POST /api/v1/pos-sync and /api/v1/hotel-sense-sync are gone (their apply logic is used by the pull).
app.use("/api/v1/hotel-pc", hotelPcPull);
app.use("/api/v1/jobs", jobs); // staff bharti: khula apply form (sirf kitchen_candidates)
app.use("/api/v1/rasoi", rasoi); // Rasoi Board (kitchen): apne naye kitchen_* collections; app ka sale sirf padhta hai

export default app;
