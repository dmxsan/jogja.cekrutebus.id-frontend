import 'ol/ol.css';
import './src/stylesheets/style.css';

import Map from 'ol/Map.js';
import View from 'ol/View.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import GeoJSON from 'ol/format/GeoJSON.js';
import OSM from 'ol/source/OSM.js';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style.js';
import { defaults as defaultControls } from 'ol/control.js';
import { fromLonLat, toLonLat } from 'ol/proj.js';

const THEME_STORAGE_KEY = 'dmxsan-theme';
const DEFAULT_CENTER_LONLAT = [110.367088, -7.782928];
const DEFAULT_ZOOM = 12.6;
const STOP_CORRIDOR_RADIUS_M = 110;

const CORRIDOR_COLORS = {
  'Trans Jogja 1B': '#e05b66',
  'Trans Jogja 2B': '#3b9bd9',
  'Trans Jogja 3A': '#e36b00',
  'Trans Jogja 3B': '#f59e0b',
  'Trans Jogja 4A': '#4f9406',
  'Trans Jogja 4B': '#84cc16',
  'Trans Jogja 5A': '#65a30d',
  'Trans Jogja 5B': '#9333ea',
  'Trans Jogja 6A': '#6b4226',
  'Trans Jogja 6B': '#8b7355',
  'Trans Jogja 7': '#b91c1c',
  'Trans Jogja 8': '#005ea5',
  'Trans Jogja 9': '#0d9488',
  'Trans Jogja 10': '#d97706',
  'Trans Jogja 11': '#9ea814',
  'Trans Jogja 13': '#b48a1e',
  'Trans Jogja 14': '#3f6212',
  'Trans Jogja 15': '#991b1b',
  'Teman Bus K1J': '#dc2626',
  'Teman Bus K2J': '#0284c7',
  'Teman Bus K3J': '#92400e',
};

const TIPOLOGI_META = {
  'Tipologi 1': { color: '#ff1500', label: 'Permanent large shelter' },
  'Tipologi 2': { color: '#ffa500', label: 'Non-permanent shelter' },
  'Tipologi 3': { color: '#eab308', label: 'Canopied TPB' },
  'Tipologi 4': { color: '#16a34a', label: 'Portable TPB' },
  'Tipologi 5': { color: '#2563eb', label: 'Unmarked stop' },
};

function initThemeControls() {
  const readCookieTheme = () => {
    try {
      const m = document.cookie.match(/(?:^|;\s*)dmxsan-theme=(dark|light)(?:;|$)/);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  };

  const applyTheme = (theme, persist) => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0F1411' : '#F5F6F2');
    }
    const isDark = theme === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      const lightLabel = btn.dataset.lightLabel || 'Light EO';
      const darkLabel = btn.dataset.darkLabel || 'Dark Forest';
      btn.setAttribute('aria-pressed', String(isDark));
      btn.setAttribute('title', `Switch palette to ${isDark ? lightLabel : darkLabel}`);
    });
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
        const host = window.location.hostname;
        if (host === 'dmxsan.dev' || host.endsWith('.dmxsan.dev')) {
          document.cookie = `${THEME_STORAGE_KEY}=${theme}; Domain=.dmxsan.dev; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
        }
      } catch {}
    }
  };

  const saved = readCookieTheme() || (() => {
    try {
      const s = localStorage.getItem(THEME_STORAGE_KEY);
      return s === 'dark' || s === 'light' ? s : null;
    } catch {
      return null;
    }
  })();

  const system = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(saved || system, false);

  document.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-theme-toggle]') : null;
    if (!btn) return;
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
  });
}

function getOperatorGroup(routeName) {
  return String(routeName || '').startsWith('Teman Bus') ? 'Teman Bus' : 'Trans Jogja';
}

function corridorColor(name) {
  return CORRIDOR_COLORS[name] || '#535B5E';
}

function pointToFeatureDistanceMeters(coord3857, feature) {
  const geom = feature.getGeometry();
  if (!geom) return Infinity;
  const closest = geom.getClosestPoint(coord3857);
  const dx = coord3857[0] - closest[0];
  const dy = coord3857[1] - closest[1];
  return Math.hypot(dx, dy);
}

window.addEventListener('DOMContentLoaded', () => {
  initThemeControls();

  const layerMetaEl = document.getElementById('layer-meta');
  const operatorButtons = [...document.querySelectorAll('[data-operator]')];
  const corridorSelect = document.getElementById('corridor-select');
  const resetViewBtn = document.getElementById('reset-view-btn');
  const searchInput = document.getElementById('transit-search');
  const searchList = document.getElementById('transit-results');
  const clearSelBtn = document.getElementById('clear-selection-btn');
  const mapZoomHint = document.getElementById('map-zoom-hint');
  const mapHoverTag = document.getElementById('map-hover-tag');
  const mapStatus = document.getElementById('map-status');
  const typologyButtons = [...document.querySelectorAll('[data-typology]')];

  const inspTitle = document.getElementById('insp-title');
  const inspSub = document.getElementById('insp-sub');
  const inspCode = document.getElementById('insp-code');
  const inspMeta = document.getElementById('insp-meta');
  const inspFacilities = document.getElementById('insp-facilities');
  const inspCorridors = document.getElementById('insp-corridors');
  const inspActions = document.getElementById('insp-actions');
  const inspPhotoWrap = document.getElementById('insp-photo-wrap');

  const state = {
    operatorFilter: 'all',
    corridorFilter: '',
    typologyFilter: 'all',
    selectedType: null, // 'stop' | 'corridor' | null
    selectedFeature: null,
    selectedCorridorName: null,
    routesLoaded: false,
    stopsLoaded: false,
    corridorFeatures: [],
    stopFeatures: [],
    searchMatches: [],
    searchIndex: -1,
  };

  const routeStyleCache = new Map();
  const stopStyleCache = new Map();

  function getRouteStyle(color, width, zIndex) {
    const key = `${color}|${width}|${zIndex}`;
    let cached = routeStyleCache.get(key);
    if (!cached) {
      cached = new Style({
        stroke: new Stroke({ color, width, lineCap: 'round', lineJoin: 'round' }),
        zIndex,
      });
      routeStyleCache.set(key, cached);
    }
    return cached;
  }

  function getStopStyle(color, radius, labelText, isSelected, isDimmed) {
    const strokeColor = isSelected ? '#9E3B4B' : '#ffffff';
    const strokeWidth = isSelected ? 2.5 : 1.5;
    const key = `${color}|${radius}|${labelText}|${strokeColor}|${isDimmed ? 1 : 0}`;
    let cached = stopStyleCache.get(key);
    if (!cached) {
      cached = new Style({
        image: new CircleStyle({
          radius,
          fill: new Fill({ color: isDimmed ? 'rgba(130, 138, 134, 0.35)' : color }),
          stroke: new Stroke({ color: isDimmed ? 'rgba(255,255,255,0.45)' : strokeColor, width: strokeWidth }),
        }),
        text: labelText
          ? new Text({
              text: labelText,
              font: '600 10.5px "Inter Variable", Inter, sans-serif',
              offsetY: -12,
              fill: new Fill({ color: '#14181A' }),
              stroke: new Stroke({ color: '#F5F6F2', width: 3 }),
            })
          : undefined,
        zIndex: isSelected ? 30 : 12,
      });
      stopStyleCache.set(key, cached);
    }
    return cached;
  }

  const basemapLayer = new TileLayer({
    className: 'ol-basemap-layer',
    source: new OSM(),
  });

  const routesSource = new VectorSource({
    url: './data/rute_all.geojson',
    format: new GeoJSON(),
  });

  const stopsSource = new VectorSource({
    url: './data/halte_web_gis.geojson',
    format: new GeoJSON(),
  });

  const routesLayer = new VectorLayer({
    source: routesSource,
    style: (feature) => {
      const name = feature.get('name');
      const op = getOperatorGroup(name);
      if (state.operatorFilter !== 'all' && op !== state.operatorFilter) {
        return null;
      }
      const activeCorridor = state.corridorFilter || state.selectedCorridorName;
      if (activeCorridor && name !== activeCorridor) {
        return getRouteStyle('rgba(110, 120, 115, 0.22)', 2, 1);
      }
      const isFocused = activeCorridor && name === activeCorridor;
      return getRouteStyle(corridorColor(name), isFocused ? 5.5 : 3.2, isFocused ? 10 : 4);
    },
  });

  const stopsLayer = new VectorLayer({
    source: stopsSource,
    style: (feature, resolution) => {
      const tipologi = feature.get('tipologi');
      if (state.typologyFilter !== 'all' && tipologi !== state.typologyFilter) {
        return null;
      }
      const isSelected = state.selectedType === 'stop' && state.selectedFeature === feature;
      const activeCorridor = state.corridorFilter || state.selectedCorridorName;
      let isOnActiveCorridor = true;
      if (activeCorridor) {
        const corridorFeat = state.corridorFeatures.find((f) => f.get('name') === activeCorridor);
        if (corridorFeat) {
          isOnActiveCorridor =
            pointToFeatureDistanceMeters(feature.getGeometry().getCoordinates(), corridorFeat) <= STOP_CORRIDOR_RADIUS_M;
        }
      }
      const zoom = map.getView().getZoomForResolution(resolution) ?? DEFAULT_ZOOM;
      const showLabel = (zoom >= 15 && isOnActiveCorridor) || isSelected;
      const baseColor = (TIPOLOGI_META[tipologi] && TIPOLOGI_META[tipologi].color) || '#535B5E';
      const radius = isSelected ? 7.5 : zoom >= 14.5 ? 5.5 : 4;
      return getStopStyle(
        baseColor,
        radius,
        showLabel ? String(feature.get('nama') || '') : '',
        isSelected,
        Boolean(activeCorridor && !isOnActiveCorridor && !isSelected),
      );
    },
  });

  const map = new Map({
    target: 'map-canvas',
    layers: [basemapLayer, routesLayer, stopsLayer],
    controls: defaultControls({ zoom: true, rotate: false, attribution: true }),
    view: new View({
      center: fromLonLat(DEFAULT_CENTER_LONLAT),
      zoom: DEFAULT_ZOOM,
      minZoom: 10.5,
      maxZoom: 19,
    }),
  });

  function updateZoomHint() {
    const zoom = map.getView().getZoom() ?? DEFAULT_ZOOM;
    mapZoomHint.hidden = zoom >= 13;
  }

  function updateMetaHeader() {
    const visibleRoutes = state.corridorFeatures.filter(
      (f) => state.operatorFilter === 'all' || getOperatorGroup(f.get('name')) === state.operatorFilter,
    ).length;
    const visibleStops = state.stopFeatures.filter(
      (f) => state.typologyFilter === 'all' || f.get('tipologi') === state.typologyFilter,
    ).length;
    const parts = [];
    if (state.corridorFilter) {
      parts.push(state.corridorFilter);
    } else {
      parts.push(`${visibleRoutes} corridor${visibleRoutes === 1 ? '' : 's'}`);
    }
    parts.push(`${visibleStops} stop${visibleStops === 1 ? '' : 's'}`);
    parts.push('2023 survey');
    layerMetaEl.textContent = parts.join(' · ');
  }

  function syncClearButton() {
    const hasFilterOrSel =
      Boolean(state.selectedType) ||
      Boolean(state.corridorFilter) ||
      state.typologyFilter !== 'all' ||
      state.operatorFilter !== 'all';
    clearSelBtn.hidden = !hasFilterOrSel;
  }

  function populateCorridorSelect() {
    const current = corridorSelect.value;
    corridorSelect.replaceChildren();
    const filtered = state.corridorFeatures
      .filter((f) => state.operatorFilter === 'all' || getOperatorGroup(f.get('name')) === state.operatorFilter)
      .sort((a, b) => String(a.get('name')).localeCompare(String(b.get('name')), undefined, { numeric: true }));

    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = `All ${filtered.length} corridors`;
    corridorSelect.appendChild(allOpt);

    filtered.forEach((f) => {
      const name = String(f.get('name') || '');
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      corridorSelect.appendChild(opt);
    });

    if ([...corridorSelect.options].some((o) => o.value === current)) {
      corridorSelect.value = current;
    } else {
      corridorSelect.value = '';
      state.corridorFilter = '';
    }
  }

  function clearInspectorDetails() {
    inspMeta.replaceChildren();
    inspFacilities.replaceChildren();
    inspFacilities.hidden = true;
    inspCorridors.replaceChildren();
    inspCorridors.hidden = true;
    inspActions.replaceChildren();
    inspPhotoWrap.replaceChildren();
    inspPhotoWrap.hidden = true;
  }

  function renderDefaultInspector() {
    clearInspectorDetails();
    inspTitle.replaceChildren('Select a stop or corridor');
    inspSub.textContent = 'Trans Jogja & Teman Bus · Greater Yogyakarta';
    inspCode.textContent = 'EPSG:4326';
    const hint = document.createElement('span');
    hint.textContent =
      'Click any stop or corridor on the map, filter by corridor above, or search a stop name.';
    inspMeta.appendChild(hint);
  }

  function addMetaItem(label, value) {
    const span = document.createElement('span');
    span.textContent = `${label}: `;
    const strong = document.createElement('strong');
    strong.textContent = value;
    span.appendChild(strong);
    inspMeta.appendChild(span);
  }

  function addFacilityPill(label, rawVal) {
    const isYes = String(rawVal || '').toLowerCase() === 'ya';
    const pill = document.createElement('span');
    pill.className = isYes ? 'fac-pill is-yes' : 'fac-pill';
    pill.textContent = `${label}: ${isYes ? 'Yes' : 'No'}`;
    inspFacilities.appendChild(pill);
  }

  function makeCorridorPill(name, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'corridor-pill';
    const sw = document.createElement('span');
    sw.className = 'leg-sw';
    sw.style.background = corridorColor(name);
    btn.appendChild(sw);
    btn.appendChild(document.createTextNode(name));
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderStopInspector(feature) {
    clearInspectorDetails();
    const props = feature.getProperties();
    const nama = String(props.nama || 'Bus Stop');
    const tipologi = String(props.tipologi || 'Unknown');
    const tipMeta = TIPOLOGI_META[tipologi] || { color: '#535B5E', label: 'Bus stop' };
    const coord = feature.getGeometry().getCoordinates();
    const [lon, lat] = toLonLat(coord);

    inspTitle.replaceChildren();
    const sw = document.createElement('span');
    sw.className = 'inspector-swatch';
    sw.style.background = tipMeta.color;
    inspTitle.appendChild(sw);
    inspTitle.appendChild(document.createTextNode(nama));

    inspSub.textContent = `${tipologi} · ${tipMeta.label}`;
    inspCode.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

    addMetaItem('Stop ID', String(props.id ?? '-'));
    addMetaItem('Coordinates', `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`);

    inspFacilities.hidden = false;
    addFacilityPill('Ramp', props.rampa);
    addFacilityPill('Canopy', props.kanopi);
    addFacilityPill('Attendant', props.petugas);
    addFacilityPill('Parking', props.parkir);

    const nearby = state.corridorFeatures
      .filter((rf) => pointToFeatureDistanceMeters(coord, rf) <= STOP_CORRIDOR_RADIUS_M)
      .map((rf) => String(rf.get('name')))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (nearby.length > 0) {
      inspCorridors.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'map-search-meta';
      lbl.style.alignSelf = 'center';
      lbl.textContent = 'Nearby corridors:';
      inspCorridors.appendChild(lbl);
      nearby.forEach((cName) => {
        inspCorridors.appendChild(
          makeCorridorPill(cName, () => {
            const rf = state.corridorFeatures.find((f) => f.get('name') === cName);
            if (rf) selectCorridor(rf, true);
          }),
        );
      });
    }

    const photos = props.photos;
    if (Array.isArray(photos) && photos.length > 0 && photos[0] && photos[0].file) {
      const p = photos[0];
      const card = document.createElement('a');
      card.className = 'inspector-photo-card';
      card.href = p.file;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';

      const img = document.createElement('img');
      img.src = p.file;
      img.alt = p.dir || nama;
      img.loading = 'lazy';
      card.appendChild(img);

      const cap = document.createElement('span');
      cap.className = 'inspector-photo-caption';
      cap.textContent = 'Field photo (open full size ↗)';
      card.appendChild(cap);

      inspPhotoWrap.appendChild(card);
      inspPhotoWrap.hidden = false;
    }

    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'btn-primary';
    zoomBtn.textContent = 'Zoom to stop';
    zoomBtn.addEventListener('click', () => {
      map.getView().animate({ center: coord, zoom: Math.max(map.getView().getZoom() || 15, 16.5), duration: 300 });
    });
    inspActions.appendChild(zoomBtn);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-secondary';
    copyBtn.textContent = 'Copy coordinates';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lon.toFixed(6)}`);
        copyBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy coordinates';
        }, 1500);
      } catch {}
    });
    inspActions.appendChild(copyBtn);
  }

  function renderCorridorInspector(feature) {
    clearInspectorDetails();
    const name = String(feature.get('name') || 'Corridor');
    const operator = String(feature.get('operator') || getOperatorGroup(name));
    const osmid = feature.get('osmid');

    inspTitle.replaceChildren();
    const sw = document.createElement('span');
    sw.className = 'inspector-swatch';
    sw.style.background = corridorColor(name);
    inspTitle.appendChild(sw);
    inspTitle.appendChild(document.createTextNode(name));

    inspSub.textContent = operator;
    inspCode.textContent = osmid ? `OSM #${osmid}` : 'Route';

    const stopsAlong = state.stopFeatures
      .filter((sf) => pointToFeatureDistanceMeters(sf.getGeometry().getCoordinates(), feature) <= STOP_CORRIDOR_RADIUS_M)
      .sort((a, b) => String(a.get('nama')).localeCompare(String(b.get('nama'))));

    addMetaItem('Corridor', name);
    addMetaItem('Stops within 110 m', String(stopsAlong.length));

    if (stopsAlong.length > 0) {
      inspCorridors.hidden = false;
      stopsAlong.slice(0, 14).forEach((sf) => {
        const stopName = String(sf.get('nama') || 'Stop');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'corridor-pill';
        btn.textContent = stopName;
        btn.addEventListener('click', () => selectStop(sf, true));
        inspCorridors.appendChild(btn);
      });
      if (stopsAlong.length > 14) {
        const more = document.createElement('span');
        more.className = 'map-search-meta';
        more.style.alignSelf = 'center';
        more.textContent = `+${stopsAlong.length - 14} more on map`;
        inspCorridors.appendChild(more);
      }
    }

    const fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.className = 'btn-primary';
    fitBtn.textContent = 'Fit corridor to view';
    fitBtn.addEventListener('click', () => {
      map.getView().fit(feature.getGeometry().getExtent(), { padding: [36, 36, 36, 36], duration: 350, maxZoom: 15 });
    });
    inspActions.appendChild(fitBtn);
  }

  function selectStop(feature, zoomTo) {
    state.selectedType = 'stop';
    state.selectedFeature = feature;
    state.selectedCorridorName = null;
    renderStopInspector(feature);
    if (zoomTo) {
      const coord = feature.getGeometry().getCoordinates();
      map.getView().animate({ center: coord, zoom: Math.max(map.getView().getZoom() || 14, 16), duration: 320 });
    }
    routesLayer.changed();
    stopsLayer.changed();
    syncClearButton();
  }

  function selectCorridor(feature, fitView) {
    const name = String(feature.get('name') || '');
    state.selectedType = 'corridor';
    state.selectedFeature = feature;
    state.selectedCorridorName = name;
    if ([...corridorSelect.options].some((o) => o.value === name)) {
      corridorSelect.value = name;
      state.corridorFilter = name;
    }
    renderCorridorInspector(feature);
    if (fitView) {
      map.getView().fit(feature.getGeometry().getExtent(), { padding: [36, 36, 36, 36], duration: 350, maxZoom: 15 });
    }
    updateMetaHeader();
    routesLayer.changed();
    stopsLayer.changed();
    syncClearButton();
  }

  function resetAll() {
    state.operatorFilter = 'all';
    state.corridorFilter = '';
    state.typologyFilter = 'all';
    state.selectedType = null;
    state.selectedFeature = null;
    state.selectedCorridorName = null;

    operatorButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.operator === 'all')));
    typologyButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.typology === 'all')));
    populateCorridorSelect();
    corridorSelect.value = '';
    searchInput.value = '';
    searchList.hidden = true;

    renderDefaultInspector();
    updateMetaHeader();
    routesLayer.changed();
    stopsLayer.changed();
    syncClearButton();
    map.getView().animate({ center: fromLonLat(DEFAULT_CENTER_LONLAT), zoom: DEFAULT_ZOOM, duration: 320 });
  }

  function maybeReady() {
    if (state.routesLoaded && state.stopsLoaded) {
      mapStatus.hidden = true;
      populateCorridorSelect();
      updateMetaHeader();
      updateZoomHint();
    }
  }

  routesSource.once('featuresloadend', () => {
    state.corridorFeatures = routesSource.getFeatures();
    state.routesLoaded = true;
    maybeReady();
  });

  stopsSource.once('featuresloadend', () => {
    state.stopFeatures = stopsSource.getFeatures();
    state.stopsLoaded = true;
    maybeReady();
  });

  routesSource.once('featuresloaderror', () => {
    mapStatus.textContent = 'Failed to load route GeoJSON.';
  });

  stopsSource.once('featuresloaderror', () => {
    mapStatus.textContent = 'Failed to load stop GeoJSON.';
  });

  map.on('moveend', updateZoomHint);

  map.on('pointermove', (evt) => {
    if (evt.dragging) return;
    const stopFeat = map.forEachFeatureAtPixel(evt.pixel, (f) => f, {
      layerFilter: (l) => l === stopsLayer,
      hitTolerance: 6,
    });
    if (stopFeat) {
      map.getTargetElement().style.cursor = 'pointer';
      mapHoverTag.textContent = `${stopFeat.get('nama')} (${stopFeat.get('tipologi')})`;
      mapHoverTag.hidden = false;
      return;
    }
    const routeFeat = map.forEachFeatureAtPixel(evt.pixel, (f) => f, {
      layerFilter: (l) => l === routesLayer,
      hitTolerance: 5,
    });
    if (routeFeat) {
      map.getTargetElement().style.cursor = 'pointer';
      mapHoverTag.textContent = String(routeFeat.get('name') || '');
      mapHoverTag.hidden = false;
      return;
    }
    map.getTargetElement().style.cursor = '';
    mapHoverTag.hidden = true;
  });

  map.on('singleclick', (evt) => {
    const stopFeat = map.forEachFeatureAtPixel(evt.pixel, (f) => f, {
      layerFilter: (l) => l === stopsLayer,
      hitTolerance: 8,
    });
    if (stopFeat) {
      selectStop(stopFeat, false);
      return;
    }
    const routeFeat = map.forEachFeatureAtPixel(evt.pixel, (f) => f, {
      layerFilter: (l) => l === routesLayer,
      hitTolerance: 6,
    });
    if (routeFeat) {
      selectCorridor(routeFeat, false);
      return;
    }
    if (state.selectedType) {
      state.selectedType = null;
      state.selectedFeature = null;
      state.selectedCorridorName = state.corridorFilter || null;
      renderDefaultInspector();
      routesLayer.changed();
      stopsLayer.changed();
      syncClearButton();
    }
  });

  operatorButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.operatorFilter = btn.dataset.operator || 'all';
      operatorButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      state.selectedType = null;
      state.selectedFeature = null;
      state.selectedCorridorName = null;
      populateCorridorSelect();
      renderDefaultInspector();
      updateMetaHeader();
      routesLayer.changed();
      stopsLayer.changed();
      syncClearButton();
    });
  });

  corridorSelect.addEventListener('change', () => {
    const val = corridorSelect.value;
    state.corridorFilter = val;
    if (!val) {
      state.selectedType = null;
      state.selectedFeature = null;
      state.selectedCorridorName = null;
      renderDefaultInspector();
      updateMetaHeader();
      routesLayer.changed();
      stopsLayer.changed();
      syncClearButton();
      return;
    }
    const feat = state.corridorFeatures.find((f) => f.get('name') === val);
    if (feat) {
      selectCorridor(feat, true);
    }
  });

  typologyButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.typologyFilter = btn.dataset.typology || 'all';
      typologyButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      updateMetaHeader();
      stopsLayer.changed();
      syncClearButton();
    });
  });

  resetViewBtn.addEventListener('click', resetAll);
  clearSelBtn.addEventListener('click', resetAll);

  function renderSearchResults(query) {
    const q = query.trim().toLowerCase();
    searchList.replaceChildren();
    state.searchMatches = [];
    state.searchIndex = -1;

    if (!q) {
      searchList.hidden = true;
      return;
    }

    const routeHits = state.corridorFeatures
      .filter((f) => String(f.get('name') || '').toLowerCase().includes(q))
      .slice(0, 5)
      .map((f) => ({ kind: 'corridor', label: String(f.get('name')), meta: String(f.get('operator') || 'Corridor'), feature: f }));

    const stopHits = state.stopFeatures
      .filter((f) => String(f.get('nama') || '').toLowerCase().includes(q))
      .slice(0, 12)
      .map((f) => ({ kind: 'stop', label: String(f.get('nama')), meta: String(f.get('tipologi') || 'Stop'), feature: f }));

    const hits = [...routeHits, ...stopHits].slice(0, 12);
    state.searchMatches = hits;

    if (hits.length === 0) {
      searchList.hidden = true;
      return;
    }

    hits.forEach((item, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-search-opt';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');

      const titleSpan = document.createElement('span');
      titleSpan.textContent = item.label;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'map-search-meta';
      metaSpan.textContent = item.meta;

      btn.appendChild(titleSpan);
      btn.appendChild(metaSpan);
      btn.addEventListener('click', () => chooseSearchItem(idx));
      li.appendChild(btn);
      searchList.appendChild(li);
    });
    searchList.hidden = false;
  }

  function chooseSearchItem(idx) {
    const item = state.searchMatches[idx];
    if (!item) return;
    searchInput.value = item.label;
    searchList.hidden = true;
    if (item.kind === 'corridor') {
      selectCorridor(item.feature, true);
    } else {
      selectStop(item.feature, true);
    }
  }

  searchInput.addEventListener('input', () => renderSearchResults(searchInput.value));
  searchInput.addEventListener('keydown', (ev) => {
    if (searchList.hidden || state.searchMatches.length === 0) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      state.searchIndex = (state.searchIndex + 1) % state.searchMatches.length;
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      state.searchIndex = (state.searchIndex - 1 + state.searchMatches.length) % state.searchMatches.length;
    } else if (ev.key === 'Enter' && state.searchIndex >= 0) {
      ev.preventDefault();
      chooseSearchItem(state.searchIndex);
      return;
    } else if (ev.key === 'Escape') {
      searchList.hidden = true;
      return;
    } else {
      return;
    }
    const opts = [...searchList.querySelectorAll('.map-search-opt')];
    opts.forEach((el, i) => el.setAttribute('aria-selected', String(i === state.searchIndex)));
    if (opts[state.searchIndex]) {
      opts[state.searchIndex].scrollIntoView({ block: 'nearest' });
    }
  });

  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('.map-search-wrap')) {
      searchList.hidden = true;
    }
  });
});
