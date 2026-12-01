// VendorLedger Pro - Core Application Logic & BS Calendar Engine

// --- STATE MANAGEMENT ---
const STORAGE_KEY = 'vendor_ledger_pro_v1';
const API_URL_KEY = 'vendor_ledger_api_url';
const INITIAL_DATA_VERSION = '2026-12-02-v2';
const DEFAULT_CLOUD_API_URL = 'https://script.google.com/macros/s/AKfycbxcbcAZkkyUObcOcYZKafZLCPiYrhskFxtFvIDebzUJ4c1ztv0rG4-ODCuw0ZANTJGV/exec';

let state = {
  vendors: [],
  transactions: [],
  activeTab: 'dashboard',
  selectedVendor: 'all',
  searchQuery: '',
  typeFilter: 'all',
  dateSort: 'desc', // 'desc' or 'asc'
  editingTxId: null,
  lastCloudSync: null,
  hasLocalChanges: false,
  cloudError: null,
  isSyncing: false
};

// Cloud API Helpers
function getCloudApiUrl() {
  const saved = localStorage.getItem(API_URL_KEY);
  if (saved === '__DISABLED__') return '';
  return saved || DEFAULT_CLOUD_API_URL;
}

function setCloudApiUrl(url) {
  if (url && url.trim()) {
    url = url.trim();
    if (url.includes('/edit') || url.includes('/home')) {
      alert("⚠️ Warning: You pasted the Apps Script editor URL (/edit).\nPlease deploy it as a Web App (Deploy > New deployment > Web app) and paste the URL ending in /exec.");
    }
    localStorage.setItem(API_URL_KEY, url);
    state.cloudError = null;
    showToast("Google Sheets Webhook URL saved!");
    updateSyncBadge();
    fetchFromCloud(false);
  } else {
    localStorage.setItem(API_URL_KEY, '__DISABLED__');
    state.cloudError = null;
    showToast("Cloud sync disabled (local mode).", "info");
    updateSyncBadge();
  }
}

async function fetchFromCloud(silent = false) {
  const url = getCloudApiUrl();
  if (!url) {
    if (!silent) alert("Please enter and save your Google Sheets Web App URL first.");
    return false;
  }
  if (url.includes('/edit') || url.includes('/home')) {
    if (!silent) alert("The saved URL appears to be the Apps Script editor link. Please use the deployed Web App URL ending in /exec.");
    return false;
  }
  if (state.isSyncing) return false;
  state.isSyncing = true;
  updateSyncBadge();
  if (!silent) showToast("Fetching live data from Google Sheets...", "info");

  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.success && Array.isArray(data.transactions)) {
      state.transactions = data.transactions;
      if (data.vendors && data.vendors.length > 0) {
        state.vendors = data.vendors;
      }
      state.lastCloudSync = new Date().toISOString();
      state.hasLocalChanges = false;
      state.cloudError = null;
      saveState();
      renderAll();
      if (!silent) {
        showToast(`Synced ${data.transactions.length} transactions across ${state.vendors.length} vendors!`);
      }
      return true;
    } else {
      throw new Error(data.error || "Unknown response from Google Sheets");
    }
  } catch (err) {
    state.cloudError = err.message || 'Failed to fetch';
    updateSyncBadge();
    if (!silent) {
      alert("Could not connect to Google Sheets Webhook: " + err.message + "\n\nTroubleshooting Steps:\n1. In Google Sheets click Extensions > Apps Script.\n2. Click Deploy > Manage deployments > Edit (pencil icon).\n3. Set 'Who has access' to 'Anyone' and click Deploy.\n4. Copy the /exec URL into Sheets & Sync if it changed.");
    }
    return false;
  } finally {
    state.isSyncing = false;
    updateSyncBadge();
  }
}

async function postToCloud(tx) {
  const url = getCloudApiUrl();
  if (!url) return false;
  try {
    const payload = Object.assign({ action: 'add' }, tx);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    return result.success;
  } catch (e) {
    console.warn("Could not post to cloud:", e);
    return false;
  }
}

async function editInCloud(tx) {
  const url = getCloudApiUrl();
  if (!url) return false;
  try {
    const payload = Object.assign({ action: 'edit' }, tx);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    return result.success;
  } catch (e) {
    console.warn("Could not edit in cloud:", e);
    return false;
  }
}

async function deleteFromCloud(tx) {
  const url = getCloudApiUrl();
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({
        action: 'delete',
        vendor: tx.vendor,
        sNo: tx.sNo,
        rowNumber: tx.rowNumber,
        dateBS: tx.dateBS,
        billDr: tx.billDr,
        paymentCr: tx.paymentCr
      })
    });
    const result = await res.json();
    return result.success;
  } catch (e) {
    console.warn("Could not delete from cloud:", e);
    return false;
  }
}

// Initialize State
function initData() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      const isOutdatedSeed = !parsed.lastCloudSync && !parsed.hasLocalChanges && parsed.seedVersion !== INITIAL_DATA_VERSION;
      if (isOutdatedSeed && typeof INITIAL_DATA !== 'undefined') {
        loadInitialSeed();
        return;
      }
      state.vendors = parsed.vendors || [];
      state.transactions = parsed.transactions || [];
      state.lastCloudSync = parsed.lastCloudSync || null;
      state.hasLocalChanges = Boolean(parsed.hasLocalChanges);
    } catch (e) {
      console.error('Failed to parse saved state, loading initial seed data', e);
      loadInitialSeed();
    }
  } else {
    loadInitialSeed();
  }
}

function loadInitialSeed() {
  if (typeof INITIAL_DATA !== 'undefined') {
    state.vendors = JSON.parse(JSON.stringify(INITIAL_DATA.vendors || []));
    state.transactions = JSON.parse(JSON.stringify(INITIAL_DATA.transactions || []));
    state.lastCloudSync = null;
    state.hasLocalChanges = false;
    saveState();
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    seedVersion: INITIAL_DATA_VERSION,
    lastCloudSync: state.lastCloudSync,
    hasLocalChanges: state.hasLocalChanges,
    vendors: state.vendors,
    transactions: state.transactions
  }));
  updateSyncBadge();
}

function resetToDefault() {
  if (confirm("Are you sure you want to reset local cache back to the built-in Master File snapshot? Any unsynced local changes will be replaced.")) {
    loadInitialSeed();
    renderAll();
    showToast("Data restored to Master File snapshot.", "info");
    fetchFromCloud(true);
  }
}

// --- NEPALI BS CALENDAR ENGINE ---
// Month names in order
const BS_MONTH_NAMES = [
  "Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin",
  "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"
];

// Parse BS Calendar lookup table
const bsTable = {};
if (typeof BS_CALENDAR_RAW !== 'undefined') {
  BS_CALENDAR_RAW.slice(1).forEach(row => {
    const val = row.value || row;
    const year = parseInt(val[0]);
    if (year) {
      bsTable[year] = {
        adStart: val[1], // YYYY-MM-DD
        days: val.slice(2, 14).map(d => parseInt(d))
      };
    }
  });
}

function bsToAd(bsYear, bsMonth, bsDay) {
  bsYear = parseInt(bsYear);
  bsMonth = parseInt(bsMonth);
  bsDay = parseInt(bsDay);

  const entry = bsTable[bsYear];
  if (!entry) return null;
  if (bsMonth < 1 || bsMonth > 12) return null;
  if (bsDay < 1 || bsDay > entry.days[bsMonth - 1]) return null;

  let totalDays = 0;
  for (let m = 0; m < bsMonth - 1; m++) {
    totalDays += entry.days[m];
  }
  totalDays += (bsDay - 1);

  const [y, m, d] = entry.adStart.split('-').map(Number);
  const adDate = new Date(Date.UTC(y, m - 1, d));
  adDate.setUTCDate(adDate.getUTCDate() + totalDays);

  const year = adDate.getUTCFullYear();
  const month = String(adDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(adDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function adToBs(adDateStr) {
  if (!adDateStr) return null;
  const targetDate = new Date(adDateStr + 'T00:00:00Z');

  // Search in BS years
  const years = Object.keys(bsTable).map(Number).sort((a, b) => a - b);
  for (let i = 0; i < years.length; i++) {
    const year = years[i];
    const entry = bsTable[year];
    const startDate = new Date(entry.adStart + 'T00:00:00Z');

    let totalYearDays = entry.days.reduce((a, b) => a + b, 0);
    let endDate = new Date(startDate);
    endDate.setUTCDate(endDate.getUTCDate() + totalYearDays);

    if (targetDate >= startDate && targetDate < endDate) {
      let diffDays = Math.round((targetDate - startDate) / (1000 * 60 * 60 * 24));
      let curMonth = 0;
      while (curMonth < 12 && diffDays >= entry.days[curMonth]) {
        diffDays -= entry.days[curMonth];
        curMonth++;
      }
      const bsMonth = curMonth + 1;
      const bsDay = diffDays + 1;
      return `${year}/${String(bsMonth).padStart(2, '0')}/${String(bsDay).padStart(2, '0')}`;
    }
  }
  return null;
}

// --- FINANCIAL COMPUTATIONS ---
function getTotals(vendorName = 'all') {
  let txs = state.transactions;
  if (vendorName !== 'all') {
    txs = txs.filter(t => t.vendor.toLowerCase() === vendorName.toLowerCase());
  }

  let billed = 0;
  let paid = 0;
  txs.forEach(t => {
    billed += (Number(t.billDr) || 0);
    paid += (Number(t.paymentCr) || 0);
  });

  const due = billed - paid;
  const rate = billed > 0 ? (paid / billed) * 100 : (paid > 0 ? 100 : 0);

  return { billed, paid, due, rate, count: txs.length };
}

function getMonthlyTimeline(vendorName = 'all') {
  let txs = state.transactions;
  if (vendorName !== 'all') {
    txs = txs.filter(t => t.vendor.toLowerCase() === vendorName.toLowerCase());
  }

  const map = {};
  txs.forEach(t => {
    if (!t.dateBS) return;
    const key = t.dateBS.substring(0, 7); // YYYY/MM
    if (!map[key]) {
      const parts = key.split('/');
      const y = parts[0];
      const mIdx = parseInt(parts[1]) - 1;
      const mName = BS_MONTH_NAMES[mIdx] || parts[1];
      map[key] = {
        key,
        name: `${mName} ${y}`,
        billed: 0,
        paid: 0,
        txCount: 0
      };
    }
    map[key].billed += (Number(t.billDr) || 0);
    map[key].paid += (Number(t.paymentCr) || 0);
    map[key].txCount++;
  });

  const sortedKeys = Object.keys(map).sort();
  let runningDue = 0;
  return sortedKeys.map(k => {
    const item = map[k];
    const net = item.billed - item.paid;
    runningDue += net;
    return {
      ...item,
      net,
      runningDue
    };
  });
}

function calculateVendorBalances() {
  const result = {};
  state.vendors.forEach(v => {
    result[v.name] = { billed: 0, paid: 0, due: 0, count: 0, lastDate: '-' };
  });

  // Sort txs ascending by date to compute running balance accurately
  const sorted = [...state.transactions].sort((a, b) => (a.dateBS || '').localeCompare(b.dateBS || ''));

  sorted.forEach(t => {
    if (!result[t.vendor]) {
      result[t.vendor] = { billed: 0, paid: 0, due: 0, count: 0, lastDate: '-' };
    }
    const b = Number(t.billDr) || 0;
    const p = Number(t.paymentCr) || 0;
    result[t.vendor].billed += b;
    result[t.vendor].paid += p;
    result[t.vendor].due = result[t.vendor].billed - result[t.vendor].paid;
    result[t.vendor].count++;
    if (t.dateAD) result[t.vendor].lastDate = t.dateAD;
  });

  return result;
}

// --- UI RENDERING ---
function formatNPR(num) {
  if (num === null || num === undefined || isNaN(num)) return '0';
  return Number(num).toLocaleString('en-US');
}

function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.className = `fixed bottom-20 md:bottom-5 right-4 left-4 sm:left-auto sm:right-5 z-50 px-4 py-2.5 rounded-lg shadow-xl font-medium text-xs text-white transition-all transform duration-300 ${
    type === 'error' ? 'bg-rose-600' : (type === 'info' ? 'bg-indigo-600' : 'bg-emerald-600')
  }`;
  toast.style.display = 'block';
  toast.style.opacity = '1';
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => { toast.style.display = 'none'; }, 300);
  }, 2800);
}

function updateSyncBadge() {
  const badge = document.getElementById('syncStatusBadge');
  const headerBtn = document.getElementById('headerSyncBtn');
  const apiUrl = getCloudApiUrl();

  if (headerBtn) {
    const svg = headerBtn.querySelector('svg');
    if (svg) svg.classList.toggle('animate-spin', Boolean(state.isSyncing));
  }

  if (badge) {
    badge.onclick = null;
    if (state.isSyncing) {
      badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-indigo-500 animate-ping"></span> Syncing Google Sheets...`;
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 font-medium text-xs border border-indigo-200";
    } else if (apiUrl && state.lastCloudSync) {
      badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> ☁️ Live Synced (${state.transactions.length} Records)`;
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium text-xs border border-emerald-200";
    } else if (apiUrl && state.cloudError) {
      badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500"></span> ⚠️ Snapshot (${state.transactions.length}) • Enable 'Anyone' Access`;
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 font-medium text-xs border border-amber-200 cursor-pointer";
      badge.onclick = () => switchTab('sync');
    } else if (apiUrl) {
      badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span> ☁️ Cloud Ready (${state.transactions.length} Records)`;
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium text-xs border border-emerald-200";
    } else {
      badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-slate-400"></span> 💾 Local Mode (${state.transactions.length} Records)`;
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 font-medium text-xs";
    }
  }

  const cloudInput = document.getElementById('cloudApiUrlInput');
  if (cloudInput && !cloudInput.value && apiUrl) {
    cloudInput.value = apiUrl;
  }
}

// Render Dashboard View
function renderDashboard() {
  const v = getTotals(state.selectedVendor);

  document.getElementById('dashBilled').textContent = 'NPR ' + formatNPR(v.billed);
  document.getElementById('dashPaid').textContent = 'NPR ' + formatNPR(v.paid);
  document.getElementById('dashDue').textContent = 'NPR ' + formatNPR(v.due);
  document.getElementById('dashRate').textContent = v.rate.toFixed(1) + '%';
  document.getElementById('dashRateBar').style.width = Math.min(100, v.rate) + '%';
  document.getElementById('dashTxCount').textContent = `${v.count} Transactions`;

  // Subtitles
  const selName = state.selectedVendor === 'all' ? `All ${state.vendors.length} Vendor Accounts` : state.selectedVendor;
  document.getElementById('dashBilledSub').textContent = `Invoiced for ${selName}`;
  document.getElementById('dashPaidSub').textContent = `Settlements released`;
  document.getElementById('dashDueSub').textContent = v.due > 0 ? 'Pending Payment Balance' : 'Account Settled';

  // Render Chart
  renderChart();

  // Render Vendor Ranking Cards
  renderVendorCards();

  // Render Recent Activity
  renderRecentActivity();
}

function renderChart() {
  const timeline = getMonthlyTimeline(state.selectedVendor);
  const container = document.getElementById('chartBars');
  const labels = document.getElementById('chartLabels');
  if (!container || !labels) return;

  container.innerHTML = '';
  labels.innerHTML = '';

  if (timeline.length === 0) {
    container.innerHTML = '<div class="w-full h-full flex items-center justify-center text-slate-400 text-xs">No monthly transactions found.</div>';
    return;
  }

  const maxVal = Math.max(...timeline.map(t => Math.max(t.billed, t.paid)), 1000);

  timeline.forEach(t => {
    const bHeight = Math.max(4, Math.round((t.billed / maxVal) * 100));
    const pHeight = Math.max(4, Math.round((t.paid / maxVal) * 100));

    const group = document.createElement('div');
    group.className = 'flex-1 flex items-end justify-center gap-1 group relative h-full';
    group.innerHTML = `
      <div class="w-3 rounded-t bg-indigo-500 transition-all hover:bg-indigo-400" style="height: ${t.billed > 0 ? bHeight : 0}%"></div>
      <div class="w-3 rounded-t bg-emerald-500 transition-all hover:bg-emerald-400" style="height: ${t.paid > 0 ? pHeight : 0}%"></div>
      <div class="absolute bottom-full mb-1 hidden group-hover:flex flex-col bg-slate-900 text-white border border-slate-700 rounded px-2 py-1 text-[10px] shadow-2xl z-20 whitespace-nowrap pointer-events-none">
        <span class="font-bold">${t.name}</span>
        <span class="text-indigo-300">Billed: NPR ${formatNPR(t.billed)}</span>
        <span class="text-emerald-300">Paid: NPR ${formatNPR(t.paid)}</span>
        <span class="text-rose-300">Net Due: NPR ${formatNPR(t.runningDue)}</span>
      </div>
    `;
    container.appendChild(group);

    const lbl = document.createElement('span');
    lbl.className = 'flex-1 text-center truncate text-[9px] text-slate-400 font-mono';
    lbl.textContent = t.key.substring(2);
    labels.appendChild(lbl);
  });
}

function renderVendorCards() {
  const container = document.getElementById('vendorCardsContainer');
  if (!container) return;
  container.innerHTML = '';

  const balances = calculateVendorBalances();

  state.vendors.forEach(v => {
    const stat = balances[v.name] || { billed: 0, paid: 0, due: 0, count: 0, lastDate: '-' };
    const pct = stat.billed > 0 ? (stat.paid / stat.billed) * 100 : (stat.paid > 0 ? 100 : 0);
    const isSelected = state.selectedVendor.toLowerCase() === v.name.toLowerCase();

    const card = document.createElement('div');
    card.className = `p-3 rounded-xl border transition-all cursor-pointer ${
      isSelected
        ? 'bg-indigo-50 border-indigo-400 shadow-sm'
        : 'bg-white border-slate-200 hover:border-slate-300'
    }`;
    card.onclick = () => {
      setVendorFilter(isSelected ? 'all' : v.name);
    };

    const statusBadge = stat.due === 0 && stat.billed > 0
      ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">Settled</span>'
      : (stat.billed === 0
        ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600">Template</span>'
        : '<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800">Due Pending</span>');

    card.innerHTML = `
      <div class="flex items-center justify-between mb-1.5">
        <span class="font-semibold text-xs text-slate-800 truncate">${v.name}</span>
        ${statusBadge}
      </div>
      <div class="grid grid-cols-2 gap-1 text-[11px] mb-2">
        <div>
          <span class="text-slate-400 text-[10px]">Billed:</span>
          <div class="font-medium text-slate-700">NPR ${formatNPR(stat.billed)}</div>
        </div>
        <div>
          <span class="text-slate-400 text-[10px]">Balance Due:</span>
          <div class="font-bold ${stat.due > 0 ? 'text-rose-600' : 'text-slate-500'}">NPR ${formatNPR(stat.due)}</div>
        </div>
      </div>
      <div class="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mb-1">
        <div class="bg-indigo-500 h-full rounded-full transition-all" style="width: ${Math.min(100, pct)}%"></div>
      </div>
      <div class="flex items-center justify-between text-[10px] text-slate-400">
        <span>${stat.count} txns</span>
        <span>${pct.toFixed(0)}% paid</span>
      </div>
    `;
    container.appendChild(card);
  });
}

function renderRecentActivity() {
  const container = document.getElementById('recentActivityList');
  if (!container) return;
  container.innerHTML = '';

  const recent = [...state.transactions]
    .filter(t => (Number(t.billDr) || 0) > 0 || (Number(t.paymentCr) || 0) > 0)
    .sort((a, b) => (b.dateBS || b.dateAD || '').localeCompare(a.dateBS || a.dateAD || ''))
    .slice(0, 6);
  if (recent.length === 0) {
    container.innerHTML = '<div class="text-slate-400 text-xs py-3 text-center">No recent transactions recorded.</div>';
    return;
  }

  recent.forEach(t => {
    const isBill = (Number(t.billDr) || 0) > 0;
    const item = document.createElement('div');
    item.className = 'flex items-center justify-between py-2 border-b border-slate-100 last:border-0';
    item.innerHTML = `
      <div class="flex items-center gap-2.5">
        <span class="w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs ${
          isBill ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'
        }">
          ${isBill ? 'Dr' : 'Cr'}
        </span>
        <div>
          <div class="font-medium text-xs text-slate-800 flex items-center gap-1.5">
            <span>${t.vendor}</span>
            <span class="text-[10px] text-slate-400 font-mono">${t.dateBS || t.dateAD || '-'}</span>
          </div>
          <div class="text-[10px] text-slate-400 truncate max-w-[180px] sm:max-w-[200px]">${t.notes || (isBill ? 'Invoice Bill' : 'Settlement Payment')}</div>
        </div>
      </div>
      <div class="text-right">
        <div class="font-bold text-xs font-mono ${isBill ? 'text-indigo-600' : 'text-emerald-600'}">
          NPR ${formatNPR(isBill ? t.billDr : t.paymentCr)}
        </div>
        <div class="text-[9px] text-slate-400">Bal: NPR ${formatNPR(t.dueBalance)}</div>
      </div>
    `;
    container.appendChild(item);
  });
}

// Render Ledger View
function renderLedger() {
  const tbody = document.getElementById('ledgerTbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  let filtered = [...state.transactions];

  // Vendor filter
  if (state.selectedVendor !== 'all') {
    filtered = filtered.filter(t => t.vendor.toLowerCase() === state.selectedVendor.toLowerCase());
  }

  // Type filter
  if (state.typeFilter === 'bills') {
    filtered = filtered.filter(t => (Number(t.billDr) || 0) > 0);
  } else if (state.typeFilter === 'payments') {
    filtered = filtered.filter(t => (Number(t.paymentCr) || 0) > 0);
  }

  // Search query
  if (state.searchQuery.trim()) {
    const q = state.searchQuery.toLowerCase();
    filtered = filtered.filter(t =>
      (t.vendor || '').toLowerCase().includes(q) ||
      (t.notes || '').toLowerCase().includes(q) ||
      (t.dateBS || '').includes(q) ||
      (t.dateAD || '').includes(q)
    );
  }

  // Sort
  if (state.dateSort === 'asc') {
    filtered.sort((a, b) => (a.dateBS || '').localeCompare(b.dateBS || ''));
  } else {
    filtered.sort((a, b) => (b.dateBS || '').localeCompare(a.dateBS || ''));
  }

  document.getElementById('ledgerCount').textContent = `${filtered.length} entries shown`;

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-400 text-xs">No transactions match your search or filter criteria.</td></tr>`;
    return;
  }

  filtered.forEach((t, idx) => {
    const b = Number(t.billDr) || 0;
    const p = Number(t.paymentCr) || 0;
    const tr = document.createElement('tr');
    tr.className = 'border-b border-slate-100 hover:bg-slate-50 text-xs transition';
    tr.innerHTML = `
      <td class="py-2.5 px-3 text-slate-400 font-mono text-[11px]">${idx + 1}</td>
      <td class="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">${t.vendor}</td>
      <td class="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">${t.dateBS || '-'}</td>
      <td class="py-2.5 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">${t.dateAD || '-'}</td>
      <td class="py-2.5 px-3 text-right font-mono font-medium whitespace-nowrap ${b > 0 ? 'text-indigo-600' : 'text-slate-300'}">
        ${b > 0 ? formatNPR(b) : '-'}
      </td>
      <td class="py-2.5 px-3 text-right font-mono font-medium whitespace-nowrap ${p > 0 ? 'text-emerald-600' : 'text-slate-300'}">
        ${p > 0 ? formatNPR(p) : '-'}
      </td>
      <td class="py-2.5 px-3 text-right font-mono font-semibold text-slate-700 whitespace-nowrap">
        ${formatNPR(t.dueBalance)}
      </td>
      <td class="py-2.5 px-3 text-slate-500 text-[11px] max-w-xs truncate">${t.notes || '-'}</td>
      <td class="py-2.5 px-3 text-right whitespace-nowrap">
        <button onclick="editTransaction('${t.id}')" class="text-indigo-500 hover:text-indigo-600 p-1 rounded hover:bg-indigo-50 mr-1" title="Edit">
          ✏️
        </button>
        <button onclick="deleteTransaction('${t.id}')" class="text-rose-500 hover:text-rose-600 p-1 rounded hover:bg-rose-50" title="Delete">
          🗑️
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function renderAll() {
  renderVendorSelectors();
  renderDashboard();
  renderLedger();
}

function renderVendorSelectors() {
  const selects = ['dashVendorSelect', 'ledgerVendorSelect', 'formVendorSelect'];
  selects.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const curVal = el.value || 'all';
    el.innerHTML = '';

    if (id !== 'formVendorSelect') {
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Vendors (Consolidated)';
      el.appendChild(allOpt);
    }

    state.vendors.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = v.name;
      el.appendChild(opt);
    });

    if (id === 'formVendorSelect') {
      const newOpt = document.createElement('option');
      newOpt.value = '__new__';
      newOpt.textContent = '+ Add New Vendor...';
      el.appendChild(newOpt);
    }

    el.value = curVal;
  });
}

function setVendorFilter(v) {
  state.selectedVendor = v;
  const dashSel = document.getElementById('dashVendorSelect');
  const ledgSel = document.getElementById('ledgerVendorSelect');
  if (dashSel) dashSel.value = v;
  if (ledgSel) ledgSel.value = v;
  renderAll();
}

// --- RECORD DATA / MODAL HANDLERS ---
function openRecordModal(vendorDefault = null, isEdit = false) {
  state.editingTxId = null;
  const modal = document.getElementById('recordModal');
  const title = document.getElementById('modalTitle');
  if (!modal) return;

  // Defaults
  title.textContent = isEdit ? 'Edit Transaction' : 'Record Bill / Payment';

  const vendorSelect = document.getElementById('formVendorSelect');
  if (vendorDefault && vendorDefault !== 'all') {
    vendorSelect.value = vendorDefault;
  } else if (!isEdit && state.selectedVendor !== 'all') {
    vendorSelect.value = state.selectedVendor;
  }

  // Default dates to today
  if (!isEdit) {
    const today = new Date();
    const adStr = today.toISOString().split('T')[0];
    document.getElementById('formDateAD').value = adStr;
    const bsStr = adToBs(adStr);
    document.getElementById('formDateBS').value = bsStr || '2083/08/04';

    document.getElementById('formAmount').value = '';
    document.getElementById('formPartialPaid').value = '';
    document.getElementById('formNotes').value = '';
    setFormType('BILL');
  }

  updateLiveBalancePreview();
  modal.classList.remove('hidden');
}

function closeRecordModal() {
  const modal = document.getElementById('recordModal');
  if (modal) modal.classList.add('hidden');
}

function setFormType(type) {
  const btnBill = document.getElementById('typeBtnBill');
  const btnPay = document.getElementById('typeBtnPay');
  const btnBoth = document.getElementById('typeBtnBoth');
  const partialRow = document.getElementById('partialPaidRow');

  [btnBill, btnPay, btnBoth].forEach(b => {
    b.className = 'flex-1 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-600';
  });

  if (type === 'BILL') {
    btnBill.className = 'flex-1 py-2 text-xs font-semibold rounded-lg border border-indigo-500 bg-indigo-50 text-indigo-600 shadow-sm';
    partialRow.classList.add('hidden');
  } else if (type === 'PAYMENT') {
    btnPay.className = 'flex-1 py-2 text-xs font-semibold rounded-lg border border-emerald-500 bg-emerald-50 text-emerald-600 shadow-sm';
    partialRow.classList.add('hidden');
  } else if (type === 'BOTH') {
    btnBoth.className = 'flex-1 py-2 text-xs font-semibold rounded-lg border border-purple-500 bg-purple-50 text-purple-600 shadow-sm';
    partialRow.classList.remove('hidden');
  }

  document.getElementById('formActiveType').value = type;
  updateLiveBalancePreview();
}

function updateLiveBalancePreview() {
  const vendorName = document.getElementById('formVendorSelect').value;
  if (!vendorName || vendorName === '__new__') return;

  const balances = calculateVendorBalances();
  const curDue = (balances[vendorName] ? balances[vendorName].due : 0);

  const type = document.getElementById('formActiveType').value;
  const amt = parseFloat(document.getElementById('formAmount').value) || 0;
  const partialPaid = parseFloat(document.getElementById('formPartialPaid').value) || 0;

  let newDue = curDue;
  if (type === 'BILL') {
    newDue = curDue + amt;
  } else if (type === 'PAYMENT') {
    newDue = curDue - amt;
  } else if (type === 'BOTH') {
    newDue = curDue + amt - partialPaid;
  }

  document.getElementById('previewCurDue').textContent = 'NPR ' + formatNPR(curDue);
  document.getElementById('previewNewDue').textContent = 'NPR ' + formatNPR(newDue);
}

// Save transaction from form
function handleSaveTransaction(e) {
  if (e) e.preventDefault();

  const vendorName = document.getElementById('formVendorSelect').value;
  if (!vendorName || vendorName === '__new__') {
    alert("Please select or create a valid vendor.");
    return;
  }

  const type = document.getElementById('formActiveType').value;
  const dateBS = document.getElementById('formDateBS').value.trim();
  const dateAD = document.getElementById('formDateAD').value.trim();
  const amt = parseFloat(document.getElementById('formAmount').value) || 0;
  const partialPaid = parseFloat(document.getElementById('formPartialPaid').value) || 0;
  const notes = document.getElementById('formNotes').value.trim();

  if (amt <= 0) {
    alert("Please enter a valid transaction amount greater than 0.");
    return;
  }

  let billDr = 0;
  let paymentCr = 0;
  if (type === 'BILL') {
    billDr = amt;
  } else if (type === 'PAYMENT') {
    paymentCr = amt;
  } else if (type === 'BOTH') {
    billDr = amt;
    paymentCr = partialPaid;
  }

  // Recalculate balance for this vendor
  const balances = calculateVendorBalances();
  const curDue = (balances[vendorName] ? balances[vendorName].due : 0);
  const newDue = curDue + billDr - paymentCr;

  if (state.editingTxId) {
    // Edit existing
    const idx = state.transactions.findIndex(t => t.id === state.editingTxId);
    if (idx !== -1) {
      const updatedTx = {
        ...state.transactions[idx],
        vendor: vendorName,
        dateBS,
        dateAD,
        type,
        billDr,
        paymentCr,
        amount: amt,
        dueBalance: newDue,
        notes
      };
      state.transactions[idx] = updatedTx;
      state.hasLocalChanges = true;
      showToast("Transaction updated locally!");

      if (getCloudApiUrl()) {
        showToast("Updating record in Google Sheets...", "info");
        editInCloud(updatedTx).then(ok => {
          if (ok) {
            showToast("✓ Successfully updated in Google Sheet!");
            fetchFromCloud(true);
          } else {
            showToast("Updated locally (cloud edit failed - check webhook).", "error");
          }
        });
      }
    }
  } else {
    // Add new
    const newTx = {
      id: 'tx-' + Date.now(),
      vendor: vendorName,
      dateBS,
      dateAD,
      type: type,
      billDr,
      paymentCr,
      amount: amt,
      dueBalance: newDue,
      notes,
      source: 'web_entry'
    };
    state.transactions.push(newTx);
    state.hasLocalChanges = true;
    showToast(`Recorded ${type === 'BILL' ? 'Bill' : 'Payment'} for ${vendorName}!`);

    // Live Cloud Sync to Google Sheets if API URL is set
    if (getCloudApiUrl()) {
      showToast("Syncing with Google Sheets in cloud...", "info");
      postToCloud(newTx).then(ok => {
        if (ok) {
          showToast("✓ Successfully appended to Google Sheet in cloud!");
          fetchFromCloud(true);
        } else {
          showToast("Saved locally (cloud sync failed - check webhook).", "error");
        }
      });
    }
  }

  saveState();
  closeRecordModal();
  renderAll();
}

function editTransaction(id) {
  const t = state.transactions.find(x => x.id === id);
  if (!t) return;

  state.editingTxId = id;
  openRecordModal(t.vendor, true);

  document.getElementById('formVendorSelect').value = t.vendor;
  document.getElementById('formDateBS').value = t.dateBS || '';
  document.getElementById('formDateAD').value = t.dateAD || '';
  document.getElementById('formNotes').value = t.notes || '';

  const b = Number(t.billDr) || 0;
  const p = Number(t.paymentCr) || 0;

  if (b > 0 && p > 0) {
    setFormType('BOTH');
    document.getElementById('formAmount').value = b;
    document.getElementById('formPartialPaid').value = p;
  } else if (b > 0) {
    setFormType('BILL');
    document.getElementById('formAmount').value = b;
  } else {
    setFormType('PAYMENT');
    document.getElementById('formAmount').value = p;
  }

  updateLiveBalancePreview();
}

function deleteTransaction(id) {
  const targetTx = state.transactions.find(t => t.id === id);
  if (!targetTx) return;

  if (confirm(`Are you sure you want to delete this record for ${targetTx.vendor}?`)) {
    state.transactions = state.transactions.filter(t => t.id !== id);
    state.hasLocalChanges = true;
    saveState();
    renderAll();
    showToast("Transaction deleted locally.", "info");

    if (getCloudApiUrl()) {
      showToast("Deleting row from Google Sheets...", "info");
      deleteFromCloud(targetTx).then(ok => {
        if (ok) {
          showToast("✓ Row deleted from Google Sheet!");
          fetchFromCloud(true);
        } else {
          showToast("Could not delete from Google Sheet (check webhook).", "error");
        }
      });
    }
  }
}

function openAddVendorModal() {
  const name = prompt("Enter new Vendor / Supplier Account Name:");
  if (name && name.trim()) {
    const trimmed = name.trim();
    if (state.vendors.some(v => v.name.toLowerCase() === trimmed.toLowerCase())) {
      alert("Vendor already exists!");
      return;
    }
    state.vendors.push({
      name: trimmed,
      notes: "Created via web app"
    });
    saveState();
    renderAll();
    showToast(`Vendor '${trimmed}' created!`);
  }
}

// --- EXPORT & BACKUP HANDLERS ---
function exportCSV() {
  let csv = "ID,Vendor,Date BS,Date AD,Billed Amount Dr,Payment Cr,Due Balance,Notes\n";
  state.transactions.forEach(t => {
    const cleanNotes = (t.notes || '').replace(/"/g, '""');
    csv += `"${t.id}","${t.vendor}","${t.dateBS || ''}","${t.dateAD || ''}",${t.billDr || 0},${t.paymentCr || 0},${t.dueBalance || 0},"${cleanNotes}"\n`;
  });

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Vendor_Bills_Ledger_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  showToast("Ledger CSV downloaded!");
}

function exportJSON() {
  const data = JSON.stringify({
    version: '1.0',
    exportDate: new Date().toISOString(),
    vendors: state.vendors,
    transactions: state.transactions
  }, null, 2);

  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Vendor_Ledger_Backup_${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  showToast("JSON backup downloaded!");
}

function importJSON(input) {
  const file = input.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = e => {
    try {
      const data = JSON.parse(e.target.result);
      if (data.vendors && data.transactions) {
        state.vendors = data.vendors;
        state.transactions = data.transactions;
        saveState();
        renderAll();
        showToast("Backup restored successfully!");
      } else {
        alert("Invalid JSON format. Expected 'vendors' and 'transactions' arrays.");
      }
    } catch (err) {
      alert("Error parsing backup file: " + err.message);
    }
  };
  reader.readAsText(file);
}

// Switch View Tabs
function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.view-panel').forEach(p => p.classList.add('hidden'));

  document.querySelectorAll('.nav-tab').forEach(t => {
    const isActive = t.dataset.tab === tabName || t.id === `tab-${tabName}`;
    t.className = isActive
      ? 'nav-tab px-4 py-1.5 rounded-lg font-semibold text-xs bg-white text-indigo-600 shadow-xs transition'
      : 'nav-tab px-4 py-1.5 rounded-lg font-medium text-xs text-slate-600 hover:text-slate-900 transition';
  });

  document.querySelectorAll('.mobile-nav-tab').forEach(t => {
    const isActive = t.dataset.tab === tabName;
    t.className = isActive
      ? 'mobile-nav-tab flex-1 flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-semibold text-indigo-600 bg-indigo-50 transition'
      : 'mobile-nav-tab flex-1 flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-medium text-slate-500 transition';
  });

  const targetPanel = document.getElementById(`panel-${tabName}`);
  if (targetPanel) targetPanel.classList.remove('hidden');

  if (tabName === 'ledger') renderLedger();
  if (tabName === 'dashboard') renderDashboard();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Setup Event Listeners on load
window.addEventListener('DOMContentLoaded', () => {
  initData();
  renderAll();
  fetchFromCloud(true);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const last = state.lastCloudSync ? new Date(state.lastCloudSync).getTime() : 0;
      if (Date.now() - last > 30000) {
        fetchFromCloud(true);
      }
    }
  });

  // Date Auto-Sync Listeners
  const bsInput = document.getElementById('formDateBS');
  const adInput = document.getElementById('formDateAD');

  if (bsInput && adInput) {
    bsInput.addEventListener('input', () => {
      const val = bsInput.value.trim();
      const parts = val.split(/[\/\-]/);
      if (parts.length === 3 && parts[0].length === 4) {
        const ad = bsToAd(parts[0], parts[1], parts[2]);
        if (ad) adInput.value = ad;
      }
    });

    adInput.addEventListener('change', () => {
      const val = adInput.value;
      if (val) {
        const bs = adToBs(val);
        if (bs) bsInput.value = bs;
      }
    });
  }

  // Live preview listeners
  const formAmt = document.getElementById('formAmount');
  const formPart = document.getElementById('formPartialPaid');
  const formVend = document.getElementById('formVendorSelect');

  if (formAmt) formAmt.addEventListener('input', updateLiveBalancePreview);
  if (formPart) formPart.addEventListener('input', updateLiveBalancePreview);
  if (formVend) {
    formVend.addEventListener('change', () => {
      if (formVend.value === '__new__') {
        openAddVendorModal();
      } else {
        updateLiveBalancePreview();
      }
    });
  }

  // Filter listeners
  const searchInput = document.getElementById('ledgerSearch');
  if (searchInput) {
    searchInput.addEventListener('input', e => {
      state.searchQuery = e.target.value;
      renderLedger();
    });
  }

  const typeSel = document.getElementById('ledgerTypeFilter');
  if (typeSel) {
    typeSel.addEventListener('change', e => {
      state.typeFilter = e.target.value;
      renderLedger();
    });
  }

  // Keyboard shortcut: Ctrl + N for quick record
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      openRecordModal();
    }
  });
});
