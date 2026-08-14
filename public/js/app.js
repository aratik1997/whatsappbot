/* WhatsApp Bulk Sender — front-end logic */
const $ = (id) => document.getElementById(id);
const socket = io();

// Working list of normalized numbers (deduped) + optional per-number names/ids.
let workingList = [];
let nameMap = {}; // { number: name }
let idMap = {}; // { number: membershipId }
let checkResults = [];
let activeCampaignId = null;

// If the session expired, bounce to the login page.
function guard(r) {
  if (r.status === 401) {
    window.location.href = '/login';
    throw new Error('Not authenticated');
  }
  return r;
}
const api = {
  async post(url, body, isForm) {
    const opts = { method: 'POST' };
    if (isForm) opts.body = body;
    else {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body || {});
    }
    const r = guard(await fetch(url, opts));
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    return r.json();
  },
  async get(url) {
    return guard(await fetch(url)).json();
  },
  async del(url) {
    return guard(await fetch(url, { method: 'DELETE' })).json();
  },
};

const cc = () => $('countryCode').value.trim();

/* ---------------- Tabs ---------------- */
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    $('tab-' + t.dataset.tab).classList.add('active');
    if (t.dataset.tab === 'check') loadCheckPhonebooks();
    if (t.dataset.tab === 'history') loadHistory();
    if (t.dataset.tab === 'phonebooks') loadPhonebooks();
    if (t.dataset.tab === 'settings') loadRate();
  })
);

/* ---------------- Connection ---------------- */
$('btnConnect').addEventListener('click', async () => {
  $('qrModal').classList.remove('hidden');
  $('qrStatus').textContent = 'Starting…';
  try {
    await api.post('/api/connect');
  } catch (e) {
    $('qrStatus').textContent = 'Error: ' + e.message;
  }
});
$('btnLogout').addEventListener('click', async () => {
  if (!confirm('Log out this WhatsApp session?')) return;
  await api.post('/api/logout');
});
$('qrClose').addEventListener('click', () => $('qrModal').classList.add('hidden'));

// Sign out of the admin account.
$('btnSignout').addEventListener('click', async () => {
  await fetch('/logout', { method: 'POST' });
  window.location.href = '/login';
});

// If the socket is rejected (session gone), return to login.
socket.on('connect_error', (err) => {
  if (String(err.message).includes('unauthorized')) window.location.href = '/login';
});

socket.on('wa:status', (s) => {
  const dot = $('statusDot');
  const text = $('statusText');
  const label = {
    disconnected: 'Disconnected',
    qr: 'Scan QR',
    authenticated: 'Authenticating…',
    ready: 'Connected',
    auth_failure: 'Auth failed',
  }[s.status] || s.status;
  text.textContent = s.me ? `Connected · +${s.me.number}` : label;
  dot.className = 'dot ' + (s.status === 'ready' ? 'on' : s.status === 'qr' || s.status === 'authenticated' ? 'warn' : 'off');
  $('btnConnect').classList.toggle('hidden', s.status === 'ready');
  $('btnLogout').classList.toggle('hidden', s.status !== 'ready');

  if (s.status === 'qr' && s.qr) {
    $('qrModal').classList.remove('hidden');
    $('qrImg').src = s.qr;
    $('qrStatus').textContent = 'Scan with WhatsApp Business';
  }
  if (s.status === 'ready') $('qrModal').classList.add('hidden');
});

/* ---------------- Number ingestion ---------------- */
// Add contacts ({number,name,membershipId}) to the working list, keeping known values.
function mergeContacts(contacts, invalid) {
  const set = new Set(workingList);
  contacts.forEach((c) => {
    set.add(c.number);
    if (c.name && !nameMap[c.number]) nameMap[c.number] = c.name;
    if (c.membershipId && !idMap[c.number]) idMap[c.number] = c.membershipId;
  });
  workingList = [...set];
  renderList(invalid);
}
// Replace the whole working list (used by "Apply edits" / survivors / load book).
// Membership IDs are kept per-number: from the contact (phonebook) or, when
// re-parsing edits where the text has no ID, from what was already loaded.
function setContacts(contacts) {
  const oldIds = idMap;
  workingList = [];
  nameMap = {};
  idMap = {};
  const seen = new Set();
  contacts.forEach((c) => {
    if (seen.has(c.number)) return;
    seen.add(c.number);
    workingList.push(c.number);
    if (c.name) nameMap[c.number] = c.name;
    const mid = c.membershipId || oldIds[c.number];
    if (mid) idMap[c.number] = mid;
  });
  renderList([]);
}
// One editable line per contact: "number, name" (IDs are managed in phonebooks).
function listLine(n) {
  return nameMap[n] ? `${n}, ${nameMap[n]}` : n;
}
function renderList(invalid) {
  $('listCount').textContent = workingList.length;
  $('listView').value = workingList.map(listLine).join('\n');
  $('sendCount').textContent = workingList.length;
  const note = $('invalidNote');
  if (invalid && invalid.length) {
    note.classList.remove('hidden');
    note.textContent = `Skipped ${invalid.length} invalid: ${invalid.slice(0, 8).join(', ')}${invalid.length > 8 ? '…' : ''}`;
  } else note.classList.add('hidden');
}

$('btnParseText').addEventListener('click', async () => {
  const res = await api.post('/api/parse-text', { text: $('pasteBox').value, countryCode: cc() });
  mergeContacts(res.contacts, res.invalid);
  $('pasteBox').value = '';
});

$('btnParseFile').addEventListener('click', async () => {
  const f = $('fileInput').files[0];
  if (!f) return alert('Choose a file first');
  const fd = new FormData();
  fd.append('file', f);
  fd.append('countryCode', cc());
  const res = await api.post('/api/parse-file', fd, true);
  if (res.error) return alert(res.error);
  mergeContacts(res.contacts, res.invalid);
});

$('btnGenerate').addEventListener('click', async () => {
  const res = await api.post('/api/generate', {
    start: $('genStart').value,
    count: $('genCount').value,
    step: $('genStep').value,
    countryCode: cc(),
  });
  if (res.error) return alert(res.error);
  mergeContacts(res.contacts, res.invalid);
});

// Re-parse the (editable) working-list box to save names/edits.
$('btnApplyEdits').addEventListener('click', async () => {
  const res = await api.post('/api/parse-text', { text: $('listView').value, countryCode: cc() });
  setContacts(res.contacts);
  if (res.invalid && res.invalid.length)
    renderList(res.invalid); // keep the invalid note visible
});

$('btnClearList').addEventListener('click', () => {
  if (!workingList.length || confirm('Clear the working list?')) {
    workingList = [];
    nameMap = {};
    idMap = {};
    renderList([]);
  }
});
$('btnDownloadList').addEventListener('click', () =>
  downloadCsv('numbers.csv', ['number', 'name'], workingList.map((n) => [n, nameMap[n] || '']))
);

// Sample import template so users can see the expected format.
$('btnSampleCsv').addEventListener('click', () =>
  downloadCsv('whatsapp-import-template.csv', ['number', 'name'], [
    ['01746048080', 'Atikur Rahman'],
    ['01711111111', 'Karim Uddin'],
    ['8801822222222', 'Rahim'],
    ['01933333333', ''],
  ])
);

/* ---------------- Bulk check ---------------- */
let checkNames = {}; // number -> the name you supplied (input / phonebook / working list)
let checkIds = {}; // number -> the membership id you supplied
let currentCheckJob = null; // ignore progress from older/stale jobs
let viewFilter = null; // null = show all; else only this account type
let checking = false;

const CHECK_BTNS = ['btnCheck', 'btnCheckInput', 'btnCheckPb'];
function setChecking(on) {
  checking = on;
  CHECK_BTNS.forEach((id) => ($(id).disabled = on));
  $('btnCheckStop').classList.toggle('hidden', !on);
}

// Accepts contacts [{number, name}]; keeps the names and checks the numbers.
async function startCheck(contacts) {
  if (checking) return alert('A check is already running — please wait or press Stop.');
  // Dedupe by number so we never check the same one twice.
  const seen = new Set();
  const uniq = [];
  contacts.forEach((c) => {
    if (c.number && !seen.has(c.number)) {
      seen.add(c.number);
      uniq.push(c);
    }
  });
  if (!uniq.length) return alert('No numbers to check');

  checkNames = {};
  checkIds = {};
  uniq.forEach((c) => {
    if (c.name) checkNames[c.number] = c.name;
    if (c.membershipId) checkIds[c.number] = c.membershipId;
  });
  const numbers = uniq.map((c) => c.number);
  checkResults = [];
  viewFilter = null;
  updateCountTags();
  renderCheckTable();
  updateCheckCounts();
  $('checkProg').style.width = '0%';
  $('checkProgWrap').classList.remove('hidden');
  setChecking(true);
  try {
    const res = await api.post('/api/check', { numbers });
    currentCheckJob = res.jobId; // only accept progress for this job
  } catch (e) {
    alert(e.message);
    setChecking(false);
  }
}

// Check the working list (carrying its names).
$('btnCheck').addEventListener('click', () =>
  startCheck(workingList.map((n) => ({ number: n, name: nameMap[n] || '' })))
);
// Check pasted numbers — names are detected by the same parser.
$('btnCheckInput').addEventListener('click', async () => {
  const res = await api.post('/api/parse-text', { text: $('checkInput').value, countryCode: cc() });
  if (!res.contacts.length) return alert('No valid numbers in the box');
  startCheck(res.contacts);
});
// Check a whole phonebook.
$('btnCheckPb').addEventListener('click', async () => {
  const id = $('checkPbSelect').value;
  if (!id) return alert('Select a phonebook');
  const res = await api.get(`/api/phonebooks/${id}/numbers`);
  if (!res.contacts.length) return alert('That phonebook is empty');
  startCheck(res.contacts);
});
async function loadCheckPhonebooks() {
  const books = await api.get('/api/phonebooks');
  $('checkPbSelect').innerHTML =
    '<option value="">Select phonebook…</option>' +
    books.map((p) => `<option value="${p.id}">${escapeHtml(p.name)} (${p.count})</option>`).join('');
}

$('btnCheckStop').addEventListener('click', () => api.post('/api/check/stop'));
$('btnExportCheck').addEventListener('click', () =>
  downloadCsv('check-results.csv', ['number', 'name', 'type', 'whatsapp_name'],
    checkResults.map((r) => [r.number, checkNames[r.number] || '', r.accountType, r.name || '']))
);

function updateCheckCounts() {
  const counts = { personal: 0, business: 0, none: 0, error: 0 };
  checkResults.forEach((r) => counts[r.accountType]++);
  $('cPersonal').textContent = counts.personal;
  $('cBusiness').textContent = counts.business;
  $('cNone').textContent = counts.none;
  $('cError').textContent = counts.error;
}
// Two separate name columns: the name you supplied, and WhatsApp's own name.
function checkCells(r, i) {
  const provided = checkNames[r.number] || '';
  const detected = r.accountType === 'error' ? '' : r.name || ''; // error msg isn't a name
  const dash = '<span class="muted">—</span>';
  return `<td>${i + 1}</td><td>${r.number}</td>
    <td>${provided ? escapeHtml(provided) : dash}</td>
    <td>${detected ? escapeHtml(detected) : dash}</td>
    <td><span class="badge ${r.accountType}">${r.accountType}</span></td>`;
}
function visibleResults() {
  return viewFilter ? checkResults.filter((r) => r.accountType === viewFilter) : checkResults;
}
function updateCountTags() {
  document.querySelectorAll('#checkCounts .tag').forEach((t) =>
    t.classList.toggle('active', (t.dataset.filter || null) === viewFilter)
  );
}
function renderCheckTable() {
  $('checkRows').innerHTML = visibleResults().map((r, i) => `<tr>${checkCells(r, i)}</tr>`).join('');
}

// Click a category tally to show only those numbers (or "Show all").
$('checkCounts').addEventListener('click', (e) => {
  const tag = e.target.closest('.tag');
  if (!tag) return;
  viewFilter = tag.dataset.filter || null;
  updateCountTags();
  renderCheckTable();
});

// One-click removal by category.
$('filterRow').addEventListener('click', (e) => {
  const type = e.target.dataset.remove;
  if (!type) return;
  checkResults = checkResults.filter((r) => r.accountType !== type);
  renderCheckTable();
  updateCheckCounts();
});
// Push the remaining (filtered) numbers back into the working list, keeping names
// (your supplied name first, else the one WhatsApp reported).
$('btnApplySurvivors').addEventListener('click', () => {
  if (!checkResults.length) return alert('No numbers in the results');
  setContacts(
    checkResults.map((r) => ({
      number: r.number,
      name: checkNames[r.number] || r.name || '',
      membershipId: checkIds[r.number] || '',
    }))
  );
  alert(`Working list set to ${workingList.length} remaining numbers.`);
});

socket.on('check:progress', (p) => {
  if (p.jobId !== currentCheckJob) return; // ignore stale/older jobs
  checkResults.push(p.result);
  $('checkProg').style.width = Math.round((p.index / p.total) * 100) + '%';
  updateCheckCounts();
  if (!viewFilter || p.result.accountType === viewFilter) {
    const tr = document.createElement('tr');
    tr.innerHTML = checkCells(p.result, visibleResults().length - 1);
    $('checkRows').appendChild(tr);
  }
});
socket.on('check:done', (p) => {
  if (p && p.jobId !== currentCheckJob) return;
  setChecking(false);
  renderCheckTable(); // clean, sequential row numbers
});

/* ---------------- Send campaign ---------------- */
$('btnSend').addEventListener('click', async () => {
  if (!workingList.length) return alert('Working list is empty');
  if (!$('campMsg').value.trim() && !$('campMedia').files[0]) return alert('Enter a message or attach a photo');
  // Push the per-campaign rate first.
  await api.post('/api/rate', { messagesPerMinute: $('mpm').value });

  const fd = new FormData();
  fd.append('name', $('campName').value);
  fd.append('message', $('campMsg').value);
  fd.append('numbers', JSON.stringify(workingList));
  fd.append('names', JSON.stringify(nameMap));
  fd.append('ids', JSON.stringify(idMap));
  fd.append('fallbackName', $('fallbackName').value);
  if ($('campMedia').files[0]) fd.append('media', $('campMedia').files[0]);

  $('sendRows').innerHTML = '';
  $('sendProgWrap').classList.remove('hidden');
  try {
    const res = await api.post('/api/campaign', fd, true);
    activeCampaignId = res.id;
    $('btnSend').classList.add('hidden');
    $('btnPause').classList.remove('hidden');
    $('btnStop').classList.remove('hidden');
  } catch (e) {
    alert(e.message);
  }
});
$('btnPause').addEventListener('click', async () => {
  await api.post(`/api/campaign/${activeCampaignId}/pause`);
  $('btnPause').classList.add('hidden');
  $('btnResume').classList.remove('hidden');
});
$('btnResume').addEventListener('click', async () => {
  await api.post(`/api/campaign/${activeCampaignId}/resume`);
  $('btnResume').classList.add('hidden');
  $('btnPause').classList.remove('hidden');
});
$('btnStop').addEventListener('click', async () => {
  if (confirm('Stop this campaign?')) await api.post(`/api/campaign/${activeCampaignId}/stop`);
});

socket.on('campaign:progress', (p) => {
  if (p.id !== activeCampaignId) return;
  const pct = Math.round((p.index / p.total) * 100);
  $('sendProg').style.width = pct + '%';
  $('sendStatus').textContent = `${p.index}/${p.total} · sent ${p.sent} · failed ${p.failed}`;
});
socket.on('campaign:resting', (p) => {
  if (p.id !== activeCampaignId) return;
  $('sendStatus').textContent += `  — resting ${Math.round(p.ms / 1000)}s…`;
});
socket.on('campaign:update', (c) => {
  if (c.id !== activeCampaignId) return;
  if (['done', 'stopped'].includes(c.status)) {
    $('btnSend').classList.remove('hidden');
    ['btnPause', 'btnResume', 'btnStop'].forEach((b) => $(b).classList.add('hidden'));
    $('sendStatus').textContent += `  — ${c.status.toUpperCase()}`;
    loadCampaignLogs(c.id);
  }
});
async function loadCampaignLogs(id) {
  const logs = await api.get(`/api/campaign/${id}/logs`);
  $('sendRows').innerHTML = '';
  logs.forEach((l, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${i + 1}</td><td>${l.number}</td>
      <td><span class="badge ${l.status}">${l.status}</span> ${escapeHtml(l.detail || '')}</td>`;
    $('sendRows').appendChild(tr);
  });
}

/* ---------------- Templates ---------------- */
let templates = [];
async function loadTemplates() {
  templates = await api.get('/api/templates');
  $('tplSelect').innerHTML =
    '<option value="">— none —</option>' +
    templates.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
}
$('tplSelect').addEventListener('change', () => {
  const t = templates.find((x) => String(x.id) === $('tplSelect').value);
  if (t) {
    $('campMsg').value = t.body;
    $('tplName').value = t.name;
  }
});
$('btnSaveTpl').addEventListener('click', async () => {
  const name = $('tplName').value.trim();
  if (!name) return alert('Enter a template name');
  await api.post('/api/templates', { name, body: $('campMsg').value });
  await loadTemplates();
  alert('Template saved');
});
$('btnDelTpl').addEventListener('click', async () => {
  const id = $('tplSelect').value;
  if (!id) return alert('Select a template to delete');
  if (!confirm('Delete this template?')) return;
  await api.del(`/api/templates/${id}`);
  $('tplName').value = '';
  loadTemplates();
});

/* ---------------- Phonebooks ---------------- */
let phonebooks = [];
async function loadPhonebooks() {
  phonebooks = await api.get('/api/phonebooks');
  const sel = $('pbSelect');
  sel.innerHTML = '<option value="">Select phonebook…</option>' +
    phonebooks.map((p) => `<option value="${p.id}">${escapeHtml(p.name)} (${p.count})</option>`).join('');
  $('pbChips').innerHTML = phonebooks
    .map((p) => `<span class="chip" data-id="${p.id}">${escapeHtml(p.name)}${p.prefix ? ` <span class="muted">${escapeHtml(p.prefix)}</span>` : ''}<span class="cnt">${p.count}</span><span class="x" data-del="${p.id}">×</span></span>`)
    .join('') || '<span class="hint">No phonebooks yet.</span>';
}
$('btnRefreshPb').addEventListener('click', loadPhonebooks);

$('btnCreatePb').addEventListener('click', async () => {
  const name = $('pbName').value.trim();
  if (!name) return alert('Enter a name');
  const body = { name, prefix: $('pbPrefix').value, suffix: $('pbSuffix').value };
  if ($('pbSeed').checked)
    body.contacts = workingList.map((n) => ({ number: n, name: nameMap[n] || '' }));
  await api.post('/api/phonebooks', body);
  $('pbName').value = '';
  $('pbPrefix').value = '';
  $('pbSuffix').value = '0001';
  $('pbSeed').checked = false;
  loadPhonebooks();
});

$('btnLoadPb').addEventListener('click', async () => {
  const id = $('pbSelect').value;
  if (!id) return alert('Select a phonebook');
  const res = await api.get(`/api/phonebooks/${id}/numbers`);
  mergeContacts(res.contacts, []);
  alert(`Loaded ${res.numbers.length} numbers into working list.`);
});

$('btnSavePb').addEventListener('click', async () => {
  const id = $('pbSelect').value;
  if (!id) return alert('Select a phonebook');
  if (!workingList.length) return alert('Working list is empty');
  const contacts = workingList.map((n) => ({ number: n, name: nameMap[n] || '' }));
  const res = await api.post(`/api/phonebooks/${id}/add`, { contacts });
  alert(`Phonebook now has ${res.count} numbers.`);
  loadPhonebooks();
});

$('pbChips').addEventListener('click', async (e) => {
  if (e.target.dataset.del) {
    const id = e.target.dataset.del;
    if (confirm('Delete this phonebook?')) {
      await api.del(`/api/phonebooks/${id}`);
      $('pbDetail').innerHTML = '';
      loadPhonebooks();
    }
    return;
  }
  const chip = e.target.closest('.chip');
  if (chip) showPhonebook(chip.dataset.id);
});

async function showPhonebook(id) {
  const res = await api.get(`/api/phonebooks/${id}/numbers`);
  const pb = phonebooks.find((p) => String(p.id) === String(id));
  const rows = res.contacts
    .map(
      (c) => `<tr><td class="mono">${escapeHtml(c.membershipId)}</td><td>${c.number}</td>
        <td>${escapeHtml(c.name || '')}</td></tr>`
    )
    .join('');
  const curSuffix = String(pb.id_start || 1).padStart(pb.id_pad || 4, '0');
  $('pbDetail').innerHTML = `
    <h2 style="margin-top:14px">${escapeHtml(pb.name)} — ${res.numbers.length} members</h2>
    <div class="row">
      <label style="flex:1">ID prefix
        <input id="pbEditPrefix" value="${escapeHtml(pb.prefix || '')}" placeholder="NSU-" />
      </label>
      <label style="flex:1">Start suffix
        <input id="pbEditSuffix" value="${escapeHtml(curSuffix)}" placeholder="0001" />
      </label>
      <button class="btn sm" id="pbSaveFormat">Save</button>
    </div>
    <p class="hint">Changing the prefix or suffix updates every member's ID. Serial is assigned in the order numbers were added.</p>
    <table class="tbl">
      <thead><tr><th>Member ID</th><th>Number</th><th>Name</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3" class="hint">No members yet.</td></tr>'}</tbody>
    </table>`;
  $('pbSaveFormat').addEventListener('click', async () => {
    await api.post(`/api/phonebooks/${id}/prefix`, {
      prefix: $('pbEditPrefix').value,
      suffix: $('pbEditSuffix').value,
    });
    await loadPhonebooks();
    showPhonebook(id); // re-render with recomputed IDs
  });
}

/* ---------------- History ---------------- */
async function loadHistory() {
  const rows = await api.get('/api/campaigns');
  $('histRows').innerHTML = rows
    .map(
      (c) => `<tr><td>${c.id}</td><td>${escapeHtml(c.name || '')}</td><td>${c.total}</td>
        <td>${c.sent}</td><td>${c.failed}</td><td><span class="badge ${c.status === 'done' ? 'sent' : c.status === 'stopped' ? 'failed' : 'skipped'}">${c.status}</span></td>
        <td class="mono">${c.created_at}</td></tr>`
    )
    .join('');
}
$('btnRefreshHist').addEventListener('click', loadHistory);

/* ---------------- Settings ---------------- */
async function loadRate() {
  const r = await api.get('/api/rate');
  $('setMpm').value = r.messagesPerMinute;
  $('setCpm').value = r.checksPerMinute;
  $('mpm').value = r.messagesPerMinute;
}
$('btnSaveRate').addEventListener('click', async () => {
  await api.post('/api/rate', { messagesPerMinute: $('setMpm').value, checksPerMinute: $('setCpm').value });
  alert('Saved');
  loadRate();
});

/* ---------------- Helpers ---------------- */
function downloadCsv(filename, headers, rows) {
  const csv = [headers.join(','), ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Initial load.
loadRate();
loadTemplates();
