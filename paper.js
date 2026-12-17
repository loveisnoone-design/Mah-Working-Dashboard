// Paperwork: a quotation or invoice built from a job, exported as PDF.
// The document is filled in from the job every time it opens, so days, rates
// and totals always match the job. A document can be kept as a numbered
// version, which stays as it was even when the job changes later.
(() => {
  const FC = window.FC;
  if (!FC) return;
  const $ = (s, el = document) => el.querySelector(s);
  const PROFILE_KEY = "show-calendar-profile";
  const PAGE_W = 794, PAGE_H = 1123; // A4 at 96 dpi
  const KINDS = {
    quote: { th: "ใบเสนอราคา", en: "Quotation", prefix: "QT" },
    invoice: { th: "ใบแจ้งหนี้", en: "Invoice", prefix: "INV" },
  };
  const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const TYPE_EN = { show: "Show", setup: "Load-in / rehearsal", travel: "Travel", dark: "Dark day" };
  // Document language: Thai (with small English labels) or English throughout
  let EN = false;
  const t = (th, en) => (EN ? en : th);
  const both = (th, en) => (EN ? en : `${th} / ${en}`);
  const TYPE_TH = { show: "Show", setup: "Load-in / ซ้อม", travel: "เดินทาง", dark: "Dark day" };

  const dialog = $("#paperDialog"), form = $("#paperForm"), preview = $("#paperPreview"), status = $("#paperStatus");
  let job = null, viewing = null, built = null, buildTimer = 0, buildSeq = 0;

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const amt = (n) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const thDate = (isoDate) => { const d = FC.parseISO(isoDate); return EN ? `${d.getDate()} ${EN_MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${d.getFullYear() + 543}`; };
  const byDate = (a, b) => a.date.localeCompare(b.date);

  // ---------- Your details: part of the calendar, so they sync with everything else ----------
  const prof = () => {
    if (!FC.state.profile) {
      let old = {};
      try { old = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {}; } catch { /* nothing kept */ }
      delete old.idPhoto; // ID card copies are no longer part of the paperwork
      FC.state.profile = old;
      localStorage.removeItem(PROFILE_KEY);
      if (Object.keys(old).length) FC.save();
    }
    return FC.state.profile;
  };
  // The calendar can be replaced by a sync while this window is open: always work on the live copy of the job
  const live = () => { if (job) job = FC.state.jobs.find((x) => x.id === job.id) || job; return job; };

  // ---------- Amount in Thai words ----------
  function thaiNumber(n) {
    const D = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
    const U = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
    if (n === 0) return "ศูนย์";
    let out = "";
    if (n >= 1e6) { out += thaiNumber(Math.floor(n / 1e6)) + "ล้าน"; n %= 1e6; }
    const s = String(n);
    for (let i = 0; i < s.length; i++) {
      const d = +s[i], pos = s.length - 1 - i;
      if (!d) continue;
      if (pos === 1) out += d === 1 ? "สิบ" : d === 2 ? "ยี่สิบ" : D[d] + "สิบ";
      else if (pos === 0 && d === 1 && (s.length > 1 || out)) out += "เอ็ด";
      else out += D[d] + U[pos];
    }
    return out;
  }
  function englishNumber(n) {
    const A = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
    const B = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
    if (n < 20) return A[n];
    if (n < 100) return B[Math.floor(n / 10)] + (n % 10 ? "-" + A[n % 10] : "");
    if (n < 1000) return A[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + englishNumber(n % 100) : "");
    for (const [size, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) {
      if (n >= size) return englishNumber(Math.floor(n / size)) + " " + name + (n % size ? " " + englishNumber(n % size) : "");
    }
    return "";
  }
  function bahtText(value) {
    if (EN) {
      const st = Math.round(value * 100), b = Math.floor(st / 100), s2 = st % 100;
      const text = `${englishNumber(b)} baht${s2 ? ` and ${englishNumber(s2)} satang` : " only"}`;
      return text[0].toUpperCase() + text.slice(1);
    }
    const satang = Math.round(value * 100);
    const baht = Math.floor(satang / 100), st = satang % 100;
    return (baht ? thaiNumber(baht) + "บาท" : st ? "" : "ศูนย์บาท") + (st ? thaiNumber(st) + "สตางค์" : "ถ้วน");
  }

  // ---------- Document details kept on the job ----------
  function nextNumber(kind, year) {
    const head = `${KINDS[kind].prefix}-${year}-`;
    let max = 0;
    for (const j of FC.state.jobs) {
      const no = j.doc?.nos?.[kind];
      if (no && no.startsWith(head)) max = Math.max(max, parseInt(no.slice(head.length), 10) || 0);
    }
    return head + String(max + 1).padStart(3, "0");
  }
  function ensureDoc(j) {
    const today = FC.iso(new Date());
    const d = (j.doc ||= {});
    d.kind ||= j.status === "invoiced" || j.status === "paid" ? "invoice" : "quote";
    d.nos ||= {};
    d.issued ||= today;
    d.validDays ||= 15;
    d.contact ??= (j.contacts || []).find((c) => c.name)?.name || "";
    d.address ??= "";
    d.taxId ??= "";
    delete d.includeId;
    d.lang = d.lang === "en" ? "en" : "th";
    d.pay ||= {};
    d.pay.mode = d.pay.mode === "full" ? "full" : "deposit";
    d.pay.depositPct = Math.min(100, Math.max(1, FC.num(d.pay.depositPct, 50)));
    d.pay.days = Math.max(0, FC.num(d.pay.days, 15));
    d.nos[d.kind] ||= nextNumber(d.kind, FC.parseISO(d.issued).getFullYear());
    d.no = d.nos[d.kind];
    return d;
  }

  // ---------- Rows, straight from the job ----------
  function dateList(days) {
    const ds = [...days].sort(byDate).map((d) => FC.parseISO(d.date));
    return ds.map((d, i) => (i === ds.length - 1 || ds[i + 1].getMonth() !== d.getMonth() ? `${d.getDate()} ${(EN ? EN_MONTHS : TH_MONTHS)[d.getMonth()]}` : d.getDate())).join(", ");
  }
  function dateRange(days) {
    if (!days.length) return t("ยังไม่ระบุวัน", "No dates yet");
    const s = [...days].sort(byDate);
    const a = FC.parseISO(s[0].date), b = FC.parseISO(s[s.length - 1].date);
    const n = new Set(s.map((d) => d.date)).size;
    const count = EN ? ` (${n} day${n === 1 ? "" : "s"})` : ` (${n} วัน)`;
    if (s[0].date === s[s.length - 1].date) return thDate(s[0].date) + count;
    if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()}–${thDate(s[s.length - 1].date)}` + count;
    return `${a.getDate()} ${(EN ? EN_MONTHS : TH_MONTHS)[a.getMonth()]} – ${thDate(s[s.length - 1].date)}` + count;
  }
  function rowsFor(j) {
    const r = FC.state.rates, c = FC.jobCalc(j), p = c.parts;
    const system = FC.PACKAGES[j.package] || "";
    const rows = [];
    const firstDay = (type) => j.days.filter((d) => d.type === type).map((d) => d.date).sort()[0] || "";
    for (const type of Object.keys(p.groups).sort((a, b) => firstDay(a).localeCompare(firstDay(b)))) {
      const g = p.groups[type];
      const days = j.days.filter((d) => d.type === type);
      rows.push({
        th: `ค่าบริการควบคุมระบบภาพ ${FC.num(r.baseHours)} ชม./วัน`, en: "Video system operation", enFull: `Video system operation, ${FC.num(r.baseHours)} hr/day`,
        sub: `${system}, ${t(TYPE_TH[type], TYPE_EN[type])}${g.pct !== 100 ? t(` คิด ${g.pct}%`, ` at ${g.pct}%`) : ""}: ${dateList(days)}`,
        qty: g.n, each: g.each, total: g.n * g.each,
      });
    }
    if (p.pb) rows.push({
      th: "ค่าอุปกรณ์ระบบ Playback", en: "Equipment rental",
      enFull: "Playback system rental",
      sub: `Personal playback system kit: Mac Studio M5 Ultra ${t("พร้อมซอฟต์แวร์และชุดสายสัญญาณ", "with software and signal cables")}: ${dateList(j.days.filter((d) => d.playback))}`,
      qty: p.pbDays, each: FC.num(r.playback), total: p.pb,
    });
    if (p.ext) rows.push({
      th: "ค่าล่วงเวลา", en: "Overtime",
      sub: `${t(`เกิน ${FC.num(r.baseHours)} ชม. สูงสุด ${FC.num(r.maxHours)} ชม./วัน เหมาจ่าย`, `Over ${FC.num(r.baseHours)} hr, up to ${FC.num(r.maxHours)} hr/day, flat fee`)}: ${dateList(j.days.filter((d) => { const h = FC.dayHours(d); return h != null && h > FC.num(r.baseHours); }))}`,
      qty: p.extDays, each: FC.num(r.extFee), total: p.ext,
    });
    if (p.transport) rows.push({
      th: "ค่าเดินทางและขนส่ง", en: "Transport allowance",
      sub: t("เดินทางและขนย้ายอุปกรณ์ ไป-กลับสนามบิน", "Travel and equipment transfer to and from the airport"), qty: 1, unit: "ทริป", each: p.transport, total: p.transport,
    });
    return { rows, subtotal: p.labor + p.ext + p.pb + p.transport, discount: p.discount || 0, discountPct: p.discountPct || 0, pct: p.pctAmount, total: c.total };
  }
  function pctBase(discounted) {
    const r = FC.state.rates;
    if (r.pctOnExt && r.pctOnPlayback && r.pctOnTransport) return t("ยอดรวมทั้งหมด", "the whole subtotal") + (discounted ? t("หลังหักส่วนลด", ", after the discount") : "");
    return [t("ค่าบริการ", "service fee"), r.pctOnExt ? t("ค่าล่วงเวลา", "overtime") : "", r.pctOnPlayback ? t("ค่าอุปกรณ์", "equipment") : "", r.pctOnTransport ? t("ค่าเดินทาง", "transport") : ""].filter(Boolean).join(" + ");
  }

  function terms(pay = { mode: "deposit", depositPct: 50, days: 15 }) {
    const r = FC.state.rates, m = whole;
    if (EN) return [
      ["Working Hours & Overtime", "", [
        `The standard rate covers ${m(r.baseHours)} working hours per day (including a 1-hour meal break), counted from call time to wrap time.`,
        `Work beyond ${m(r.baseHours)} hours is charged a flat overtime fee of ${m(r.extFee)} baht per day. Working time is limited to ${m(r.maxHours)} hours per day, for safety and for reliable operation of the system on site.`]],
      ["System Classification", "", [
        `Small System (${m(r.packages.small)} baht/day): basic video operation, playback or one small switcher system (such as Resolume, Millumin, Roland, ATEM).`,
        `Big System (${m(r.packages.big)} baht/day): large screen management, multi-screen or multi-projector blends, or systems that need specialist skills (such as Barco E2, Analog Way LivePremier, Disguise).`,
        `Oversea (${m(r.packages.oversea)} baht/day): any work outside Thailand.`]],
      ["Oversea Logistics", "", [
        "The client covers all travel costs: return flights (at least 30 kg checked baggage for equipment), a single-occupancy hotel room near the venue, meals during the work, and local transport on site.",
        `Travel and equipment transfer within Thailand to and from the airport is charged an additional ${m(r.transport)} baht per trip.`,
        `Travel days and dark days with no setup or show are charged at ${m(r.dayPct.travel)}% of the normal day rate.`]],
      ["Equipment Liability", "", [
        "The client provides stable power (clean power / UPS) at the control position (FOH) and a working area safe from water, humidity and heat.",
        "If the provider's equipment (Mac Studio M5 Ultra and peripherals) is damaged by on-site power, by an accident caused by the client's crew, or by a natural event at the venue, the client agrees to pay for the repair or replacement at actual value."]],
      ["Payment & Cancellation", "", pay.mode === "full" ? [
        `Full payment: within ${m(pay.days)} days of the end of the job and receipt of the invoice, or as agreed.`,
        "Cancellation: if cancelled less than 48 hours before the job starts, the client pays the full fee (100%)."] : [
        `Deposit ${m(pay.depositPct)}%: paid in advance to confirm the booking, at least 7 days before the job starts (or before the travel day for overseas work), or as agreed.`,
        ...(pay.depositPct < 100 ? [`Balance ${m(100 - pay.depositPct)}%: within ${m(pay.days)} days of the end of the job and receipt of the invoice, or as agreed.`] : []),
        `Cancellation: if cancelled less than 7 days before the job starts, the ${m(pay.depositPct)}% deposit is not refunded. If cancelled less than 48 hours before the job starts, the client pays the full fee (100%).`]],
    ];
    return [
      ["ชั่วโมงการทำงานและค่าล่วงเวลา", "Working Hours & Overtime", [
        `อัตราค่าบริการปกติครอบคลุมเวลาทำงาน ${m(r.baseHours)} ชั่วโมงต่อวัน (รวมเวลาพักรับประทานอาหาร 1 ชั่วโมง) นับตั้งแต่เวลาเรียกตัว (Call Time) จนถึงเวลาเสร็จสิ้นภารกิจ (Wrap Time)`,
        `หากปฏิบัติงานเกิน ${m(r.baseHours)} ชั่วโมง คิดค่าล่วงเวลาเหมาจ่ายเพิ่ม ${m(r.extFee)} บาท/วัน โดยจำกัดชั่วโมงทำงานสูงสุดไม่เกิน ${m(r.maxHours)} ชั่วโมงต่อวัน เพื่อความปลอดภัยและประสิทธิภาพในการควบคุมระบบหน้างาน`]],
      ["การจัดประเภทขนาดระบบ", "System Classification", [
        `Small System (${m(r.packages.small)} บาท/วัน): งานควบคุมระบบภาพพื้นฐาน Playback หรือ Switcher ขนาดเล็ก 1 ระบบ (เช่น Resolume / Millumin / Roland / ATEM)`,
        `Big System (${m(r.packages.big)} บาท/วัน): งาน Screen Management ขนาดใหญ่ Multi-screen / Multi-projector Blend หรือระบบที่ต้องใช้ความเชี่ยวชาญเฉพาะทาง (เช่น Barco E2, Analog Way LivePremier, Disguise)`,
        `Oversea (${m(r.packages.oversea)} บาท/วัน): งานปฏิบัติงานนอกราชอาณาจักรไทยทุกประเภท`]],
      ["เงื่อนไขเฉพาะงานต่างประเทศ", "Oversea Logistics", [
        "ผู้ว่าจ้างรับผิดชอบค่าใช้จ่ายด้านการเดินทางทั้งหมด ได้แก่ ตั๋วเครื่องบินไป-กลับ (น้ำหนักสัมภาระโหลดอย่างน้อย 30 กก. สำหรับอุปกรณ์) ที่พักโรงแรมเดี่ยว (Single Occupancy) ใกล้สถานที่จัดงาน อาหารระหว่างปฏิบัติงาน และค่าเดินทางท้องถิ่นหน้างาน",
        `คิดค่าเดินทางและขนย้ายอุปกรณ์ในประเทศไทยไป-กลับสนามบินเพิ่มเติม ${m(r.transport)} บาทต่อทริป`,
        `วันเดินทาง (Travel Day) หรือวันว่างระหว่างรอแสดง (Dark Day) ที่ไม่มีการเซ็ตอัพหรือรันงาน คิดอัตรา ${m(r.dayPct.travel)}% ของค่าแรงปกติ`]],
      ["ความรับผิดชอบต่ออุปกรณ์", "Equipment Liability", [
        "ผู้ว่าจ้างต้องจัดเตรียมระบบไฟฟ้าที่เสถียร (Clean Power / UPS) บริเวณจุดควบคุม (FOH) และพื้นที่ทำงานที่ปลอดภัยจากน้ำ ความชื้น และความร้อน",
        "หากอุปกรณ์ของผู้ให้บริการ (Mac Studio M5 Ultra และอุปกรณ์ต่อพ่วง) เสียหายจากระบบไฟฟ้าหน้างาน อุบัติเหตุจากทีมงานของผู้ว่าจ้าง หรือภัยธรรมชาติในพื้นที่จัดงาน ผู้ว่าจ้างตกลงรับผิดชอบค่าซ่อมแซมหรือชดใช้ตามมูลค่าจริง"]],
      ["การชำระเงินและการยกเลิกงาน", "Payment & Cancellation", pay.mode === "full" ? [
        `ชำระเต็มจำนวน: ภายใน ${m(pay.days)} วัน นับจากวันที่จบงานและได้รับใบแจ้งหนี้ หรือตามแต่ตกลง`,
        "การยกเลิกงาน: หากยกเลิกน้อยกว่า 48 ชั่วโมงก่อนเริ่มงาน ผู้ว่าจ้างต้องชำระค่าบริการเต็มจำนวน 100%"] : [
        `มัดจำ ${m(pay.depositPct)}%: ชำระล่วงหน้าเพื่อยืนยันคิวงานอย่างน้อย 7 วันก่อนวันเริ่มงาน (หรือก่อนวันเดินทางสำหรับงานต่างประเทศ) หรือตามแต่ตกลง`,
        ...(pay.depositPct < 100 ? [`ส่วนที่เหลือ ${m(100 - pay.depositPct)}%: ชำระภายใน ${m(pay.days)} วัน นับจากวันที่จบงานและได้รับใบแจ้งหนี้ หรือตามแต่ตกลง`] : []),
        `การยกเลิกงาน: หากยกเลิกน้อยกว่า 7 วันก่อนวันเริ่มงาน ขอสงวนสิทธิ์ไม่คืนเงินมัดจำ ${m(pay.depositPct)}% และหากยกเลิกน้อยกว่า 48 ชั่วโมงก่อนเริ่มงาน ผู้ว่าจ้างต้องชำระค่าบริการเต็มจำนวน 100%`]],
    ];
  }

  // ---------- The two pages ----------
  const blank = (text) => `<span class="pp-blank">${text}</span>`;
  const or = (value, placeholder) => (value ? esc(value) : blank(placeholder));

  function pagesHTML(j, version) {
    const d = j.doc, k = KINDS[d.kind];
    EN = d.lang === "en";
    const calc = rowsFor(j);
    const invoice = d.kind === "invoice";
    const until = FC.addDays(d.issued, FC.num(d.validDays, 15));
    const due = j.invoiceDue || FC.addDays(d.issued, 15);
    const pm = d.pay || { mode: "deposit", depositPct: 50, days: 15 };
    const deposit = Math.round(calc.total * pm.depositPct) / 100;
    const venue = [j.venue, j.city].filter(Boolean).join(", ");
    const me = prof();

    const rows = calc.rows.map((r) => `
      <tr>
        <th scope="row">${EN ? `<b>${r.enFull || r.en}</b>` : `<b>${r.th}</b> <span class="pp-mute">/ ${r.en}</span>`}<br><span class="pp-sub">${esc(r.sub)}</span></th>
        <td>${r.qty}</td><td>${amt(r.each)}</td><td><b>${amt(r.total)}</b></td>
      </tr>`).join("") || `<tr><th scope="row" colspan="4" class="pp-mute">${t("ยังไม่มีวันทำงานในงานนี้ เพิ่มวันในหน้ารายละเอียดงานก่อน", "This job has no working days yet. Add days in the job first.")}</th></tr>`;

    const pay = invoice ? `
      <div class="pp-step"><i class="on">฿</i><div><b>${t("ยอดที่ต้องชำระ", "Amount due")} : ${amt(calc.total)} ${t("บาท", "THB")}</b><br><span class="pp-mute">${t("ภายใน", "By")} ${thDate(due)}</span></div></div>` : `
      ${pm.mode === "full" ? `<div class="pp-step"><i class="on">฿</i><div><b>${t("ชำระเต็มจำนวน", "Full payment")} : ${amt(calc.total)} ${t("บาท", "THB")}</b><br><span class="pp-mute">${t(`ภายใน ${whole(pm.days)} วันหลังจบงานและได้รับใบแจ้งหนี้`, `Within ${whole(pm.days)} days of the end of the job and receipt of the invoice`)}</span></div></div>` : `
      <div class="pp-step"><i class="on">1</i><div><b>${t("มัดจำ", "Deposit")} ${whole(pm.depositPct)}% : ${amt(deposit)} ${t("บาท", "THB")}</b><br><span class="pp-mute">${t(`ภายใน ${thDate(until)} เพื่อยืนยันคิวงาน`, `By ${thDate(until)}, to confirm the booking`)}</span></div></div>
      ${pm.depositPct < 100 ? `<div class="pp-step"><i>2</i><div><b>${t("ส่วนที่เหลือ", "Balance")} ${whole(100 - pm.depositPct)}% : ${amt(calc.total - deposit)} ${t("บาท", "THB")}</b><br><span class="pp-mute">${t(`ภายใน ${whole(pm.days)} วันหลังจบงานและได้รับใบแจ้งหนี้`, `Within ${whole(pm.days)} days of the end of the job and receipt of the invoice`)}</span></div></div>` : ""}`}`;

    const page1 = `
    <article class="a4" data-page="1">
      <header class="pp-band">
        <div><h1>${EN ? k.en : k.th}</h1>${EN ? "" : `<div class="pp-band-en">${k.en}</div>`}</div>
        <div class="pp-band-meta"><b>${esc(d.no)}</b>${version > 1 ? `<span>${t(`แก้ไขครั้งที่ ${version - 1} / Revise ${version - 1}`, `Revise ${version - 1}`)}</span>` : ""}<span>${t("ออกวันที่", "Issued")} ${thDate(d.issued)}</span><span>${invoice ? `${t("ครบกำหนดชำระ", "Payment due")} ${thDate(due)}` : `${t("ยืนราคาถึง", "Valid until")} ${thDate(until)}`}</span></div>
      </header>
      <div class="pp-body">
        <div class="pp-parties">
          <div><div class="pp-lab">${both("จาก", "From")}</div><div class="pp-name">${or(EN ? me.nameEn || me.name : me.name, t("ชื่อ-นามสกุล ของคุณ", "Your name"))}</div>
            ${(EN ? me.addressEn || me.address : me.address || me.addressEn) ? `<div class="pp-mute pp-pre">${esc(EN ? me.addressEn || me.address : me.address || me.addressEn)}</div>` : ""}${me.phone ? `<div class="pp-mute">Tel : ${esc(me.phone)}</div>` : ""}${me.taxId ? `<div class="pp-mute">${both("เลขประจำตัวผู้เสียภาษี", "Tax ID")} : ${esc(me.taxId)}</div>` : ""}${me.email ? `<div class="pp-mute">${esc(me.email)}</div>` : ""}</div>
          <div><div class="pp-lab">${both("ถึง", "To")}</div><div class="pp-name">${or(j.client, t("ชื่อลูกค้า", "Client name"))}</div>${d.contact ? `<div>${t("ผู้ติดต่อ", "Contact")}: ${esc(d.contact)}</div>` : ""}
            ${d.address ? `<div class="pp-mute pp-pre">${esc(d.address)}</div>` : ""}${d.taxId ? `<div class="pp-mute">Tax ID ${esc(d.taxId)}</div>` : ""}</div>
        </div>
        <div class="pp-project">
          <div><div class="pp-lab">${both("ชื่องาน", "Project")}</div><b>${or(j.title, t("ชื่องาน", "Project name"))}</b></div>
          <div><div class="pp-lab">${both("สถานที่", "Venue")}</div><b>${venue ? esc(venue) : "–"}</b></div>
          <div><div class="pp-lab">${both("วันที่ปฏิบัติงาน", "Dates")}</div><b>${dateRange(j.days)}</b></div>
          ${(j.roles || []).length ? `<div class="pp-roles"><div class="pp-lab">${both("หน้าที่", "Role")}</div><b>${j.roles.filter((k) => FC.ROLES[k]).map((k) => FC.ROLES[k]).join(", ")}</b></div>` : ""}
        </div>
        <table class="pp-table">
          <thead><tr><th scope="col">${both("รายการ", "Description")}</th><th scope="col">${both("จำนวน", "Qty")}</th><th scope="col">${t("ราคาต่อหน่วย", "Unit price")}</th><th scope="col">${t("รวม (THB)", "Amount (THB)")}</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="pp-money">
          <div class="pp-pay">
            <div class="pp-lab">${both("การชำระเงิน", "Payment")}</div>${pay}
            <div class="pp-bank">${me.bank || me.account ? `<b>${esc([me.bank ? (EN ? `Bank: ${me.bankEn || me.bank}` : `ธนาคาร ${me.bank.replace(/^ธนาคาร\s*/, "")}`) : "", me.account ? `${t("เลขบัญชี", "Account no.")} ${me.account}` : ""].filter(Boolean).join(EN ? ", " : " "))}</b><br>${esc(EN ? me.accountNameEn || me.nameEn || me.accountName || me.name || "" : me.accountName || me.name || "")}<br>` : ""}${me.promptpay ? `<span class="pp-mute">${t("พร้อมเพย์", "PromptPay")} ${esc(me.promptpay)}</span>` : ""}${!me.bank && !me.account && !me.promptpay ? blank(t("เพิ่มบัญชีธนาคารใน Your details", "Add your bank account in Your details")) : ""}</div>
          </div>
          <div class="pp-sum">
            <div><span>${EN ? "Subtotal" : `รวมค่าบริการและอุปกรณ์ <span class="pp-mute">Subtotal</span>`}</span><b>${amt(calc.subtotal)}</b></div>
            ${calc.discount ? `<div><span>${EN ? "Discount" : `ส่วนลด <span class="pp-mute">Discount</span>`}${calc.discountPct ? ` ${whole(calc.discountPct)}%` : ""}</span><b>−${amt(calc.discount)}</b></div>` : ""}
            ${calc.pct ? `<div><span>${EN ? `Withholding tax ${whole(FC.state.rates.pct)}% gross-up` : `ภาษีหัก ณ ที่จ่าย ${whole(FC.state.rates.pct)}% <span class="pp-mute">Gross-up</span>`}<br><span class="pp-sub">${t("คิดจาก", "On ")}${pctBase(!!calc.discount)}</span></span><b>${amt(calc.pct)}</b></div>` : ""}
            <div class="pp-total"><div class="pp-total-line"><span>${EN ? "Total" : `ยอดรวมทั้งหมด <span class="pp-mute">Total</span>`}</span><b>${amt(calc.total)}</b></div><div class="pp-sub">${bahtText(calc.total)}</div></div>
          </div>
        </div>
        ${calc.pct ? `<p class="pp-note">${t(`หมายเหตุ: อัตราค่าบริการเป็นยอดสุทธิหลังหักภาษี ณ ที่จ่าย ${whole(FC.state.rates.pct)}% แล้ว กรณีนิติบุคคลหัก ณ ที่จ่าย ผู้ว่าจ้างต้องออกหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) และชำระยอดบวกเพิ่มเพื่อให้ผู้รับจ้างได้รับเงินเต็มจำนวนตามอัตราข้างต้น`, `Note: the rates are net of ${whole(FC.state.rates.pct)}% withholding tax. Where a company withholds tax, the client issues a withholding tax certificate (50 Tawi) and pays the grossed-up amount, so that the provider receives the full rates above.`)}</p>` : ""}
        <div class="pp-grow"></div>
        <footer class="pp-foot"><span>${t("เงื่อนไข และการลงนามอนุมัติ อยู่หน้าถัดไป", "Terms and sign-off are on the next page")}</span><span>1 / 2</span></footer>
      </div>
    </article>`;

    const termsHTML = terms(pm).map(([th, en, items], i) => `
      <section><h3><span>${i + 1}.</span> ${th}${en ? ` <em>(${en})</em>` : ""}</h3><ul>${items.map((t) => `<li>${t}</li>`).join("")}</ul></section>`).join("");
    const idBox = `
      <div class="pp-id">
        <div class="pp-id-lab">${invoice ? both("ผู้ออกเอกสาร", "Issued by") : both("ผู้เสนอราคา", "Quoted by")}</div>
        <div class="pp-sign tall"><div></div><span>( ${or(EN ? me.nameEn || me.name : me.name, t("ชื่อ-นามสกุล", "Name"))} )</span></div>
        <div class="pp-mute">${t("วันที่", "Date")} ${thDate(d.issued)}</div>
      </div>`;

    const page2 = `
    <article class="a4" data-page="2">
      <header class="pp-band slim"><h2>${EN ? "Terms &amp; Conditions" : `เงื่อนไขและข้อตกลง <em>Terms &amp; Conditions</em>`}</h2><span>${esc(d.no)}${version > 1 ? ` revise${version - 1}` : ""}</span></header>
      <div class="pp-body">
        <div class="pp-terms">${termsHTML}</div>
        <div class="pp-grow"></div>
        <div class="pp-closing">
          <div class="pp-accept">
            <b>${both("อนุมัติสั่งจ้าง", "Accepted by")}</b>
            <div class="pp-sign tall"><div></div><span>( <span class="pp-gap"></span> )</span></div>
            <div class="pp-lines"><span>${t("ตำแหน่ง", "Position")}</span><i></i><span>${t("วันที่", "Date")}</span><i></i></div>
            <div class="pp-sub">${pm.mode === "full" || invoice ? t("ลงนามแล้วส่งกลับ เพื่อยืนยันคิวงาน", "Sign and return to confirm the booking.") : t("ลงนามแล้วส่งกลับพร้อมหลักฐานการโอนมัดจำ เพื่อยืนยันคิวงาน", "Sign and return with proof of the deposit transfer to confirm the booking.")}</div>
          </div>
          ${idBox}
        </div>
        <footer class="pp-foot"><span>${[EN ? me.nameEn || me.name : me.name, me.phone, me.email].filter(Boolean).map(esc).join(" | ") || "&nbsp;"}</span><span>2 / 2</span></footer>
      </div>
    </article>`;
    return page1 + page2;
  }

  // ---------- Preview ----------
  function fitPreview() {
    const room = preview.clientWidth - 24;
    const scale = Math.min(1, room / PAGE_W);
    for (const wrap of preview.querySelectorAll(".a4-wrap")) {
      wrap.style.width = `${PAGE_W * scale}px`;
      wrap.style.height = `${PAGE_H * scale}px`;
      wrap.firstElementChild.style.transform = `scale(${scale})`;
    }
  }
  const versionsHere = () => (job.doc.versions || []).filter((v) => v.no === job.doc.no);
  // A document issued again for the same job keeps its number. The first issue is the original;
  // every later one is revise 1, 2, 3. The working copy is the next one in line.
  const nextN = () => Math.max(0, ...versionsHere().map((v) => v.n)) + 1;
  const revise = (n, sep = " ") => (n > 1 ? `revise${sep}${n - 1}` : "");
  const issueName = (n) => (n > 1 ? `Revise ${n - 1}` : "Original");
  const pagesNow = () => (viewing ? viewing.html : pagesHTML(job, nextN()));
  // English copies are named and filed apart from the Thai ones
  const langTag = () => ((viewing ? viewing.lang : job.doc.lang) === "en" ? " EN" : "");
  const driveKey = () => (viewing ? `${viewing.no} v${viewing.n}` : job.doc.no) + langTag();
  function renderVersions() {
    const list = versionsHere();
    if (viewing && !list.some((v) => v.id === viewing.id)) viewing = null;
    const fmt = (v) => `${issueName(v.n)}${v.lang === "en" ? " EN" : ""}, ${new Date(v.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}, ${FC.money(v.total)}`;
    $("#paperVersion").innerHTML = `<option value="">Working copy${nextN() > 1 ? ` (will be ${issueName(nextN()).toLowerCase()})` : ""}, follows the job</option>` + list.map((v) => `<option value="${v.id}"${viewing?.id === v.id ? " selected" : ""}>${esc(fmt(v))}</option>`).join("");
    $("#paperDrop").hidden = !viewing;
    $("#paperKeep").hidden = !!viewing;
    $("#paperLocked").hidden = !viewing;
    for (const el of form.elements) if (el.name && el.name !== "version") el.disabled = !!viewing;
  }
  function renderPaper() {
    if (!live()) return;
    const d = job.doc, k = KINDS[d.kind];
    renderVersions();
    $("#paperTitle").textContent = `${k.en} ${d.no}${viewing ? `, ${issueName(viewing.n).toLowerCase()}` : ""}`;
    const c = FC.jobCalc(job);
    const n = new Set(job.days.map((x) => x.date)).size;
    $("#paperSync").innerHTML = `Filled in from the job: ${esc(job.title || "Untitled")}, ${n} day${n === 1 ? "" : "s"}, ${esc((FC.PACKAGES[job.package] || "").toLowerCase())}, ${FC.money(c.total)}. Change days or rates in the job and this document follows. <button type="button" class="link-btn" id="paperEditJob">Open the job</button>`;
    const filed = d.drive?.[driveKey()];
    $("#paperFiled").innerHTML = filed ? `Saved in Google Drive on ${new Date(filed.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}. <a href="${esc(filed.link)}" target="_blank" rel="noopener">Open in Drive</a>` : "";
    $("#paperDrive").textContent = filed ? "Update in Drive" : "Save to Drive";
    $("#payBox").hidden = d.kind === "invoice";
    $("#payDepositLabel").hidden = d.pay.mode === "full";
    $("#validLabel").firstChild.textContent = d.kind === "invoice" ? "Payment due " : "Valid for (days) ";
    const v = form.elements.validDays;
    if (d.kind === "invoice") { v.type = "date"; v.value = job.invoiceDue || FC.addDays(d.issued, 15); }
    else { v.type = "number"; v.value = d.validDays; }
    const tmp = document.createElement("div");
    tmp.innerHTML = pagesNow();
    preview.replaceChildren(...[...tmp.children].map((page) => {
      const wrap = document.createElement("div");
      wrap.className = "a4-wrap";
      wrap.append(page);
      return wrap;
    }));
    fitPreview();
    queueBuild();
  }

  function fillForm() {
    const d = job.doc, f = form.elements;
    f.kind.value = d.kind; f.no.value = d.no; f.issued.value = d.issued;
    f.clientName.value = job.client || ""; f.contact.value = d.contact; f.taxId.value = d.taxId; f.address.value = d.address;
    f.lang.value = d.lang; f.payMode.value = d.pay.mode; f.payDeposit.value = d.pay.depositPct; f.payDays.value = d.pay.days;
    for (const key of ["name", "nameEn", "address", "addressEn", "phone", "email", "taxId", "bank", "bankEn", "account", "accountName", "promptpay"]) f[`p_${key}`].value = prof()[key] || "";
    $("#profileBox").open = !prof().name;
  }

  function onInput(e) {
    live();
    const d = job.doc, f = form.elements, t = e.target;
    if (!t.name) return;
    if (t.name === "version") { viewing = versionsHere().find((v) => v.id === t.value) || null; renderPaper(); return; }
    if (t.name.startsWith("p_")) prof()[t.name.slice(2)] = t.value.trim();
    else if (t.name === "lang") d.lang = t.value === "en" ? "en" : "th";
    else if (t.name === "payMode") d.pay.mode = t.value === "full" ? "full" : "deposit";
    else if (t.name === "payDeposit") d.pay.depositPct = Math.min(100, Math.max(1, FC.num(t.value, 50)));
    else if (t.name === "payDays") d.pay.days = Math.max(0, FC.num(t.value, 15));
    else if (t.name === "kind") {
      d.kind = t.value;
      d.nos[d.kind] ||= nextNumber(d.kind, FC.parseISO(d.issued).getFullYear());
      d.no = d.nos[d.kind];
      f.no.value = d.no;
      viewing = null;
    } else if (t.name === "no") { d.no = d.nos[d.kind] = t.value.trim() || d.no; }
    else if (t.name === "issued") { if (t.value) d.issued = t.value; }
    else if (t.name === "validDays") {
      if (d.kind === "invoice") { if (t.value !== job.invoiceDue) { job.invoiceDue = t.value; FC.markDirty(job); FC.syncSoon(); } }
      else d.validDays = Math.max(1, FC.num(t.value, 15));
    } else if (t.name === "clientName") { job.client = t.value.trim(); FC.markDirty(job); FC.syncSoon(); }
    else d[t.name] = t.value.trim();
    FC.save();
    renderPaper();
  }

  // ---------- PDF ----------
  let h2cLoading = null;
  const loadH2C = () => window.html2canvas ? Promise.resolve() : (h2cLoading ||= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "vendor/html2canvas.min.js";
    s.onload = ok;
    s.onerror = () => { h2cLoading = null; fail(new Error("load")); };
    document.head.append(s);
  }));

  function pdfFromJpegs(pages, title) {
    const enc = new TextEncoder();
    const chunks = [], offsets = [];
    let size = 0;
    const put = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; chunks.push(b); size += b.length; };
    const obj = (n, body) => { offsets[n] = size; put(`${n} 0 obj\n${body}\nendobj\n`); };
    put("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
    const W = 595.28, H = 841.89;
    const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    pages.forEach((p, i) => {
      const page = 3 + i * 3, content = page + 1, image = page + 2;
      const stream = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
      obj(content, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      offsets[image] = size;
      put(`${image} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`);
      put(p.bytes);
      put("\nendstream\nendobj\n");
    });
    const info = 3 + pages.length * 3;
    const hex = [...title].map((ch) => ch.charCodeAt(0).toString(16).padStart(4, "0")).join("");
    obj(info, `<< /Title <FEFF${hex}> /Producer (Show Calendar) >>`);
    const xref = size;
    put(`xref\n0 ${info + 1}\n0000000000 65535 f \n`);
    for (let n = 1; n <= info; n++) put(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
    put(`trailer\n<< /Size ${info + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: "application/pdf" });
  }

  const fileName = () => `${job.doc.no}${revise(viewing ? viewing.n : nextN(), "") ? ` ${revise(viewing ? viewing.n : nextN(), "")}` : ""}${langTag()} ${job.title || "job"}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() + ".pdf";

  async function buildPdf() {
    await loadH2C();
    if (document.fonts?.ready) await document.fonts.ready;
    const stage = document.createElement("div");
    stage.className = "paper-stage";
    stage.innerHTML = pagesNow();
    document.body.append(stage);
    try {
      await Promise.all([...stage.querySelectorAll("img")].map((im) => im.decode?.().catch(() => {})));
      const pages = [];
      for (const el of stage.children) {
        const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: "#ffffff", logging: false, width: PAGE_W, height: PAGE_H, windowWidth: PAGE_W });
        const bin = atob(canvas.toDataURL("image/jpeg", 0.92).split(",")[1]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        pages.push({ bytes, w: canvas.width, h: canvas.height });
      }
      return new File([pdfFromJpegs(pages, `${KINDS[job.doc.kind].en} ${job.doc.no}`)], fileName(), { type: "application/pdf" });
    } finally { stage.remove(); }
  }

  // Build ahead of time so Share and Save answer the tap straight away
  function queueBuild() {
    built = null;
    clearTimeout(buildTimer);
    const seq = ++buildSeq;
    status.textContent = "Preparing PDF";
    buildTimer = setTimeout(() => {
      const p = buildPdf();
      built = { promise: p, file: null };
      const mine = built;
      p.then((file) => { mine.file = file; if (seq === buildSeq) status.textContent = "PDF ready"; })
        .catch(() => { if (seq === buildSeq) { built = null; status.textContent = "The PDF could not be made. Use Print instead."; } });
    }, 500);
  }
  async function getPdf() {
    if (!built) { clearTimeout(buildTimer); const p = buildPdf(); built = { promise: p, file: null }; const mine = built; p.then((f) => { mine.file = f; status.textContent = "PDF ready"; }, () => {}); }
    return built.file || built.promise;
  }
  function savePdf(file) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  async function onSave() {
    try { const file = await getPdf(); savePdf(file); FC.toast(`Saved ${file.name}`); }
    catch { FC.toast("The PDF could not be made. Use Print and choose Save as PDF."); }
  }
  async function onShare() {
    let file;
    try { file = await getPdf(); }
    catch { FC.toast("The PDF could not be made. Use Print and choose Save as PDF."); return; }
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: file.name.replace(/\.pdf$/, "") }); }
      catch (err) {
        if (err.name === "AbortError") return;
        if (err.name === "NotAllowedError") { FC.toast("The PDF is ready. Tap Share PDF once more."); return; }
        savePdf(file); FC.toast("Sharing is not available here, so the PDF was saved instead.");
      }
    } else { savePdf(file); FC.toast("This browser cannot share files, so the PDF was saved instead."); }
  }
  // Keep the document exactly as it is now. Later changes to the job do not touch a saved version.
  function keepVersion() {
    live();
    const d = job.doc;
    const n = nextN();
    // A working copy already filed in Drive becomes this issue's file instead of a second copy
    const wk = d.no + langTag(), vk = `${d.no} v${n}${langTag()}`;
    if (d.drive?.[wk]) { d.drive[vk] = d.drive[wk]; delete d.drive[wk]; }
    const v = { id: FC.uid(), n, no: d.no, kind: d.kind, lang: d.lang, at: new Date().toISOString(), total: FC.jobCalc(job).total, html: pagesHTML(job, n) };
    (d.versions ||= []).push(v);
    FC.save();
    viewing = v;
    renderPaper();
    FC.toast(`Saved ${d.no} as ${issueName(n).toLowerCase()}`);
    if (window.FCDrive?.ready()) onDrive();
  }
  function dropVersion() {
    if (!viewing || !confirm(`Delete ${issueName(viewing.n).toLowerCase()} of ${viewing.no}? This cannot be undone.`)) return;
    live();
    job.doc.versions = (job.doc.versions || []).filter((v) => v.id !== viewing.id);
    viewing = null;
    FC.save();
    renderPaper();
  }
  async function onDrive() {
    if (!window.FCDrive?.ready()) {
      FC.toast("Connect Google Drive first: open More, Google Drive.");
      close();
      document.getElementById("drivePanel")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const btn = $("#paperDrive");
    btn.disabled = true;
    status.textContent = "Saving to Google Drive";
    try {
      const file = await getPdf();
      const saved = await window.FCDrive.save(file, live(), driveKey());
      status.textContent = "Saved in Google Drive";
      FC.toast(`Saved to Drive: Show Calendar / ${FC.parseISO(job.doc.issued).getFullYear()} / ${saved.name}`);
      const keep = built; renderPaper(); built = keep; clearTimeout(buildTimer); status.textContent = "Saved in Google Drive";
    } catch (err) {
      status.textContent = err.code ? err.message : "Could not save to Google Drive. Check your connection and try again.";
    } finally { btn.disabled = false; }
  }
  function onPrint() {
    const stage = document.createElement("div");
    stage.id = "printStage";
    stage.innerHTML = pagesNow();
    document.body.append(stage);
    document.documentElement.classList.add("printing");
    const done = () => { document.documentElement.classList.remove("printing"); stage.remove(); removeEventListener("afterprint", done); };
    addEventListener("afterprint", done);
    window.print();
  }

  // ---------- Open and close ----------
  function open(id) {
    job = FC.state.jobs.find((x) => x.id === id);
    if (!job) return;
    viewing = null;
    ensureDoc(job);
    FC.save();
    fillForm();
    dialog.showModal();
    renderPaper();
  }
  function close() {
    clearTimeout(buildTimer); buildSeq++;
    const id = job?.id;
    dialog.close();
    job = null; built = null;
    FC.render();
    return id;
  }

  form.addEventListener("input", onInput);
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("click", (e) => { if (e.target.id === "paperEditJob") { const id = close(); FC.openJob(id); } });
  $("#paperClose").addEventListener("click", close);
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  $("#paperSave").addEventListener("click", onSave);
  $("#paperShare").addEventListener("click", onShare);
  $("#paperPrint").addEventListener("click", onPrint);
  $("#paperKeep").addEventListener("click", keepVersion);
  $("#paperDrop").addEventListener("click", dropVersion);
  $("#paperDrive").addEventListener("click", onDrive);
  addEventListener("resize", () => { if (dialog.open) fitPreview(); });

  window.FCPaper = { open, bahtText, pagesHTML: (j) => pagesHTML(j) };
})();
