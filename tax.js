// Income tax estimate (Thai personal income tax), forecast from the jobs in
// the calendar. An estimate to plan with, not a tax filing.
(() => {
  "use strict";
  const FC = window.FC;
  const box = document.getElementById("taxBody");
  if (!FC || !box) return;

  // Progressive rates on net income, per year
  const BANDS = [[150000, 0], [300000, 5], [500000, 10], [750000, 15], [1000000, 20], [2000000, 25], [5000000, 30], [Infinity, 35]];
  function progressive(net) {
    let tax = 0, from = 0; const steps = [];
    for (const [to, rate] of BANDS) {
      if (net <= from) break;
      const slice = Math.min(net, to) - from, part = slice * rate / 100;
      steps.push({ from, to, rate, slice, part });
      tax += part; from = to;
    }
    return { tax, steps };
  }
  // The larger of the progressive tax and 0.5% of income (the 0.5% is waived when it comes to 5,000 or less)
  function taxOn(income, deductions) {
    const net = Math.max(0, income - deductions);
    const p = progressive(net);
    const flat = income * 0.005;
    const useFlat = flat > 5000 && flat > p.tax;
    return { net, tax: useFlat ? flat : p.tax, steps: p.steps, flat, useFlat };
  }

  const settings = () => {
    const t = (FC.state.tax ||= {});
    if (!(FC.num(t.deductions, -1) >= 0)) t.deductions = 100000;
    if (!(FC.num(t.withheldPct, -1) >= 0)) t.withheldPct = 3;
    return t;
  };

  // Income counts in the year of the job's last day. Holds are not income yet.
  function monthly() {
    const map = new Map();
    for (const j of FC.state.jobs) {
      if (FC.isHold(j) || !j.days?.length) continue;
      const last = j.days.map((d) => d.date).filter(Boolean).sort().at(-1);
      if (!last) continue;
      const key = last.slice(0, 7), m = map.get(key) || { total: 0, jobs: 0, paid: 0 };
      const fee = FC.jobCalc(j).total;
      m.total += fee; m.jobs++; if (j.status === "paid") m.paid += fee; map.set(key, m);
    }
    return map;
  }

  function forecast(year = new Date().getFullYear()) {
    const now = new Date(), map = monthly();
    const key = (y, m) => `${y}-${String(m + 1).padStart(2, "0")}`;
    const thisMonth = now.getFullYear() === year ? now.getMonth() : now.getFullYear() > year ? 12 : -1;
    // Average from the last 12 finished months, or as many as there is history for
    const keys = [...map.keys()].sort();
    let avg = 0, avgJobs = 0, span = 0;
    if (keys.length) {
      const first = keys[0];
      for (let i = 1; i <= 12; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1), k = key(d.getFullYear(), d.getMonth());
        if (k < first) break;
        span++; avg += map.get(k)?.total || 0; avgJobs += map.get(k)?.jobs || 0;
      }
      if (span) { avg /= span; avgJobs /= span; }
    }
    let earned = 0, booked = 0, extra = 0, jobs = 0, monthsAhead = 0, paid = 0;
    for (let m = 0; m < 12; m++) {
      const got = map.get(key(year, m)) || { total: 0, jobs: 0, paid: 0 };
      jobs += got.jobs; paid += got.paid;
      if (m < thisMonth) earned += got.total;
      else {
        booked += got.total;
        // A month still to come is expected to reach the usual month, unless more is already booked.
        // The current month counts only what is booked.
        if (m > thisMonth) { monthsAhead++; extra += Math.max(0, avg - got.total); }
      }
    }
    return { year, earned, booked, extra, income: earned + booked + extra, avg, avgJobs, span, jobs, monthsAhead, paid };
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const baht = (n) => FC.money(Math.round(n));

  function render() {
    if (box.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return paint(true);
    paint(false);
  }
  function paint(keepInputs) {
    const t = settings(), f = forecast(), r = taxOn(f.income, FC.num(t.deductions)), sure = taxOn(f.earned + f.booked, FC.num(t.deductions));
    const withheld = f.income * FC.num(t.withheldPct) / 100, due = r.tax - withheld;
    const monthsLeft = Math.max(1, 12 - new Date().getMonth());
    const rows = [
      [`Earned so far <small>${baht(f.paid)} already paid to you this year</small>`, baht(f.earned)],
      ["Booked, this month onward", baht(f.booked)],
      [f.span ? `Forecast for quiet months ahead <small>usual month ${baht(f.avg)}, ${(+f.avgJobs.toFixed(1))} jobs, from the last ${f.span} month${f.span > 1 ? "s" : ""}</small>` : "Forecast for quiet months ahead <small>needs at least one finished month of jobs</small>", baht(f.extra)],
      [`<b>Expected income ${f.year}</b>`, `<b>${baht(f.income)}</b>`],
      ["Deductions", `−${baht(Math.min(FC.num(t.deductions), f.income))}`],
      ["Net income", baht(r.net)],
    ];
    const html = `
      <p class="tax-total">${baht(r.tax)}</p>
      <p class="tax-sub">estimated income tax for ${f.year}${sure.tax !== r.tax ? `. On booked work alone: ${baht(sure.tax)}` : ""}</p>
      <dl class="money-rows tax-rows">${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}
        <dt>Withheld by clients at ${esc(FC.num(t.withheldPct))}%</dt><dd>−${baht(withheld)}</dd>
        <dt><b>${due >= 0 ? "Still to pay when filing" : "Refund to claim when filing"}</b></dt><dd><b>${baht(Math.abs(due))}</b></dd>
      </dl>
      ${due > 0 ? `<p class="tax-hint">Setting aside ${baht(due / monthsLeft)} a month until December covers it.</p>` : ""}
      <details class="tax-detail"><summary>How the tax adds up</summary>
        <dl class="fee-lines">${r.steps.map((s) => `<dt>${baht(s.from)} to ${s.to === Infinity ? "above" : baht(s.to)} at ${s.rate}%</dt><dd>${baht(s.part)}</dd>`).join("") || "<dt>Net income is within the first 150,000, taxed at 0%</dt><dd>฿0</dd>"}</dl>
        ${r.useFlat ? `<p class="tax-hint">0.5% of income (${baht(r.flat)}) is more than the stepped tax, so that is the tax due.</p>` : ""}
        <p class="tax-hint">Income is counted in the year of each job's last day, holds left out. Rates: Thai personal income tax, 0% to 35% in eight steps. This is an estimate for planning, not a filing.</p>
      </details>`;
    if (keepInputs) { box.querySelector(".tax-live").innerHTML = html; return; }
    box.innerHTML = `<div class="tax-live">${html}</div>
      <div class="tax-set">
        <label>Deductions per year (฿) <input type="number" data-tax="deductions" min="0" step="1000" inputmode="numeric" value="${esc(FC.num(t.deductions))}" /></label>
        <label>Clients withhold (%) <input type="number" data-tax="withheldPct" min="0" max="100" step="0.5" inputmode="decimal" value="${esc(FC.num(t.withheldPct))}" /></label>
      </div>`;
  }
  box.addEventListener("input", (e) => {
    const k = e.target.dataset.tax; if (!k) return;
    settings()[k] = Math.max(0, FC.num(e.target.value, 0));
    FC.save(); paint(true);
  });

  window.FCTax = { render, taxOn, forecast, progressive };
  render();
})();
