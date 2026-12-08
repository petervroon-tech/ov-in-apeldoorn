// OV in Apeldoorn — 100% Live Bussen, Vertragingen & Uitval via OVapi

const APELDOORN_STOPS = [
  { code: 'Apd', name: 'Station Apeldoorn (Centrum)' },
  { code: '50103', name: 'Gelre Ziekenhuis' },
  { code: '500002', name: 'Marktplein' },
  { code: '50072', name: 'De Eglantier' },
  { code: '200001', name: 'Apenheul' },
  { code: '1600002', name: 'Paleis Het Loo' },
  { code: '50044', name: 'Balustrade' },
  { code: '50050', name: 'Belastingkantoor' },
  { code: '50056', name: 'Brug Deventerstraat' },
  { code: '50065', name: 'Christiaan Geurtsweg' },
  { code: '50073', name: 'De Heemgaard' },
  { code: '50088', name: 'Eglantierlaan' },
  { code: '50090', name: 'Ekro' },
  { code: '95001', name: 'Fauststraat' },
  { code: '50097', name: 'Ferguutgaarde' },
  { code: '50214', name: 'GGNet' },
  { code: '500006', name: 'Gedenknaald' },
  { code: '50105', name: 'Gijsbrechtgaarde' },
  { code: '9002', name: 'Grote Kerk' },
  { code: '200002', name: 'Hoofdstraat' },
  { code: '50124', name: 'Houttuinen-Noord' },
  { code: '32382', name: 'J. Fruytierschool' },
  { code: '50130', name: 'Jaromirgaarde' },
  { code: '50131', name: 'Jean Monnetpark' },
  { code: '50134', name: 'Julianakerk' },
  { code: '50137', name: 'Kapelmeestershoeve' },
  { code: '1600001', name: 'Koningin Julianatoren' },
  { code: '50142', name: 'Kooikersdreef' },
  { code: '50145', name: 'Laan van Erica' },
  { code: '51184', name: 'Laan van Malkenschoten' },
  { code: '50150', name: 'Laan van Spitsbergen' },
  { code: '95002', name: 'Laan van de Dierenriem' },
  { code: '2940010', name: 'Laan van de Leeuw' },
  { code: '50156', name: 'Landdrostlaan' },
  { code: '50171', name: 'Middachten' },
  { code: '50173', name: 'Molecatenlaan' },
  { code: '80011', name: 'Oosterlaan' },
  { code: '9001', name: 'Oranjepark' },
  { code: '800002', name: 'Pinksterbloem' },
  { code: '50193', name: 'Rademakersdonk' },
  { code: '50194', name: 'Randerode' },
  { code: '50208', name: 'Schumanpark' },
  { code: '50213', name: 'Soldeniersveld' },
  { code: '50061', name: 'Station (Zuid)' },
  { code: '100004', name: 'Station (Oost)' },
  { code: '50234', name: 'Valkeniersdonk' },
  { code: '682000014', name: 'Van Haeftenkazerne' },
  { code: '50151', name: 'Vlietweg' },
  { code: '50239', name: 'Wagenmakershoek' },
  { code: '31356', name: 'Waltersingel' },
  { code: '50246', name: 'Wilmersdorf' }
];

const QUICK_STOP_CODES = ['Apd', '50103', '500002', '50072', '200001', '1600002'];
const STORAGE_PROXY_KEY = 'ov_apeldoorn_proxy_url';

const WORKER_SNIPPET = `export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = 'http://v0.ovapi.nl' + url.pathname + url.search;
    const resp = await fetch(target);
    const body = await resp.text();
    return new Response(body, {
      status: resp.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }
};`;

const state = {
  selectedStopCode: 'Apd',
  selectedLine: 'ALL',
  departures: [],
  proxyUrl: (localStorage.getItem(STORAGE_PROXY_KEY) || '').replace(/\/+$/, '')
};

function fmtTime(isoStr) {
  if (!isoStr) return '--:--';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr.slice(11, 16) || '--:--';
  return d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
}

function getMinutesDiff(targetIso, expectedIso) {
  const t = new Date(targetIso).getTime();
  const e = new Date(expectedIso || targetIso).getTime();
  if (Number.isNaN(t) || Number.isNaN(e)) return 0;
  return Math.round((e - t) / 60000);
}

function getMinutesUntil(isoStr) {
  const t = new Date(isoStr).getTime();
  if (Number.isNaN(t)) return null;
  return Math.round((t - Date.now()) / 60000);
}

async function loadVersion() {
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const badge = document.getElementById('versionBadge');
      const helpBadge = document.getElementById('helpVersionBadge');
      if (badge) badge.textContent = `v${data.version} (#${data.build})`;
      if (helpBadge) helpBadge.textContent = `v${data.version} Build ${data.build}`;
    }
  } catch (e) {}
}

function renderQuickStops() {
  const row = document.getElementById('quickStopsRow');
  if (!row) return;
  row.innerHTML = '';
  for (const code of QUICK_STOP_CODES) {
    const stop = APELDOORN_STOPS.find(s => s.code === code);
    if (!stop) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-stop-btn' + (state.selectedStopCode === code ? ' active' : '');
    btn.textContent = stop.name.replace(' (Centrum)', '');
    btn.addEventListener('click', () => selectStop(code));
    row.appendChild(btn);
  }
}

function renderStopSelect(filterText = '') {
  const sel = document.getElementById('stopSelect');
  if (!sel) return;
  const q = filterText.trim().toLowerCase();
  const list = APELDOORN_STOPS.filter(s => !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q));
  sel.innerHTML = '';
  for (const s of list) {
    const opt = document.createElement('option');
    opt.value = s.code;
    opt.textContent = `Apeldoorn — ${s.name}`;
    sel.appendChild(opt);
  }
  if (list.some(s => s.code === state.selectedStopCode)) {
    sel.value = state.selectedStopCode;
  }
}

function renderLineFilters() {
  const row = document.getElementById('linesFilterRow');
  if (!row) return;
  const lines = Array.from(new Set(state.departures.map(d => d.line))).sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
  row.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'line-chip' + (state.selectedLine === 'ALL' ? ' active' : '');
  allBtn.textContent = `Alle lijnen (${state.departures.length})`;
  allBtn.addEventListener('click', () => {
    state.selectedLine = 'ALL';
    renderLineFilters();
    renderDepartures();
  });
  row.appendChild(allBtn);

  for (const ln of lines) {
    const cnt = state.departures.filter(d => d.line === ln).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'line-chip' + (state.selectedLine === ln ? ' active' : '');
    btn.textContent = `Lijn ${ln} (${cnt})`;
    btn.addEventListener('click', () => {
      state.selectedLine = ln;
      renderLineFilters();
      renderDepartures();
    });
    row.appendChild(btn);
  }
}

function renderDepartures() {
  const listEl = document.getElementById('departuresList');
  const countEl = document.getElementById('departuresCountPill');
  if (!listEl) return;

  if (!state.proxyUrl) {
    if (countEl) countEl.textContent = 'Proxy vereist';
    listEl.innerHTML = `
      <div class="empty-msg">
        <strong>Nog één stap voor 100% live bustijden:</strong><br/>
        <code>v0.ovapi.nl</code> draait op <code>http://</code> zonder CORS. Klik rechtsboven op <strong>⚙️ Proxy</strong> om je gratis Cloudflare Worker URL in te vullen, dan stromen alle live bussen, vertragingen en geannuleerde ritten in Apeldoorn direct binnen.
      </div>`;
    return;
  }

  const visible = state.selectedLine === 'ALL'
    ? state.departures
    : state.departures.filter(d => d.line === state.selectedLine);

  if (countEl) countEl.textContent = `${visible.length} ritten`;

  if (visible.length === 0) {
    listEl.innerHTML = `<div class="empty-msg">Op dit moment geen actuele busritten gevonden voor deze halte/lijn (buiten dienstregeling of geen aankomende ritten).</div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const d of visible) {
    const row = document.createElement('div');
    row.className = 'dep-row' + (d.cancelled ? ' cancelled' : (d.delayMin > 0 ? ' delayed' : ''));

    let statusPill = `<span class="pill-tag green">✓ Op tijd</span>`;
    if (d.cancelled) {
      statusPill = `<span class="pill-tag red">✕ GEANNULEERD</span>`;
    } else if (d.delayMin > 0) {
      statusPill = `<span class="pill-tag ${d.delayMin >= 5 ? 'red' : 'gold'}">+${d.delayMin} min te laat</span>`;
    }

    const etaText = d.cancelled
      ? 'Rit vervalt'
      : (d.etaMin !== null ? (d.etaMin <= 0 ? 'Nu / vertrokken' : `Over ${d.etaMin} min`) : '');

    row.innerHTML = `
      <div class="dep-left">
        <span class="line-badge">${d.line}</span>
        <div class="dep-dest-wrap">
          <div class="dep-dest">${d.destination}</div>
          <div class="dep-meta">${d.platform} &bull; ${d.operator}</div>
        </div>
      </div>
      <div class="dep-right">
        <span class="dep-time${d.cancelled ? ' strike' : ''}">${d.expectedTime}</span>
        ${statusPill}
        <span class="dep-eta">${etaText}</span>
      </div>
    `;
    listEl.appendChild(row);
  }
}

async function fetchLiveDepartures() {
  const pill = document.getElementById('liveStatusPill');
  if (!state.proxyUrl) {
    if (pill) {
      pill.className = 'pill-tag gold';
      pill.textContent = '⚙️ Stel Proxy URL in';
    }
    renderDepartures();
    return;
  }

  if (pill) {
    pill.className = 'pill-tag cyan';
    pill.textContent = '⏳ Live ophalen...';
  }

  try {
    const url = `${state.proxyUrl}/stopareacode/${encodeURIComponent(state.selectedStopCode)}?t=${Date.now()}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const stopGroup = data[state.selectedStopCode] || {};

    const parsed = [];
    for (const tpc of Object.keys(stopGroup)) {
      const tpcObj = stopGroup[tpc];
      const stopInfo = tpcObj.Stop || {};
      const passes = tpcObj.Passes || {};
      for (const passKey of Object.keys(passes)) {
        const p = passes[passKey];
        if ((p.TransportType || 'BUS') !== 'BUS') continue;
        const targetIso = p.TargetDepartureTime || p.TargetArrivalTime;
        const expectedIso = p.ExpectedDepartureTime || p.ExpectedArrivalTime || targetIso;
        const delayMin = getMinutesDiff(targetIso, expectedIso);
        const cancelled = p.TripStopStatus === 'CANCEL';
        parsed.push({
          id: passKey,
          line: String(p.LinePublicNumber || p.LinePlanningNumber || '?'),
          destination: p.DestinationName50 || p.LineName || 'Onbekende bestemming',
          operator: p.DataOwnerCode || 'OV',
          platform: stopInfo.TimingPointName || tpc,
          targetTime: fmtTime(targetIso),
          expectedTime: fmtTime(expectedIso),
          sortMs: new Date(expectedIso || targetIso).getTime() || 0,
          delayMin,
          cancelled,
          etaMin: getMinutesUntil(expectedIso || targetIso)
        });
      }
    }

    parsed.sort((a, b) => a.sortMs - b.sortMs);
    state.departures = parsed;
    if (pill) {
      pill.className = 'pill-tag green';
      pill.textContent = `● Live OVapi (${parsed.length} ritten)`;
    }
    renderLineFilters();
    renderDepartures();
  } catch (err) {
    if (pill) {
      pill.className = 'pill-tag red';
      pill.textContent = '✕ Proxy niet bereikbaar';
    }
    renderDepartures();
  }
}

function selectStop(code) {
  state.selectedStopCode = code;
  state.selectedLine = 'ALL';
  const stop = APELDOORN_STOPS.find(s => s.code === code);
  const titleEl = document.getElementById('selectedStopTitle');
  if (titleEl && stop) titleEl.textContent = `🚌 Apeldoorn — ${stop.name}`;
  renderQuickStops();
  const sel = document.getElementById('stopSelect');
  if (sel) sel.value = code;
  fetchLiveDepartures();
}

document.addEventListener('DOMContentLoaded', () => {
  loadVersion();
  renderQuickStops();
  renderStopSelect();
  selectStop('Apd');

  setInterval(() => {
    const el = document.getElementById('clockDisp');
    if (el) el.textContent = new Date().toLocaleTimeString('nl-NL');
  }, 1000);

  setInterval(() => {
    if (!document.hidden && state.proxyUrl) fetchLiveDepartures();
  }, 15000);

  document.getElementById('stopSearchInput').addEventListener('input', (e) => {
    renderStopSelect(e.target.value);
  });
  document.getElementById('stopSelect').addEventListener('change', (e) => {
    selectStop(e.target.value);
  });
  document.getElementById('btnRefreshNow').addEventListener('click', fetchLiveDepartures);

  const helpModal = document.getElementById('helpModal');
  document.getElementById('btnOpenHelp').addEventListener('click', () => helpModal.classList.add('open'));
  document.getElementById('btnCloseHelp').addEventListener('click', () => helpModal.classList.remove('open'));
  helpModal.addEventListener('click', (e) => { if (e.target === helpModal) helpModal.classList.remove('open'); });

  const proxyModal = document.getElementById('proxyModal');
  const proxyInput = document.getElementById('proxyUrlInput');
  document.getElementById('workerCodePreview').textContent = WORKER_SNIPPET;
  document.getElementById('btnOpenProxy').addEventListener('click', () => {
    proxyInput.value = state.proxyUrl;
    proxyModal.classList.add('open');
  });
  document.getElementById('btnCloseProxy').addEventListener('click', () => proxyModal.classList.remove('open'));
  proxyModal.addEventListener('click', (e) => { if (e.target === proxyModal) proxyModal.classList.remove('open'); });

  document.getElementById('btnSaveProxy').addEventListener('click', () => {
    state.proxyUrl = proxyInput.value.trim().replace(/\/+$/, '');
    localStorage.setItem(STORAGE_PROXY_KEY, state.proxyUrl);
    proxyModal.classList.remove('open');
    fetchLiveDepartures();
  });
  document.getElementById('btnCopyWorkerCode').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(WORKER_SNIPPET);
      document.getElementById('btnCopyWorkerCode').textContent = '✓ Gekopieerd';
      setTimeout(() => { document.getElementById('btnCopyWorkerCode').textContent = '📋 Kopieer Worker-code'; }, 1500);
    } catch (e) {}
  });

  document.getElementById('btnRefreshApp').addEventListener('click', () => {
    window.location.replace(`./?t=${Date.now()}`);
  });
});
