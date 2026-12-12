// Futuristic Holographic 3D Anatomical Heart & Live Heartbeat / Pacemaker Visualizer
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const _v3 = new THREE.Vector3();
const _color = new THREE.Color();

const HEART_CAMERA_PRESETS = {
  anterior: { pos: [0.35, 0.35, 4.15], target: [0, -0.05, 0] },
  left_lateral: { pos: [3.85, 0.45, 1.15], target: [0, -0.05, 0] },
  superior: { pos: [0.1, 4.05, 1.35], target: [0, 0.1, 0] },
  pacemaker: { pos: [-2.85, 0.75, 2.75], target: [-0.25, 0.15, 0] },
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

function createMyocardiumTexture(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#5c1022';
  ctx.fillRect(0, 0, 256, 256);

  // Diagonal myocardial helical muscle striations + micro-vasculature
  for (let i = 0; i < 160; i++) {
    const x0 = (i * 53) % 256;
    const y0 = (i * 97) % 256;
    ctx.strokeStyle = i % 4 === 0 ? 'rgba(251, 113, 133, 0.24)' : 'rgba(136, 19, 55, 0.32)';
    ctx.lineWidth = i % 5 === 0 ? 1.6 : 0.9;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo((x0 + 28) % 256, (y0 + 18) % 256, (x0 + 52) % 256, (y0 + 36) % 256, (x0 + 84) % 256, (y0 + 52) % 256);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

function buildLeftVentricleGeo() {
  const geo = new THREE.SphereGeometry(0.76, 44, 34);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Sculpt conical ventricular apex angled downward-left (+X in viewer's right / anatomical left)
    const apexT = THREE.MathUtils.clamp((0.5 - y) / 1.25, 0, 1);
    const taper = 1.0 - 0.56 * Math.pow(apexT, 1.55);
    x *= 0.88 * taper;
    z *= 0.92 * taper;
    y *= 1.28;

    // Slight muscular ridge along anterior interventricular groove
    const groove = Math.sin(y * 7.5 + z * 4.5) * 0.015;
    x += 0.24 + apexT * 0.22 + groove;
    y -= 0.22;
    z += 0.04;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildRightVentricleGeo() {
  const geo = new THREE.SphereGeometry(0.64, 40, 30);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const apexT = THREE.MathUtils.clamp((0.45 - y) / 1.15, 0, 1);
    const taper = 1.0 - 0.5 * Math.pow(apexT, 1.45);
    x *= 0.85 * taper;
    z *= 0.88 * taper;
    y *= 1.12;

    // Crescent wrap anteriorly to the anatomical right (-X in screen view)
    x -= 0.26 - apexT * 0.08;
    y -= 0.16;
    z += 0.22;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildAtriumGeo(sideSign, offsetX, offsetY, offsetZ) {
  const geo = new THREE.SphereGeometry(0.39, 32, 24);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 1.05;
    let y = pos.getY(i) * 0.92;
    let z = pos.getZ(i) * 0.95;
    // Auricle appendage flare
    const auricle = Math.exp(-Math.pow((x - sideSign * 0.24) / 0.22, 2)) * 0.09;
    x += sideSign * auricle + offsetX;
    y += offsetY;
    z += offsetZ;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildPacemakerCanGeo() {
  const shape = new THREE.Shape();
  const w = 0.24;
  const h = 0.30;
  const r = 0.07;
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.quadraticCurveTo(w, -h, w, -h + r);
  shape.lineTo(w, h - r);
  shape.quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h);
  shape.quadraticCurveTo(-w, h, -w, h - r);
  shape.lineTo(-w, -h + r);
  shape.quadraticCurveTo(-w, -h, -w + r, -h);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 4,
  });
  geo.center();
  return geo;
}

/**
 * Computes normalized ECG waveform sample at cardiac phase u in [0, 1)
 */
export function evaluateEcgCycle(u, rhythm = 'nsr') {
  const r = String(rhythm || 'nsr').toLowerCase();
  if (r === 'asystole' || r === 'loss_of_capture') {
    return 0.03 * Math.sin(u * Math.PI * 4) + (r === 'loss_of_capture' && u < 0.05 ? 0.55 : 0);
  }
  if (r === 'vfib') {
    return 0.42 * Math.sin(u * Math.PI * 14) + 0.25 * Math.cos(u * Math.PI * 23);
  }
  if (r === 'vtach') {
    return 0.85 * Math.sin(u * Math.PI * 6) * Math.exp(-Math.pow(((u * 3) % 1) - 0.5, 2) * 8);
  }

  // Standard P-QRS-T complex
  const p = 0.14 * Math.exp(-Math.pow((u - 0.12) / 0.036, 2));
  const q = -0.18 * Math.exp(-Math.pow((u - 0.225) / 0.014, 2));
  const rPeak = 1.0 * Math.exp(-Math.pow((u - 0.255) / 0.016, 2));
  const s = -0.26 * Math.exp(-Math.pow((u - 0.285) / 0.015, 2));
  const t = 0.26 * Math.exp(-Math.pow((u - 0.52) / 0.062, 2));
  const afibRipple = r === 'afib' ? 0.09 * Math.sin(u * Math.PI * 28) : 0;
  return p * (r === 'afib' ? 0.15 : 1) + q + rPeak + s + t + afibRipple;
}

export function createHeartVisualizer(containerEl, initialState = {}) {
  const isSoftwareGl = detectSoftwareGl();
  const width = Math.max(280, containerEl.clientWidth || 560);
  const height = Math.max(260, containerEl.clientHeight || 410);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x050914, 0.045);

  const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
  camera.position.set(...HEART_CAMERA_PRESETS.anterior.pos);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.26;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);

  const existingCanvas = containerEl.querySelector('canvas.heart-webgl-canvas');
  if (existingCanvas) existingCanvas.remove();
  renderer.domElement.className = 'heart-webgl-canvas';
  containerEl.prepend(renderer.domElement);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();

  // Warm key + cool sky/crimson rim + focal cardiac point light
  const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x2c0914, 1.35);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff1f2, 2.55);
  keyLight.position.set(3.8, 5.2, 4.4);
  scene.add(keyLight);

  const rimCyan = new THREE.DirectionalLight(0x22d3ee, 2.1);
  rimCyan.position.set(-4.5, 1.8, -3.5);
  scene.add(rimCyan);

  const backCrimson = new THREE.DirectionalLight(0xf43f5e, 1.65);
  backCrimson.position.set(1.5, -3.5, -4.0);
  scene.add(backCrimson);

  const beatLight = new THREE.PointLight(0xfb7185, 2.2, 6.0);
  beatLight.position.set(0.2, 0.1, 1.2);
  scene.add(beatLight);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.2;
  controls.maxDistance = 7.4;
  controls.target.set(...HEART_CAMERA_PRESETS.anterior.target);

  let camAnim = null;
  controls.addEventListener('start', () => {
    camAnim = null;
  });

  // Live cardiac telemetry state
  const state = {
    bpm: Number(initialState.bpm) > 0 ? Number(initialState.bpm) : 72,
    rhythm: String(initialState.rhythm || 'nsr').toLowerCase(),
    severity: String(initialState.severity || 'nominal').toLowerCase(),
    pacemakerActive: Boolean(initialState.pacemakerActive),
    pacemakerMode: initialState.pacemakerMode || null,
    pacingPct: initialState.pacingPct ?? null,
    leadImpedanceOhm: initialState.leadImpedanceOhm ?? null,
    shockDelivered: Boolean(initialState.shockDelivered),
    captureLoss: Boolean(initialState.captureLoss),
    wireframe: Boolean(initialState.wireframe),
    showConduction: initialState.showConduction !== false,
    showHoloGrid: initialState.showHoloGrid !== false,
  };

  const myoUniforms = {
    uTime: { value: 0 },
    uSystole: { value: 0 },
    uExcitationY: { value: 0.4 },
    uAlertMix: { value: 0 },
  };

  const myoTex = createMyocardiumTexture(renderer);

  const myocardiumMat = new THREE.MeshPhysicalMaterial({
    color: 0xb91c3c,
    emissive: 0x450a18,
    emissiveIntensity: 0.55,
    map: myoTex,
    roughness: 0.28,
    metalness: 0.08,
    clearcoat: 0.92,
    clearcoatRoughness: 0.14,
    sheen: 0.65,
    sheenColor: new THREE.Color(0xfb7185),
    transparent: true,
    opacity: 0.94,
  });

  myocardiumMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, myoUniforms);
    shader.vertexShader =
      `varying vec3 vHeartPos;\nvarying vec3 vHeartNorm;\nvarying vec3 vHeartView;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvHeartPos = position;\nvec4 hMv = modelViewMatrix * vec4(position, 1.0);\nvHeartView = normalize(-hMv.xyz);\nvHeartNorm = normalize(normalMatrix * normal);`,
      );
    shader.fragmentShader =
      `varying vec3 vHeartPos;\nvarying vec3 vHeartNorm;\nvarying vec3 vHeartView;\nuniform float uTime;\nuniform float uSystole;\nuniform float uExcitationY;\nuniform float uAlertMix;\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float fresnel = pow(1.0 - clamp(abs(dot(normalize(vHeartNorm), normalize(vHeartView))), 0.0, 1.0), 2.3);
        float waveBand = exp(-pow((vHeartPos.y - uExcitationY) * 5.2, 2.0));
        vec3 holoCol = mix(vec3(0.13, 0.83, 0.93), vec3(0.98, 0.25, 0.37), uAlertMix);
        totalEmissiveRadiance +=
          vec3(0.95, 0.22, 0.36) * (0.14 + uSystole * 0.42) +
          holoCol * fresnel * (0.45 + uAlertMix * 0.45) +
          vec3(0.4, 0.92, 1.0) * waveBand * (0.28 + uSystole * 0.55);`,
      );
  };

  const atriumMat = myocardiumMat.clone();
  atriumMat.color.setHex(0x9f1239);
  atriumMat.roughness = 0.34;

  const aortaMat = new THREE.MeshPhysicalMaterial({
    color: 0xe11d48,
    emissive: 0x4c0519,
    emissiveIntensity: 0.45,
    roughness: 0.32,
    metalness: 0.06,
    clearcoat: 0.78,
    transparent: true,
    opacity: 0.92,
  });

  const venousMat = new THREE.MeshPhysicalMaterial({
    color: 0x0284c7,
    emissive: 0x082f49,
    emissiveIntensity: 0.52,
    roughness: 0.34,
    metalness: 0.12,
    clearcoat: 0.75,
    transparent: true,
    opacity: 0.9,
  });

  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    wireframe: true,
    transparent: true,
    opacity: state.wireframe ? 0.34 : 0.08,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Master Cardiac Group
  const heartGroup = new THREE.Group();
  scene.add(heartGroup);

  // 1-2. Left & Right Ventricles
  const lvGeo = buildLeftVentricleGeo();
  const rvGeo = buildRightVentricleGeo();
  const lvMesh = new THREE.Mesh(lvGeo, myocardiumMat);
  const rvMesh = new THREE.Mesh(rvGeo, myocardiumMat);
  lvMesh.userData = { part: 'Left Ventricle (LV)', info: 'Systemic pumping chamber · Ejects oxygenated blood into Aorta' };
  rvMesh.userData = { part: 'Right Ventricle (RV)', info: 'Pulmonary pumping chamber · Pacemaker ventricular lead target' };
  lvMesh.layers.enable(1);
  rvMesh.layers.enable(1);

  const lvWire = new THREE.Mesh(lvGeo, wireMat);
  const rvWire = new THREE.Mesh(rvGeo, wireMat);
  lvWire.scale.setScalar(1.015);
  rvWire.scale.setScalar(1.015);

  const ventriclePivot = new THREE.Group();
  ventriclePivot.add(lvMesh, rvMesh, lvWire, rvWire);
  heartGroup.add(ventriclePivot);

  // 3-4. Left & Right Atria
  const laGeo = buildAtriumGeo(1, 0.34, 0.52, -0.14);
  const raGeo = buildAtriumGeo(-1, -0.36, 0.46, 0.06);
  const laMesh = new THREE.Mesh(laGeo, atriumMat);
  const raMesh = new THREE.Mesh(raGeo, atriumMat);
  laMesh.userData = { part: 'Left Atrium (LA)', info: 'Receives oxygenated pulmonary venous blood' };
  raMesh.userData = { part: 'Right Atrium (RA)', info: 'Houses SA Node natural pacemaker · Venous return chamber' };
  laMesh.layers.enable(1);
  raMesh.layers.enable(1);

  const atriaPivot = new THREE.Group();
  atriaPivot.add(laMesh, raMesh);
  heartGroup.add(atriaPivot);

  // 5. Aortic Arch + Ascending/Descending Aorta & Supra-aortic branches
  const aortaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.10, 0.38, 0.02),
    new THREE.Vector3(0.02, 0.88, 0.08),
    new THREE.Vector3(0.18, 1.24, -0.02),
    new THREE.Vector3(0.32, 1.12, -0.26),
    new THREE.Vector3(0.28, 0.45, -0.44),
    new THREE.Vector3(0.24, -0.65, -0.46),
  ]);
  const aortaGeo = new THREE.TubeGeometry(aortaCurve, 44, 0.165, 18, false);
  const aortaMesh = new THREE.Mesh(aortaGeo, aortaMat);
  aortaMesh.userData = { part: 'Aortic Arch', info: 'Main systemic arterial outflow driven by LV systole' };
  aortaMesh.layers.enable(1);

  const branchGeos = [
    new THREE.CatmullRomCurve3([new THREE.Vector3(0.05, 1.18, 0.04), new THREE.Vector3(-0.04, 1.48, 0.08)]),
    new THREE.CatmullRomCurve3([new THREE.Vector3(0.16, 1.23, -0.02), new THREE.Vector3(0.18, 1.54, -0.01)]),
    new THREE.CatmullRomCurve3([new THREE.Vector3(0.26, 1.19, -0.11), new THREE.Vector3(0.36, 1.49, -0.14)]),
  ].map((c) => new THREE.TubeGeometry(c, 12, 0.052, 10, false));
  const vesselOutflowGroup = new THREE.Group();
  vesselOutflowGroup.add(aortaMesh, ...branchGeos.map((g) => new THREE.Mesh(g, aortaMat)));

  // 6. Pulmonary Trunk & Left/Right Pulmonary Arteries
  const pulmMainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 0.34, 0.24),
    new THREE.Vector3(-0.04, 0.72, 0.22),
    new THREE.Vector3(0.06, 0.92, 0.08),
    new THREE.Vector3(0.38, 0.88, -0.08),
  ]);
  const pulmRightCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.04, 0.88, 0.10),
    new THREE.Vector3(-0.34, 0.84, -0.05),
    new THREE.Vector3(-0.56, 0.78, -0.16),
  ]);
  const pulmMainGeo = new THREE.TubeGeometry(pulmMainCurve, 28, 0.125, 14, false);
  const pulmRightGeo = new THREE.TubeGeometry(pulmRightCurve, 20, 0.095, 12, false);
  const pulmMainMesh = new THREE.Mesh(pulmMainGeo, venousMat);
  pulmMainMesh.userData = { part: 'Pulmonary Trunk', info: 'Carries deoxygenated blood from RV to lungs' };
  pulmMainMesh.layers.enable(1);
  vesselOutflowGroup.add(pulmMainMesh, new THREE.Mesh(pulmRightGeo, venousMat));
  heartGroup.add(vesselOutflowGroup);

  // 7. Superior & Inferior Vena Cava
  const svcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.36, 0.62, 0.02),
    new THREE.Vector3(-0.38, 1.02, -0.02),
    new THREE.Vector3(-0.36, 1.38, -0.04),
  ]);
  const ivcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.36, 0.25, -0.08),
    new THREE.Vector3(-0.36, -0.32, -0.18),
    new THREE.Vector3(-0.34, -0.78, -0.22),
  ]);
  const svcGeo = new THREE.TubeGeometry(svcCurve, 18, 0.115, 12, false);
  const ivcGeo = new THREE.TubeGeometry(ivcCurve, 18, 0.115, 12, false);
  const svcMesh = new THREE.Mesh(svcGeo, venousMat);
  svcMesh.userData = { part: 'Superior Vena Cava', info: 'Venous return to Right Atrium · Pacemaker lead entry path' };
  svcMesh.layers.enable(1);
  heartGroup.add(svcMesh, new THREE.Mesh(ivcGeo, venousMat));

  // 8. Coronary Artery Network on Epicardial Surface
  const coronaryMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 0.72,
    roughness: 0.25,
    metalness: 0.2,
  });
  const coronaryCurves = [
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.08, 0.36, 0.44),
      new THREE.Vector3(0.05, 0.08, 0.64),
      new THREE.Vector3(0.16, -0.34, 0.60),
      new THREE.Vector3(0.32, -0.74, 0.38),
      new THREE.Vector3(0.42, -0.96, 0.14),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.10, 0.34, 0.42),
      new THREE.Vector3(0.56, 0.20, 0.46),
      new THREE.Vector3(0.84, -0.08, 0.22),
      new THREE.Vector3(0.76, -0.44, -0.14),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.18, 0.32, 0.42),
      new THREE.Vector3(-0.56, 0.14, 0.44),
      new THREE.Vector3(-0.68, -0.22, 0.24),
      new THREE.Vector3(-0.36, -0.62, 0.12),
    ]),
  ];
  const coronaryGeos = coronaryCurves.map((c) => new THREE.TubeGeometry(c, 28, 0.022, 8, false));
  const coronaryGroup = new THREE.Group();
  coronaryGeos.forEach((g) => coronaryGroup.add(new THREE.Mesh(g, coronaryMat)));
  heartGroup.add(coronaryGroup);

  // 9. Cardiac Electrical Conduction Network (SA Node -> AV Node -> Bundle Branches -> Purkinje)
  const conductionGroup = new THREE.Group();
  const condPathMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const condNodeGeo = new THREE.SphereGeometry(0.055, 16, 16);
  const pulseDotGeo = new THREE.SphereGeometry(0.046, 12, 12);

  const saMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.95 });
  const avMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.95 });
  const hisMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });

  const saNode = new THREE.Mesh(condNodeGeo, saMat);
  saNode.position.set(-0.48, 0.64, 0.28);
  saNode.userData = { part: 'SA Node (Sinoatrial)', info: 'Primary cardiac pacemaker · Fires at live BPM rate' };
  saNode.layers.enable(1);

  const avNode = new THREE.Mesh(condNodeGeo, avMat);
  avNode.position.set(-0.10, 0.24, 0.28);
  avNode.userData = { part: 'AV Node', info: 'Atrioventricular conduction relay before QRS contraction' };
  avNode.layers.enable(1);

  const condPaths = [
    new THREE.CatmullRomCurve3([saNode.position.clone(), new THREE.Vector3(-0.32, 0.48, 0.34), avNode.position.clone()]),
    new THREE.CatmullRomCurve3([avNode.position.clone(), new THREE.Vector3(0.04, 0.02, 0.34), new THREE.Vector3(0.24, -0.45, 0.38), new THREE.Vector3(0.46, -0.92, 0.18)]),
    new THREE.CatmullRomCurve3([avNode.position.clone(), new THREE.Vector3(-0.08, -0.06, 0.38), new THREE.Vector3(-0.22, -0.48, 0.36), new THREE.Vector3(-0.18, -0.82, 0.22)]),
  ];
  const condPathGeos = condPaths.map((c) => new THREE.TubeGeometry(c, 22, 0.013, 6, false));
  condPathGeos.forEach((g) => conductionGroup.add(new THREE.Mesh(g, condPathMat)));

  const impulseA = new THREE.Mesh(pulseDotGeo, hisMat);
  const impulseL = new THREE.Mesh(pulseDotGeo, hisMat);
  const impulseR = new THREE.Mesh(pulseDotGeo, hisMat);
  conductionGroup.add(saNode, avNode, impulseA, impulseL, impulseR);
  heartGroup.add(conductionGroup);

  // 10. Implantable Pacemaker / ICD Pulse Generator + Endocardial Lead
  const pacemakerGroup = new THREE.Group();
  const pmCanGeo = buildPacemakerCanGeo();
  const pmCanMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    metalness: 0.94,
    roughness: 0.16,
    anisotropy: 0.75,
    clearcoat: 0.6,
  });
  const pmHeaderGeo = new THREE.BoxGeometry(0.28, 0.10, 0.10);
  const pmHeaderMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    roughness: 0.18,
    metalness: 0.1,
    transparent: true,
    opacity: 0.72,
  });

  const pmCan = new THREE.Mesh(pmCanGeo, pmCanMat);
  pmCan.position.set(-1.32, 0.88, -0.08);
  pmCan.rotation.z = -0.18;
  pmCan.userData = { part: 'Pacemaker / ICD Pulse Generator', info: 'Connected cardiac pacing generator & lead impedance monitor' };
  pmCan.layers.enable(1);

  const pmHeader = new THREE.Mesh(pmHeaderGeo, pmHeaderMat);
  pmHeader.position.set(-1.26, 1.21, -0.08);
  pmHeader.rotation.z = -0.18;

  const pmLeadCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.24, 1.24, -0.06),
    new THREE.Vector3(-0.78, 1.38, -0.04),
    new THREE.Vector3(-0.38, 1.18, -0.02),
    new THREE.Vector3(-0.36, 0.56, 0.04),
    new THREE.Vector3(-0.24, 0.12, 0.18),
    new THREE.Vector3(-0.20, -0.52, 0.24),
  ]);
  const pmLeadGeo = new THREE.TubeGeometry(pmLeadCurve, 36, 0.018, 8, false);
  const pmLeadMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x0284c7,
    emissiveIntensity: 0.45,
    roughness: 0.3,
    metalness: 0.7,
  });
  const pmLeadMesh = new THREE.Mesh(pmLeadGeo, pmLeadMat);
  pmLeadMesh.userData = { part: 'Endocardial Pacing Lead', info: 'Transvenous SVC -> RA -> RV apex electrode tip' };
  pmLeadMesh.layers.enable(1);

  const pmTipGeo = new THREE.SphereGeometry(0.056, 14, 14);
  const pmTipMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pmTip = new THREE.Mesh(pmTipGeo, pmTipMat);
  pmTip.position.set(-0.20, -0.52, 0.24);

  pacemakerGroup.add(pmCan, pmHeader, pmLeadMesh, pmTip);
  pacemakerGroup.visible = state.pacemakerActive;
  heartGroup.add(pacemakerGroup);

  // Holographic Orbital Rings & Base Scanner Platform
  const holoGroup = new THREE.Group();
  scene.add(holoGroup);

  const orbitRingGeo = new THREE.TorusGeometry(1.66, 0.008, 8, 110);
  const orbitRingMat = new THREE.MeshBasicMaterial({
    color: 0xf43f5e,
    transparent: true,
    opacity: 0.26,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const orbitRing = new THREE.Mesh(orbitRingGeo, orbitRingMat);
  orbitRing.rotation.set(Math.PI * 0.36, 0.25, 0);

  const baseRingGeo = new THREE.RingGeometry(1.36, 1.40, 84);
  const baseRingMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const baseRing = new THREE.Mesh(baseRingGeo, baseRingMat);
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = -1.24;

  const gridHelper = new THREE.PolarGridHelper(2.15, 16, 4, 64, 0x22d3ee, 0x1e293b);
  gridHelper.position.y = -1.25;
  gridHelper.material.transparent = true;
  gridHelper.material.opacity = 0.24;

  holoGroup.add(orbitRing, baseRing, gridHelper);
  holoGroup.visible = state.showHoloGrid;

  // Raycaster for interactive anatomical / pacemaker part inspection
  const raycaster = new THREE.Raycaster();
  raycaster.layers.set(1);
  const mouse = new THREE.Vector2();
  const pickTargets = [lvMesh, rvMesh, laMesh, raMesh, aortaMesh, pulmMainMesh, svcMesh, saNode, avNode, pmCan, pmLeadMesh];
  let hoveredPart = null;
  let lastRayMs = 0;

  const updatePointer = (ev) => {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  };

  const onPointerMove = (ev) => {
    const now = performance.now();
    if (now - lastRayMs < 48) return;
    lastRayMs = now;
    updatePointer(ev);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(pickTargets, false).filter((h) => h.object.visible && h.object.parent?.visible !== false);
    const hit = hits[0]?.object?.userData || null;
    const nextName = hit?.part || null;
    if (nextName !== hoveredPart) {
      hoveredPart = nextName;
      renderer.domElement.style.cursor = hoveredPart ? 'pointer' : 'grab';
      if (typeof initialState.onPartHover === 'function') {
        initialState.onPartHover(hit);
      }
    }
  };

  const onClick = (ev) => {
    updatePointer(ev);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(pickTargets, false).filter((h) => h.object.visible && h.object.parent?.visible !== false);
    if (hits.length > 0 && typeof initialState.onPartSelect === 'function') {
      initialState.onPartSelect(hits[0].object.userData);
    }
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('click', onClick);

  const onContextLost = (e) => e.preventDefault();
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);

  let frameId = 0;
  let disposed = false;
  let autoRotate = true;
  let beatPhase = 0;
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
      const stateSync = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (stateSync === gl.UNSIGNALED) {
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
      heartGroup.rotation.y += dt * 0.22;
    }

    // Advance physiological cardiac phase strictly by live BPM
    const effectiveBpm = THREE.MathUtils.clamp(state.bpm || 72, 20, 240);
    const beatHz = state.rhythm === 'asystole' ? 0.25 : effectiveBpm / 60;
    const afibJitter = state.rhythm === 'afib' ? 1 + 0.25 * Math.sin(t * 7.3) : 1;
    beatPhase = (beatPhase + dt * beatHz * afibJitter) % 1;

    // 2-stage physiological contraction: Atrial systole (0.04..0.18), Ventricular systole Lub (0.20..0.44), Diastolic Dub recoil (0.48..0.64)
    let atrialSqueeze = 0;
    let ventSqueeze = 0;
    let vesselPulse = 0;

    if (state.rhythm === 'vfib') {
      atrialSqueeze = 0.04 * Math.sin(t * 28);
      ventSqueeze = 0.05 * Math.sin(t * 34);
      vesselPulse = 0.01;
    } else if (state.rhythm === 'asystole') {
      atrialSqueeze = 0.01 * Math.sin(t * 3);
      ventSqueeze = 0.005 * Math.sin(t * 3);
      vesselPulse = 0;
    } else {
      atrialSqueeze = Math.exp(-Math.pow((beatPhase - 0.12) / 0.055, 2));
      const lub = Math.exp(-Math.pow((beatPhase - 0.28) / 0.065, 2));
      const dub = 0.35 * Math.exp(-Math.pow((beatPhase - 0.49) / 0.055, 2));
      ventSqueeze = Math.min(1, lub + dub);
      vesselPulse = Math.exp(-Math.pow((beatPhase - 0.34) / 0.08, 2));
    }

    // Apply physical volumetric contractions (conservation-like X/Z squeeze + slight elongation/torsion)
    const vScaleXZ = 1.0 - ventSqueeze * 0.115;
    const vScaleY = 1.0 - ventSqueeze * 0.055;
    ventriclePivot.scale.set(vScaleXZ, vScaleY, vScaleXZ);
    ventriclePivot.rotation.y = ventSqueeze * 0.055;

    const aScale = 1.0 - atrialSqueeze * 0.12;
    atriaPivot.scale.set(aScale, 1.0 - atrialSqueeze * 0.06, aScale);

    const outScale = 1.0 + vesselPulse * 0.065;
    vesselOutflowGroup.scale.set(outScale, 1.0 + vesselPulse * 0.02, outScale);

    // Shader excitation wave & hemodynamic color shift
    const alertMix = state.severity === 'lethal' ? 1.0 : state.severity === 'warning' ? 0.55 : 0.0;
    myoUniforms.uTime.value = t;
    myoUniforms.uSystole.value = ventSqueeze;
    myoUniforms.uAlertMix.value = alertMix;
    myoUniforms.uExcitationY.value = THREE.MathUtils.lerp(0.62, -0.95, THREE.MathUtils.clamp((beatPhase - 0.12) / 0.35, 0, 1));

    // Animate electrical impulses along SA -> AV -> Bundle Branches
    conductionGroup.visible = state.showConduction;
    if (state.showConduction) {
      const saScale = 1 + atrialSqueeze * 0.9;
      saNode.scale.setScalar(saScale);
      avNode.scale.setScalar(1 + Math.exp(-Math.pow((beatPhase - 0.20) / 0.04, 2)) * 0.85);

      const uAtria = THREE.MathUtils.clamp(beatPhase / 0.20, 0, 1);
      condPaths[0].getPointAt(uAtria, impulseA.position);
      impulseA.visible = beatPhase <= 0.24;

      const uVent = THREE.MathUtils.clamp((beatPhase - 0.20) / 0.28, 0, 1);
      condPaths[1].getPointAt(uVent, impulseL.position);
      condPaths[2].getPointAt(uVent, impulseR.position);
      const showVentImpulse = beatPhase >= 0.19 && beatPhase <= 0.52;
      impulseL.visible = showVentImpulse;
      impulseR.visible = showVentImpulse;
    }

    // Pacemaker lead tip electrical pacing spark
    pacemakerGroup.visible = state.pacemakerActive;
    if (state.pacemakerActive) {
      const paceFlash = Math.exp(-Math.pow((beatPhase - 0.22) / 0.04, 2));
      pmTip.scale.setScalar(0.9 + paceFlash * 1.65);
      if (state.captureLoss || state.shockDelivered) {
        pmTipMat.color.setHex(0xf43f5e);
        pmLeadMat.emissive.setHex(0xf43f5e);
      } else {
        pmTipMat.color.setHex(0x22d3ee);
        pmLeadMat.emissive.setHex(0x0284c7);
      }
    }

    beatLight.intensity = 1.6 + ventSqueeze * 2.4 + alertMix * 1.4;
    beatLight.color.setHex(state.severity === 'lethal' ? 0xf43f5e : state.severity === 'warning' ? 0xf59e0b : 0xfb7185);
    orbitRing.rotation.z = t * 0.28;
    baseRing.rotation.z = -t * 0.22;

    if (typeof initialState.onBeatFrame === 'function') {
      initialState.onBeatFrame(beatPhase, state);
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
    const w = Math.max(280, containerEl.clientWidth || 560);
    const h = Math.max(260, containerEl.clientHeight || 410);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(containerEl);
  window.addEventListener('resize', onResize);

  return {
    setTelemetry(next = {}) {
      if (next.bpm != null && Number.isFinite(Number(next.bpm))) {
        state.bpm = THREE.MathUtils.clamp(Number(next.bpm), 20, 240);
      }
      if (next.rhythm !== undefined) {
        state.rhythm = String(next.rhythm || 'nsr').toLowerCase();
      }
      if (next.severity !== undefined) {
        state.severity = String(next.severity || 'nominal').toLowerCase();
      }
      if (next.pacemakerActive !== undefined) {
        state.pacemakerActive = Boolean(next.pacemakerActive);
      }
      if (next.pacemakerMode !== undefined) state.pacemakerMode = next.pacemakerMode;
      if (next.pacingPct !== undefined) state.pacingPct = next.pacingPct;
      if (next.leadImpedanceOhm !== undefined) state.leadImpedanceOhm = next.leadImpedanceOhm;
      if (next.shockDelivered !== undefined) state.shockDelivered = Boolean(next.shockDelivered);
      if (next.captureLoss !== undefined) state.captureLoss = Boolean(next.captureLoss);
    },
    setViewPreset(presetName) {
      const preset = HEART_CAMERA_PRESETS[presetName] || HEART_CAMERA_PRESETS.anterior;
      camAnim = { pos: [...preset.pos], target: [...preset.target] };
      if (presetName !== 'anterior') autoRotate = false;
    },
    zoom(factor) {
      _v3.copy(camera.position).sub(controls.target).multiplyScalar(factor);
      const len = THREE.MathUtils.clamp(_v3.length(), controls.minDistance, controls.maxDistance);
      _v3.normalize().multiplyScalar(len).add(controls.target);
      camAnim = { pos: [_v3.x, _v3.y, _v3.z], target: [controls.target.x, controls.target.y, controls.target.z] };
    },
    resetView() {
      autoRotate = true;
      heartGroup.rotation.set(0, 0, 0);
      camAnim = { pos: [...HEART_CAMERA_PRESETS.anterior.pos], target: [...HEART_CAMERA_PRESETS.anterior.target] };
    },
    setWireframe(enabled) {
      state.wireframe = Boolean(enabled);
      wireMat.opacity = state.wireframe ? 0.36 : 0.08;
      myocardiumMat.opacity = state.wireframe ? 0.42 : 0.94;
      atriumMat.opacity = state.wireframe ? 0.42 : 0.92;
    },
    setConductionVisible(visible) {
      state.showConduction = Boolean(visible);
    },
    setPacemakerVisible(visible) {
      state.pacemakerActive = Boolean(visible);
    },
    setHoloGridVisible(visible) {
      state.showHoloGrid = Boolean(visible);
      holoGroup.visible = state.showHoloGrid;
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

      lvGeo.dispose();
      rvGeo.dispose();
      laGeo.dispose();
      raGeo.dispose();
      aortaGeo.dispose();
      branchGeos.forEach((g) => g.dispose());
      pulmMainGeo.dispose();
      pulmRightGeo.dispose();
      svcGeo.dispose();
      ivcGeo.dispose();
      coronaryGeos.forEach((g) => g.dispose());
      condPathGeos.forEach((g) => g.dispose());
      condNodeGeo.dispose();
      pulseDotGeo.dispose();
      pmCanGeo.dispose();
      pmHeaderGeo.dispose();
      pmLeadGeo.dispose();
      pmTipGeo.dispose();
      orbitRingGeo.dispose();
      baseRingGeo.dispose();

      myoTex.dispose();
      envTex.dispose();
      myocardiumMat.dispose();
      atriumMat.dispose();
      aortaMat.dispose();
      venousMat.dispose();
      wireMat.dispose();
      coronaryMat.dispose();
      condPathMat.dispose();
      saMat.dispose();
      avMat.dispose();
      hisMat.dispose();
      pmCanMat.dispose();
      pmHeaderMat.dispose();
      pmLeadMat.dispose();
      pmTipMat.dispose();
      orbitRingMat.dispose();
      baseRingMat.dispose();

      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/**
 * Renders a crisp synchronized P-QRS-T ECG strip on a 2D canvas synced with live BPM & beatPhase.
 */
export function drawLiveEcgStrip(canvas, beatPhase, bpm = 72, rhythm = 'nsr', severity = 'nominal') {
  if (!canvas || !canvas.isConnected) return;
  const w = Math.max(220, canvas.clientWidth || 320);
  const h = 58;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#050a12';
  ctx.fillRect(0, 0, w, h);

  // Subtle ECG grid
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.09)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < w; gx += 18) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, h * 0.62);
  ctx.lineTo(w, h * 0.62);
  ctx.stroke();

  const strokeColor = severity === 'lethal' ? '#f43f5e' : severity === 'warning' ? '#fbbf24' : '#10b981';
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.9;
  ctx.beginPath();

  const cyclesAcross = THREE.MathUtils.clamp(bpm / 36, 1.4, 4.5);
  const baseLineY = h * 0.64;
  const amp = h * 0.42;

  for (let px = 0; px < w; px++) {
    const u = ((px / w) * cyclesAcross - beatPhase + 4) % 1;
    const val = evaluateEcgCycle(u, rhythm);
    const py = baseLineY - val * amp;
    if (px === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText(`LEAD II · ${Math.round(bpm)} BPM · ${String(rhythm || 'NSR').toUpperCase()}`, 8, 13);
  ctx.restore();
}
