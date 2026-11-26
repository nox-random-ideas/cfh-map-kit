// Glass-city hero: downtown Seattle buildings (OpenStreetMap, ODbL) drawn as dark translucent
// volumes with glowing edges, and the live route as a light trail. Loaded after first paint.
import {
  AdditiveBlending, BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, FogExp2, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, ShapeUtils, SphereGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

type LonLat = [number, number];
type City = { origin: LonLat; buildings: number[][] };

export async function startScene(host: HTMLElement, { reducedMotion }: { reducedMotion: boolean }) {
  const city = await fetch('/showcase/city.json').then(r => { if (!r.ok) throw new Error('city'); return r.json() as Promise<City>; });
  const [ox, oy] = city.origin, MLAT = 111320, MLON = MLAT * Math.cos(oy * Math.PI / 180);
  const project = ([lon, lat]: LonLat) => new Vector3((lon - ox) * MLON, 0, -(lat - oy) * MLAT);

  const small = innerWidth < 720;
  const renderer = new WebGLRenderer({ antialias: !small, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2));
  renderer.setClearColor(0x06121f, 1);
  host.append(renderer.domElement);

  const scene = new Scene();
  scene.fog = new FogExp2(0x06121f, 0.00042);
  const camera = new PerspectiveCamera(38, 1, 10, 9000);
  const target = new Vector3(-520, 60, -480);

  // Buildings: walls and roofs in one mesh; edges in one line set.
  const pos: number[] = [], col: number[] = [], epos: number[] = [], ecol: number[] = [];
  const base = new Color(0x050f1b), top = new Color(0x15344f), edgeTop = new Color(0xd6f0ff), edgeLow = new Color(0x0d3550);
  for (const b of city.buildings) {
    const h = Math.max(4, b[0]), pts: Vector2[] = [];
    for (let i = 1; i + 1 < b.length; i += 2) pts.push(new Vector2(b[i], -b[i + 1]));
    if (ShapeUtils.isClockWise(pts)) pts.reverse();
    const lift = Math.min(1, h / 120), roofCol = top.clone().lerp(new Color(0x1f4a6e), lift);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i + 1) % pts.length];
      // wall quad
      pos.push(a.x, 0, a.y, c.x, 0, c.y, c.x, h, c.y, a.x, 0, a.y, c.x, h, c.y, a.x, h, a.y);
      for (const k of [0, 0, 1, 0, 1, 1]) { const cc = k ? top : base; col.push(cc.r, cc.g, cc.b); }
      // roof edge and vertical corner
      epos.push(a.x, h, a.y, c.x, h, c.y, a.x, 0, a.y, a.x, h, a.y);
      const et = edgeTop.clone().multiplyScalar(0.45 + 0.55 * lift);
      ecol.push(et.r, et.g, et.b, et.r, et.g, et.b, edgeLow.r, edgeLow.g, edgeLow.b, et.r * 0.8, et.g * 0.8, et.b * 0.8);
    }
    const tris = ShapeUtils.triangulateShape(pts, []);
    for (const t of tris) for (const i of t) { pos.push(pts[i].x, h, pts[i].y); col.push(roofCol.r, roofCol.g, roofCol.b); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  scene.add(new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 })));
  const eg = new BufferGeometry();
  eg.setAttribute('position', new Float32BufferAttribute(epos, 3));
  eg.setAttribute('color', new Float32BufferAttribute(ecol, 3));
  scene.add(new LineSegments(eg, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false })));

  // Faint street-grid plane for depth.
  const grid: number[] = [];
  for (let k = -3000; k <= 3000; k += 120) grid.push(k, 0, -3000, k, 0, 3000, -3000, 0, k, 3000, 0, k);
  const gg = new BufferGeometry(); gg.setAttribute('position', new Float32BufferAttribute(grid, 3));
  scene.add(new LineSegments(gg, new LineBasicMaterial({ color: 0x0f2a42, transparent: true, opacity: 0.6 })));

  // Route: a core tube, a soft glow tube and a travelling light.
  let routeGroup: Mesh[] = [], curve: CatmullRomCurve3 | null = null;
  const comet = new Mesh(new SphereGeometry(14, 12, 12), new MeshBasicMaterial({ color: 0xfff0dc, depthTest: false, transparent: true }));
  comet.renderOrder = 12;
  comet.visible = false; scene.add(comet);
  function setRoute(coords: LonLat[]) {
    for (const m of routeGroup) { scene.remove(m); m.geometry.dispose(); }
    routeGroup = [];
    const raw = coords.map(project);
    const pts: Vector3[] = [];
    for (const p of raw) if (!pts.length || pts[pts.length - 1].distanceTo(p) > 8) pts.push(p.setY(6));
    if (pts.length < 2) { comet.visible = false; curve = null; return; }
    curve = new CatmullRomCurve3(pts, false, 'centripetal', 0.2);
    const segs = Math.min(1200, pts.length * 6);
    // Drawn over the buildings so the whole trip stays readable from any angle.
    const core = new Mesh(new TubeGeometry(curve, segs, 7, 6, false), new MeshBasicMaterial({ color: 0xffb066, depthTest: false, transparent: true }));
    const glow = new Mesh(new TubeGeometry(curve, segs, 26, 8, false), new MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.3, blending: AdditiveBlending, depthWrite: false, depthTest: false }));
    glow.renderOrder = 10; core.renderOrder = 11;
    routeGroup = [glow, core]; scene.add(glow, core);
    comet.visible = true;
    // Frame the route: aim between its ends, keeping the city in view.
    const mid = pts[0].clone().add(pts[pts.length - 1]).multiplyScalar(0.5);
    target.set(mid.x * 0.7 - 160, 60, mid.z * 0.7 - 140);
    if (reducedMotion) draw(0);
  }

  // Composer with bloom on larger screens.
  let composer: EffectComposer | null = null;
  if (!small) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.62, 0.5, 0.32));
    composer.addPass(new OutputPass());
  }
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h, false); composer?.setSize(w, h);
    camera.aspect = w / h;
    // Push the city right of the headline on wide screens.
    if (w > 900) camera.setViewOffset(w, h, -w * 0.22, h * 0.06, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  resize(); addEventListener('resize', resize);

  let visible = true, raf = 0;
  const t0 = performance.now();
  function draw(now: number) {
    const t = (now - t0) / 1000;
    const a = reducedMotion ? 0.62 : 0.62 + Math.sin(t * 0.05) * 0.22;
    const dist = small ? 2600 : 2100;
    camera.position.set(target.x + Math.cos(a) * dist, 1150, target.z + Math.sin(a) * dist);
    camera.lookAt(target);
    if (curve && comet.visible) comet.position.copy(curve.getPointAt(reducedMotion ? 1 : (t * 0.06) % 1));
    if (composer) composer.render(); else renderer.render(scene, camera);
  }
  function loop(now: number) { draw(now); if (visible && !reducedMotion) raf = requestAnimationFrame(loop); }
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting && !document.hidden;
    cancelAnimationFrame(raf); if (visible && !reducedMotion) raf = requestAnimationFrame(loop);
  }).observe(host);
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; cancelAnimationFrame(raf); if (visible && !reducedMotion) raf = requestAnimationFrame(loop); });
  draw(performance.now());
  if (!reducedMotion) raf = requestAnimationFrame(loop);
  host.classList.add('ready');
  return { setRoute: (coords: LonLat[]) => setRoute(coords) };
}
