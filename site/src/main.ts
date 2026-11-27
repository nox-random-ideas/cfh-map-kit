// maps.codefromhome.com showcase. Text and controls work without this script; the 3D scene
// loads after first paint and only where WebGL is available.
type LonLat = [number, number];
type Leg = { mode: string; durationSeconds: number; route?: string };
type Route = { mode: string; durationSeconds: number; distanceMeters: number; legs?: Leg[]; geometry: { coordinates: LonLat[] } };
type Plan = { routes: Route[]; computedAt?: number };
type SceneApi = { setRoute(coords: LonLat[]): void };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const PIKE: LonLat = [-122.3422, 47.6097], CENTER: LonLat = [-122.3510, 47.6205];
const modeName: Record<string, string> = { walk: 'on foot', bike: 'by bike', drive: 'by car', transit: 'by transit' };
const legColor = (m: string) => (m === 'WALK' || m === 'BICYCLE' ? '#5fd4ff' : '#ff9a3c');
let scene: SceneApi | null = null, pending: { coords: LonLat[]; legs?: Leg[] } | null = null;
let plannedAt = 0;

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'The map service is busy. Please try again shortly.'), { status: r.status });
  return data as T;
}

const minutes = (s: number) => Math.max(1, Math.round(s / 60));
function showRoute(title: string, route: Route, live: boolean) {
  $('trip-title').textContent = title;
  $('trip-duration').textContent = minutes(route.durationSeconds) + ' min';
  $('trip-mode').textContent = modeName[route.mode] || '';
  const bar = $('trip-bar'); bar.replaceChildren();
  const legs = route.legs?.length ? route.legs : [{ mode: route.mode === 'transit' ? 'BUS' : 'WALK', durationSeconds: route.durationSeconds }];
  const total = legs.reduce((a, l) => a + (l.durationSeconds || 0), 0) || 1;
  for (const l of legs) { const s = document.createElement('span'); s.style.width = (100 * (l.durationSeconds || 0) / total).toFixed(1) + '%'; s.style.background = legColor(l.mode); bar.append(s); }
  const at = new Date(plannedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const engine = route.mode === 'transit' ? 'OpenTripPlanner with agency timetables' : 'Valhalla on OpenStreetMap';
  $('trip-note').textContent = `Route: ${live ? 'planned live' : 'planned'} at ${at} by ${engine}. Buildings: OpenStreetMap. Glow: decoration.`;
  pending = { coords: route.geometry.coordinates, legs: route.legs };
  scene?.setRoute(pending.coords);
}

function liveBadge() {
  const el = $('live-badge'), text = $('live-text');
  if (!plannedAt) return;
  el.classList.remove('off');
  const s = Math.round((Date.now() - plannedAt) / 1000);
  text.textContent = 'Live in Seattle · route planned ' + (s < 60 ? s + ' s' : Math.round(s / 60) + ' min') + ' ago';
}
setInterval(liveBadge, 5000);

async function heroRoute() {
  const key = 'mfh-showcase-hero';
  try {
    const cached = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (cached && Date.now() - cached.at < 600000) { plannedAt = cached.at; showRoute('Pike Place Market → Seattle Center', cached.route, true); liveBadge(); return; }
  } catch { /* storage unavailable */ }
  try {
    const plan = await post<Plan>('/api/demo/directions', { from: PIKE, to: CENTER, mode: 'transit' });
    plannedAt = plan.computedAt || Date.now();
    showRoute('Pike Place Market → Seattle Center', plan.routes[0], true);
    liveBadge();
    try { sessionStorage.setItem(key, JSON.stringify({ at: plannedAt, route: plan.routes[0] })); } catch { /* ignore */ }
  } catch (e) {
    $('live-badge').classList.add('off');
    $('live-text').textContent = 'Live route unavailable right now';
    $('trip-duration').textContent = '—';
    $('trip-note').textContent = 'We could not plan a live route just now, so none is shown. ' + ((e as Error).message || '');
  }
}

async function place(q: string): Promise<{ name: string; center: LonLat }> {
  const r = await post<{ results: { name: string; center: LonLat }[] }>('/api/demo/directions/search', { q });
  if (!r.results?.length) throw new Error(`We couldn't find "${q}" in the Seattle area. Try a fuller name or address.`);
  return r.results[0];
}

$('plan-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement, data = new FormData(form), status = $('plan-status');
  const from = String(data.get('from') || '').trim(), to = String(data.get('to') || '').trim(), mode = String(data.get('mode') || 'transit');
  status.classList.remove('err');
  if (from.length < 2 || to.length < 2) { status.classList.add('err'); status.textContent = 'Enter a start and a destination.'; return; }
  status.textContent = 'Planning your trip…';
  try {
    const [a, b] = await Promise.all([place(from), place(to)]);
    const plan = await post<Plan>('/api/demo/directions', { from: a.center, to: b.center, mode });
    plannedAt = plan.computedAt || Date.now();
    showRoute(`${a.name} → ${b.name}`, plan.routes[0], true); liveBadge();
    status.textContent = `${minutes(plan.routes[0].durationSeconds)} min ${modeName[mode] || ''}. The route is drawn on the city above.`;
    document.querySelector('.hero')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  } catch (e) {
    status.classList.add('err'); status.textContent = (e as Error).message;
  }
});

async function openBooks() {
  try {
    const r = await fetch('/showcase/operating-cost.json', { credentials: 'same-origin' });
    if (!r.ok) throw new Error();
    const c = await r.json() as { capturedAt: string; window: string; perDay: number; perMonth: number; funding: { received: number; source: string }; items: { label: string; perMonth: number }[] };
    const usd = (n: number) => '$' + n.toFixed(2);
    $('cost-day').textContent = usd(c.perDay); $('cost-month').textContent = usd(c.perMonth);
    $('cost-window').textContent = 'Azure actual cost, ' + c.window;
    $('fund-received').textContent = '$' + Math.round(c.funding.received);
    $('fund-source').textContent = c.funding.source;
    const pct = Math.min(100, (100 * c.funding.received) / c.perMonth);
    $('fund-pct').textContent = Math.round(pct) + '%';
    $('fund-meter').setAttribute('aria-label', Math.round(pct) + '% of the monthly running cost is funded');
    requestAnimationFrame(() => { $('fund-bar').style.width = Math.max(pct, 0.5) + '%'; });
    const colors = ['#ff9a3c', '#5fd4ff', '#7fdcff', '#cfe9ff'], rows = $('cost-rows');
    c.items.forEach((it, i) => {
      const row = document.createElement('div'); row.className = 'row';
      const label = document.createElement('span'); label.textContent = it.label;
      const bar = document.createElement('div'); bar.className = 'bar';
      const fill = document.createElement('span'); fill.style.width = (100 * it.perMonth / c.perMonth).toFixed(1) + '%'; fill.style.background = colors[i % colors.length]; bar.append(fill);
      const amt = document.createElement('span'); amt.className = 'amt'; amt.textContent = usd(it.perMonth) + '/mo';
      row.append(label, bar, amt); rows.append(row);
    });
    $('cost-updated').textContent = `Totals from Azure Cost Management for the MapForHuman resource group only. Last updated ${new Date(c.capturedAt).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}.`;
  } catch {
    $('cost-updated').textContent = 'Cost figures are unavailable right now.';
  }
}

// Decorative illustrations, drawn once. Marked as illustrations in the markup.
const NS = 'http://www.w3.org/2000/svg';
function el(tag: string, attrs: Record<string, string | number>, parent: Element) { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); parent.append(n); return n; }
function ring(x0: number, y0: number, R: number, k: number, lift: number, sq: number) {
  let d = '';
  for (let t = 0; t <= 72; t++) { const a = t / 72 * Math.PI * 2, rr = R * (1 + 0.15 * Math.sin(3 * a + k * 0.5) + 0.08 * Math.sin(5 * a - k * 0.35)); d += (t ? 'L' : 'M') + (x0 + Math.cos(a) * rr).toFixed(1) + ' ' + (y0 + Math.sin(a) * rr * sq - lift).toFixed(1); }
  return d + 'Z';
}
function drawIllustrations() {
  const s = $('layers-svg') as unknown as SVGSVGElement;
  const plate = (y: number, stroke: string, fill: string) => el('polygon', { points: `320,${y - 80} 580,${y} 320,${y + 80} 60,${y}`, fill, 'fill-opacity': 0.05, stroke, 'stroke-opacity': 0.55 }, s);
  plate(470, '#3b7ea8', '#0a1c2e');
  for (let k = 1; k < 8; k++) { const t = k / 8; el('line', { x1: 60 + 260 * t, y1: 470 - 80 * t, x2: 320 + 260 * t, y2: 550 - 80 * t, stroke: '#3b7ea8', opacity: 0.6 }, s); el('line', { x1: 60 + 260 * t, y1: 470 + 80 * t, x2: 320 + 260 * t, y2: 390 + 80 * t, stroke: '#3b7ea8', opacity: 0.6 }, s); }
  for (let k = 0; k < 16; k++) el('path', { d: ring(310, 370, 230 * (1 - k / 17), k, k * 7.5, 0.3), fill: 'none', stroke: '#7fdcff', opacity: (0.3 + k / 24).toFixed(2), 'stroke-width': 1.1 }, s);
  for (let k = 0; k < 7; k++) el('path', { d: ring(450, 375, 90 * (1 - k / 8), k + 3, k * 6, 0.3), fill: 'none', stroke: '#7fdcff', opacity: (0.3 + k / 14).toFixed(2), 'stroke-width': 1.1 }, s);
  plate(220, '#5fd4ff', '#5fd4ff');
  el('polyline', { points: '130,220 260,190 380,240 520,215', fill: 'none', stroke: '#ff9a3c', 'stroke-width': 2.5, class: 'glow' }, s);
  el('polyline', { points: '170,250 300,262 450,190', fill: 'none', stroke: '#f5c46b', 'stroke-width': 1.5, 'stroke-dasharray': '5 5' }, s);
  plate(110, '#cfe9ff', '#cfe9ff');
  for (const [x, y] of [[210, 110], [320, 90], [430, 120], [320, 150], [250, 125], [390, 105]]) el('circle', { cx: x, cy: y, r: 3.5, fill: '#cfe9ff' }, s);
  el('path', { d: 'M210 110 L320 90 L430 120 L320 150 Z M320 90 L320 150', fill: 'none', stroke: '#cfe9ff', 'stroke-opacity': 0.5 }, s);
  el('path', { d: 'M584 110 h34 M584 220 h34 M574 330 h44 M584 470 h34', stroke: '#5fd4ff', 'stroke-opacity': 0.6 }, s);
  [['AI', 115], ['Transit', 225], ['Terrain', 335], ['Streets', 475]].forEach(([t, y]) => { const n = el('text', { x: 624, y, fill: '#cfe0ef', 'font-size': 14, 'font-family': 'Inter, system-ui, sans-serif' }, s); n.textContent = String(t); });
  const sup = $('support-svg') as unknown as SVGSVGElement;
  for (let k = 0; k < 12; k++) el('path', { d: ring(430, 140, 260 * (1 - k / 13), k, k * 6, 0.42), fill: 'none', stroke: '#f5c46b', opacity: (0.25 + k / 20).toFixed(2) }, sup);
  const mini = document.getElementById('mini-streets');
  if (mini) { for (let k = 0; k < 9; k++) el('path', { d: `M0 ${20 + k * 24} L520 ${k * 24 - 10}`, stroke: '#163650', 'stroke-width': 1.2 }, mini); for (let k = 0; k < 11; k++) el('path', { d: `M${k * 52} 0 L${k * 52 + 30} 220`, stroke: '#163650', 'stroke-width': 1.2 }, mini); }
}

function webgl() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }

drawIllustrations();
openBooks();
heroRoute();
if (webgl()) {
  const start = () => import('./scene').then(m => m.startScene($('scene'), { reducedMotion })).then(api => { scene = api; if (pending) api.setRoute(pending.coords); }).catch(() => { /* the page works without the scene */ });
  if ('requestIdleCallback' in window) (window as unknown as { requestIdleCallback(f: () => void, o: object): void }).requestIdleCallback(start, { timeout: 800 }); else setTimeout(start, 200);
}

// Trail fly-by: loaded only when its section nears the viewport.
function flyby() {
  const section = $('trails'), loading = $('fly-loading');
  if (!webgl()) { loading.textContent = 'The trail fly-by needs WebGL, which this browser does not offer.'; return; }
  let started = false;
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting || started) return; started = true; io.disconnect();
    import('./flyby').then(async m => {
      const ui = {
        root: $('fly'), labels: $('fly-labels'), play: $<HTMLButtonElement>('fly-play'), progress: $<HTMLInputElement>('fly-progress'),
        profile: $<HTMLCanvasElement>('fly-profile'), status: $('fly-status'), traceHint: $('fly-trace-hint'),
        hud: { name: $('fly-name'), dist: $('fly-dist'), ele: $('fly-ele'), gain: $('fly-gain'), grade: $('fly-grade') }
      };
      const api = await m.startFlyby($('fly-canvas'), ui, { reducedMotion });
      loading.remove();
      for (const id of ['fly-trails', 'fly-file', 'fly-trace', 'fly-play', 'fly-progress']) ($(id) as HTMLInputElement).disabled = false;
      const trails = $('fly-trails'), trace = $('fly-tracebar'), pick = section.querySelector('.fly-pick') as HTMLElement;
      trails.addEventListener('change', e => api.choosePreset((e.target as HTMLInputElement).value));
      section.querySelectorAll<HTMLInputElement>('input[name="fly-style"]').forEach(r => r.addEventListener('change', () => api.setStyle(r.value)));
      ui.play.addEventListener('click', () => api.toggle());
      $<HTMLSelectElement>('fly-speed').addEventListener('change', e => api.setSpeed(Number((e.target as HTMLSelectElement).value)));
      ui.progress.addEventListener('input', () => api.seek(Number(ui.progress.value) / 1000));
      const clearPreset = () => trails.querySelectorAll<HTMLInputElement>('input').forEach(i => { i.checked = false; });
      $<HTMLInputElement>('fly-file').addEventListener('change', async e => {
        const input = e.target as HTMLInputElement, file = input.files?.[0]; if (!file) return;
        ui.status.classList.remove('err');
        try { await api.loadFile(file); clearPreset(); } catch (err) { ui.status.textContent = (err as Error).message || 'That file could not be read.'; ui.status.classList.add('err'); }
        input.value = '';
      });
      const endTrace = () => { trace.hidden = true; pick.hidden = false; };
      $('fly-trace').addEventListener('click', () => { api.startTrace(); trace.hidden = false; pick.hidden = true; ui.status.textContent = 'Trace mode: drag to move the view, click to add points.'; });
      $('fly-undo').addEventListener('click', () => api.undoTrace());
      $('fly-cancel').addEventListener('click', () => { api.cancelTrace(); endTrace(); ui.status.textContent = ''; });
      $('fly-done').addEventListener('click', () => { if (api.finishTrace()) { clearPreset(); endTrace(); } });
      const r0 = trails.querySelector<HTMLInputElement>('input[value="mount-si"]'); if (r0) r0.checked = true; api.choosePreset('mount-si', false);
      const checked = section.querySelector<HTMLInputElement>('input[name="fly-style"]:checked'); if (checked && checked.value !== 'glass') api.setStyle(checked.value);
    }).catch(() => { loading.textContent = 'The trail fly-by could not load right now. Please try again later.'; });
  }, { rootMargin: '600px 0px' });
  io.observe(section);
}
flyby();
