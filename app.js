// OV in Apeldoorn — 100% Live Bussen, Op Tijd / Te Vroeg / Te Laat, Volgmodus & Satellietbeelden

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
const OVAPI_PROXY_URL = 'https://ov-apeldoorn.petervroon.workers.dev';

const state = {
  selectedStopCode: 'Apd',
  selectedLine: 'ALL',
  departures: [],
  allStopCoords: {},
  activeBuses: [],
  tripRoutes: {}, // tripKey -> array of stops sorted by time
  followTripKey: null,
  followedBusLast: null,
  userGps: null,
  gpsMarker: null,
  proxyUrl: OVAPI_PROXY_URL,
  map: null,
  mapLayers: { pdok: null, esri: null },
  stopMarkers: [],
  busMarkers: [],
  routeLayer: null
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

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function formatDist(meters) {
  if (meters === null || meters === undefined) return '';
  return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

function getStopDistanceMeters(code) {
  if (!state.userGps) return null;
  const c = state.allStopCoords[code];
  if (!c || !c.lat || !c.lon) return null;
  return haversineMeters(state.userGps.lat, state.userGps.lon, c.lat, c.lon);
}

function renderGpsNearestStops(autoSelect = false) {
  const row = document.getElementById('gpsNearestRow');
  if (!row) return;
  if (!state.userGps || Object.keys(state.allStopCoords).length === 0) {
    row.style.display = 'none';
    return;
  }

  const ranked = Object.keys(state.allStopCoords)
    .map(code => ({
      code,
      name: state.allStopCoords[code].name,
      distM: haversineMeters(state.userGps.lat, state.userGps.lon, state.allStopCoords[code].lat, state.allStopCoords[code].lon)
    }))
    .sort((a, b) => a.distM - b.distM)
    .slice(0, 3);

  if (ranked.length === 0) {
    row.style.display = 'none';
    return;
  }

  row.style.display = 'flex';
  row.innerHTML = '';
  for (const s of ranked) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-stop-btn gps-near' + (state.selectedStopCode === s.code ? ' active' : '');
    btn.textContent = `📍 ${s.name} · ${formatDist(s.distM)}`;
    btn.addEventListener('click', () => selectStop(s.code));
    row.appendChild(btn);
  }

  if (autoSelect && ranked[0] && ranked[0].code !== state.selectedStopCode) {
    selectStop(ranked[0].code);
  }
}

function requestUserGps(autoSelectNearest = true) {
  const gpsPill = document.getElementById('gpsStatusPill');
  if (!('geolocation' in navigator)) {
    if (gpsPill) {
      gpsPill.className = 'pill-tag red';
      gpsPill.textContent = '✕ Geen GPS beschikbaar';
    }
    return;
  }
  if (gpsPill) {
    gpsPill.className = 'pill-tag cyan';
    gpsPill.textContent = '⏳ GPS bepalen...';
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.userGps = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        acc: Math.round(pos.coords.accuracy || 0)
      };
      if (gpsPill) {
        gpsPill.className = 'pill-tag green';
        gpsPill.textContent = `📍 GPS ±${state.userGps.acc} m`;
      }
      if (state.map) {
        if (state.gpsMarker) state.map.removeLayer(state.gpsMarker);
        state.gpsMarker = L.circleMarker([state.userGps.lat, state.userGps.lon], {
          radius: 8,
          color: '#ffffff',
          weight: 2.5,
          fillColor: '#38bdf8',
          fillOpacity: 1
        }).addTo(state.map);
        state.gpsMarker.bindTooltip(`📍 Jouw GPS (±${state.userGps.acc} m)`, { direction: 'top' });
        state.map.setView([state.userGps.lat, state.userGps.lon], 14);
      }
      renderGpsNearestStops(autoSelectNearest);
      renderActiveBusesList();
    },
    () => {
      if (gpsPill) {
        gpsPill.className = 'pill-tag red';
        gpsPill.textContent = '✕ GPS geweigerd/mislukt';
      }
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
  );
}

function formatBusStatus(b) {
  if (b.cancelled) {
    return { label: '✕ GEANNULEERD', pillClass: 'red', markerClass: 'cancelled', rowClass: 'cancelled' };
  }
  if (b.delayMin < 0) {
    return {
      label: `⚡ ${Math.abs(b.delayMin)} min te vroeg`,
      pillClass: 'cyan',
      markerClass: 'early',
      rowClass: ''
    };
  }
  if (b.delayMin === 0) {
    return { label: '✓ Op tijd', pillClass: 'green', markerClass: 'ontime', rowClass: '' };
  }
  return {
    label: `+${b.delayMin} min te laat`,
    pillClass: b.delayMin >= 5 ? 'red' : 'gold',
    markerClass: b.delayMin >= 5 ? 'late-major' : 'late-minor',
    rowClass: 'delayed'
  };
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

function initMap() {
  if (state.map || typeof L === 'undefined') return;
  state.map = L.map('apeldoornMap').setView([52.2112, 5.9699], 13);

  state.mapLayers.pdok = L.tileLayer(
    'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg',
    { maxZoom: 19, attribution: 'PDOK 25cm Luchtfoto Actueel' }
  ).addTo(state.map);

  state.mapLayers.esri = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 18, attribution: 'Esri World Imagery' }
  );
}

function toggleFollowBus(tripKey, busObj = null) {
  if (state.followTripKey === tripKey) {
    state.followTripKey = null;
    state.followedBusLast = null;
  } else {
    state.followTripKey = tripKey;
    if (busObj) state.followedBusLast = busObj;
    const found = state.activeBuses.find(b => b.tripKey === tripKey) || busObj;
    if (found && state.map && found.lat && found.lon) {
      state.map.setView([found.lat, found.lon], Math.max(state.map.getZoom(), 14));
    }
  }
  renderFollowSpotlight();
  renderActiveBusesList();
  renderDepartures();
  renderMapMarkers();
}

function renderFollowSpotlight() {
  const card = document.getElementById('followBusCard');
  const titleEl = document.getElementById('followBusTitle');
  const bodyEl = document.getElementById('followBusBody');
  if (!card || !bodyEl) return;

  if (!state.followTripKey) {
    card.style.display = 'none';
    return;
  }

  const liveBus = state.activeBuses.find(b => b.tripKey === state.followTripKey) || state.followedBusLast;
  if (!liveBus) {
    card.style.display = 'none';
    return;
  }

  state.followedBusLast = liveBus;
  card.style.display = 'flex';
  const st = formatBusStatus(liveBus);
  const stillLive = state.activeBuses.some(b => b.tripKey === state.followTripKey);

  if (titleEl) {
    titleEl.textContent = `🛰️ Volgt Lijn ${liveBus.line} ➔ ${liveBus.destination}`;
  }

  const etaStr = liveBus.cancelled
    ? 'Rit vervalt'
    : (liveBus.etaMin !== null ? (liveBus.etaMin <= 0 ? 'Nu bij halte' : `Over ${liveBus.etaMin} min`) : '-');

  const routeStops = state.tripRoutes[state.followTripKey] || [];
  const timelineHtml = routeStops.length > 0
    ? `<div class="ovinfo-timeline">${routeStops.map(rs => {
        const rst = formatBusStatus(rs);
        const deltaTxt = rs.cancelled ? 'Vervalt' : (rs.delayMin > 0 ? `+${rs.delayMin}` : (rs.delayMin < 0 ? `${rs.delayMin}` : '✓'));
        return `<div class="tl-stop-row">
          <div class="tl-stop-left"><span class="tl-dot"></span><span class="tl-stop-name">${rs.platform}</span></div>
          <div class="tl-stop-right"><span>${rs.targetTime}</span><span class="delay-badge ${rst.pillClass}">${deltaTxt}</span></div>
        </div>`;
      }).join('')}</div>`
    : '';

  bodyEl.innerHTML = `
    <div class="follow-grid">
      <div class="follow-cell"><span class="follow-lbl">Status</span><span class="follow-val"><span class="pill-tag ${st.pillClass}">${st.label}</span></span></div>
      <div class="follow-cell"><span class="follow-lbl">Volgende halte</span><span class="follow-val">${liveBus.platform}</span></div>
      <div class="follow-cell"><span class="follow-lbl">Verwacht / Gepland</span><span class="follow-val">${liveBus.expectedTime} (${liveBus.targetTime})</span></div>
      <div class="follow-cell"><span class="follow-lbl">Aankomst / Vervoerder</span><span class="follow-val">${etaStr} &bull; ${liveBus.operator}${stillLive ? '' : ' (rit afgerond)'}</span></div>
    </div>
    ${timelineHtml}
  `;
}

function renderMapMarkers() {
  if (!state.map || typeof L === 'undefined') return;

  for (const m of state.stopMarkers) state.map.removeLayer(m);
  for (const m of state.busMarkers) state.map.removeLayer(m);
  if (state.routeLayer) {
    state.map.removeLayer(state.routeLayer);
    state.routeLayer = null;
  }
  state.stopMarkers = [];
  state.busMarkers = [];

  if (state.followTripKey && state.tripRoutes[state.followTripKey]) {
    const pts = state.tripRoutes[state.followTripKey]
      .filter(s => s.lat && s.lon)
      .map(s => [s.lat, s.lon]);
    if (pts.length >= 2) {
      state.routeLayer = L.polyline(pts, {
        color: '#ffc917',
        weight: 4,
        opacity: 0.85,
        dashArray: '8, 6'
      }).addTo(state.map);
    }
  }

  for (const code of Object.keys(state.allStopCoords)) {
    const sc = state.allStopCoords[code];
    const isSelected = code === state.selectedStopCode;
    const stopDot = L.circleMarker([sc.lat, sc.lon], {
      radius: isSelected ? 6.5 : 4,
      color: isSelected ? '#ffc917' : '#ffffff',
      weight: isSelected ? 2 : 1,
      fillColor: isSelected ? '#ffc917' : '#0ea5e9',
      fillOpacity: 0.75
    }).addTo(state.map);
    stopDot.bindTooltip(`🚏 ${sc.name}`, { direction: 'top' });
    stopDot.on('click', () => selectStop(code));
    state.stopMarkers.push(stopDot);
  }

  const visibleBuses = state.selectedLine === 'ALL'
    ? state.activeBuses
    : state.activeBuses.filter(b => b.line === state.selectedLine);

  for (const b of visibleBuses) {
    const st = formatBusStatus(b);
    const isFollowed = state.followTripKey === b.tripKey;
    const icon = L.divIcon({
      className: '',
      html: `<div class="bus-map-pill ${st.markerClass}${isFollowed ? ' followed' : ''}">${b.line}</div>`,
      iconSize: [34, 22],
      iconAnchor: [17, 11]
    });
    const busMarker = L.marker([b.lat, b.lon], { icon, zIndexOffset: isFollowed ? 1000 : 100 }).addTo(state.map);
    busMarker.bindTooltip(
      `🚌 Lijn ${b.line} ➔ ${b.destination} | ${b.platform} (${b.expectedTime} · ${st.label})`,
      { direction: 'top' }
    );
    busMarker.on('click', () => toggleFollowBus(b.tripKey, b));
    state.busMarkers.push(busMarker);
  }
}

function renderActiveBusesList() {
  const listEl = document.getElementById('activeBusesList');
  const countEl = document.getElementById('activeBusesCountPill');
  if (!listEl) return;

  const visible = state.selectedLine === 'ALL'
    ? state.activeBuses
    : state.activeBuses.filter(b => b.line === state.selectedLine);

  if (countEl) countEl.textContent = `${visible.length} live`;

  if (visible.length === 0) {
    listEl.innerHTML = `<div class="empty-msg">Op dit moment rijden er geen bussen in Apeldoorn op deze selectie (buiten dienstregeling).</div>`;
    return;
  }

  // Gevolgde bus altijd bovenaan zetten
  const ordered = [...visible].sort((a, b) => {
    if (a.tripKey === state.followTripKey) return -1;
    if (b.tripKey === state.followTripKey) return 1;
    return a.sortMs - b.sortMs;
  });

  listEl.innerHTML = '';
  for (const b of ordered) {
    const st = formatBusStatus(b);
    const isFollowed = state.followTripKey === b.tripKey;
    const distM = getStopDistanceMeters(b.stopCode);
    const distStr = distM !== null ? ` (${formatDist(distM)})` : '';
    const row = document.createElement('div');
    row.className = `dep-row ${st.rowClass}${isFollowed ? ' following' : ''}`;
    row.innerHTML = `
      <div class="dep-left">
        <span class="line-badge">${b.line}</span>
        <div class="dep-dest-wrap">
          <div class="dep-dest">${b.destination}</div>
          <div class="dep-meta">${b.platform}${distStr} &bull; ${b.operator}</div>
        </div>
      </div>
      <div class="dep-right">
        <div class="dep-time-row">
          <span class="dep-time${b.cancelled ? ' strike' : ''}">${b.targetTime}</span>
          <span class="delay-badge ${st.pillClass}">${b.cancelled ? 'Vervalt' : (b.delayMin > 0 ? `+${b.delayMin}` : (b.delayMin < 0 ? `${b.delayMin}` : '✓'))}</span>
        </div>
        <span class="pill-tag ${st.pillClass}">${st.label}</span>
        <button type="button" class="btn-follow-bus${isFollowed ? ' active' : ''}">${isFollowed ? '🛰️ Volgt' : '🎯 Volg bus'}</button>
      </div>
    `;
    row.querySelector('.btn-follow-bus').addEventListener('click', () => toggleFollowBus(b.tripKey, b));
    listEl.appendChild(row);
  }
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
  const activeLines = new Set(state.departures.map(d => d.line));
  const busLines = new Set(state.activeBuses.map(b => b.line));
  const allLines = Array.from(new Set([...activeLines, ...busLines]))
    .sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));

  row.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'line-chip' + (state.selectedLine === 'ALL' ? ' active' : '');
  allBtn.textContent = `Alle live lijnen (${allLines.length})`;
  allBtn.addEventListener('click', () => {
    state.selectedLine = 'ALL';
    renderLineFilters();
    renderActiveBusesList();
    renderDepartures();
    renderMapMarkers();
  });
  row.appendChild(allBtn);

  for (const ln of allLines) {
    const cnt = state.departures.filter(d => d.line === ln).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'line-chip' + (state.selectedLine === ln ? ' active' : '');
    btn.textContent = cnt > 0 ? `Lijn ${ln} (${cnt})` : `Lijn ${ln}`;
    btn.addEventListener('click', () => {
      state.selectedLine = ln;
      renderLineFilters();
      renderActiveBusesList();
      renderDepartures();
      renderMapMarkers();
    });
    row.appendChild(btn);
  }
}

function renderDepartures() {
  const listEl = document.getElementById('departuresList');
  const countEl = document.getElementById('departuresCountPill');
  if (!listEl) return;

  const visible = state.selectedLine === 'ALL'
    ? state.departures
    : state.departures.filter(d => d.line === state.selectedLine);

  if (countEl) countEl.textContent = `${visible.length} ritten`;

  if (visible.length === 0) {
    listEl.innerHTML = `<div class="empty-msg">Op dit moment geen actuele busritten gevonden voor deze halte/lijn (buiten dienstregeling).</div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const d of visible) {
    const st = formatBusStatus(d);
    const isFollowed = state.followTripKey === d.tripKey;
    const row = document.createElement('div');
    row.className = `dep-row ${st.rowClass}${isFollowed ? ' following' : ''}`;

    const etaText = d.cancelled
      ? 'Rit vervalt'
      : (d.etaMin !== null ? (d.etaMin <= 0 ? 'Nu / vertrokken' : `Over ${d.etaMin} min`) : '');

    const deltaTxt = d.cancelled ? 'Vervalt' : (d.delayMin > 0 ? `+${d.delayMin}` : (d.delayMin < 0 ? `${d.delayMin}` : '✓'));
    row.innerHTML = `
      <div class="dep-left">
        <span class="line-badge">${d.line}</span>
        <div class="dep-dest-wrap">
          <div class="dep-dest">${d.destination}</div>
          <div class="dep-meta">${d.platform} &bull; ${d.operator}</div>
        </div>
      </div>
      <div class="dep-right">
        <div class="dep-time-row">
          <span class="dep-time${d.cancelled ? ' strike' : ''}">${d.targetTime}</span>
          <span class="delay-badge ${st.pillClass}">${deltaTxt}</span>
        </div>
        <span class="pill-tag ${st.pillClass}">${st.label}</span>
        <span class="dep-eta">${etaText}</span>
        <button type="button" class="btn-follow-bus${isFollowed ? ' active' : ''}">${isFollowed ? '🛰️ Volgt' : '🎯 Volg'}</button>
      </div>
    `;
    row.querySelector('.btn-follow-bus').addEventListener('click', () => toggleFollowBus(d.tripKey, d));
    listEl.appendChild(row);
  }
}

async function fetchAllApeldoornLive() {
  const pill = document.getElementById('liveStatusPill');
  const busesPill = document.getElementById('liveBusesPill');
  if (pill) {
    pill.className = 'pill-tag cyan';
    pill.textContent = '⏳ Live ophalen...';
  }

  try {
    const codes = APELDOORN_STOPS.map(s => s.code);
    const mid = Math.ceil(codes.length / 2);
    const [res1, res2] = await Promise.all([
      fetch(`${state.proxyUrl}/stopareacode/${codes.slice(0, mid).join(',')}?t=${Date.now()}`, { cache: 'no-store' }),
      fetch(`${state.proxyUrl}/stopareacode/${codes.slice(mid).join(',')}?t=${Date.now()}`, { cache: 'no-store' })
    ]);
    if (!res1.ok || !res2.ok) throw new Error('OVapi fout');
    const [d1, d2] = await Promise.all([res1.json(), res2.json()]);
    const merged = { ...d1, ...d2 };

    const selectedDepartures = [];
    const tripMap = new Map();
    const tripRoutesMap = {};
    const nowMs = Date.now();

    for (const stopCode of Object.keys(merged)) {
      const stopGroup = merged[stopCode] || {};
      const stopMeta = APELDOORN_STOPS.find(s => s.code === stopCode);

      for (const tpc of Object.keys(stopGroup)) {
        const tpcObj = stopGroup[tpc];
        const stopInfo = tpcObj.Stop || {};
        if (stopInfo.Latitude && stopInfo.Longitude && !state.allStopCoords[stopCode]) {
          state.allStopCoords[stopCode] = {
            lat: stopInfo.Latitude,
            lon: stopInfo.Longitude,
            name: stopMeta ? stopMeta.name : (stopInfo.TimingPointName || stopCode)
          };
        }

        const passes = tpcObj.Passes || {};
        for (const passKey of Object.keys(passes)) {
          const p = passes[passKey];
          if ((p.TransportType || 'BUS') !== 'BUS') continue;
          const targetIso = p.TargetDepartureTime || p.TargetArrivalTime;
          const expectedIso = p.ExpectedDepartureTime || p.ExpectedArrivalTime || targetIso;
          const sortMs = new Date(expectedIso || targetIso).getTime() || 0;
          const delayMin = getMinutesDiff(targetIso, expectedIso);
          const cancelled = p.TripStopStatus === 'CANCEL';
          const line = String(p.LinePublicNumber || p.LinePlanningNumber || '?');
          const operator = p.DataOwnerCode || 'OV';
          const tripKey = `${operator}_${line}_${p.JourneyNumber || passKey}`;
          const item = {
            id: passKey,
            tripKey,
            stopCode,
            lat: stopInfo.Latitude,
            lon: stopInfo.Longitude,
            line,
            destination: p.DestinationName50 || p.LineName || 'Onbekende bestemming',
            operator,
            platform: stopInfo.TimingPointName || tpc,
            targetTime: fmtTime(targetIso),
            expectedTime: fmtTime(expectedIso),
            sortMs,
            delayMin,
            cancelled,
            etaMin: getMinutesUntil(expectedIso || targetIso)
          };

          if (stopCode === state.selectedStopCode) {
            selectedDepartures.push(item);
          }

          if (sortMs >= nowMs - 120000 && sortMs <= nowMs + 35 * 60000 && stopInfo.Latitude && stopInfo.Longitude) {
            if (!tripRoutesMap[tripKey]) tripRoutesMap[tripKey] = [];
            tripRoutesMap[tripKey].push(item);
            const prev = tripMap.get(tripKey);
            if (!prev || sortMs < prev.sortMs) {
              tripMap.set(tripKey, item);
            }
          }
        }
      }
    }

    for (const tk of Object.keys(tripRoutesMap)) {
      tripRoutesMap[tk].sort((a, b) => a.sortMs - b.sortMs);
    }
    state.tripRoutes = tripRoutesMap;
    selectedDepartures.sort((a, b) => a.sortMs - b.sortMs);
    state.departures = selectedDepartures;
    state.activeBuses = Array.from(tripMap.values()).sort((a, b) => a.sortMs - b.sortMs);

    if (state.followTripKey) {
      const followedLive = state.activeBuses.find(b => b.tripKey === state.followTripKey);
      if (followedLive && state.map && followedLive.lat && followedLive.lon) {
        state.map.panTo([followedLive.lat, followedLive.lon]);
      }
    }

    if (pill) {
      pill.className = 'pill-tag green';
      pill.textContent = `● Live OVapi (${selectedDepartures.length} ritten)`;
    }
    if (busesPill) {
      busesPill.className = state.activeBuses.length > 0 ? 'pill-tag green' : 'pill-tag muted';
      busesPill.textContent = state.activeBuses.length > 0
        ? `🚌 ${state.activeBuses.length} actieve bussen live`
        : '🌙 0 actieve bussen (nacht/rust)';
    }

    renderFollowSpotlight();
    renderGpsNearestStops(false);
    renderLineFilters();
    renderActiveBusesList();
    renderDepartures();
    renderMapMarkers();
  } catch (err) {
    if (pill) {
      pill.className = 'pill-tag red';
      pill.textContent = '✕ OVapi niet bereikbaar';
    }
    renderActiveBusesList();
    renderDepartures();
  }
}

function selectStop(code) {
  state.selectedStopCode = code;
  state.selectedLine = 'ALL';
  const stop = APELDOORN_STOPS.find(s => s.code === code);
  const titleEl = document.getElementById('selectedStopTitle');
  const distM = getStopDistanceMeters(code);
  const distSuffix = distM !== null ? ` · ${formatDist(distM)}` : '';
  if (titleEl && stop) titleEl.textContent = `🚏 Apeldoorn — ${stop.name}${distSuffix}`;
  renderQuickStops();
  renderGpsNearestStops(false);
  const sel = document.getElementById('stopSelect');
  if (sel) sel.value = code;

  const coord = state.allStopCoords[code];
  if (state.map && coord && !state.followTripKey) {
    state.map.panTo([coord.lat, coord.lon]);
  }
  fetchAllApeldoornLive();
}

document.addEventListener('DOMContentLoaded', () => {
  loadVersion();
  initMap();
  renderQuickStops();
  renderStopSelect();
  selectStop('Apd');

  setInterval(() => {
    const el = document.getElementById('clockDisp');
    if (el) el.textContent = new Date().toLocaleTimeString('nl-NL');
  }, 1000);

  setInterval(() => {
    if (!document.hidden) fetchAllApeldoornLive();
  }, 15000);

  document.getElementById('stopSearchInput').addEventListener('input', (e) => {
    renderStopSelect(e.target.value);
  });
  document.getElementById('stopSelect').addEventListener('change', (e) => {
    selectStop(e.target.value);
  });
  document.getElementById('btnUseGps').addEventListener('click', () => requestUserGps(true));
  document.getElementById('btnRefreshNow').addEventListener('click', fetchAllApeldoornLive);

  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then((p) => {
      if (p.state === 'granted') requestUserGps(true);
    }).catch(() => {});
  }
  document.getElementById('btnStopFollow').addEventListener('click', () => {
    if (state.followTripKey) toggleFollowBus(state.followTripKey);
  });

  document.getElementById('btnLayerPdok').addEventListener('click', (e) => {
    if (!state.map) return;
    state.map.removeLayer(state.mapLayers.esri);
    state.mapLayers.pdok.addTo(state.map);
    e.target.classList.add('active');
    document.getElementById('btnLayerEsri').classList.remove('active');
  });
  document.getElementById('btnLayerEsri').addEventListener('click', (e) => {
    if (!state.map) return;
    state.map.removeLayer(state.mapLayers.pdok);
    state.mapLayers.esri.addTo(state.map);
    e.target.classList.add('active');
    document.getElementById('btnLayerPdok').classList.remove('active');
  });

  const helpModal = document.getElementById('helpModal');
  document.getElementById('btnOpenHelp').addEventListener('click', () => helpModal.classList.add('open'));
  document.getElementById('btnCloseHelp').addEventListener('click', () => helpModal.classList.remove('open'));
  helpModal.addEventListener('click', (e) => { if (e.target === helpModal) helpModal.classList.remove('open'); });

  document.getElementById('btnRefreshApp').addEventListener('click', () => {
    window.location.replace(`./?t=${Date.now()}`);
  });
});
