// Trail fly-by: USGS terrain around Mount Si with OpenStreetMap trails, drawn live.
// Visitors pick a trail, load their own GPX/GeoJSON (parsed here, never uploaded) or trace
// a route by clicking the terrain, then fly it. Styles change in real time.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Curve, Float32BufferAttribute, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, NormalBlending, PerspectiveCamera, Points, PointsMaterial, Raycaster, RingGeometry, Scene,
  ShaderMaterial, SphereGeometry, CylinderGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer, DoubleSide
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

type Preset = { id: string; name: string; pts: number[] };
type Meta = {
  width: number; height: number; cellMetres: number; heightScale: number; heightRangeMetres: [number, number];
  mercator: { zoom: number; x0: number; y0: number; step: number }; bounds: [number, number, number, number];
  presets: Preset[]; network: number[][]; peaks: { name: string; x: number; z: number; ele: number }[];
};
export type FlybyUi = {
  labels: HTMLElement; hud: { name: HTMLElement; dist: HTMLElement; ele: HTMLElement; gain: HTMLElement; grade: HTMLElement };
  play: HTMLButtonElement; progress: HTMLInputElement; profile: HTMLCanvasElement; status: HTMLElement;
  traceHint: HTMLElement; root: HTMLElement;
};

// ---- Styles ---------------------------------------------------------------------------------
type Style = {
  bg: string; fog: string; fogDensity: number; low: string; high: string; snow: string; snowLine: number; ambient: number; shade: number;
  contour: string; contourAlpha: number; additive: number; minor: number; grid: number; dots: number; sweep: number;
  network: string; networkAlpha: number; trail: string; done: string; glow: string; glowAlpha: number; marker: string; bloom: number; threshold: number; dark: boolean;
};
export const STYLES: Record<string, Style> = {
  ember: { bg: '#0a0c0f', fog: '#0c0f13', fogDensity: 0.000105, low: '#1a1d22', high: '#6d7178', snow: '#b4b9c1', snowLine: 1180, ambient: 0.24, shade: 1.15,
    contour: '#ffffff', contourAlpha: 0.05, additive: 1, minor: 50, grid: 0, dots: 0, sweep: 0,
    network: '#ff5a14', networkAlpha: 0.55, trail: '#ff8a3d', done: '#ffd2a6', glow: '#ff5500', glowAlpha: 0.38, marker: '#fff1dc', bloom: 0.8, threshold: 0.55, dark: true },
  hologram: { bg: '#010503', fog: '#020906', fogDensity: 0.00009, low: '#02110a', high: '#08331e', snow: '#08331e', snowLine: 9999, ambient: 0.18, shade: 0.55,
    contour: '#3dff9e', contourAlpha: 0.6, additive: 1, minor: 25, grid: 0.18, dots: 1, sweep: 1,
    network: '#1fd17a', networkAlpha: 0.2, trail: '#7dffc0', done: '#effff6', glow: '#3dff9e', glowAlpha: 0.2, marker: '#effff6', bloom: 0.75, threshold: 0.35, dark: true },
  glass: { bg: '#06121f', fog: '#06121f', fogDensity: 0.0001, low: '#0a2338', high: '#2b5d88', snow: '#4f86b4', snowLine: 1250, ambient: 0.36, shade: 0.95,
    contour: '#5fd4ff', contourAlpha: 0.5, additive: 1, minor: 25, grid: 0, dots: 0, sweep: 0,
    network: '#5fd4ff', networkAlpha: 0.2, trail: '#ff9a3c', done: '#ffe1b0', glow: '#ff9a3c', glowAlpha: 0.32, marker: '#fff4e0', bloom: 0.8, threshold: 0.35, dark: true },
  daylight: { bg: '#e9ece4', fog: '#e9ece4', fogDensity: 0.000035, low: '#a9cf95', high: '#e6dcc6', snow: '#fbfbf8', snowLine: 1250, ambient: 0.38, shade: 0.85,
    contour: '#6b4f33', contourAlpha: 0.45, additive: 0, minor: 25, grid: 0, dots: 0, sweep: 0,
    network: '#8a5a33', networkAlpha: 0.6, trail: '#e23d28', done: '#9c1d10', glow: '#ff6a4d', glowAlpha: 0.4, marker: '#9c1d10', bloom: 0, threshold: 0.35, dark: false }
};
const NUM = ['fogDensity', 'snowLine', 'ambient', 'shade', 'contourAlpha', 'additive', 'minor', 'grid', 'dots', 'sweep', 'networkAlpha', 'glowAlpha', 'bloom', 'threshold'] as const;
const COL = ['bg', 'fog', 'low', 'high', 'snow', 'contour', 'network', 'trail', 'done', 'glow', 'marker'] as const;

const TERRAIN_VS = /* glsl */`
varying vec3 vPos; varying vec3 vNormal; varying vec2 vGrid;
uniform vec2 uHalf;
void main(){ vPos = position; vNormal = normal; vGrid = position.xz / uHalf;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const TERRAIN_FS = /* glsl */`
varying vec3 vPos; varying vec3 vNormal; varying vec2 vGrid;
uniform vec3 uLow, uHigh, uSnow, uContour, uFog, uCam, uHiker;
uniform float uLo, uHi, uSnowLine, uAmbient, uShade, uContourAlpha, uAdditive, uMinor, uGrid, uFogDensity, uSweep, uTime;
float lineAt(float v, float width){ float d = abs(fract(v - 0.5) - 0.5) / fwidth(v); return 1.0 - clamp(d - width + 1.0, 0.0, 1.0); }
void main(){
  float h = vPos.y;
  vec3 n = normalize(vNormal);
  float sun = max(dot(n, normalize(vec3(-0.55, 0.75, -0.6))), 0.0);
  float slope = 1.0 - n.y;
  vec3 base = mix(uLow, uHigh, smoothstep(uLo, uHi, h));
  base = mix(base, uSnow, smoothstep(uSnowLine - 60.0, uSnowLine + 90.0, h) * smoothstep(0.55, 0.15, slope));
  vec3 col = base * (uAmbient + uShade * sun);
  float minor = lineAt(h / uMinor, 0.6), major = lineAt(h / (uMinor * 5.0), 1.1);
  float c = max(minor * 0.45, major) * uContourAlpha;
  col = mix(mix(col, uContour, c), col + uContour * c, uAdditive);
  float g = max(lineAt(vPos.x / 500.0, 0.7), lineAt(vPos.z / 500.0, 0.7)) * uGrid;
  col += uContour * g * 0.5;
  // Scanning band and a soft halo around the hiker (hologram).
  float band = smoothstep(60.0, 0.0, abs(mod(vPos.x + vPos.z - uTime * 900.0, 4200.0) - 2100.0));
  col += uContour * band * 0.18 * uSweep;
  float r = distance(vPos.xz, uHiker.xz);
  col += uContour * uSweep * 0.5 * (smoothstep(260.0, 240.0, r) - smoothstep(240.0, 220.0, r));
  // Fade the square edges into the background and add depth fog.
  float edge = smoothstep(1.0, 0.93, max(abs(vGrid.x), abs(vGrid.y)));
  float d = distance(vPos, uCam), fog = 1.0 - exp(-pow(d * uFogDensity, 2.0));
  col = mix(uFog, col, edge * (1.0 - fog));
  gl_FragColor = vec4(col, 1.0);
}`;
const TRAIL_VS = /* glsl */`varying float vU; void main(){ vU = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const TRAIL_FS = /* glsl */`varying float vU; uniform vec3 uA, uB; uniform float uP, uAlpha;
void main(){ float done = step(vU, uP); gl_FragColor = vec4(mix(uA, uB, done), uAlpha); }`;

// Arc-length polyline curve so tube UVs and fly speed follow real distance.
class PolyCurve extends Curve<Vector3> {
  readonly cum: Float32Array;
  constructor(readonly pts: Vector3[]) { super(); this.cum = new Float32Array(pts.length); for (let i = 1; i < pts.length; i++) this.cum[i] = this.cum[i - 1] + pts[i].distanceTo(pts[i - 1]); }
  get total() { return this.cum[this.cum.length - 1]; }
  at(s: number, out = new Vector3()) {
    s = Math.min(Math.max(s, 0), this.total); let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const span = this.cum[hi] - this.cum[lo] || 1; return out.copy(this.pts[lo]).lerp(this.pts[hi], (s - this.cum[lo]) / span);
  }
  getPoint(t: number, out = new Vector3()) { return this.at(t * this.total, out); }
}

const fmt = (n: number, d = 1) => n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });

export async function startFlyby(host: HTMLElement, ui: FlybyUi, { reducedMotion }: { reducedMotion: boolean }) {
  const [meta, raw] = await Promise.all([
    fetch('/showcase/mount-si.json').then(r => { if (!r.ok) throw Error('terrain'); return r.json() as Promise<Meta>; }),
    fetch('/showcase/mount-si.terrain').then(r => { if (!r.ok) throw Error('terrain'); return r.arrayBuffer(); })
  ]);
  const W = meta.width, H = meta.height, cell = meta.cellMetres, deltas = new Int16Array(raw);
  const heights = new Float32Array(W * H);
  for (let j = 0; j < H; j++) { let acc = 0; for (let i = 0; i < W; i++) { acc += deltas[j * W + i]; heights[j * W + i] = acc * meta.heightScale; } }
  const heightAt = (x: number, z: number) => {
    const gx = Math.min(W - 1.001, Math.max(0, x / cell + W / 2)), gy = Math.min(H - 1.001, Math.max(0, z / cell + H / 2));
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, h = (a: number, b: number) => heights[b * W + a];
    return h(i, j) * (1 - fx) * (1 - fy) + h(i + 1, j) * fx * (1 - fy) + h(i, j + 1) * (1 - fx) * fy + h(i + 1, j + 1) * fx * fy;
  };
  const halfX = (W / 2 - 1) * cell, halfZ = (H / 2 - 1) * cell;
  const inside = (x: number, z: number) => Math.abs(x) < halfX && Math.abs(z) < halfZ;
  const WORLD = 256 * 2 ** meta.mercator.zoom, { x0, y0, step } = meta.mercator;
  const toLocal = (lon: number, lat: number): [number, number] => [
    (((lon + 180) / 360 * WORLD - x0) / step - W / 2) * cell,
    (((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * WORLD - y0) / step - H / 2) * cell];

  // ---- Renderer ----
  const small = innerWidth < 720, weak = small || (navigator.hardwareConcurrency || 8) <= 4;
  const renderer = new WebGLRenderer({ antialias: !weak, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, weak ? 1.25 : 1.75));
  host.append(renderer.domElement);
  const scene = new Scene(), camera = new PerspectiveCamera(42, 1, 20, 40000);

  // ---- Terrain mesh (every cell on desktop, every other cell on small or slower devices) ----
  const s = weak ? 2 : 1, gw = Math.floor((W - 1) / s) + 1, gh = Math.floor((H - 1) / s) + 1;
  const pos = new Float32Array(gw * gh * 3);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const k = (j * gw + i) * 3, I = i * s, J = j * s;
    pos[k] = (I - W / 2) * cell; pos[k + 1] = heights[J * W + I]; pos[k + 2] = (J - H / 2) * cell;
  }
  const idx = new Uint32Array((gw - 1) * (gh - 1) * 6); let q = 0;
  for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) { const a = j * gw + i, b = a + 1, c = a + gw, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const tg = new BufferGeometry(); tg.setAttribute('position', new BufferAttribute(pos, 3)); tg.setIndex(new BufferAttribute(idx, 1)); tg.computeVertexNormals();
  const U = {
    uLow: { value: new Color() }, uHigh: { value: new Color() }, uSnow: { value: new Color() }, uContour: { value: new Color() }, uFog: { value: new Color() },
    uCam: { value: new Vector3() }, uHiker: { value: new Vector3(1e6, 0, 1e6) }, uHalf: { value: new Vector2(halfX, halfZ) },
    uLo: { value: meta.heightRangeMetres[0] }, uHi: { value: meta.heightRangeMetres[1] * 0.92 }, uSnowLine: { value: 0 }, uAmbient: { value: 0 }, uShade: { value: 0 },
    uContourAlpha: { value: 0 }, uAdditive: { value: 0 }, uMinor: { value: 25 }, uGrid: { value: 0 }, uFogDensity: { value: 0 }, uSweep: { value: 0 }, uTime: { value: 0 }
  };
  const terrain = new Mesh(tg, new ShaderMaterial({ uniforms: U, vertexShader: TERRAIN_VS, fragmentShader: TERRAIN_FS }));
  scene.add(terrain);

  // Hologram data points scattered over the surface.
  const dp: number[] = [];
  for (let j = 4; j < H - 4; j += 7) for (let i = 4; i < W - 4; i += 7) { const x = (i - W / 2) * cell, z = (j - H / 2) * cell; dp.push(x, heightAt(x, z) + 14, z); }
  const dotGeo = new BufferGeometry(); dotGeo.setAttribute('position', new Float32BufferAttribute(dp, 3));
  const dotMat = new PointsMaterial({ size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
  scene.add(new Points(dotGeo, dotMat));

  // ---- Trail network, draped ----
  const drape = (flat: number[], spacing: number, lift: number) => {
    const out: Vector3[] = [];
    for (let k = 0; k + 1 < flat.length; k += 2) {
      const ax = flat[k], az = flat[k + 1]; out.push(new Vector3(ax, heightAt(ax, az) + lift, az));
      if (k + 3 >= flat.length) break;
      const bx = flat[k + 2], bz = flat[k + 3], n = Math.floor(Math.hypot(bx - ax, bz - az) / spacing);
      for (let t = 1; t <= n; t++) { const x = ax + (bx - ax) * t / (n + 1), z = az + (bz - az) * t / (n + 1); out.push(new Vector3(x, heightAt(x, z) + lift, z)); }
    }
    return out;
  };
  const seg: number[] = [];
  for (const line of meta.network) { const p = drape(line, 24, 3); for (let i = 1; i < p.length; i++) seg.push(p[i - 1].x, p[i - 1].y, p[i - 1].z, p[i].x, p[i].y, p[i].z); }
  const netGeo = new BufferGeometry(); netGeo.setAttribute('position', new Float32BufferAttribute(seg, 3));
  const netMat = new LineBasicMaterial({ transparent: true, depthWrite: false });
  scene.add(new LineSegments(netGeo, netMat));

  // ---- Active trail, hiker marker ----
  const trailU = { uA: { value: new Color() }, uB: { value: new Color() }, uP: { value: 0 }, uAlpha: { value: 1 } };
  const glowU = { uA: { value: new Color() }, uB: { value: new Color() }, uP: { value: 0 }, uAlpha: { value: 0.3 } };
  const trailMat = new ShaderMaterial({ uniforms: trailU, vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS, transparent: true });
  const glowMat = new ShaderMaterial({ uniforms: glowU, vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS, transparent: true, depthWrite: false, depthTest: false });
  let trailMesh: Mesh | null = null, glowMesh: Mesh | null = null, curve: PolyCurve | null = null;
  let profile: Float32Array = new Float32Array(0), gainAt: Float32Array = new Float32Array(0), trackName = '';
  const markerMat = new MeshBasicMaterial({ transparent: true, depthTest: false });
  const marker = new Mesh(new SphereGeometry(16, 16, 12), markerMat); marker.renderOrder = 20;
  const beamMat = new MeshBasicMaterial({ transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false });
  const beam = new Mesh(new CylinderGeometry(3, 3, 420, 8, 1, true), beamMat);
  const ringMat = new MeshBasicMaterial({ transparent: true, opacity: 0.8, side: DoubleSide, depthWrite: false, blending: AdditiveBlending });
  const ring = new Mesh(new RingGeometry(70, 82, 48), ringMat); ring.rotation.x = -Math.PI / 2;
  marker.visible = beam.visible = ring.visible = false; scene.add(marker, beam, ring);

  // ---- Trace mode ----
  let tracing = false; const tracePts: number[] = [];
  const traceMat = new MeshBasicMaterial({ transparent: true, opacity: 0.95, depthTest: false });
  const traceLine = new Mesh(new BufferGeometry(), traceMat); traceLine.renderOrder = 15;
  const traceDotMat = new PointsMaterial({ size: 9, sizeAttenuation: false, transparent: true, depthTest: false });
  const traceDots = new Points(new BufferGeometry(), traceDotMat); traceDots.renderOrder = 16; traceLine.add(traceDots); scene.add(traceLine);
  function drawTrace() {
    const p = drape(tracePts, 15, 6), dots: number[] = [];
    for (let k = 0; k + 1 < tracePts.length; k += 2) dots.push(tracePts[k], heightAt(tracePts[k], tracePts[k + 1]) + 8, tracePts[k + 1]);
    traceLine.geometry.dispose(); traceDots.geometry.dispose();
    traceLine.geometry = p.length > 1 ? new TubeGeometry(new PolyCurve(p), Math.min(2000, p.length * 2), 5, 5, false) : new BufferGeometry();
    traceDots.geometry = new BufferGeometry(); traceDots.geometry.setAttribute('position', new Float32BufferAttribute(dots, 3));
    ui.traceHint.textContent = tracePts.length < 4 ? 'Click the terrain to drop points along your route.' : `${tracePts.length / 2} points · ${fmt(lengthOf(tracePts) / 1000)} km traced`;
  }
  const lengthOf = (f: number[]) => { let d = 0; for (let k = 2; k < f.length; k += 2) d += Math.hypot(f[k] - f[k - 2], f[k + 1] - f[k - 1]); return d; };

  // ---- Labels (peaks) ----
  const labels = [...meta.peaks].sort((a, b) => b.ele - a.ele).map(p => {
    const el = document.createElement('div'); el.className = 'fly-label';
    const name = p.name.split(' / ')[0];
    el.innerHTML = `<b></b><span></span>`; (el.firstChild as HTMLElement).textContent = name;
    (el.lastChild as HTMLElement).textContent = `${Math.round(p.ele * 3.28084).toLocaleString()} ft`;
    ui.labels.append(el); return { el, v: new Vector3(p.x, p.ele + 40, p.z) };
  });

  // ---- Style handling with a short cross-fade ----
  const cur: Record<string, number | Color> = {}, tgt: Record<string, number | Color> = {};
  for (const k of NUM) cur[k] = tgt[k] = STYLES.glass[k];
  for (const k of COL) { cur[k] = new Color(STYLES.glass[k]); tgt[k] = new Color(STYLES.glass[k]); }
  let styleName = 'glass', fade = 1;
  function setStyle(name: string) {
    const st = STYLES[name]; if (!st) return; styleName = name; fade = 0;
    for (const k of NUM) tgt[k] = st[k];
    for (const k of COL) (tgt[k] as Color).set(st[k]);
    const additive = st.additive > 0.5;
    glowMat.blending = netMat.blending = additive ? AdditiveBlending : NormalBlending;
    glowMat.needsUpdate = netMat.needsUpdate = true;
    ui.root.dataset.style = name; ui.root.classList.toggle('fly-light', !st.dark);
    drawProfile();
  }
  function applyStyle(dt: number) {
    if (fade < 1) {
      fade = Math.min(1, fade + dt / 0.45); const t = fade < 1 ? 0.18 : 1;
      for (const k of NUM) cur[k] = (cur[k] as number) + ((tgt[k] as number) - (cur[k] as number)) * t;
      for (const k of COL) (cur[k] as Color).lerp(tgt[k] as Color, t);
    }
    const c = (k: string) => cur[k] as Color, n = (k: string) => cur[k] as number;
    U.uLow.value.copy(c('low')); U.uHigh.value.copy(c('high')); U.uSnow.value.copy(c('snow')); U.uContour.value.copy(c('contour')); U.uFog.value.copy(c('fog'));
    U.uSnowLine.value = n('snowLine'); U.uAmbient.value = n('ambient'); U.uShade.value = n('shade'); U.uContourAlpha.value = n('contourAlpha');
    U.uAdditive.value = n('additive'); U.uMinor.value = STYLES[styleName].minor; U.uGrid.value = n('grid'); U.uFogDensity.value = n('fogDensity'); U.uSweep.value = n('sweep');
    renderer.setClearColor(c('bg'), 1);
    netMat.color.copy(c('network')); netMat.opacity = n('networkAlpha');
    trailU.uA.value.copy(c('trail')); trailU.uB.value.copy(c('done'));
    glowU.uA.value.copy(c('glow')); glowU.uB.value.copy(c('glow')); glowU.uAlpha.value = n('glowAlpha');
    markerMat.color.copy(c('marker')); beamMat.color.copy(c('glow')); ringMat.color.copy(c('glow')); ringMat.opacity = 0.25 + 0.6 * n('dots');
    traceMat.color.copy(c('trail')); traceDotMat.color.copy(c('done'));
    dotMat.color.copy(c('contour')); dotMat.opacity = 0.55 * n('dots');
    if (bloom) { bloom.strength = n('bloom'); bloom.threshold = n('threshold'); }
  }

  // ---- Post-processing (skipped on small or slower devices) ----
  let composer: EffectComposer | null = null, bloom: UnrealBloomPass | null = null;
  if (!weak) {
    composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new Vector2(256, 256), 0.8, 0.45, 0.35); composer.addPass(bloom); composer.addPass(new OutputPass());
  }

  // ---- Camera and controls ----
  const controls = new OrbitControls(camera, renderer.domElement);
  // On touch screens let vertical swipes scroll the page; sideways drags still rotate the view.
  if (matchMedia('(pointer: coarse)').matches) renderer.domElement.style.touchAction = 'pan-y';
  controls.enableDamping = true; controls.maxPolarAngle = 1.35; controls.minDistance = 300; controls.maxDistance = 16000; controls.screenSpacePanning = false;
  camera.position.set(4200, 5200, 6200); controls.target.set(0, 500, 0);
  let playing = false, progress = 0, speed = 1, flying = false;
  const camPos = new Vector3(), camLook = new Vector3(), tmp = new Vector3(), tmp2 = new Vector3(), heading = new Vector3(0, 0, -1);

  function setTrack(flat: number[], name: string, note = '', play = true) {
    // Drop points closer than 4 m, then drape at 6 m spacing.
    const clean: number[] = [];
    for (let k = 0; k < flat.length; k += 2) { const n = clean.length; if (!n || Math.hypot(flat[k] - clean[n - 2], flat[k + 1] - clean[n - 1]) > 4) clean.push(flat[k], flat[k + 1]); }
    if (clean.length < 4) { ui.status.textContent = 'That track has too few points to fly.'; return false; }
    const pts = drape(clean, 6, 5);
    curve = new PolyCurve(pts);
    for (const m of [trailMesh, glowMesh]) if (m) { scene.remove(m); m.geometry.dispose(); }
    const segs = Math.min(6000, pts.length * 2);
    trailMesh = new Mesh(new TubeGeometry(curve, segs, 4, 6, false), trailMat);
    glowMesh = new Mesh(new TubeGeometry(curve, Math.min(3000, segs), 11, 6, false), glowMat); glowMesh.renderOrder = 10;
    scene.add(glowMesh, trailMesh);
    // Elevation profile and running gain (terrain heights, 2 m hysteresis against noise).
    const N = 400; profile = new Float32Array(N + 1); gainAt = new Float32Array(N + 1); let gain = 0, ref = heightAt(pts[0].x, pts[0].z);
    for (let i = 0; i <= N; i++) { curve.at(curve.total * i / N, tmp); const h = heightAt(tmp.x, tmp.z); profile[i] = h; if (h - ref > 2) { gain += h - ref; ref = h; } else if (ref - h > 2) ref = h; gainAt[i] = gain; }
    trackName = name; ui.hud.name.textContent = name;
    progress = 0; marker.visible = beam.visible = ring.visible = true;
    frameOverview(); flying = false; setPlaying(play && !reducedMotion);
    ui.status.textContent = note || `${name}: ${fmt(curve.total / 1000)} km, ${Math.round(gain * 3.28084).toLocaleString()} ft of climbing.`;
    drawProfile(); updateHud();
    return true;
  }
  function frameOverview() {
    if (!curve) return; const c = new Vector3(); for (const p of curve.pts) c.add(p); c.divideScalar(curve.pts.length);
    controls.target.copy(c); const r = Math.max(1500, curve.total * 0.45);
    camera.position.set(c.x + r * 0.9, c.y + r * 1.0, c.z + r * 1.1);
  }
  function setPlaying(p: boolean) {
    playing = p && !!curve; ui.play.setAttribute('aria-pressed', String(playing)); ui.play.textContent = playing ? 'Pause' : progress > 0 ? 'Resume' : 'Fly the trail';
    if (playing) { if (!flying && curve) { const d = curve.total * progress, a = curve.at(d + 320), b = curve.at(d - 320); heading.copy(a.sub(b).setY(0)); if (heading.lengthSq() < 1) heading.set(0, 0, -1); heading.normalize(); } flying = true; controls.enabled = false; camPos.copy(camera.position); camLook.copy(controls.target); }
    else { controls.enabled = true; if (flying) controls.target.copy(camLook); }
  }

  function updateHud() {
    if (!curve) return; const d = curve.total * progress, i = Math.round(progress * (profile.length - 1));
    const h = profile[i] ?? 0, j = Math.min(profile.length - 1, i + 4), k = Math.max(0, i - 4);
    const run = curve.total * (j - k) / (profile.length - 1), grade = run > 0 ? (profile[j] - profile[k]) / run * 100 : 0;
    ui.hud.dist.textContent = `${fmt(d / 1000)} / ${fmt(curve.total / 1000)} km`;
    ui.hud.ele.textContent = `${Math.round(h * 3.28084).toLocaleString()} ft`;
    ui.hud.gain.textContent = `+${Math.round((gainAt[i] ?? 0) * 3.28084).toLocaleString()} ft`;
    ui.hud.grade.textContent = `${grade >= 0 ? '+' : ''}${Math.round(grade)}%`;
    ui.progress.value = String(Math.round(progress * 1000));
    ui.progress.setAttribute('aria-valuetext', `${fmt(d / 1000)} of ${fmt(curve.total / 1000)} kilometres`);
  }
  function drawProfile() {
    const cv = ui.profile, w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(devicePixelRatio, 2);
    if (!w || !h) return; if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); if (!g) return; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    if (profile.length < 2) return; const st = STYLES[styleName];
    let lo = Infinity, hi = -Infinity; for (const v of profile) { lo = Math.min(lo, v); hi = Math.max(hi, v); } const span = Math.max(50, hi - lo);
    const X = (i: number) => i / (profile.length - 1) * w, Y = (v: number) => h - 4 - (v - lo) / span * (h - 10);
    g.beginPath(); g.moveTo(0, h); for (let i = 0; i < profile.length; i++) g.lineTo(X(i), Y(profile[i])); g.lineTo(w, h); g.closePath();
    const grad = g.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, st.trail + '66'); grad.addColorStop(1, st.trail + '05'); g.fillStyle = grad; g.fill();
    g.beginPath(); for (let i = 0; i < profile.length; i++) i ? g.lineTo(X(i), Y(profile[i])) : g.moveTo(0, Y(profile[0])); g.strokeStyle = st.trail; g.lineWidth = 1.5; g.stroke();
    const px = progress * w; g.strokeStyle = st.dark ? '#ffffffcc' : '#1d2a1dcc'; g.lineWidth = 1; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h); g.stroke();
  }

  // ---- Input: GPX / GeoJSON files ----
  function importText(text: string, fileName: string) {
    let lonlat: [number, number][] = [];
    const t = text.trimStart();
    if (t.startsWith('{')) {
      const j = JSON.parse(t), lines: number[][][] = [];
      const visit = (g: any) => { if (!g) return; if (g.type === 'FeatureCollection') g.features.forEach((f: any) => visit(f.geometry)); else if (g.type === 'Feature') visit(g.geometry);
        else if (g.type === 'LineString') lines.push(g.coordinates); else if (g.type === 'MultiLineString') lines.push(...g.coordinates); else if (g.type === 'GeometryCollection') g.geometries.forEach(visit); };
      visit(j); lonlat = lines.flat().map(c => [Number(c[0]), Number(c[1])]);
    } else {
      const doc = new DOMParser().parseFromString(t, 'application/xml');
      if (doc.querySelector('parsererror')) throw Error('This file is not valid GPX.');
      let nodes = Array.from(doc.getElementsByTagName('trkpt')); if (!nodes.length) nodes = Array.from(doc.getElementsByTagName('rtept'));
      lonlat = nodes.map(n => [Number(n.getAttribute('lon')), Number(n.getAttribute('lat'))]);
    }
    lonlat = lonlat.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(b) <= 90);
    if (lonlat.length < 2) throw Error('No track points found. Use a GPX track or route, or a GeoJSON line.');
    if (lonlat.length > 60000) { const k = Math.ceil(lonlat.length / 60000); lonlat = lonlat.filter((_, i) => i % k === 0); }
    // Keep the longest stretch inside the demo terrain; never invent geometry outside it.
    let best: number[] = [], run: number[] = [];
    for (const [lon, lat] of lonlat) { const [x, z] = toLocal(lon, lat); if (inside(x, z)) run.push(x, z); else { if (run.length > best.length) best = run; run = []; } }
    if (run.length > best.length) best = run;
    if (best.length < 4) throw Error('This track is outside the demo terrain. The demo covers Mount Si, Little Si and Rattlesnake Ledge near North Bend, WA.');
    const clipped = best.length / 2 < lonlat.length * 0.98, km = fmt(lengthOf(best) / 1000);
    const name = fileName.replace(/\.(gpx|geojson|json)$/i, '').slice(0, 60) || 'Your track';
    setTrack(best, name, clipped ? `${name}: showing the ${km} km of your track that falls inside the demo terrain. Your file stays in this browser.` : `${name}: ${km} km from your file. It stays in this browser.`);
  }

  // ---- Picking on the terrain for trace mode ----
  const ray = new Raycaster(), ndc = new Vector2(); let down: { x: number; y: number } | null = null;
  renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!tracing || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
    const r = renderer.domElement.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, camera); const hit = ray.intersectObject(terrain, false)[0];
    if (hit && inside(hit.point.x, hit.point.z) && tracePts.length < 600) { tracePts.push(hit.point.x, hit.point.z); drawTrace(); }
  });

  // ---- Resize, loop, visibility ----
  function resize() {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); composer?.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); drawProfile();
  }
  new ResizeObserver(resize).observe(host); resize();

  let last = performance.now(), visible = true, raf = 0, labelTick = 0;
  function frame(now: number) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    U.uTime.value = reducedMotion ? 0 : now / 1000;
    applyStyle(dt);
    if (curve) {
      if (playing) {
        const duration = Math.min(90, Math.max(35, curve.total / 140)) / speed; progress += dt / duration;
        if (progress >= 1) { progress = 1; setPlaying(false); }
        updateHud(); drawProfile();
      }
      const d = curve.total * progress; curve.at(d, tmp); marker.position.copy(tmp); beam.position.set(tmp.x, tmp.y + 210, tmp.z);
      ring.position.set(tmp.x, tmp.y + 2, tmp.z); U.uHiker.value.copy(tmp);
      trailU.uP.value = glowU.uP.value = progress;
      if (flying && playing) {
        // Chase camera: a smoothed heading (switchbacks average out), well behind and above the hiker.
        curve.at(d + 320, tmp2); const back = curve.at(d - 320, new Vector3()); const fwd = tmp2.sub(back).setY(0);
        if (fwd.lengthSq() > 1) heading.lerp(fwd.normalize(), 1 - Math.exp(-dt * 0.9)).normalize();
        const want = tmp.clone().addScaledVector(heading, -820); want.y = tmp.y + 540;
        const floor = heightAt(want.x, want.z) + 160; if (want.y < floor) want.y = floor;
        const look = tmp.clone().addScaledVector(heading, 420); look.y = (tmp.y + heightAt(look.x, look.z)) / 2;
        const a = 1 - Math.exp(-dt * (reducedMotion ? 8 : 1.6)); camPos.lerp(want, a); camLook.lerp(look, a);
        camera.position.copy(camPos); camera.lookAt(camLook);
      }
    }
    if (controls.enabled) controls.update(dt);
    U.uCam.value.copy(camera.position);
    if (++labelTick % 2 === 0) {
      const placed: [number, number][] = [], w = host.clientWidth, h = host.clientHeight;
      for (const l of labels) {
        tmp.copy(l.v).project(camera); const dist = camera.position.distanceTo(l.v);
        const sx = (tmp.x + 1) / 2 * w, sy = (1 - tmp.y) / 2 * h;
        const show = tmp.z < 1 && Math.abs(tmp.x) < 1.05 && Math.abs(tmp.y) < 1.05 && dist < 14000 && !placed.some(([x, y]) => Math.abs(x - sx) < 130 && Math.abs(y - sy) < 34);
        l.el.style.opacity = show ? String(Math.max(0, Math.min(1, (14000 - dist) / 3000))) : '0';
        if (show) { placed.push([sx, sy]); l.el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`; }
      }
    }
    if (composer && (cur.bloom as number) > 0.02) composer.render(); else renderer.render(scene, camera);
    if (visible) raf = requestAnimationFrame(frame);
  }
  const wake = () => { cancelAnimationFrame(raf); if (visible) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting && !document.hidden; wake(); }).observe(host);
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; wake(); });
  controls.autoRotate = !reducedMotion; controls.autoRotateSpeed = 0.3;
  controls.addEventListener('start', () => { controls.autoRotate = false; });

  setStyle('glass'); fade = 1; applyStyle(1);
  raf = requestAnimationFrame(frame);
  host.classList.add('ready');

  return {
    presets: meta.presets.map(p => ({ id: p.id, name: p.name })),
    choosePreset(id: string, play = true) { const p = meta.presets.find(x => x.id === id); if (p) { tracing = false; traceLine.visible = false; setTrack(p.pts, p.name, '', play); } },
    setStyle,
    setSpeed(v: number) { speed = v; },
    toggle() { if (!curve) return; if (progress >= 1) progress = 0; setPlaying(!playing); },
    seek(v: number) { if (!curve) return; progress = Math.min(1, Math.max(0, v)); if (!playing) { flying = false; controls.enabled = true; } updateHud(); drawProfile(); },
    async loadFile(file: File) {
      if (file.size > 15 * 1024 * 1024) throw Error('Please use a file under 15 MB.');
      importText(await file.text(), file.name);
    },
    startTrace() { tracing = true; tracePts.length = 0; traceLine.visible = true; setPlaying(false); flying = false; controls.autoRotate = false; drawTrace(); },
    undoTrace() { tracePts.splice(-2, 2); drawTrace(); },
    finishTrace() {
      if (tracePts.length < 4) { ui.traceHint.textContent = 'Drop at least two points first.'; return false; }
      tracing = false; traceLine.visible = false; return setTrack(tracePts.slice(), 'Your trace', `Your trace: ${fmt(lengthOf(tracePts) / 1000)} km of straight lines between your points. Heights come from the terrain.`);
    },
    cancelTrace() { tracing = false; tracePts.length = 0; traceLine.visible = false; },
    get name() { return trackName; }
  };
}
