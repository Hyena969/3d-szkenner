// 3D megtekintő (three.js): forgatás ujjal, nagyítás csippentéssel.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

export function showModel(host, mesh) {
  const canvas = document.createElement('canvas');
  host.innerHTML = ''; host.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  camera.up.set(0, 0, 1); // a lap síkja = XY, felfelé = Z

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  const col = new THREE.BufferAttribute(mesh.colors, 3, true);
  geo.setAttribute('color', col);
  geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geo.computeBoundingBox();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  const obj = new THREE.Mesh(geo, mat); scene.add(obj);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6270, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8); scene.add(sun, sun.target);

  const bb = geo.boundingBox, ctr = bb.getCenter(new THREE.Vector3()), size = bb.getSize(new THREE.Vector3());
  const grid = new THREE.GridHelper(160, 16, 0x6b7a90, 0x36404d); grid.rotation.x = Math.PI / 2; grid.position.z = -0.05; scene.add(grid);
  const wire = new THREE.LineSegments(new THREE.WireframeGeometry(geo), new THREE.LineBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.35 })); wire.visible = false; obj.add(wire);

  const R = Math.max(size.x, size.y, size.z) * 1.0 || 50;
  camera.position.set(ctr.x + R * 1.6, ctr.y - R * 1.9, ctr.z + R * 1.4);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(ctr); controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 1.5;
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  controls.update();

  const resize = () => {
    const w = host.clientWidth || 300, h = host.clientHeight || 300;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize); ro.observe(host); resize();
  let alive = true;
  (function loop() {
    if (!alive) return; requestAnimationFrame(loop);
    controls.update(); sun.position.copy(camera.position).add(new THREE.Vector3(R, 0, R)); sun.target.position.copy(ctr);
    renderer.render(scene, camera);
  })();
  return {
    setColor(on) { mat.vertexColors = on; mat.color.set(on ? 0xffffff : 0xb9c0cc); mat.needsUpdate = true; },
    setWire(on) { wire.visible = on; },
    setSpin(on) { controls.autoRotate = on; },
    dispose() { alive = false; ro.disconnect(); renderer.dispose(); geo.dispose(); mat.dispose(); host.innerHTML = ''; },
    canvas, renderer, scene, camera,
  };
}
