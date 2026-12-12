// Futuristic Holographic 3D Brain Observatory & Multi-Planar Slice Renderer
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _color = new THREE.Color();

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

const CONNECTIVITY_PAIRS = [
  ['Fp1', 'F3'], ['F3', 'C3'], ['C3', 'P3'], ['P3', 'O1'],
  ['Fp1', 'F7'], ['F7', 'T3'], ['T3', 'O1'],
  ['Fp2', 'F4'], ['F4', 'C4'], ['C4', 'P4'], ['P4', 'O2'],
  ['Fp2', 'F8'], ['F8', 'T4'], ['T4', 'O2'],
  ['C3', 'C4'], ['T3', 'T4'], ['Fp1', 'Fp2'], ['O1', 'O2'],
];

const CAMERA_PRESETS = {
  perspective: { pos: [2.75, 1.15, 3.45], target: [0, 0.05, 0] },
  sagittal: { pos: [4.35, 0.22, 0.05], target: [0, 0.05, 0] },
  coronal: { pos: [0.02, 0.22, 4.35], target: [0, 0.05, 0] },
  axial: { pos: [0.02, 4.45, 0.05], target: [0, 0.0, 0] },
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

function gyriField(x, y, z) {
  const n1 = Math.sin(x * 7.8 + Math.cos(z * 6.4)) * Math.cos(y * 7.2 + Math.sin(x * 5.1));
  const n2 = Math.sin(z * 11.4 + y * 9.3) * Math.cos(x * 10.6 - z * 7.8) * 0.55;
  const n3 = Math.cos((x + y + z) * 15.2) * 0.22;
  return 1.0 - Math.abs(n1 + n2 + n3) * 1.15;
}

function buildHemisphereGeometry(sideSign) {
  const geo = new THREE.IcosahedronGeometry(1.0, 5);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const frontalTaper = z > 0 ? 1.0 - 0.18 * Math.pow(z, 1.4) : 1.0 - 0.1 * Math.pow(-z, 1.5);
    x *= 0.62 * frontalTaper;
    y *= 0.86;
    z *= 1.38;

    const medialSide = x * sideSign < 0;
    if (medialSide) x *= 0.22;

    const tempMask = Math.exp(-Math.pow((z - 0.08) / 0.55, 2)) * Math.exp(-Math.pow((y + 0.36) / 0.35, 2));
    if (!medialSide) {
      x += sideSign * tempMask * 0.24;
      y -= tempMask * 0.12;
    }

    const sylvianMask = Math.exp(-Math.pow((z - 0.22) / 0.45, 2)) * Math.exp(-Math.pow((y + 0.08) / 0.14, 2));
    if (!medialSide) x -= sideSign * sylvianMask * 0.11;

    if (z < -0.25 && y < -0.15) {
      y = -0.15 + (y + 0.15) * 0.45;
    }

    const fold = gyriField(x * 1.45, y * 1.45, z * 1.25);
    const foldStrength = medialSide ? 0.015 : 0.052;
    _v3.set(x, y, z).normalize();
    x += _v3.x * fold * foldStrength;
    y += _v3.y * fold * foldStrength;
    z += _v3.z * fold * foldStrength;

    x += sideSign * 0.34;
    y += 0.18;

    pos.setXYZ(i, x, y, z);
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
    new THREE.Vector2(0.14, -0.82),
    new THREE.Vector2(0.22, -0.52),
    new THREE.Vector2(0.19, -0.28),
    new THREE.Vector2(0.24, -0.05),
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
  ctx.fillStyle = '#091f30';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 110; i++) {
    const x0 = (i * 73) % 256;
    const y0 = (i * 137) % 256;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(34, 211, 238, 0.22)' : 'rgba(16, 185, 129, 0.14)';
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
  scene.fog = new THREE.FogExp2(0x040914, 0.042);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  camera.position.set(...CAMERA_PRESETS.perspective.pos);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);

  const existingCanvas = containerEl.querySelector('canvas.brain-webgl-canvas');
  if (existingCanvas) existingCanvas.remove();
  renderer.domElement.className = 'brain-webgl-canvas';
  containerEl.prepend(renderer.domElement);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();

  // Futuristic neon-clinical studio lighting
  const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x051c2e, 1.45);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xe0f2fe, 2.5);
  keyLight.position.set(4.5, 6.0, 4.0);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x22d3ee, 2.4);
  rimLight.position.set(-4.5, 1.8, -4.5);
  scene.add(rimLight);

  const backMagenta = new THREE.DirectionalLight(0x818cf8, 1.35);
  backMagenta.position.set(0, -3.5, -4.0);
  scene.add(backMagenta);

  const focalLight = new THREE.PointLight(0x10b981, 2.5, 6.5);
  focalLight.position.set(-0.9, 0.3, 0.5);
  scene.add(focalLight);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.3;
  controls.maxDistance = 7.6;
  controls.target.set(...CAMERA_PRESETS.perspective.target);

  let camAnim = null;
  controls.addEventListener('start', () => {
    camAnim = null;
  });

  const shaderUniforms = {
    uTime: { value: 0 },
    uHotspot: { value: new THREE.Vector3(-0.95, 0.18, 0.25) },
    uRisk: { value: initialOptions.riskLevel ?? 0.22 },
    uWaveSpeed: { value: 2.3 },
    uBaseColor: { value: new THREE.Color(0x0ea5e9) },
    uMidColor: { value: new THREE.Color(0xf59e0b) },
    uAlertColor: { value: new THREE.Color(0xf43f5e) },
    uHoloRim: { value: new THREE.Color(0x22d3ee) },
  };

  const corticalTex = createCorticalTexture(renderer);

  const cortexMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f3b52,
    emissive: 0x062338,
    emissiveIntensity: 0.48,
    map: corticalTex,
    vertexColors: true,
    roughness: 0.22,
    metalness: 0.18,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    sheen: 0.75,
    sheenColor: new THREE.Color(0x22d3ee),
    transparent: true,
    opacity: 0.88,
  });

  cortexMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shaderUniforms);
    shader.vertexShader =
      `varying vec3 vBrainPos;\nvarying vec3 vHoloNormal;\nvarying vec3 vHoloViewDir;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvBrainPos = position;\nvec4 holoMv = modelViewMatrix * vec4(position, 1.0);\nvHoloViewDir = normalize(-holoMv.xyz);\nvHoloNormal = normalize(normalMatrix * normal);`,
      );

    shader.fragmentShader =
      `varying vec3 vBrainPos;\nvarying vec3 vHoloNormal;\nvarying vec3 vHoloViewDir;\nuniform float uTime;\nuniform vec3 uHotspot;\nuniform float uRisk;\nuniform float uWaveSpeed;\nuniform vec3 uBaseColor;\nuniform vec3 uMidColor;\nuniform vec3 uAlertColor;\nuniform vec3 uHoloRim;\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float dHot = distance(vBrainPos, uHotspot);
        float spread = mix(0.45, 1.15, uRisk);
        float heat = exp(- (dHot * dHot) / (spread * spread * 0.55));
        float wave = 0.5 + 0.5 * sin(dHot * 11.0 - uTime * uWaveSpeed * (1.0 + uRisk * 1.4));
        float sulciMask = smoothstep(0.32, 0.85, vColor.r);
        vec3 thermal = mix(uBaseColor * 0.35, uMidColor, smoothstep(0.22, 0.62, heat));
        thermal = mix(thermal, uAlertColor, smoothstep(0.55, 0.95, heat * (0.55 + 0.65 * uRisk)));
        float pulseGlow = heat * (0.45 + 0.55 * wave) * (0.45 + uRisk * 1.15);

        // Volumetric Fresnel holographic rim
        float fresnel = pow(1.0 - clamp(abs(dot(normalize(vHoloNormal), normalize(vHoloViewDir))), 0.0, 1.0), 2.35);
        // Sweeping volumetric horizontal MRI laser plane
        float scanY = sin(uTime * 1.1) * 1.05;
        float scanBeam = exp(-pow((vBrainPos.y - scanY) * 13.0, 2.0));

        totalEmissiveRadiance +=
          thermal * (0.28 + pulseGlow) +
          uBaseColor * (1.0 - sulciMask) * 0.24 +
          uHoloRim * fresnel * 0.72 +
          uHoloRim * scanBeam * 0.55;`,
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

  // Outer Holographic Wireframe Shell
  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    wireframe: true,
    transparent: true,
    opacity: initialOptions.wireframe ? 0.30 : 0.11,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const leftWire = new THREE.Mesh(leftGeo, wireMat);
  const rightWire = new THREE.Mesh(rightGeo, wireMat);
  leftWire.scale.setScalar(1.018);
  rightWire.scale.setScalar(1.018);
  brainGroup.add(leftWire, rightWire);

  // Cerebellum & Brainstem
  const cerebellumMat = new THREE.MeshStandardMaterial({
    color: 0x0f766e,
    emissive: 0x064e3b,
    emissiveIntensity: 0.52,
    roughness: 0.45,
    metalness: 0.16,
    transparent: true,
    opacity: 0.88,
  });
  const cerebLeft = new THREE.Mesh(buildCerebellumGeometry(-1), cerebellumMat);
  const cerebRight = new THREE.Mesh(buildCerebellumGeometry(1), cerebellumMat);
  const brainstem = new THREE.Mesh(buildBrainstemGeometry(), cerebellumMat);
  brainGroup.add(cerebLeft, cerebRight, brainstem);

  // Deep White-Matter Tractography Fibers + Traveling Synaptic Pulses
  const tractGroup = new THREE.Group();
  const tractMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.48,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const tractCurves = [];
  const tractGeos = [];
  const pulseGeo = new THREE.SphereGeometry(0.025, 8, 8);
  const pulseMatCyan = new THREE.MeshBasicMaterial({
    color: 0x67e8f9,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pulseMatAmber = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const tractPulses = [];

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
    const tube = new THREE.TubeGeometry(curve, 24, 0.011, 6, false);
    tractCurves.push(curve);
    tractGeos.push(tube);
    tractGroup.add(new THREE.Mesh(tube, tractMat));

    const pulseMesh = new THREE.Mesh(pulseGeo, i % 4 === 0 ? pulseMatAmber : pulseMatCyan);
    tractGroup.add(pulseMesh);
    tractPulses.push({ mesh: pulseMesh, curve, phase: (i * 0.27) % 1, speed: 0.28 + (i % 3) * 0.09 });
  }
  brainGroup.add(tractGroup);

  // Synaptic Neural Particle Cloud + Ambient Holo-Dust Field
  const particleCount = 380;
  const particleGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(particleCount * 3);
  const pCol = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = Math.acos(1 - (2 * (i + 0.5)) / particleCount);
    const isOuterDust = i >= 300;
    const r = isOuterDust ? 1.85 + ((i * 19) % 100) / 85 : 0.68 + ((i * 29) % 100) / 220;
    pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta) * (isOuterDust ? 1.0 : 0.88);
    pPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta) * (isOuterDust ? 0.9 : 0.76) + 0.12;
    pPos[i * 3 + 2] = r * Math.cos(phi) * (isOuterDust ? 1.0 : 1.15);

    _color.setHex(i % 7 === 0 ? 0xf59e0b : i % 3 === 0 ? 0x818cf8 : 0x22d3ee);
    pCol[i * 3] = _color.r;
    pCol[i * 3 + 1] = _color.g;
    pCol[i * 3 + 2] = _color.b;
  }
  particleGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  particleGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const particleMat = new THREE.PointsMaterial({
    size: 0.042,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const particleCloud = new THREE.Points(particleGeo, particleMat);
  brainGroup.add(particleCloud);

  // 10-20 EEG Electrodes + Vertical Telemetry Stems + Inter-Electrode Connectivity Arcs
  const electrodesGroup = new THREE.Group();
  brainGroup.add(electrodesGroup);
  const elCapGeo = new THREE.SphereGeometry(0.052, 16, 16);
  const elHaloGeo = new THREE.RingGeometry(0.072, 0.098, 24);
  const elStemGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.14, 6);
  const elStemMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const electrodeItems = [];
  const specMap = new Map(ELECTRODE_SPECS.map((s) => [s.id, s]));

  for (const spec of ELECTRODE_SPECS) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.05,
      roughness: 0.2,
      metalness: 0.5,
    });
    const cap = new THREE.Mesh(elCapGeo, mat);
    cap.position.set(...spec.pos);
    cap.userData = { electrode: spec, metric: null };
    cap.layers.enable(1);

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(elHaloGeo, haloMat);
    halo.position.copy(cap.position);
    halo.lookAt(cap.position.clone().multiplyScalar(2));

    const stem = new THREE.Mesh(elStemGeo, elStemMat);
    _v3b.copy(cap.position).normalize();
    stem.position.copy(cap.position).addScaledVector(_v3b, 0.07);
    stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), _v3b);

    electrodesGroup.add(cap, halo, stem);
    electrodeItems.push({ spec, cap, mat, halo, haloMat });
  }

  // Functional Cortical Connectivity Arcs between 10-20 nodes
  const connArcMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const connArcGeos = [];
  for (const [aId, bId] of CONNECTIVITY_PAIRS) {
    const a = specMap.get(aId);
    const b = specMap.get(bId);
    if (!a || !b) continue;
    const va = new THREE.Vector3(...a.pos);
    const vb = new THREE.Vector3(...b.pos);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    mid.multiplyScalar(1.18);
    const arc = new THREE.CatmullRomCurve3([va, mid, vb]);
    const arcGeo = new THREE.TubeGeometry(arc, 14, 0.006, 5, false);
    connArcGeos.push(arcGeo);
    electrodesGroup.add(new THREE.Mesh(arcGeo, connArcMat));
  }

  // Futuristic 3D Gyroscopic Orbital Scanner Rings
  const gimbalGroup = new THREE.Group();
  scene.add(gimbalGroup);

  const gimbalRing1Geo = new THREE.TorusGeometry(1.78, 0.008, 8, 120);
  const gimbalRing2Geo = new THREE.TorusGeometry(1.96, 0.007, 8, 120, Math.PI * 1.35);
  const gimbalMat1 = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const gimbalMat2 = new THREE.MeshBasicMaterial({
    color: 0x818cf8,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const gimbalRing1 = new THREE.Mesh(gimbalRing1Geo, gimbalMat1);
  gimbalRing1.rotation.set(Math.PI * 0.38, 0.2, 0);
  const gimbalRing2 = new THREE.Mesh(gimbalRing2Geo, gimbalMat2);
  gimbalRing2.rotation.set(-Math.PI * 0.34, -0.35, 0);
  gimbalGroup.add(gimbalRing1, gimbalRing2);

  // Holographic Base Scanner Rings & Emitter Beam Cone
  const baseGroup = new THREE.Group();
  baseGroup.position.set(0, -1.26, 0);
  scene.add(baseGroup);

  const ringOuterGeo = new THREE.RingGeometry(1.58, 1.62, 96);
  const ringOuterMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const ringOuter = new THREE.Mesh(ringOuterGeo, ringOuterMat);
  ringOuter.rotation.x = Math.PI / 2;

  const ringInnerGeo = new THREE.RingGeometry(1.12, 1.15, 72, 1, 0, Math.PI * 1.45);
  const ringInnerMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.40,
    depthWrite: false,
  });
  const ringInner = new THREE.Mesh(ringInnerGeo, ringInnerMat);
  ringInner.rotation.x = Math.PI / 2;

  const beamConeGeo = new THREE.CylinderGeometry(1.58, 0.78, 0.95, 48, 1, true);
  const beamConeMat = new THREE.MeshBasicMaterial({
    color: 0x0ea5e9,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.065,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beamCone = new THREE.Mesh(beamConeGeo, beamConeMat);
  beamCone.position.y = 0.47;

  baseGroup.add(ringOuter, ringInner, beamCone);

  const gridHelper = new THREE.PolarGridHelper(2.45, 16, 5, 72, 0x22d3ee, 0x083344);
  gridHelper.position.y = -1.28;
  gridHelper.material.transparent = true;
  gridHelper.material.opacity = 0.28;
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
      brainGroup.rotation.y += dt * 0.18;
    }

    // Subtle levitation hover + orbital scanner ring rotation
    brainGroup.position.y = Math.sin(t * 1.15) * 0.025;
    ringInner.rotation.z = t * 0.5;
    ringOuter.rotation.z = -t * 0.18;
    gimbalRing1.rotation.z = t * 0.22;
    gimbalRing2.rotation.z = -t * 0.30;
    particleCloud.rotation.y = Math.sin(t * 0.25) * 0.08;

    // Traveling neural impulses along white-matter tracts
    const risk = shaderUniforms.uRisk.value;
    const speedBoost = 1 + risk * 1.5;
    for (let i = 0; i < tractPulses.length; i++) {
      const tp = tractPulses[i];
      const u = (tp.phase + t * tp.speed * speedBoost) % 1;
      tp.curve.getPointAt(u, tp.mesh.position);
    }

    connArcMat.opacity = 0.18 + 0.12 * Math.sin(t * 2.4) + risk * 0.14;
    focalLight.intensity = 1.8 + risk * 2.6 + Math.sin(t * (3.0 + risk * 4.0)) * 0.6;

    for (let i = 0; i < electrodeItems.length; i++) {
      const item = electrodeItems[i];
      const isHovered = item.spec.id === hoveredId;
      const metric = item.cap.userData.metric;
      const hasFlag = Boolean(metric?.screening_flags?.length || metric?.quality_problems?.length);
      const pulse = isHovered ? 1.48 : hasFlag ? 1.18 + Math.sin(t * 6.0 + i) * 0.25 : 1.0 + Math.sin(t * 2.6 + i) * 0.09;
      item.cap.scale.setScalar(pulse);
      item.halo.scale.setScalar(pulse * 1.18);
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
    setHoloGridVisible(visible) {
      const vis = Boolean(visible);
      gimbalGroup.visible = vis;
      baseGroup.visible = vis;
      gridHelper.visible = vis;
    },
    setWireframe(enabled) {
      wireMat.opacity = enabled ? 0.34 : 0.11;
      cortexMat.opacity = enabled ? 0.38 : 0.88;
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
      connArcGeos.forEach((g) => g.dispose());
      pulseGeo.dispose();
      elCapGeo.dispose();
      elHaloGeo.dispose();
      elStemGeo.dispose();
      gimbalRing1Geo.dispose();
      gimbalRing2Geo.dispose();
      ringOuterGeo.dispose();
      ringInnerGeo.dispose();
      beamConeGeo.dispose();
      particleGeo.dispose();
      corticalTex.dispose();
      envTex.dispose();
      cortexMat.dispose();
      wireMat.dispose();
      cerebellumMat.dispose();
      tractMat.dispose();
      pulseMatCyan.dispose();
      pulseMatAmber.dispose();
      elStemMat.dispose();
      connArcMat.dispose();
      gimbalMat1.dispose();
      gimbalMat2.dispose();
      particleMat.dispose();
      ringOuterMat.dispose();
      ringInnerMat.dispose();
      beamConeMat.dispose();
      electrodeItems.forEach((e) => {
        e.mat.dispose();
        e.haloMat.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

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

    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.fillStyle = '#0c1629';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (p.key === 'sag') ctx.ellipse(cx, cy - 2, 32, 26, 0, 0, Math.PI * 2);
    else if (p.key === 'cor') ctx.ellipse(cx, cy - 2, 27, 30, 0, 0, Math.PI * 2);
    else ctx.ellipse(cx, cy, 26, 33, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.28)';
    ctx.lineWidth = 1;
    for (let r = 0.52; r <= 0.85; r += 0.16) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, (p.key === 'sag' ? 30 : 25) * r, (p.key === 'axi' ? 31 : 26) * r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (p.key !== 'sag') {
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 30);
      ctx.lineTo(cx, cy + 30);
      ctx.stroke();
    }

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
      grad.addColorStop(0, 'rgba(34, 211, 238, 0.82)');
      grad.addColorStop(0.55, 'rgba(16, 185, 129, 0.4)');
      grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(4, 4, size - 8, size - 8);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.setLineDash([2, 2]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, 6);
    ctx.lineTo(hx, size - 6);
    ctx.moveTo(6, hy);
    ctx.lineTo(size - 6, hy);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText(p.label, 7, 15);
  }
}
