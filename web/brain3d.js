// Hyper-intriguing anatomical 3D Brain Observatory & Multi-Planar Slice Renderer
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Pre-allocated scratch objects (zero GC in render loop)
const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _color = new THREE.Color();

// Standard 10-20 EEG electrode coordinates in normalized brain space
export const ELECTRODE_SPECS = [
  { id: 'Fp1', lobe: 'Left Prefrontal', pos: [-0.46, 0.42, 1.32] },
  { id: 'Fp2', lobe: 'Right Prefrontal', pos: [0.46, 0.42, 1.32] },
  { id: 'F7', lobe: 'Left Inferior Frontal', pos: [-1.02, 0.24, 0.88] },
  { id: 'F8', lobe: 'Right Inferior Frontal', pos: [1.02, 0.24, 0.88] },
  { id: 'F3', lobe: 'Left Dorsolateral Frontal', pos: [-0.68, 0.82, 0.68] },
  { id: 'F4', lobe: 'Right Dorsolateral Frontal', pos: [0.68, 0.82, 0.68] },
  { id: 'C3', lobe: 'Left Central Sensorimotor', pos: [-0.94, 0.96, 0.02] },
  { id: 'C4', lobe: 'Right Central Sensorimotor', pos: [0.94, 0.96, 0.02] },
  { id: 'T3', lobe: 'Left Temporal', pos: [-1.28, 0.04, 0.12] },
  { id: 'T4', lobe: 'Right Temporal', pos: [1.28, 0.04, 0.12] },
  { id: 'P3', lobe: 'Left Parietal', pos: [-0.74, 0.80, -0.78] },
  { id: 'P4', lobe: 'Right Parietal', pos: [0.74, 0.80, -0.78] },
  { id: 'O1', lobe: 'Left Occipital', pos: [-0.44, 0.24, -1.36] },
  { id: 'O2', lobe: 'Right Occipital', pos: [0.44, 0.24, -1.36] },
];

const CAMERA_PRESETS = {
  perspective: { pos: [2.75, 1.15, 3.35], target: [0, 0.05, 0] },
  sagittal: { pos: [4.25, 0.25, 0.05], target: [0, 0.05, 0] },
  coronal: { pos: [0.02, 0.25, 4.25], target: [0, 0.05, 0] },
  axial: { pos: [0.02, 4.35, 0.05], target: [0, 0.0, 0] },
};

function detectSoftwareGl() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

// Deterministic 3D trigonometric ridge field for realistic gyri & sulci
function gyriField(x, y, z) {
  const n1 = Math.sin(x * 7.8 + Math.cos(z * 6.4)) * Math.cos(y * 7.2 + Math.sin(x * 5.1));
  const n2 = Math.sin(z * 11.4 + y * 9.3) * Math.cos(x * 10.6 - z * 7.8) * 0.55;
  const n3 = Math.cos((x + y + z) * 15.2) * 0.22;
  // Ridge folding: abs creates crisp narrow sulci grooves and rounded gyri crowns
  const raw = n1 + n2 + n3;
  return 1.0 - Math.abs(raw) * 1.15;
}

function buildHemisphereGeometry(sideSign) {
  // sideSign: -1 for Left hemisphere, +1 for Right hemisphere
  const geo = new THREE.IcosahedronGeometry(1.0, 5);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Sculpt anatomical cerebral silhouette
    // Elongate anterior-posterior (Z), narrow slightly at frontal pole (+Z)
    const frontalTaper = z > 0 ? 1.0 - 0.18 * Math.pow(z, 1.4) : 1.0 - 0.1 * Math.pow(-z, 1.5);
    x *= 0.62 * frontalTaper;
    y *= 0.86;
    z *= 1.38;

    // Flatten medial longitudinal wall facing the interhemispheric fissure
    const medialSide = x * sideSign < 0;
    if (medialSide) {
      x *= 0.22;
    }

    // Temporal lobe protrusion ventro-laterally
    const tempMask = Math.exp(-Math.pow((z - 0.08) / 0.55, 2)) * Math.exp(-Math.pow((y + 0.36) / 0.35, 2));
    if (!medialSide) {
      x += sideSign * tempMask * 0.24;
      y -= tempMask * 0.12;
    }

    // Sylvian fissure indentation above temporal lobe
    const sylvianMask = Math.exp(-Math.pow((z - 0.22) / 0.45, 2)) * Math.exp(-Math.pow((y + 0.08) / 0.14, 2));
    if (!medialSide) {
      x -= sideSign * sylvianMask * 0.11;
    }

    // Ventral base flattening above cerebellum in occipital zone
    if (z < -0.25 && y < -0.15) {
      y = -0.15 + (y + 0.15) * 0.45;
    }

    // Gyri/sulci cortical folding displacement
    const fold = gyriField(x * 1.45, y * 1.45, z * 1.25);
    const foldStrength = medialSide ? 0.015 : 0.052;
    _v3.set(x, y, z).normalize();
    x += _v3.x * fold * foldStrength;
    y += _v3.y * fold * foldStrength;
    z += _v3.z * fold * foldStrength;

    // Offset hemisphere laterally from midline fissure
    x += sideSign * 0.34;
    y += 0.18;

    pos.setXYZ(i, x, y, z);

    // Subtle vertex ambient occlusion in sulci grooves
    const ao = THREE.MathUtils.clamp(0.45 + fold * 0.45, 0.25, 1.0);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildCerebellumGeometry(sideSign) {
  const geo = new THREE.SphereGeometry(0.42, 42, 32);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 1.05;
    let y = pos.getY(i) * 0.72;
    let z = pos.getZ(i) * 0.92;
    // Fine horizontal cerebellar folia striations
    const folia = Math.sin(y * 36.0 + z * 8.0) * 0.02;
    x += folia * sideSign;
    z += folia;
    pos.setXYZ(i, x + sideSign * 0.34, y - 0.50, z - 0.68);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildBrainstemGeometry() {
  const pts = [
    new THREE.Vector2(0.01, -1.18),
    new THREE.Vector2(0.11, -1.08),
    new THREE.Vector2(0.14, -0.82), // Medulla
    new THREE.Vector2(0.22, -0.52), // Pons bulge
    new THREE.Vector2(0.19, -0.28),
    new THREE.Vector2(0.24, -0.05), // Midbrain / thalamus junction
    new THREE.Vector2(0.01, 0.02),
  ];
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.rotateX(0.24);
  geo.translate(0, -0.02, -0.18);
  geo.computeVertexNormals();
  return geo;
}

function createCorticalTexture(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0d2638';
  ctx.fillRect(0, 0, 256, 256);

  // Fine vascular micro-capillary & gyral shading pattern
  for (let i = 0; i < 90; i++) {
    const x0 = ((i * 73) % 256);
    const y0 = ((i * 137) % 256);
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(56, 189, 248, 0.14)' : 'rgba(16, 185, 129, 0.10)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo((x0 + 35) % 256, (y0 + 18) % 256, (x0 + 60) % 256, (y0 - 22 + 256) % 256, (x0 + 92) % 256, (y0 + 10) % 256);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

export function createBrainVisualizer(containerEl, initialOptions = {}) {
  const isSoftwareGl = detectSoftwareGl();
  const width = Math.max(280, containerEl.clientWidth || 640);
  const height = Math.max(260, containerEl.clientHeight || 440);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060b12, 0.045);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  camera.position.set(...CAMERA_PRESETS.perspective.pos);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);

  // Preserve any existing DOM HUD overlays inside containerEl while mounting canvas cleanly behind them
  const existingCanvas = containerEl.querySelector('canvas.brain-webgl-canvas');
  if (existingCanvas) existingCanvas.remove();
  renderer.domElement.className = 'brain-webgl-canvas';
  containerEl.prepend(renderer.domElement);

  // Procedural studio reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();

  // Three-point clinical studio lighting
  const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x082f49, 1.35);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xe0f2fe, 2.4);
  keyLight.position.set(4.5, 6.0, 4.0);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x06b6d4, 2.0);
  rimLight.position.set(-4.5, 1.5, -4.5);
  scene.add(rimLight);

  const focalLight = new THREE.PointLight(0x10b981, 2.2, 6.0);
  focalLight.position.set(-0.9, 0.3, 0.5);
  scene.add(focalLight);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.4;
  controls.maxDistance = 7.5;
  controls.target.set(...CAMERA_PRESETS.perspective.target);

  // Camera transition state
  let camAnim = null;
  controls.addEventListener('start', () => {
    camAnim = null; // User drag overrides preset animation immediately
  });

  // Shared shader uniforms for cortical heatmap & pulse wave
  const shaderUniforms = {
    uTime: { value: 0 },
    uHotspot: { value: new THREE.Vector3(-0.95, 0.18, 0.25) },
    uRisk: { value: initialOptions.riskLevel ?? 0.22 },
    uWaveSpeed: { value: 2.2 },
    uBaseColor: { value: new THREE.Color(0x0ea5e9) },
    uMidColor: { value: new THREE.Color(0xf59e0b) },
    uAlertColor: { value: new THREE.Color(0xf43f5e) },
  };

  const corticalTex = createCorticalTexture(renderer);

  const cortexMat = new THREE.MeshPhysicalMaterial({
    color: 0x164e63,
    emissive: 0x082f49,
    emissiveIntensity: 0.45,
    map: corticalTex,
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.12,
    clearcoat: 0.72,
    clearcoatRoughness: 0.18,
    sheen: 0.6,
    sheenColor: new THREE.Color(0x38bdf8),
    transparent: true,
    opacity: 0.90,
  });

  cortexMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shaderUniforms);
    shader.vertexShader =
      `varying vec3 vBrainPos;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvBrainPos = position;`,
      );

    shader.fragmentShader =
      `varying vec3 vBrainPos;\nuniform float uTime;\nuniform vec3 uHotspot;\nuniform float uRisk;\nuniform float uWaveSpeed;\nuniform vec3 uBaseColor;\nuniform vec3 uMidColor;\nuniform vec3 uAlertColor;\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float dHot = distance(vBrainPos, uHotspot);
        float spread = mix(0.45, 1.15, uRisk);
        float heat = exp(- (dHot * dHot) / (spread * spread * 0.55));
        float wave = 0.5 + 0.5 * sin(dHot * 10.5 - uTime * uWaveSpeed * (1.0 + uRisk * 1.4));
        float sulciMask = smoothstep(0.32, 0.85, vColor.r);
        vec3 thermal = mix(uBaseColor * 0.35, uMidColor, smoothstep(0.22, 0.62, heat));
        thermal = mix(thermal, uAlertColor, smoothstep(0.55, 0.95, heat * (0.55 + 0.65 * uRisk)));
        float pulseGlow = heat * (0.45 + 0.55 * wave) * (0.45 + uRisk * 1.15);
        totalEmissiveRadiance += thermal * (0.28 + pulseGlow) + uBaseColor * (1.0 - sulciMask) * 0.22;`,
      );
  };

  // Master Brain Group
  const brainGroup = new THREE.Group();
  scene.add(brainGroup);

  const leftGeo = buildHemisphereGeometry(-1);
  const rightGeo = buildHemisphereGeometry(1);
  const leftMesh = new THREE.Mesh(leftGeo, cortexMat);
  const rightMesh = new THREE.Mesh(rightGeo, cortexMat);
  brainGroup.add(leftMesh, rightMesh);

  // Outer Holographic Wireframe Contour (BioSync & Full Analysis style)
  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    wireframe: true,
    transparent: true,
    opacity: initialOptions.wireframe ? 0.26 : 0.08,
    depthWrite: false,
  });
  const leftWire = new THREE.Mesh(leftGeo, wireMat);
  const rightWire = new THREE.Mesh(rightGeo, wireMat);
  leftWire.scale.setScalar(1.015);
  rightWire.scale.setScalar(1.015);
  brainGroup.add(leftWire, rightWire);

  // Cerebellum & Brainstem (distinct roughness/finish)
  const cerebellumMat = new THREE.MeshStandardMaterial({
    color: 0x0f766e,
    emissive: 0x042f2e,
    emissiveIntensity: 0.45,
    roughness: 0.55,
    metalness: 0.08,
    transparent: true,
    opacity: 0.88,
  });
  const cerebLeft = new THREE.Mesh(buildCerebellumGeometry(-1), cerebellumMat);
  const cerebRight = new THREE.Mesh(buildCerebellumGeometry(1), cerebellumMat);
  const brainstem = new THREE.Mesh(buildBrainstemGeometry(), cerebellumMat);
  brainGroup.add(cerebLeft, cerebRight, brainstem);

  // Deep White-Matter Tractography Fibers (curved neural arcs inside hemispheres)
  const tractGroup = new THREE.Group();
  const tractMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const tractGeos = [];
  for (let i = 0; i < 14; i++) {
    const t = (i / 13) * 2 - 1;
    const zStart = t * 0.95;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.65, -0.05 + Math.abs(t) * 0.1, zStart),
      new THREE.Vector3(-0.25, 0.46 - Math.abs(t) * 0.12, zStart * 0.85),
      new THREE.Vector3(0.0, 0.34, zStart * 0.72),
      new THREE.Vector3(0.25, 0.46 - Math.abs(t) * 0.12, zStart * 0.85),
      new THREE.Vector3(0.65, -0.05 + Math.abs(t) * 0.1, zStart),
    ]);
    const tube = new THREE.TubeGeometry(curve, 24, 0.012, 6, false);
    tractGeos.push(tube);
    tractGroup.add(new THREE.Mesh(tube, tractMat));
  }
  brainGroup.add(tractGroup);

  // Synaptic Neural Particle Cloud
  const particleCount = 320;
  const particleGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(particleCount * 3);
  const pCol = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = Math.acos(1 - (2 * (i + 0.5)) / particleCount);
    const r = 0.68 + ((i * 29) % 100) / 220;
    pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta) * 0.88;
    pPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta) * 0.76 + 0.15;
    pPos[i * 3 + 2] = r * Math.cos(phi) * 1.15;

    _color.setHex(i % 5 === 0 ? 0xf59e0b : 0x22d3ee);
    pCol[i * 3] = _color.r;
    pCol[i * 3 + 1] = _color.g;
    pCol[i * 3 + 2] = _color.b;
  }
  particleGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  particleGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const particleMat = new THREE.PointsMaterial({
    size: 0.045,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const particleCloud = new THREE.Points(particleGeo, particleMat);
  brainGroup.add(particleCloud);

  // 10-20 EEG Electrodes (interactive raycasting layer)
  const electrodesGroup = new THREE.Group();
  brainGroup.add(electrodesGroup);
  const elCapGeo = new THREE.SphereGeometry(0.055, 16, 16);
  const elHaloGeo = new THREE.RingGeometry(0.072, 0.095, 24);
  const electrodeItems = [];

  for (const spec of ELECTRODE_SPECS) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.4,
    });
    const cap = new THREE.Mesh(elCapGeo, mat);
    cap.position.set(...spec.pos);
    cap.userData = { electrode: spec, metric: null };
    cap.layers.enable(1);

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(elHaloGeo, haloMat);
    halo.position.copy(cap.position);
    halo.lookAt(cap.position.clone().multiplyScalar(2));

    electrodesGroup.add(cap, halo);
    electrodeItems.push({ spec, cap, mat, halo, haloMat });
  }

  // Holographic Base Scanner Rings (BrainMed+ aesthetic)
  const baseGroup = new THREE.Group();
  baseGroup.position.set(0, -1.24, 0);
  scene.add(baseGroup);

  const ringOuterGeo = new THREE.RingGeometry(1.55, 1.58, 96);
  const ringOuterMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const ringOuter = new THREE.Mesh(ringOuterGeo, ringOuterMat);
  ringOuter.rotation.x = Math.PI / 2;

  const ringInnerGeo = new THREE.RingGeometry(1.12, 1.14, 72, 1, 0, Math.PI * 1.45);
  const ringInnerMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const ringInner = new THREE.Mesh(ringInnerGeo, ringInnerMat);
  ringInner.rotation.x = Math.PI / 2;
  baseGroup.add(ringOuter, ringInner);

  // Subtle Grid Horizon Ring
  const gridHelper = new THREE.PolarGridHelper(2.4, 12, 4, 64, 0x0e7490, 0x083344);
  gridHelper.position.y = -1.26;
  gridHelper.material.transparent = true;
  gridHelper.material.opacity = 0.25;
  scene.add(gridHelper);

  // Raycaster for interactive electrode inspection
  const raycaster = new THREE.Raycaster();
  raycaster.layers.set(1);
  const mouse = new THREE.Vector2();
  let hoveredId = null;
  let lastRayMs = 0;

  const updatePointer = (ev) => {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  };

  const onPointerMove = (ev) => {
    const now = performance.now();
    if (now - lastRayMs < 45) return;
    lastRayMs = now;
    updatePointer(ev);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(electrodeItems.map((e) => e.cap), false);
    const hit = hits[0]?.object?.userData?.electrode || null;
    const nextId = hit ? hit.id : null;
    if (nextId !== hoveredId) {
      hoveredId = nextId;
      renderer.domElement.style.cursor = hoveredId ? 'pointer' : 'grab';
      if (typeof initialOptions.onElectrodeHover === 'function') {
        const item = electrodeItems.find((e) => e.spec.id === hoveredId);
        initialOptions.onElectrodeHover(item ? { ...item.spec, metric: item.cap.userData.metric } : null);
      }
    }
  };

  const onClick = (ev) => {
    updatePointer(ev);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(electrodeItems.map((e) => e.cap), false);
    if (hits.length > 0) {
      const spec = hits[0].object.userData.electrode;
      const item = electrodeItems.find((e) => e.spec.id === spec.id);
      shaderUniforms.uHotspot.value.set(...spec.pos);
      focalLight.position.set(...spec.pos);
      if (typeof initialOptions.onElectrodeSelect === 'function') {
        initialOptions.onElectrodeSelect({ ...spec, metric: item?.cap.userData.metric || null });
      }
    }
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('click', onClick);

  const onContextLost = (e) => {
    e.preventDefault();
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);

  // Animation loop with Software WebGL pacing
  let frameId = 0;
  let disposed = false;
  let autoRotate = true;
  const clock = new THREE.Clock();

  function afterDraw(cb) {
    const gl = renderer.getContext();
    if (!gl || !gl.fenceSync) {
      frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 6);
      } else {
        gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 6);
  }

  function tick() {
    if (disposed) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    shaderUniforms.uTime.value = t;

    // Smooth camera preset interpolation
    if (camAnim) {
      const k = 5.5;
      camera.position.x = THREE.MathUtils.damp(camera.position.x, camAnim.pos[0], k, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, camAnim.pos[1], k, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, camAnim.pos[2], k, dt);
      controls.target.x = THREE.MathUtils.damp(controls.target.x, camAnim.target[0], k, dt);
      controls.target.y = THREE.MathUtils.damp(controls.target.y, camAnim.target[1], k, dt);
      controls.target.z = THREE.MathUtils.damp(controls.target.z, camAnim.target[2], k, dt);
      if (camera.position.distanceTo(_v3.set(...camAnim.pos)) < 0.02) {
        camAnim = null;
      }
    }

    if (autoRotate && !camAnim) {
      brainGroup.rotation.y += dt * 0.16;
    }

    ringInner.rotation.z = t * 0.45;
    ringOuter.rotation.z = -t * 0.15;
    particleCloud.rotation.y = Math.sin(t * 0.25) * 0.05;

    // Subtle breathing pulse on electrodes & focal light
    const risk = shaderUniforms.uRisk.value;
    focalLight.intensity = 1.6 + risk * 2.4 + Math.sin(t * (3.0 + risk * 4.0)) * 0.55;
    for (let i = 0; i < electrodeItems.length; i++) {
      const item = electrodeItems[i];
      const isHovered = item.spec.id === hoveredId;
      const metric = item.cap.userData.metric;
      const hasFlag = Boolean(metric?.screening_flags?.length || metric?.quality_problems?.length);
      const pulse = isHovered ? 1.45 : hasFlag ? 1.15 + Math.sin(t * 6.0 + i) * 0.25 : 1.0 + Math.sin(t * 2.5 + i) * 0.08;
      item.cap.scale.setScalar(pulse);
      item.halo.scale.setScalar(pulse * 1.12);
    }

    controls.update();
    renderer.render(scene, camera);

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }
  }

  tick();

  const onResize = () => {
    if (disposed || !containerEl.isConnected) return;
    const w = Math.max(280, containerEl.clientWidth || 640);
    const h = Math.max(260, containerEl.clientHeight || 440);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(containerEl);
  window.addEventListener('resize', onResize);

  return {
    setViewPreset(presetName) {
      const preset = CAMERA_PRESETS[presetName] || CAMERA_PRESETS.perspective;
      camAnim = { pos: [...preset.pos], target: [...preset.target] };
      if (presetName !== 'perspective') autoRotate = false;
    },
    zoom(factor) {
      _v3.copy(camera.position).sub(controls.target).multiplyScalar(factor);
      const len = THREE.MathUtils.clamp(_v3.length(), controls.minDistance, controls.maxDistance);
      _v3.normalize().multiplyScalar(len).add(controls.target);
      camAnim = { pos: [_v3.x, _v3.y, _v3.z], target: [controls.target.x, controls.target.y, controls.target.z] };
    },
    resetView() {
      autoRotate = true;
      brainGroup.rotation.set(0, 0, 0);
      camAnim = { pos: [...CAMERA_PRESETS.perspective.pos], target: [...CAMERA_PRESETS.perspective.target] };
    },
    setAutoRotate(enabled) {
      autoRotate = Boolean(enabled);
    },
    setWireframe(enabled) {
      wireMat.opacity = enabled ? 0.30 : 0.08;
      cortexMat.opacity = enabled ? 0.42 : 0.90;
    },
    setElectrodesVisible(visible) {
      electrodesGroup.visible = Boolean(visible);
    },
    setRiskLevel(level01, hotspotCoords) {
      const clamped = THREE.MathUtils.clamp(Number(level01) || 0, 0, 1);
      shaderUniforms.uRisk.value = clamped;
      if (Array.isArray(hotspotCoords) && hotspotCoords.length === 3) {
        shaderUniforms.uHotspot.value.set(hotspotCoords[0], hotspotCoords[1], hotspotCoords[2]);
        focalLight.position.set(hotspotCoords[0], hotspotCoords[1], hotspotCoords[2]);
      }
      focalLight.color.setHex(clamped >= 0.6 ? 0xf43f5e : clamped >= 0.35 ? 0xf59e0b : 0x10b981);
    },
    setChannels(channelList = []) {
      const byName = new Map(channelList.map((c) => [String(c.name || '').toUpperCase(), c]));
      let hottest = null;
      let maxScore = -1;

      for (const item of electrodeItems) {
        const key = item.spec.id.toUpperCase();
        // Map T7/T8 aliases to T3/T4
        const alias = key === 'T3' ? 'T7' : key === 'T4' ? 'T8' : null;
        const m = byName.get(key) || (alias ? byName.get(alias) : null) || null;
        item.cap.userData.metric = m;
        const hasFlag = Boolean(m?.screening_flags?.length);
        const hasFault = Boolean(m?.quality_problems?.length);
        const slow = Number(m?.slowing_ratio || 0);
        const trans = Number(m?.transients_per_min || 0);
        const score = (hasFlag ? 2 : 0) + slow * 0.4 + trans * 0.05;

        if (hasFlag || score > 1.5) {
          item.mat.color.setHex(0xf43f5e);
          item.mat.emissive.setHex(0xf43f5e);
          item.haloMat.color.setHex(0xf43f5e);
        } else if (hasFault || slow > 0.9) {
          item.mat.color.setHex(0xf59e0b);
          item.mat.emissive.setHex(0xf59e0b);
          item.haloMat.color.setHex(0xf59e0b);
        } else {
          item.mat.color.setHex(0x22d3ee);
          item.mat.emissive.setHex(0x06b6d4);
          item.haloMat.color.setHex(0x22d3ee);
        }

        if (m && score > maxScore) {
          maxScore = score;
          hottest = item.spec;
        }
      }

      if (hottest && maxScore > 0.5) {
        shaderUniforms.uHotspot.value.set(...hottest.pos);
        focalLight.position.set(...hottest.pos);
      }
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('click', onClick);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      leftGeo.dispose();
      rightGeo.dispose();
      cerebLeft.geometry.dispose();
      cerebRight.geometry.dispose();
      brainstem.geometry.dispose();
      tractGeos.forEach((g) => g.dispose());
      particleGeo.dispose();
      elCapGeo.dispose();
      elHaloGeo.dispose();
      ringOuterGeo.dispose();
      ringInnerGeo.dispose();
      corticalTex.dispose();
      envTex.dispose();
      cortexMat.dispose();
      wireMat.dispose();
      cerebellumMat.dispose();
      tractMat.dispose();
      particleMat.dispose();
      ringOuterMat.dispose();
      ringInnerMat.dispose();
      electrodeItems.forEach((e) => {
        e.mat.dispose();
        e.haloMat.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

// Render synchronized Sagittal / Coronal / Axial anatomical slice heatmaps (BioSync & Acme HFO style)
export function drawMultiPlanarSlices(canvases, focus = [-0.5, 0.2, 0.2], riskLevel = 0.22) {
  const planes = [
    { key: 'sag', label: 'SAG', fx: (focus[2] || 0) * 0.45, fy: -(focus[1] || 0) * 0.45 },
    { key: 'cor', label: 'COR', fx: (focus[0] || 0) * 0.45, fy: -(focus[1] || 0) * 0.45 },
    { key: 'axi', label: 'AXI', fx: (focus[0] || 0) * 0.45, fy: -(focus[2] || 0) * 0.45 },
  ];

  for (const p of planes) {
    const canvas = canvases[p.key];
    if (!canvas) continue;
    const size = 92;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#050a12';
    ctx.fillRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;

    // Anatomical outer skull / cortical outline
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.fillStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (p.key === 'sag') {
      ctx.ellipse(cx, cy - 2, 32, 26, 0, 0, Math.PI * 2);
    } else if (p.key === 'cor') {
      ctx.ellipse(cx, cy - 2, 27, 30, 0, 0, Math.PI * 2);
    } else {
      ctx.ellipse(cx, cy, 26, 33, 0, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();

    // Inner cortical gyri rings
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 1;
    for (let r = 0.52; r <= 0.85; r += 0.16) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, (p.key === 'sag' ? 30 : 25) * r, (p.key === 'axi' ? 31 : 26) * r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Midline fissure on COR / AXI
    if (p.key !== 'sag') {
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 30);
      ctx.lineTo(cx, cy + 30);
      ctx.stroke();
    }

    // Spectral thermal activity glow
    const hx = cx + p.fx * 28;
    const hy = cy + p.fy * 28;
    const grad = ctx.createRadialGradient(hx, hy, 1, hx, hy, 22);
    if (riskLevel >= 0.55) {
      grad.addColorStop(0, 'rgba(244, 63, 94, 0.92)');
      grad.addColorStop(0.45, 'rgba(245, 158, 11, 0.55)');
      grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    } else if (riskLevel >= 0.3) {
      grad.addColorStop(0, 'rgba(245, 158, 11, 0.85)');
      grad.addColorStop(0.5, 'rgba(16, 185, 129, 0.45)');
      grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
    } else {
      grad.addColorStop(0, 'rgba(16, 185, 129, 0.82)');
      grad.addColorStop(0.55, 'rgba(6, 182, 212, 0.4)');
      grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(4, 4, size - 8, size - 8);

    // Precision crosshairs
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.setLineDash([2, 2]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, 6);
    ctx.lineTo(hx, size - 6);
    ctx.moveTo(6, hy);
    ctx.lineTo(size - 6, hy);
    ctx.stroke();
    ctx.restore();

    // Label
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText(p.label, 7, 15);
  }
}
