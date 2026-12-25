let allMountains = [];
let allTrailShapes = [];
let activeMountain = null;
let activeTab = 'map';
let modalFilter = 'ALL';
let leafletMap = null;

const SVG_FALLBACK = "data:image/svg+xml,%3Csvg xmlns='http://w3.org' width='600' height='300' viewBox='0 0 600 300'%3E%3Crect width='600' height='300' fill='%231e293b'/%3E%3Cpolygon points='0,300 180,95 340,300' fill='%23334155'/%3E%3Cpolygon points='210,300 410,70 600,300' fill='%23475569'/%3E%3Cpolygon points='180,95 145,135 170,128 180,142 195,125 215,135' fill='%23f8fafc'/%3E%3Cpolygon points='410,70 368,120 395,112 410,128 428,108 452,120' fill='%23f8fafc'/%3E%3C/svg%3E";

const RESORT_COORDS = {
  'Cannon Mountain': [44.1565, -71.6984],
  'Loon Mountain': [44.0369, -71.6214],
  'Bretton Woods': [44.2597, -71.4622],
  'Waterville Valley': [43.9652, -71.5278],
  'Wildcat Mountain': [44.2636, -71.2392],
  'Attitash Mountain': [44.0828, -71.2294],
  'Gunstock Mountain': [43.5419, -71.3683],
  'Mount Sunapee': [43.3314, -72.0803],
  'Cranmore Mountain': [44.0564, -71.1103],
  'Ragged Mountain': [43.4706, -71.8422],
  'Pats Peak': [43.1636, -71.7958],
  'Crotched Mountain': [42.9983, -71.8736],
  'Black Mountain': [44.1678, -71.1647],
  'King Pine': [43.8719, -71.0897],
  'Dartmouth Skiway': [43.7869, -72.1008],
  'Tenney Mountain': [43.7381, -71.7828],
  'Whaleback Mountain': [43.6014, -72.1819],
  'McIntyre Ski Area': [43.0053, -71.4403]
};

function rotateCoord([lat, lon], [cLat, cLon], rad) {
  if (!rad) return [lat, lon];
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const latScale = Math.cos((cLat * Math.PI) / 180);
  const dx = (lon - cLon) * latScale;
  const dy = lat - cLat;
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return [cLat + ry, cLon + rx / latScale];
}

// Automatically compute rotation angle (radians) from chairlift bottom->top vectors so summits sit at the TOP
function computeUphillRotationRad(rawFeatures, [cLat, cLon]) {
  const lifts = rawFeatures.filter(f => f.type === 'lift' && f.coords && f.coords.length >= 2);
  if (lifts.length === 0) return 0;

  const latScale = Math.cos((cLat * Math.PI) / 180);
  let sumDx = 0;
  let sumDy = 0;

  lifts.forEach(l => {
    const base = l.coords[0];
    const summit = l.coords[l.coords.length - 1];
    sumDx += (summit[1] - base[1]) * latScale;
    sumDy += (summit[0] - base[0]);
  });

  if (Math.hypot(sumDx, sumDy) < 0.0001) return 0;

  const currentAngle = Math.atan2(sumDy, sumDx);
  return Math.PI / 2 - currentAngle;
}

async function initApp() {
  try {
    const [mRes, tRes] = await Promise.all([
      fetch(`./mountains.json?t=${Date.now()}`),
      fetch('./trail-shapes.json').catch(() => null)
    ]);

    if (mRes && mRes.ok) {
      const data = await mRes.json();
      if (Array.isArray(data)) {
        allMountains = data;
        updateTimestamp(new Date());
      } else {
        allMountains = data.mountains || [];
        updateTimestamp(data.lastUpdated ? new Date(data.lastUpdated) : new Date());
      }
    }

    if (tRes && tRes.ok) {
      allTrailShapes = await tRes.json();
    }
  } catch (err) {
    console.error('Make sure Live Server is running:', err);
  }

  renderSummary();
  renderMountains();
}

function updateTimestamp(dateObj) {
  const formatted = dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase() +
    ' // ' + dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('lastUpdated').textContent = `SCRAPED ${formatted}`;
}

function pct(open, total) {
  return total > 0 ? Math.round((open / total) * 100) : 0;
}

function renderSummary() {
  if (!allMountains.length) return;
  const totalOpen = allMountains.reduce((sum, m) => sum + m.trailsOpen, 0);
  const totalTrails = allMountains.reduce((sum, m) => sum + m.trailsTotal, 0);
  const topSnow = [...allMountains].sort((a, b) => b.snow24h - a.snow24h)[0];
  const cheapest = [...allMountains].sort((a, b) => a.dayTicket - b.dayTicket)[0];

  document.getElementById('summaryBar').innerHTML = `
    <div class="summary-tile">
      <div class="summary-label">NH Open Terrain</div>
      <div class="summary-val">${totalOpen}/${totalTrails}</div>
      <div class="summary-sub">${pct(totalOpen, totalTrails)}% trails active</div>
    </div>
    <div class="summary-tile">
      <div class="summary-label">24h Snow Leader</div>
      <div class="summary-val">${topSnow.snow24h}"</div>
      <div class="summary-sub">${topSnow.name}</div>
    </div>
    <div class="summary-tile">
      <div class="summary-label">Lowest Window Rate</div>
      <div class="summary-val">$${cheapest.dayTicket}</div>
      <div class="summary-sub">${cheapest.name}</div>
    </div>
    <div class="summary-tile">
      <div class="summary-label">Resorts Monitored</div>
      <div class="summary-val">${allMountains.length}</div>
      <div class="summary-sub">All NH Alpine Areas</div>
    </div>
  `;
}

function renderParkDots(open, total) {
  let dots = '';
  for (let i = 0; i < total; i++) {
    dots += `<span class="park-dot ${i < open ? 'active' : ''}"></span>`;
  }
  return dots;
}

function renderMountains() {
  const search = document.getElementById('searchInput').value.toLowerCase();
  const pass = document.getElementById('passFilter').value;
  const sort = document.getElementById('sortSelect').value;

  let filtered = allMountains.filter(m => {
    const matchesText = m.name.toLowerCase().includes(search) || m.region.toLowerCase().includes(search);
    const matchesPass = pass === 'ALL' || m.pass === pass;
    return matchesText && matchesPass;
  });

  filtered.sort((a, b) => {
    if (sort === 'pct') return pct(b.trailsOpen, b.trailsTotal) - pct(a.trailsOpen, a.trailsTotal);
    if (sort === 'snow') return b.snow24h - a.snow24h;
    if (sort === 'price') return a.dayTicket - b.dayTicket;
  });

  const grid = document.getElementById('mountainGrid');
  grid.innerHTML = filtered.map(m => {
    const openPct = pct(m.trailsOpen, m.trailsTotal);
    const [easyO, easyT] = m.breakdown.easy;
    const [intO, intT] = m.breakdown.intermediate;
    const [expO, expT] = m.breakdown.expert;
    const [parkO, parkT] = m.breakdown.parks;

    return `
      <article class="card" onclick="openResortModal('${m.name.replace(/'/g, "\\'")}')">
        <div class="card-hero">
          <img 
            src="${m.image}" 
            onerror="this.onerror=null; this.src='${SVG_FALLBACK}';" 
            alt="${m.name}" 
            class="hero-img"
          />
          <div class="hero-overlay">
            <div class="hero-top">
              <span class="vert-tag">VERT ${m.vertical}</span>
              <span class="pass-tag pass-${m.pass}">${m.pass}</span>
            </div>
            <div class="hero-bottom">
              <h2>${m.name}</h2>
              <div class="hero-sub">${m.region} // ${m.conditions}</div>
            </div>
          </div>
        </div>

        <div class="card-body">
          <div class="kpi-row">
            <div class="kpi-cell">
              <div class="kpi-num">${openPct}%</div>
              <div class="kpi-label">TERRAIN</div>
              <div class="kpi-sub">${m.trailsOpen}/${m.trailsTotal} trails</div>
            </div>
            <div class="kpi-cell">
              <div class="kpi-num">${m.liftsOpen}/${m.liftsTotal}</div>
              <div class="kpi-label">LIFTS</div>
              <div class="kpi-sub">${pct(m.liftsOpen, m.liftsTotal)}% running</div>
            </div>
            <div class="kpi-cell">
              <div class="kpi-num">${m.baseDepth}"</div>
              <div class="kpi-label">BASE</div>
              <div class="kpi-sub">+${m.snow24h}" 24h</div>
            </div>
          </div>

          <div>
            <div class="section-label">TRAIL DIFFICULTY BREAKDOWN (CLICK FOR MAP)</div>

            <div class="bar-group">
              <div class="bar-header">
                <span>Easy (Green Circle)</span>
                <span>${easyO}/${easyT}</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill fill-easy" style="width: ${pct(easyO, easyT)}%"></div>
              </div>
            </div>

            <div class="bar-group">
              <div class="bar-header">
                <span>Intermediate (Blue Square)</span>
                <span>${intO}/${intT}</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill fill-inter" style="width: ${pct(intO, intT)}%"></div>
              </div>
            </div>

            <div class="bar-group">
              <div class="bar-header">
                <span>Expert (Black Diamond)</span>
                <span>${expO}/${expT}</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill fill-expert" style="width: ${pct(expO, expT)}%"></div>
              </div>
            </div>

            <div class="bar-group" style="margin-bottom: 0;">
              <div class="bar-header">
                <span>Terrain Parks</span>
                <span>${parkO}/${parkT}</span>
              </div>
              <div class="park-dots">${renderParkDots(parkO, parkT)}</div>
            </div>
          </div>

          <div class="ticket-stub">
            <div class="ticket-item">
              <span>DAY TICKET</span>
              <strong>$${m.dayTicket}</strong>
            </div>
            <div class="ticket-item">
              <span>SEASON PASS</span>
              <strong>$${m.seasonPass}</strong>
            </div>
          </div>

          <div class="deal-note">DEAL: ${m.deal}</div>
        </div>

        <div class="card-footer" onclick="event.stopPropagation()">
          <a href="${m.trailMapUrl}" target="_blank" class="btn btn-map">Trail Map</a>
          <a href="${m.websiteUrl}" target="_blank" class="btn btn-site">Resort Site</a>
        </div>
      </article>
    `;
  }).join('');
}

function computeMountainHull(points) {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => (a[1] === b[1] ? a[0] - b[0] : a[1] - b[1]));
  const cross = (o, a, b) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);

  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);

  const avgLat = hull.reduce((s, p) => s + p[0], 0) / hull.length;
  const avgLon = hull.reduce((s, p) => s + p[1], 0) / hull.length;
  return hull.map(([lat, lon]) => [
    avgLat + (lat - avgLat) * 1.14,
    avgLon + (lon - avgLon) * 1.14
  ]);
}

function normalizeTrailName(str) {
  return str
    .toLowerCase()
    .replace(/\((upper|lower|middle)\)/gi, '$1')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTrailMatch(osmName, openList) {
  if (!openList || openList.length === 0) return false;
  const normOsm = normalizeTrailName(osmName);
  if (normOsm.length < 4) return false;

  return openList.some(reportName => {
    const normRep = normalizeTrailName(reportName);
    if (normRep.length < 4) return false;
    return normOsm === normRep || normOsm.includes(normRep) || normRep.includes(normOsm);
  });
}

function getMountainRoster(mountain) {
  const center = RESORT_COORDS[mountain.name] || [44.0, -71.5];

  const rawNearby = allTrailShapes.filter(f => {
    const [lat, lon] = f.coords[0];
    return Math.abs(lat - center[0]) < 0.020 && Math.abs(lon - center[1]) < 0.028;
  });

  const uphillRad = computeUphillRotationRad(rawNearby, center);

  const nearby = rawNearby.map(f => ({
    ...f,
    coords: f.coords.map(c => rotateCoord(c, center, uphillRad))
  }));

  const openList = mountain.openTrailNames || [];
  const JUNK_WORDS = /contact us|help center|lost & found|policies|safety|privacy|careers|terms|faq|cookie|accessibility|about us|events|tickets/i;

  const liftMap = new Map();
  nearby.filter(f => f.type === 'lift' && f.name !== 'Chairlift').forEach(f => {
    const cleanName = f.name.trim();
    const key = cleanName.toLowerCase();
    const existing = liftMap.get(key);
    if (!existing || f.coords.length > existing.coords.length) {
      liftMap.set(key, {
        name: cleanName,
        type: 'Aerial Lift',
        status: 'Closed',
        coords: f.coords
      });
    }
  });

  let lifts = Array.from(liftMap.values()).sort((a, b) => b.coords.length - a.coords.length);
  if (mountain.liftsOpen > 0) {
    let opened = 0;
    for (const l of lifts) {
      if (opened >= mountain.liftsOpen) break;
      l.status = 'Open';
      opened++;
    }
  }

  const trailMap = new Map();
  nearby.filter(f => f.type === 'trail' && f.name !== 'Connector Trail').forEach(f => {
    const cleanName = f.name.trim();
    if (JUNK_WORDS.test(cleanName)) return;
    const key = cleanName.toLowerCase();
    const matched = mountain.trailsOpen > 0 && isTrailMatch(cleanName, openList);

    if (!trailMap.has(key)) {
      trailMap.set(key, {
        name: cleanName,
        difficulty: f.difficulty,
        open: matched,
        groomed: matched,
        segments: [f.coords]
      });
    } else {
      trailMap.get(key).segments.push(f.coords);
    }
  });

  if (mountain.trailsOpen > 0) {
    openList.forEach(reportName => {
      const clean = reportName.trim();
      if (!clean || JUNK_WORDS.test(clean)) return;
      const alreadyExists = Array.from(trailMap.keys()).some(k => isTrailMatch(k, [clean]));
      if (!alreadyExists) {
        trailMap.set(clean.toLowerCase(), {
          name: clean,
          difficulty: 'inter',
          open: true,
          groomed: true,
          segments: []
        });
      }
    });
  }

  let trails = Array.from(trailMap.values());

  const currentOpenCount = trails.filter(t => t.open).length;
  if (mountain.trailsOpen > 0 && currentOpenCount === 0) {
    const openLifts = lifts.filter(l => l.status === 'Open' && l.coords && l.coords.length >= 2);
    const liftCoords = openLifts.length > 0 ? openLifts[0].coords : [center, center];
    const sortedLiftPts = [...liftCoords].sort((a, b) => b[0] - a[0]);
    const liftTop = sortedLiftPts[0];
    const liftBase = sortedLiftPts[sortedLiftPts.length - 1];

    const priority = { easy: 1, inter: 2, expert: 3 };
    const candidates = trails
      .filter(t => t.segments.length > 0)
      .sort((a, b) => {
        const ptsA = a.segments.flat().sort((p1, p2) => p2[0] - p1[0]);
        const ptsB = b.segments.flat().sort((p1, p2) => p2[0] - p1[0]);
        const topA = ptsA[0], botA = ptsA[ptsA.length - 1];
        const topB = ptsB[0], botB = ptsB[ptsB.length - 1];

        const distA = Math.hypot(topA[0] - liftTop[0], topA[1] - liftTop[1]) + Math.hypot(botA[0] - liftBase[0], botA[1] - liftBase[1]);
        const distB = Math.hypot(topB[0] - liftTop[0], topB[1] - liftTop[1]) + Math.hypot(botB[0] - liftBase[0], botB[1] - liftBase[1]);

        if (Math.abs(distA - distB) > 0.004) return distA - distB;
        return (priority[a.difficulty] || 2) - (priority[b.difficulty] || 2);
      });

    for (let i = 0; i < Math.min(mountain.trailsOpen, candidates.length); i++) {
      candidates[i].open = true;
      candidates[i].groomed = true;
    }
  }

  trails.sort((a, b) => {
    if (a.open !== b.open) return a.open ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  lifts.sort((a, b) => {
    if (a.status === 'Open' && b.status !== 'Open') return -1;
    if (a.status !== 'Open' && b.status === 'Open') return 1;
    return a.name.localeCompare(b.name);
  });

  return { nearby, trails, lifts };
}

function formatTooltipHTML(name, statusText, isOpen, symbol = '', symbolColor = '') {
  const iconHTML = symbol ? `<span style="color:${symbolColor};">${symbol}</span>` : '';
  const badgeClass = isOpen ? 'tt-open' : 'tt-closed';
  return `
    <div class="tt-row">
      ${iconHTML}
      <span>${name}</span>
      <span class="tt-badge ${badgeClass}">${statusText}</span>
    </div>
  `;
}

function openResortModal(mountainName) {
  activeMountain = allMountains.find(m => m.name === mountainName);
  if (!activeMountain) return;

  activeTab = 'map';
  modalFilter = 'ALL';
  document.getElementById('modalSearch').value = '';

  document.getElementById('modalMeta').textContent = `${activeMountain.region.toUpperCase()} // ${activeMountain.pass} PASS`;
  document.getElementById('modalTitle').textContent = activeMountain.name;
  document.getElementById('modalTrailCount').textContent = `${activeMountain.trailsOpen}/${activeMountain.trailsTotal}`;
  document.getElementById('modalLiftCount').textContent = `${activeMountain.liftsOpen}/${activeMountain.liftsTotal}`;
  document.getElementById('modalMapLink').href = activeMountain.trailMapUrl;
  document.getElementById('modalSiteLink').href = activeMountain.websiteUrl;

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === 'map');
  });
  document.querySelectorAll('.pill-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === 'ALL');
  });
  document.getElementById('modalFilterBar').classList.add('hidden');

  document.getElementById('resortModal').classList.remove('hidden');
  renderModalContent();
}

function closeResortModal() {
  document.getElementById('resortModal').classList.add('hidden');
  if (leafletMap) {
    leafletMap.remove();
    leafletMap = null;
  }
}

function renderTerrainMap(mountain) {
  const body = document.getElementById('modalBody');
  body.style.padding = '0';
  body.innerHTML = `
    <div class="map-wrapper">
      <div id="resortLeafletMap"></div>
      <div class="map-legend">
        <div class="legend-item"><span class="swatch sw-easy"></span> OPEN EASY</div>
        <div class="legend-item"><span class="swatch sw-inter"></span> OPEN INTERMEDIATE</div>
        <div class="legend-item"><span class="swatch sw-expert"></span> OPEN EXPERT</div>
        <div class="legend-item"><span class="swatch sw-lift"></span> CHAIRLIFT</div>
        <div class="legend-item"><span class="swatch sw-closed"></span> CLOSED TERRAIN</div>
      </div>
    </div>
  `;

  const center = RESORT_COORDS[mountain.name] || [44.0, -71.5];
  if (leafletMap) {
    leafletMap.remove();
    leafletMap = null;
  }

  leafletMap = L.map('resortLeafletMap', {
    zoomControl: true,
    scrollWheelZoom: true,
    doubleClickZoom: true,
    touchZoom: true,
    dragging: true,
    attributionControl: false
  }).setView(center, 14);

  const { nearby, trails, lifts } = getMountainRoster(mountain);
  const allPoints = [];
  nearby.forEach(f => f.coords.forEach(c => allPoints.push(c)));

  if (allPoints.length >= 3) {
    const hullCoords = computeMountainHull(allPoints);
    L.polygon(hullCoords, {
      color: '#525d6b',
      weight: 2,
      dashArray: '8, 5',
      fillColor: '#dcd6c8',
      fillOpacity: 0.45
    }).addTo(leafletMap);
  }

  const openEndpoints = [];
  nearby.forEach(f => {
    if (f.type !== 'trail' || f.name === 'Connector Trail') return;
    const rt = trails.find(t => t.name.toLowerCase() === f.name.trim().toLowerCase());
    if (mountain.trailsOpen > 0 && rt && rt.open) {
      openEndpoints.push(f.coords[0], f.coords[f.coords.length - 1]);
    }
  });

  const symbols = { easy: '●', inter: '■', expert: '◆' };
  const colors = { easy: '#16a34a', inter: '#0284c7', expert: '#14191f' };

  nearby.forEach(feature => {
    if (feature.type === 'lift') {
      const matchedLift = lifts.find(l => l.name.toLowerCase() === feature.name.trim().toLowerCase());
      const liftStatus = matchedLift ? matchedLift.status : 'Closed';
      const isRunning = liftStatus === 'Open';

      L.polyline(feature.coords, {
        color: isRunning ? '#d94e1f' : '#94a3b8',
        weight: isRunning ? 3.5 : 2.5,
        dashArray: '6, 4',
        opacity: isRunning ? 0.95 : 0.65
      })
        .bindTooltip(formatTooltipHTML(feature.name, liftStatus, isRunning, '▲', '#d94e1f'), {
          className: 'alpine-tooltip',
          sticky: true
        })
        .addTo(leafletMap);
      return;
    }

    const rosterTrail = trails.find(t => t.name.toLowerCase() === feature.name.trim().toLowerCase());
    const bridgesOpenRun = feature.name === 'Connector Trail' && openEndpoints.some(pt =>
      Math.hypot(pt[0] - feature.coords[0][0], pt[1] - feature.coords[0][1]) < 0.0004 ||
      Math.hypot(pt[0] - feature.coords[feature.coords.length - 1][0], pt[1] - feature.coords[feature.coords.length - 1][1]) < 0.0004
    );
    const isOpen = mountain.trailsOpen === 0 ? false : ((rosterTrail && rosterTrail.open) || bridgesOpenRun);
    const diff = rosterTrail ? rosterTrail.difficulty : feature.difficulty;
    const lineColor = colors[diff] || '#0284c7';
    const sym = symbols[diff] || '●';

    if (isOpen) {
      L.polyline(feature.coords, {
        color: lineColor,
        weight: 10,
        opacity: 0.22,
        lineCap: 'round'
      }).addTo(leafletMap);

      L.polyline(feature.coords, {
        color: lineColor,
        weight: 4.5,
        opacity: 1,
        lineCap: 'round'
      })
        .bindTooltip(formatTooltipHTML(feature.name, 'Open', true, sym, lineColor), {
          className: 'alpine-tooltip',
          sticky: true
        })
        .addTo(leafletMap);
    } else {
      L.polyline(feature.coords, {
        color: '#64748b',
        weight: 2.5,
        dashArray: '5, 5',
        opacity: 0.75
      })
        .bindTooltip(formatTooltipHTML(feature.name, 'Closed', false, sym, '#64748b'), {
          className: 'alpine-tooltip',
          sticky: true
        })
        .addTo(leafletMap);
    }
  });

  if (allPoints.length > 0) {
    const bounds = L.latLngBounds(allPoints).pad(0.12);
    leafletMap.fitBounds(bounds, { maxZoom: 16 });

    const minZoomLevel = Math.max(10, Math.floor(leafletMap.getZoom()) - 1);
    leafletMap.setMinZoom(minZoomLevel);
    leafletMap.setMaxZoom(18);
  }
}

function renderModalContent() {
  const body = document.getElementById('modalBody');
  if (!activeMountain) return;

  if (activeTab === 'map') {
    renderTerrainMap(activeMountain);
    return;
  }

  body.style.padding = '1.25rem 1.5rem';
  const { trails, lifts } = getMountainRoster(activeMountain);

  if (activeTab === 'trails') {
    const query = document.getElementById('modalSearch').value.toLowerCase();
    const filtered = trails.filter(t => {
      if (!t.name.toLowerCase().includes(query)) return false;
      if (modalFilter === 'OPEN') return t.open;
      if (modalFilter === 'GROOMED') return t.groomed;
      if (modalFilter === 'easy' || modalFilter === 'inter' || modalFilter === 'expert') {
        return t.difficulty === modalFilter;
      }
      return true;
    });

    const symbols = { easy: '●', inter: '■', expert: '◆' };
    body.innerHTML = filtered.length ? filtered.map(t => `
      <div class="status-row">
        <div class="item-left">
          <span class="diff-icon diff-${t.difficulty}">${symbols[t.difficulty] || '●'}</span>
          <span>${t.name}</span>
        </div>
        <div class="item-badges">
          ${t.groomed ? '<span class="pill-groomed">GROOMED</span>' : ''}
          <span class="pill-status ${t.open ? 'st-open' : 'st-closed'}">${t.open ? 'Open' : 'Closed'}</span>
        </div>
      </div>
    `).join('') : '<p style="color: var(--muted);">No trails match that filter.</p>';
  } else {
    body.innerHTML = lifts.length ? lifts.map(l => {
      const cls = l.status === 'Open' ? 'st-open' : (l.status === 'Hold' ? 'st-hold' : 'st-closed');
      return `
        <div class="status-row">
          <div class="item-left">
            <span>${l.name}</span>
            <span style="color: var(--muted); font-size: 0.78rem; font-weight: 400;">(${l.type})</span>
          </div>
          <span class="pill-status ${cls}">${l.status}</span>
        </div>
      `;
    }).join('') : `<p style="color: var(--muted);">No lift data available for ${activeMountain.name}.</p>`;
  }
}

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
    document.getElementById('modalFilterBar').classList.toggle('hidden', activeTab !== 'trails');
    renderModalContent();
  });
});

document.querySelectorAll('.pill-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    modalFilter = btn.dataset.filter;
    document.querySelectorAll('.pill-btn').forEach(b => b.classList.toggle('active', b === btn));
    renderModalContent();
  });
});

document.getElementById('modalSearch').addEventListener('input', renderModalContent);
document.getElementById('closeModal').addEventListener('click', closeResortModal);
document.getElementById('resortModal').addEventListener('click', (e) => {
  if (e.target.id === 'resortModal') closeResortModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeResortModal();
});

document.getElementById('searchInput').addEventListener('input', renderMountains);
document.getElementById('passFilter').addEventListener('change', renderMountains);
document.getElementById('sortSelect').addEventListener('change', renderMountains);

initApp();

function drawTopoBackground() {
  const canvas = document.getElementById('topoCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width = window.innerWidth;
  const h = canvas.height = window.innerHeight;

  ctx.clearRect(0, 0, w, h);

  const peaks = [
    { x: w * 0.14, y: h * 0.22, rx: 220, ry: 135, angle: -0.35, rings: 11 },
    { x: w * 0.84, y: h * 0.16, rx: 190, ry: 115, angle: 0.25, rings: 9 },
    { x: w * 0.48, y: h * 0.54, rx: 270, ry: 150, angle: -0.15, rings: 12 },
    { x: w * 0.16, y: h * 0.85, rx: 210, ry: 120, angle: 0.3, rings: 9 },
    { x: w * 0.86, y: h * 0.82, rx: 240, ry: 145, angle: -0.28, rings: 10 }
  ];

  peaks.forEach(p => {
    for (let r = 1; r <= p.rings; r++) {
      const scale = r / p.rings;
      ctx.beginPath();
      for (let a = 0; a <= Math.PI * 2 + 0.1; a += 0.08) {
        const wobble = 1 + 0.14 * Math.sin(a * 3 + r * 0.4) + 0.08 * Math.cos(a * 2 - p.angle);
        const lx = Math.cos(a) * p.rx * scale * wobble;
        const ly = Math.sin(a) * p.ry * scale * wobble;
        const rx = lx * Math.cos(p.angle) - ly * Math.sin(p.angle) + p.x;
        const ry = lx * Math.sin(p.angle) + ly * Math.cos(p.angle) + p.y;
        if (a === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.closePath();
      ctx.strokeStyle = r % 4 === 0 ? 'rgba(120, 113, 102, 0.32)' : 'rgba(135, 128, 117, 0.18)';
      ctx.lineWidth = r % 4 === 0 ? 1.25 : 0.85;
      ctx.stroke();
    }
  });
}

window.addEventListener('resize', drawTopoBackground);
drawTopoBackground();
