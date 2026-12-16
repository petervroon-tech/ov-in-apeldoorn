// OV in Apeldoorn — Uitsluitend 100% Live Rijdende Bussen (DRIVING/ARRIVED), GPS & Satellietbeelden
import { STATION_TPCS, APELDOORN_TPCS, APELDOORN_TPC_NAMES } from './stops-data.js';

const OVAPI_PROXY_URL = 'https://ov-apeldoorn.petervroon.workers.dev';

const state = {
  selectedLine: 'ALL',
  allStopCoords: {},
  activeBuses: [],
  tripRoutes: {},
  followTripKey: null,
  followNextTripKey: null,
  followedBusLast: null,
  gpsLinkedMode: false,
  gpsLinkedManual: false,
  prevUserGps: null,
  stationMode: false,
  stationTarget: 'nearest',
  stationPasses: [],
  gpsWatchId: null,
  userGps: null,
  gpsMarker: null,
  proxyUrl: OVAPI_PROXY_URL,
  map: null,
  mapLayers: { pdok: null, esri: null },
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

function formatExactCountdown(targetMs) {
  const diffSec = Math.round((targetMs - Date.now()) / 1000);
  if (diffSec <= 15) return 'Nu';
  if (diffSec < 60) return `Over ${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  return `Over ${min}m ${String(sec).padStart(2, '0')}s`;
}

function findNearestStopCode() {
  if (!state.userGps) return null;
  let bestCode = null;
  let bestDist = Infinity;
  for (const code of Object.keys(state.allStopCoords)) {
    const c = state.allStopCoords[code];
    if (!c || !c.lat || !c.lon) continue;
    const d = haversineMeters(state.userGps.lat, state.userGps.lon, c.lat, c.lon);
    if (d < bestDist) {
      bestDist = d;
      bestCode = code;
    }
  }
  return bestCode ? { code: bestCode, dist: bestDist, name: state.allStopCoords[bestCode].name } : null;
}

function updateUserGpsPosition(pos, recenter = false) {
  const gpsPill = document.getElementById('gpsStatusPill');
  if (state.userGps) {
    const moved = haversineMeters(state.userGps.lat, state.userGps.lon, pos.coords.latitude, pos.coords.longitude);
    if (moved >= 30) state.prevUserGps = { ...state.userGps };
  }
  state.userGps = {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    acc: Math.round(pos.coords.accuracy || 0),
    speedKmh: (pos.coords.speed !== null && pos.coords.speed >= 0) ? Math.round(pos.coords.speed * 3.6) : null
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
    if (recenter) state.map.setView([state.userGps.lat, state.userGps.lon], 14);
  }
  if (state.gpsLinkedMode) syncGpsLinkedBus();
  renderActiveBusesList();
  if (state.stationMode) renderStationLive();
}

function getMinBusRouteDistMeters(bus) {
  if (!state.userGps) return Infinity;
  let minD = (bus.lat && bus.lon)
    ? haversineMeters(state.userGps.lat, state.userGps.lon, bus.lat, bus.lon)
    : Infinity;
  const stops = state.tripRoutes[bus.tripKey] || [];
  for (const s of stops.slice(0, 3)) {
    if (s.lat && s.lon) {
      const d = haversineMeters(state.userGps.lat, state.userGps.lon, s.lat, s.lon);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

function getNearbyBusCandidates(maxDistM = 900) {
  if (!state.userGps || state.activeBuses.length === 0) return [];
  return state.activeBuses
    .map(b => ({ bus: b, dist: getMinBusRouteDistMeters(b) }))
    .filter(x => x.dist <= maxDistM)
    .sort((a, b) => a.dist - b.dist);
}

function syncGpsLinkedBus() {
  if (!state.gpsLinkedMode || !state.userGps) return;
  const candidates = getNearbyBusCandidates(1500);
  if (candidates.length === 0) {
    renderFollowSpotlight();
    return;
  }
  if (state.gpsLinkedManual && state.followTripKey) {
    const stillHere = state.activeBuses.some(b => b.tripKey === state.followTripKey);
    if (stillHere) {
      renderFollowSpotlight();
      return;
    }
    state.gpsLinkedManual = false;
  }
  const best = candidates[0].bus;
  if (state.followTripKey !== best.tripKey) {
    state.followTripKey = best.tripKey;
    state.followNextTripKey = best.nextTripKey || null;
    state.followedBusLast = best;
    if (state.map && best.lat && best.lon) {
      state.map.fitBounds([
        [state.userGps.lat, state.userGps.lon],
        [best.lat, best.lon]
      ], { padding: [45, 45], maxZoom: 15 });
    }
  }
  renderFollowSpotlight();
  renderActiveBusesList();
  renderMapMarkers();
}

function startGpsWatch(recenter = false) {
  const gpsPill = document.getElementById('gpsStatusPill');
  if (!('geolocation' in navigator)) {
    if (gpsPill) {
      gpsPill.className = 'pill-tag red';
      gpsPill.textContent = '✕ Geen GPS beschikbaar';
    }
    return;
  }
  if (gpsPill && !state.userGps) {
    gpsPill.className = 'pill-tag cyan';
    gpsPill.textContent = '⏳ GPS bepalen...';
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => updateUserGpsPosition(pos, recenter),
    () => {
      if (gpsPill && !state.userGps) {
        gpsPill.className = 'pill-tag red';
        gpsPill.textContent = '✕ GPS geweigerd';
      }
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
  );
  if (state.gpsWatchId === null) {
    state.gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => updateUserGpsPosition(pos, false),
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000 }
    );
  }
}

function requestUserGps() {
  startGpsWatch(true);
}

function toggleFollowBus(tripKey, busObj = null) {
  if (state.followTripKey === tripKey) {
    state.followTripKey = null;
    state.followNextTripKey = null;
    state.followedBusLast = null;
  } else {
    state.followTripKey = tripKey;
    const found = state.activeBuses.find(b => b.tripKey === tripKey) || busObj;
    state.followNextTripKey = found ? (found.nextTripKey || null) : null;
    if (busObj) state.followedBusLast = busObj;
    if (found && state.map && found.lat && found.lon) {
      state.map.setView([found.lat, found.lon], Math.max(state.map.getZoom(), 14));
    }
  }
  renderFollowSpotlight();
  renderActiveBusesList();
  renderMapMarkers();
}

function matchesLineFilter(bus, selectedLine) {
  if (selectedLine === 'ALL') return true;
  return bus.line === selectedLine || bus.nextLine === selectedLine || bus.prevLine === selectedLine;
}

function renderFollowSpotlight() {
  const card = document.getElementById('followBusCard');
  const titleEl = document.getElementById('followBusTitle');
  const bodyEl = document.getElementById('followBusBody');
  if (!card || !bodyEl) return;

  if (!state.followTripKey && !state.gpsLinkedMode) {
    card.style.display = 'none';
    return;
  }

  const liveBus = state.followTripKey
    ? (state.activeBuses.find(b => b.tripKey === state.followTripKey) || state.followedBusLast)
    : null;

  if (!liveBus && state.gpsLinkedMode) {
    card.style.display = 'flex';
    if (titleEl) titleEl.textContent = '🔗 Bus koppelen via GPS';
    if (!state.userGps) {
      bodyEl.innerHTML = `<div class="empty-msg">⏳ GPS-signaal ophalen om de bus waarin je zit te koppelen...</div>`;
      return;
    }
    const nearestList = getNearbyBusCandidates(50000).slice(0, 4);
    if (nearestList.length === 0) {
      bodyEl.innerHTML = `<div class="empty-msg">Op dit moment rijden er geen live bussen in de buurt om te koppelen.</div>`;
      return;
    }
    const chipsHtml = nearestList
      .map(c => `<button type="button" class="line-chip gps-switch-chip" data-trip="${c.bus.tripKey}">🎯 Lijn ${c.bus.line} ➔ ${c.bus.destination} (${formatDist(c.dist)})</button>`)
      .join('');
    bodyEl.innerHTML = `
      <div class="gps-link-banner"><span class="pill-tag cyan">📍 GPS actief (±${state.userGps.acc} m) — tik op jouw bus:</span>${chipsHtml}</div>
    `;
    bodyEl.querySelectorAll('.gps-switch-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tk = btn.getAttribute('data-trip');
        const target = state.activeBuses.find(b => b.tripKey === tk);
        if (target) {
          state.gpsLinkedManual = true;
          toggleFollowBus(target.tripKey, target);
        }
      });
    });
    return;
  }

  if (!liveBus) {
    card.style.display = 'none';
    return;
  }

  state.followedBusLast = liveBus;
  card.style.display = 'flex';
  const st = formatBusStatus(liveBus);
  const stillLive = state.activeBuses.some(b => b.tripKey === state.followTripKey);

  if (titleEl) {
    const lineLabel = liveBus.nextLine ? `${liveBus.line} → ${liveBus.nextLine}` : liveBus.line;
    titleEl.textContent = `🛰️ Volgt Lijn ${lineLabel} ➔ ${liveBus.destination}`;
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

  const transitionRow = liveBus.nextLine
    ? `<div class="follow-cell"><span class="follow-lbl">Lijnwissel</span><span class="follow-val"><span class="pill-tag cyan">🔄 Wordt Lijn ${liveBus.nextLine} (${liveBus.transitionTime})</span></span></div>`
    : (liveBus.prevLine
      ? `<div class="follow-cell"><span class="follow-lbl">Lijnwissel</span><span class="follow-val"><span class="pill-tag cyan">🔄 Was Lijn ${liveBus.prevLine}</span></span></div>`
      : '');

  let gpsLinkBanner = '';
  if (state.gpsLinkedMode) {
    const distM = state.userGps ? getMinBusRouteDistMeters(liveBus) : null;
    const spdStr = (state.userGps && state.userGps.speedKmh !== null) ? ` · ${state.userGps.speedKmh} km/u` : '';
    const distLabel = distM !== null && Number.isFinite(distM) ? ` (${formatDist(distM)}${spdStr})` : '';
    const others = getNearbyBusCandidates(800).filter(c => c.bus.tripKey !== liveBus.tripKey).slice(0, 4);
    const othersHtml = others.length > 0
      ? others.map(c => `<button type="button" class="line-chip gps-switch-chip" data-trip="${c.bus.tripKey}">Wissel: Lijn ${c.bus.line} (${formatDist(c.dist)})</button>`).join('')
      : '';
    gpsLinkBanner = `<div class="gps-link-banner"><span class="pill-tag green">🔗 Gekoppeld met jouw GPS${distLabel}</span>${othersHtml}</div>`;
  }

  bodyEl.innerHTML = `
    ${gpsLinkBanner}
    <div class="follow-grid">
      <div class="follow-cell"><span class="follow-lbl">Status</span><span class="follow-val"><span class="pill-tag ${st.pillClass}">${st.label}</span></span></div>
      <div class="follow-cell"><span class="follow-lbl">Volgende halte</span><span class="follow-val">${liveBus.platform}</span></div>
      <div class="follow-cell"><span class="follow-lbl">Verwacht / Gepland</span><span class="follow-val">${liveBus.expectedTime} (${liveBus.targetTime})</span></div>
      <div class="follow-cell"><span class="follow-lbl">Aankomst / Vervoerder</span><span class="follow-val">${etaStr} &bull; ${liveBus.operator}${stillLive ? '' : ' (rit afgerond)'}</span></div>
      ${transitionRow}
    </div>
    ${timelineHtml}
  `;
  bodyEl.querySelectorAll('.gps-switch-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tk = btn.getAttribute('data-trip');
      const target = state.activeBuses.find(b => b.tripKey === tk);
      if (target) {
        state.gpsLinkedManual = true;
        toggleFollowBus(target.tripKey, target);
      }
    });
  });
}

function renderMapMarkers() {
  if (!state.map || typeof L === 'undefined') return;

  for (const m of state.busMarkers) state.map.removeLayer(m);
  if (state.routeLayer) {
    state.map.removeLayer(state.routeLayer);
    state.routeLayer = null;
  }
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

  const visibleBuses = state.activeBuses.filter(b => matchesLineFilter(b, state.selectedLine));

  for (const b of visibleBuses) {
    const st = formatBusStatus(b);
    const isFollowed = state.followTripKey === b.tripKey;
    const pillText = b.nextLine ? `${b.line}→${b.nextLine}` : b.line;
    const isWide = pillText.length > 3;
    const icon = L.divIcon({
      className: '',
      html: `<div class="bus-map-pill ${st.markerClass}${isFollowed ? ' followed' : ''}${b.nextLine ? ' transition' : ''}">${pillText}</div>`,
      iconSize: isWide ? [48, 22] : [34, 22],
      iconAnchor: isWide ? [24, 11] : [17, 11]
    });
    const busMarker = L.marker([b.lat, b.lon], { icon, zIndexOffset: isFollowed ? 1000 : 100 }).addTo(state.map);
    const transTip = b.nextLine ? ` · wordt Lijn ${b.nextLine} (${b.transitionTime})` : '';
    busMarker.bindTooltip(
      `🚌 Lijn ${b.line} ➔ ${b.destination}${transTip} | ${b.platform} (${b.expectedTime} · ${st.label})`,
      { direction: 'top' }
    );
    busMarker.on('click', () => toggleFollowBus(b.tripKey, b));
    state.busMarkers.push(busMarker);
  }
}

function renderLineFilters() {
  const row = document.getElementById('linesFilterRow');
  if (!row) return;
  const allLines = Array.from(new Set(state.activeBuses.map(b => b.line)))
    .sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));

  row.innerHTML = '';
  if (allLines.length === 0) return;

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'line-chip' + (state.selectedLine === 'ALL' ? ' active' : '');
  allBtn.textContent = `Alle live lijnen (${state.activeBuses.length})`;
  allBtn.addEventListener('click', () => {
    state.selectedLine = 'ALL';
    renderLineFilters();
    renderActiveBusesList();
    renderMapMarkers();
  });
  row.appendChild(allBtn);

  for (const ln of allLines) {
    const cnt = state.activeBuses.filter(b => matchesLineFilter(b, ln)).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'line-chip' + (state.selectedLine === ln ? ' active' : '');
    btn.textContent = `Lijn ${ln} (${cnt})`;
    btn.addEventListener('click', () => {
      state.selectedLine = ln;
      renderLineFilters();
      renderActiveBusesList();
      renderMapMarkers();
    });
    row.appendChild(btn);
  }
}

function renderStationLive() {
  const card = document.getElementById('stationLiveCard');
  const bodyEl = document.getElementById('stationLiveBody');
  const badgeEl = document.getElementById('stationStopBadge');
  const switchBtn = document.getElementById('btnStationSwitch');
  if (!card || !bodyEl) return;

  if (!state.stationMode) {
    card.style.display = 'none';
    return;
  }
  card.style.display = 'flex';

  const STATION_CODES = STATION_TPCS;
  const nearest = findNearestStopCode();
  const useNearest = state.stationTarget === 'nearest' && nearest && !STATION_CODES.has(nearest.code);

  let targetCodes = STATION_CODES;
  if (useNearest) {
    // Neem beide richtingen (beide kanten van de straat) van dezelfde bushalte mee
    const sameStopCodes = Object.keys(state.allStopCoords).filter((c) => {
      const info = state.allStopCoords[c];
      return info && (info.name === nearest.name || haversineMeters(
        state.allStopCoords[nearest.code].lat,
        state.allStopCoords[nearest.code].lon,
        info.lat,
        info.lon
      ) <= 80);
    });
    targetCodes = new Set(sameStopCodes.length > 0 ? sameStopCodes : [nearest.code]);
  }

  if (badgeEl) {
    if (useNearest) {
      badgeEl.textContent = `📍 ${nearest.name} (${formatDist(nearest.dist)})`;
    } else {
      let stDist = null;
      if (state.userGps) {
        for (const sc of STATION_CODES) {
          const d = getStopDistanceMeters(sc);
          if (d !== null && (stDist === null || d < stDist)) stDist = d;
        }
      }
      badgeEl.textContent = stDist !== null
        ? `🚉 Station Apeldoorn (${formatDist(stDist)})`
        : '🚉 Station Apeldoorn';
    }
  }
  if (switchBtn) {
    switchBtn.textContent = useNearest ? '🚉 Station' : '📍 Mijn halte';
    switchBtn.style.display = nearest ? 'inline-flex' : 'none';
  }

  const nowMs = Date.now();
  const upcoming = state.stationPasses
    .filter(p => targetCodes.has(p.stopCode) && p.journeyStopType !== 'LAST')
    .filter(p => p.sortMs >= nowMs - 60000 && p.sortMs <= nowMs + 35 * 60000)
    .sort((a, b) => a.sortMs - b.sortMs);

  if (upcoming.length === 0) {
    bodyEl.innerHTML = `<div class="empty-msg">Geen vertrekkende bussen gevonden in de komende 35 minuten.</div>`;
    return;
  }

  bodyEl.innerHTML = '';
  for (const dep of upcoming.slice(0, 15)) {
    const liveBus = state.activeBuses.find(b => b.tripKey === dep.tripKey);
    const isFollowed = state.followTripKey === dep.tripKey;

    let stLabel = '✓ Op tijd';
    let stPill = 'green';
    let rowClass = '';
    if (dep.cancelled) {
      stLabel = '✕ VERVALT';
      stPill = 'red';
      rowClass = 'cancelled';
    } else if (dep.status === 'PLANNED') {
      stLabel = '🕒 Gepland';
      stPill = 'muted';
    } else if (dep.delaySec <= -30) {
      stLabel = `⚡ ${Math.max(1, Math.round(Math.abs(dep.delaySec) / 60))} min te vroeg`;
      stPill = 'cyan';
    } else if (dep.delaySec >= 45) {
      const dMin = Math.round(dep.delaySec / 60);
      stLabel = `+${dMin} min te laat`;
      stPill = dMin >= 5 ? 'red' : 'gold';
      rowClass = 'delayed';
    }

    let whereStr = '';
    if (dep.cancelled) {
      whereStr = '✕ Rit geannuleerd door vervoerder';
    } else if (liveBus) {
      const busDist = state.userGps && liveBus.lat && liveBus.lon
        ? ` · ${formatDist(haversineMeters(state.userGps.lat, state.userGps.lon, liveBus.lat, liveBus.lon))} van jou`
        : '';
      if (liveBus.tripStopStatus === 'ARRIVED' && targetCodes.has(liveBus.stopCode)) {
        whereStr = `📍 Staat nu bij jouw halte!${busDist}`;
      } else if (liveBus.sortMs < dep.sortMs - 15000) {
        whereStr = `📍 Nu onderweg bij: ${liveBus.platform}${busDist}`;
      } else {
        whereStr = `📍 Live actief bij: ${liveBus.platform}${busDist}`;
      }
    } else if (dep.status === 'PLANNED') {
      whereStr = '🅿️ Nog niet vertrokken (gepland)';
    } else {
      whereStr = '🚌 Live ingepland op rit';
    }

    const badgeText = liveBus && liveBus.nextLine ? `${dep.line}→${liveBus.nextLine}` : dep.line;
    const row = document.createElement('div');
    row.className = `dep-row ${rowClass}${isFollowed ? ' following' : ''}`;
    row.innerHTML = `
      <div class="dep-left">
        <span class="line-badge${liveBus && liveBus.nextLine ? ' transition' : ''}">${badgeText}</span>
        <div class="dep-dest-wrap">
          <div class="dep-dest">${dep.destination}</div>
          <div class="dep-meta">Gepland ${dep.targetTime}${dep.expectedTime !== dep.targetTime ? ` &rarr; <strong>${dep.expectedTime}</strong>` : ''}</div>
          <div class="station-where">${whereStr}</div>
        </div>
      </div>
      <div class="dep-right">
        <span class="station-countdown" data-countdown-ms="${dep.sortMs}">${dep.cancelled ? 'Vervalt' : formatExactCountdown(dep.sortMs)}</span>
        <span class="pill-tag ${stPill}">${stLabel}</span>
        ${liveBus ? `<button type="button" class="btn-follow-bus${isFollowed ? ' active' : ''}">${isFollowed ? '🛰️ Volgt' : '🎯 Volg & Kaart'}</button>` : ''}
      </div>
    `;
    const followBtn = row.querySelector('.btn-follow-bus');
    if (followBtn && liveBus) {
      followBtn.addEventListener('click', () => {
        toggleFollowBus(liveBus.tripKey, liveBus);
        if (state.map && state.userGps && liveBus.lat && liveBus.lon) {
          state.map.fitBounds([
            [state.userGps.lat, state.userGps.lon],
            [liveBus.lat, liveBus.lon]
          ], { padding: [45, 45], maxZoom: 15 });
        }
      });
    }
    bodyEl.appendChild(row);
  }
}

function renderActiveBusesList() {
  const listEl = document.getElementById('activeBusesList');
  const countEl = document.getElementById('activeBusesCountPill');
  if (!listEl) return;

  const visible = state.activeBuses.filter(b => matchesLineFilter(b, state.selectedLine));

  if (countEl) countEl.textContent = `${visible.length} live`;

  if (visible.length === 0) {
    listEl.innerHTML = `<div class="empty-msg">Op dit moment rijden er 0 live bussen in Apeldoorn (buiten dienstregeling).</div>`;
    return;
  }

  // Gevolgde bus bovenaan; bij GPS op dichtstbijzijnde sorteren, anders op tijd
  const ordered = [...visible].sort((a, b) => {
    if (a.tripKey === state.followTripKey) return -1;
    if (b.tripKey === state.followTripKey) return 1;
    const da = getStopDistanceMeters(a.stopCode);
    const db = getStopDistanceMeters(b.stopCode);
    if (da !== null && db !== null) return da - db;
    return a.sortMs - b.sortMs;
  });

  listEl.innerHTML = '';
  for (const b of ordered) {
    const st = formatBusStatus(b);
    const isFollowed = state.followTripKey === b.tripKey;
    const distM = getStopDistanceMeters(b.stopCode);
    const distStr = distM !== null ? ` · ${formatDist(distM)}` : '';
    const badgeText = b.nextLine ? `${b.line}→${b.nextLine}` : b.line;
    const transBadge = b.nextLine
      ? `<span class="pill-tag cyan">🔄 Wordt Lijn ${b.nextLine} (${b.transitionTime})</span>`
      : (b.prevLine ? `<span class="pill-tag cyan">🔄 Was Lijn ${b.prevLine}</span>` : '');
    const row = document.createElement('div');
    row.className = `dep-row ${st.rowClass}${isFollowed ? ' following' : ''}`;
    row.innerHTML = `
      <div class="dep-left">
        <span class="line-badge${b.nextLine ? ' transition' : ''}">${badgeText}</span>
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
        ${transBadge}
        <span class="pill-tag ${st.pillClass}">${st.label}</span>
        <button type="button" class="btn-follow-bus${isFollowed ? ' active' : ''}">${isFollowed ? '🛰️ Volgt' : '🎯 Volg bus'}</button>
      </div>
    `;
    row.querySelector('.btn-follow-bus').addEventListener('click', () => toggleFollowBus(b.tripKey, b));
    listEl.appendChild(row);
  }
}

async function fetchLiveBusesOnly() {
  const busesPill = document.getElementById('liveBusesPill');
  if (busesPill) {
    busesPill.className = 'pill-tag cyan';
    busesPill.textContent = '⏳ Scannen...';
  }

  try {
    const CHUNK = 80;
    const batches = [];
    for (let i = 0; i < APELDOORN_TPCS.length; i += CHUNK) {
      batches.push(APELDOORN_TPCS.slice(i, i + CHUNK));
    }
    const responses = await Promise.all(
      batches.map(b => fetch(`${state.proxyUrl}/tpc/${b.join(',')}?t=${Date.now()}`, { cache: 'no-store' }))
    );
    if (responses.every(r => !r.ok)) throw new Error('OVapi fout');
    const jsons = await Promise.all(responses.map(r => (r.ok ? r.json() : {})));
    const merged = Object.assign({}, ...jsons);

    const rawTrips = new Map();
    const stationPasses = [];
    const nowMs = Date.now();

    for (const tpc of Object.keys(merged)) {
      const tpcObj = merged[tpc] || {};
      const stopInfo = tpcObj.Stop || {};
      if (stopInfo.Latitude && stopInfo.Longitude && !state.allStopCoords[tpc]) {
        state.allStopCoords[tpc] = {
          lat: stopInfo.Latitude,
          lon: stopInfo.Longitude,
          name: stopInfo.TimingPointName || APELDOORN_TPC_NAMES[tpc] || tpc
        };
      }

      const passes = tpcObj.Passes || {};
      for (const passKey of Object.keys(passes)) {
        const p = passes[passKey];
        if ((p.TransportType || 'BUS') !== 'BUS') continue;
        const status = p.TripStopStatus;
        const targetIso = p.TargetDepartureTime || p.TargetArrivalTime;
        const expectedIso = p.ExpectedDepartureTime || p.ExpectedArrivalTime || targetIso;
        const targetMs = new Date(targetIso || expectedIso).getTime() || 0;
        const sortMs = new Date(expectedIso || targetIso).getTime() || 0;
        if (!sortMs || sortMs < nowMs - 20 * 60000 || sortMs > nowMs + 45 * 60000) continue;
        if (!stopInfo.Latitude || !stopInfo.Longitude) continue;

        const line = String(p.LinePublicNumber || p.LinePlanningNumber || '?');
        const operator = p.DataOwnerCode || 'OV';
        const planKey = String(p.LinePlanningNumber || line);
        const tripKey = `${operator}_${planKey}_${p.JourneyNumber || passKey}`;
        const delaySec = targetMs ? Math.round((sortMs - targetMs) / 1000) : 0;

        const item = {
          id: passKey,
          tripKey,
          stopCode: tpc,
          lat: stopInfo.Latitude,
          lon: stopInfo.Longitude,
          line,
          destination: p.DestinationName50 || p.LineName || 'Onbekende bestemming',
          operator,
          platform: stopInfo.TimingPointName || APELDOORN_TPC_NAMES[tpc] || tpc,
          targetTime: fmtTime(targetIso),
          expectedTime: fmtTime(expectedIso),
          sortMs,
          delaySec,
          delayMin: getMinutesDiff(targetIso, expectedIso),
          cancelled: status === 'CANCEL',
          status,
          etaMin: getMinutesUntil(expectedIso || targetIso),
          tripStopStatus: status,
          journeyStopType: p.JourneyStopType || '',
          userStopOrder: Number(p.UserStopOrderNumber || 0),
          productFormula: String(p.ProductFormulaType || '')
        };

        if (status === 'DRIVING' || status === 'ARRIVED' || status === 'CANCEL' || status === 'PLANNED') {
          stationPasses.push(item);
        }

        if (status !== 'DRIVING' && status !== 'ARRIVED' && status !== 'PASSED') continue;

        if (!rawTrips.has(tripKey)) rawTrips.set(tripKey, []);
        rawTrips.get(tripKey).push(item);
      }
    }
    state.stationPasses = stationPasses;

    const tripEntries = [];
    for (const [tripKey, stops] of rawTrips.entries()) {
      stops.sort((a, b) => a.sortMs - b.sortMs);
      const liveStops = stops.filter(s => s.tripStopStatus === 'DRIVING' || s.tripStopStatus === 'ARRIVED');
      const passedStops = stops.filter(s => s.tripStopStatus === 'PASSED');
      if (liveStops.length === 0) continue;

      const currentStop = liveStops.find(s => s.sortMs >= nowMs - 2 * 60000) || liveStops[liveStops.length - 1];
      const hasRecentPass = passedStops.some(s => s.sortMs >= nowMs - 15 * 60000 && s.sortMs <= nowMs + 60000);
      const lineNum = parseInt(currentStop.line, 10);
      const isExpress = currentStop.line.length >= 3 || (!Number.isNaN(lineNum) && lineNum >= 30) || /snel|qliner|r-net|comfort|express|bravo/i.test(currentStop.productFormula || '');
      const aheadWindowMs = (isExpress ? 15 : 8) * 60000;
      const isImminent = currentStop.sortMs >= nowMs - 2 * 60000 && currentStop.sortMs <= nowMs + aheadWindowMs;
      const isMidTrip = hasRecentPass && currentStop.sortMs >= nowMs - 2 * 60000 && currentStop.sortMs <= nowMs + 20 * 60000;

      tripEntries.push({
        tripKey,
        stops,
        liveStops,
        currentStop,
        firstStop: stops[0],
        lastStop: stops[stops.length - 1],
        isDrivingNow: isImminent || isMidTrip
      });
    }

    // Detecteer lijnwissels / nummerwisselingen (bijv. 3 -> 4, 4 -> 3, of LAST -> FIRST bij eindhalte)
    const HUB_STOPS = new Set([...STATION_TPCS, '40551003', '40551004']);
    const isLinkedPair = (l1, l2) => (l1 === '3' && l2 === '4') || (l1 === '4' && l2 === '3');

    for (const entryA of tripEntries) {
      if (!entryA.isDrivingNow) continue;
      const busA = entryA.currentStop;

      // 1. Nummerwisseling binnen dezelfde rit (zelfde JourneyNumber)
      const midChange = entryA.liveStops.find(s => s.sortMs > busA.sortMs && s.line !== busA.line);
      if (midChange) {
        busA.nextLine = midChange.line;
        busA.nextTripKey = entryA.tripKey;
        busA.transitionTime = midChange.expectedTime;
        continue;
      }

      // 2. Koppelrit / overgang bij eindhalte (zoals Lijn 3 <-> Lijn 4)
      let bestNext = null;
      let bestGap = Infinity;
      for (const entryB of tripEntries) {
        if (entryA.tripKey === entryB.tripKey) continue;
        const busB = entryB.firstStop;
        if (busA.operator !== busB.operator || busA.line === busB.line) continue;

        const gapMin = (busB.sortMs - entryA.lastStop.sortMs) / 60000;
        if (gapMin < 0 || gapMin > 6) continue;

        const distM = haversineMeters(entryA.lastStop.lat, entryA.lastStop.lon, busB.lat, busB.lon);
        if (distM > 750) continue;

        const notAtHub = !HUB_STOPS.has(entryA.lastStop.stopCode);
        const isKoppel = isLinkedPair(busA.line, busB.line) && notAtHub;
        const isTerminusTurn = entryA.lastStop.journeyStopType === 'LAST' && busB.userStopOrder <= 2 && notAtHub;
        if (!isKoppel && !isTerminusTurn) continue;

        if (gapMin < bestGap) {
          bestGap = gapMin;
          bestNext = entryB;
        }
      }

      if (bestNext) {
        busA.nextLine = bestNext.firstStop.line;
        busA.nextTripKey = bestNext.tripKey;
        busA.transitionTime = bestNext.firstStop.expectedTime;
        if (bestNext.isDrivingNow && !bestNext.currentStop.prevLine) {
          bestNext.currentStop.prevLine = busA.line;
        }
      }
    }

    const tripRoutesMap = {};
    const activeBuses = [];
    for (const entry of tripEntries) {
      if (!entry.isDrivingNow) continue;
      tripRoutesMap[entry.tripKey] = entry.liveStops;
      activeBuses.push(entry.currentStop);
    }
    activeBuses.sort((a, b) => a.sortMs - b.sortMs);

    state.tripRoutes = tripRoutesMap;
    state.activeBuses = activeBuses;

    if (state.followTripKey) {
      let followedLive = state.activeBuses.find(b => b.tripKey === state.followTripKey);
      // Automatisch meeschakelen als de gevolgde bus overgaat in een ander lijnnummer (bijv. 3 -> 4)
      if (!followedLive && state.followNextTripKey) {
        const handoff = state.activeBuses.find(b => b.tripKey === state.followNextTripKey);
        if (handoff) {
          state.followTripKey = handoff.tripKey;
          followedLive = handoff;
        }
      }
      if (followedLive) {
        state.followNextTripKey = followedLive.nextTripKey || null;
        if (state.map && followedLive.lat && followedLive.lon) {
          state.map.panTo([followedLive.lat, followedLive.lon]);
        }
      }
    }

    if (busesPill) {
      busesPill.className = state.activeBuses.length > 0 ? 'pill-tag green' : 'pill-tag muted';
      busesPill.textContent = state.activeBuses.length > 0
        ? `🚌 ${state.activeBuses.length} bussen live`
        : '🌙 0 live bussen';
    }

    renderStationLive();
    if (state.gpsLinkedMode) syncGpsLinkedBus();
    renderFollowSpotlight();
    renderLineFilters();
    renderActiveBusesList();
    renderMapMarkers();
  } catch (err) {
    if (busesPill) {
      busesPill.className = 'pill-tag red';
      busesPill.textContent = '✕ OVapi fout';
    }
    renderActiveBusesList();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadVersion();
  initMap();
  fetchLiveBusesOnly();

  setInterval(() => {
    const el = document.getElementById('clockDisp');
    if (el) el.textContent = new Date().toLocaleTimeString('nl-NL');
    if (state.stationMode) {
      document.querySelectorAll('[data-countdown-ms]').forEach((cd) => {
        const ms = Number(cd.getAttribute('data-countdown-ms'));
        if (ms && cd.textContent !== 'Vervalt') {
          cd.textContent = formatExactCountdown(ms);
        }
      });
    }
  }, 1000);

  setInterval(() => {
    if (!document.hidden) fetchLiveBusesOnly();
  }, 10000);

  const btnLinkMyBus = document.getElementById('btnLinkMyBus');
  if (btnLinkMyBus) {
    btnLinkMyBus.addEventListener('click', () => {
      state.gpsLinkedMode = !state.gpsLinkedMode;
      state.gpsLinkedManual = false;
      btnLinkMyBus.classList.toggle('active', state.gpsLinkedMode);
      if (state.gpsLinkedMode) {
        startGpsWatch(true);
        syncGpsLinkedBus();
        renderFollowSpotlight();
        document.getElementById('followBusCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        if (state.followTripKey) toggleFollowBus(state.followTripKey);
        else renderFollowSpotlight();
      }
    });
  }

  const btnStationMode = document.getElementById('btnStationMode');
  const btnStationSwitch = document.getElementById('btnStationSwitch');
  const btnCloseStation = document.getElementById('btnCloseStation');
  if (btnStationMode) {
    btnStationMode.addEventListener('click', () => {
      state.stationMode = !state.stationMode;
      btnStationMode.classList.toggle('active', state.stationMode);
      if (state.stationMode) {
        state.stationTarget = 'nearest';
        startGpsWatch(true);
        fetchLiveBusesOnly();
      }
      renderStationLive();
    });
  }
  if (btnStationSwitch) {
    btnStationSwitch.addEventListener('click', () => {
      state.stationTarget = state.stationTarget === 'station' ? 'nearest' : 'station';
      renderStationLive();
    });
  }
  if (btnCloseStation) {
    btnCloseStation.addEventListener('click', () => {
      state.stationMode = false;
      if (btnStationMode) btnStationMode.classList.remove('active');
      renderStationLive();
    });
  }

  document.getElementById('btnUseGps').addEventListener('click', requestUserGps);
  document.getElementById('btnRefreshNow').addEventListener('click', fetchLiveBusesOnly);
  const btnToggleBuses = document.getElementById('btnToggleBusesPanel');
  const busesPanel = document.getElementById('busesDataPanel');
  const busesChevron = document.getElementById('busesToggleChevron');
  if (btnToggleBuses && busesPanel) {
    btnToggleBuses.addEventListener('click', () => {
      const isOpen = !busesPanel.classList.contains('collapsed');
      busesPanel.classList.toggle('collapsed', isOpen);
      btnToggleBuses.setAttribute('aria-expanded', String(!isOpen));
      if (busesChevron) busesChevron.textContent = isOpen ? '▸' : '▾';
    });
  }
  document.getElementById('btnStopFollow').addEventListener('click', () => {
    state.gpsLinkedMode = false;
    state.gpsLinkedManual = false;
    const btnLink = document.getElementById('btnLinkMyBus');
    if (btnLink) btnLink.classList.remove('active');
    if (state.followTripKey) toggleFollowBus(state.followTripKey);
  });

  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then((p) => {
      if (p.state === 'granted') requestUserGps();
    }).catch(() => {});
  }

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
