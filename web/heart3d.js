// Anatomically & Medically Accurate 3D Human Heart, Conduction System & Pacemaker Visualizer
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const _v3 = new THREE.Vector3();
const _color = new THREE.Color();

export const HEART_CAMERA_PRESETS = {
  anterior: { pos: [0.35, 0.35, 4.15], target: [0, -0.05, 0] },
  left_lateral: { pos: [3.85, 0.45, 1.15], target: [0, -0.05, 0] },
  superior: { pos: [0.1, 4.05, 1.35], target: [0, 0.1, 0] },
  pacemaker: { pos: [-2.85, 0.75, 2.75], target: [-0.25, 0.15, 0] },
  posterior: { pos: [-0.15, 0.35, -4.15], target: [0, -0.05, 0] },
};

export const ANATOMICAL_CARDIAC_STRUCTURES = {
  left_ventricle: {
    name: 'Left Ventricle (Ventriculus Sinister)',
    color: '#e11d48',
    colorHex: 0xe11d48,
    pressure: '120 / 80 mmHg (Systolic / Diastolic)',
    saturation: '98% SaO2 (Oxygenated)',
    function: 'Pumps oxygenated blood through aortic valve into systemic circulation; forms apex of heart angled 45° anterior-inferior-left.',
    clinical: 'Myocardial infarction of anterior/lateral wall causes acute cardiogenic shock; chronic pressure overload causes concentric left ventricular hypertrophy (LVH).',
  },
  right_ventricle: {
    name: 'Right Ventricle (Ventriculus Dexter)',
    color: '#0284c7',
    colorHex: 0x0284c7,
    pressure: '25 / 5 mmHg',
    saturation: '75% SvO2 (Deoxygenated)',
    function: 'Receives deoxygenated blood from right atrium across tricuspid valve; pumps into low-resistance pulmonary circulation across pulmonary valve.',
    clinical: 'Arrhythmogenic Right Ventricular Cardiomyopathy (ARVC) causes fibrofatty replacement and lethal ventricular tachycardia; pulmonary hypertension causes cor pulmonale.',
  },
  left_atrium: {
    name: 'Left Atrium (Atrium Sinistrum)',
    color: '#f43f5e',
    colorHex: 0xf43f5e,
    pressure: '8 – 10 mmHg',
    saturation: '98% SaO2',
    function: 'Receives freshly oxygenated blood from 4 pulmonary veins; Left Atrial Appendage (LAA) acts as decompression reservoir.',
    clinical: 'In Atrial Fibrillation (AFib), stagnant flow in the LAA is the source of >90% of cardioembolic strokes; target for catheter ablation and LAA closure devices (Watchman).',
  },
  right_atrium: {
    name: 'Right Atrium (Atrium Dextrum)',
    color: '#38bdf8',
    colorHex: 0x38bdf8,
    pressure: '2 – 6 mmHg (Central Venous Pressure)',
    saturation: '75% SvO2',
    function: 'Receives systemic venous return from SVC and IVC; houses the primary pacemaker (SA node) at crista terminalis.',
    clinical: 'Elevated right atrial pressure causes jugular venous distention (JVD) and peripheral edema; site of transvenous pacemaker atrial lead active fixation.',
  },
  aorta_arch: {
    name: 'Ascending Aorta & Aortic Arch',
    color: '#dc2626',
    colorHex: 0xdc2626,
    pressure: '120 / 80 mmHg (Mean Arterial Pressure 93 mmHg)',
    saturation: '98% SaO2',
    function: 'Principal high-pressure conduit giving off 3 supra-aortic branches: Brachiocephalic, Left Common Carotid, and Left Subclavian arteries.',
    clinical: 'Aortic dissection (Stanford Type A) is a catastrophic medical emergency; coarctation of the aorta causes upper-extremity hypertension.',
  },
  pulmonary_artery: {
    name: 'Pulmonary Artery & Trunk (Truncus Pulmonalis)',
    color: '#0369a1',
    colorHex: 0x0369a1,
    pressure: '25 / 10 mmHg (Mean 15 mmHg)',
    saturation: '75% SvO2',
    function: 'Bifurcates beneath aortic arch into Left and Right Pulmonary Arteries conveying deoxygenated venous blood to alveolar capillaries.',
    clinical: 'Saddle pulmonary embolism lodges at bifurcation causing sudden right ventricular strain, electromechanical dissociation, and cardiac arrest.',
  },
  superior_vena_cava: {
    name: 'Superior Vena Cava (Vena Cava Superior)',
    color: '#0284c7',
    colorHex: 0x0284c7,
    pressure: '2 – 6 mmHg',
    saturation: '75% SvO2',
    function: 'Conveys systemic deoxygenated blood from head, neck, upper extremities, and thorax into right atrium; transvenous catheter highway.',
    clinical: 'Route for transvenous dual-chamber pacemaker and ICD leads entering heart from subclavian vein.',
  },
  coronary_arteries: {
    name: 'Coronary Vasculature (LAD, LCx, RCA)',
    color: '#ef4444',
    colorHex: 0xef4444,
    pressure: 'Diastolic coronary perfusion pressure ~60–80 mmHg',
    saturation: 'High myocardial oxygen extraction (~75%)',
    function: 'Left Anterior Descending (LAD) supplies anterior wall & septum ("widowmaker"); LCx supplies lateral wall; RCA supplies inferior wall & SA/AV nodes.',
    clinical: 'Atherosclerotic plaque rupture causes acute ST-elevation myocardial infarction (STEMI); requires emergency primary PCI / cardiac catheterization.',
  },
  conduction_system: {
    name: 'Cardiac Conduction Pathway (SA Node → AV Node → Purkinje)',
    color: '#facc15',
    colorHex: 0xfacc15,
    pressure: 'Electrical depolarization: SA (60–100 bpm) → AV delay 0.12–0.20s → Purkinje conduction 2–4 m/s',
    saturation: 'Intracellular action potential (+20 mV peak, -90 mV resting)',
    function: 'Orchestrates rapid, synchronized electrical depolarization triggering coordinated atrial kick followed by apex-to-base ventricular wringing ejection.',
    clinical: 'SA node disease causes sick sinus syndrome; AV block causes syncope (Stokes-Adams attacks) requiring permanent pacemaker implantation.',
  },
  pacemaker_leads: {
    name: 'Transvenous Dual-Chamber Pacemaker (DDD / CRT)',
    color: '#a1a1aa',
    colorHex: 0xa1a1aa,
    pressure: 'Bipolar sensing threshold >2.0 mV (A), >5.0 mV (V); Pacing impedance 300–1000 Ω',
    saturation: 'Titanium pulse generator & silicone/polyurethane co-axial leads',
    function: 'Monitors intrinsic cardiac rhythm; delivers timed electrical impulses to RA appendage and RV septum when heart rate drops below programmed lower rate limit.',
    clinical: 'Maintains atrioventricular synchrony; detects bradycardia, pause, and ventricular tachyarrhythmias; communicates telemetry via BLE/RF.',
  },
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
  for (let i = 0; i < 180; i++) {
    const x0 = (i * 53) % 256;
    const y0 = (i * 97) % 256;
    ctx.strokeStyle = i % 4 === 0 ? 'rgba(251, 113, 133, 0.28)' : 'rgba(136, 19, 55, 0.36)';
    ctx.lineWidth = i % 5 === 0 ? 1.6 : 0.9;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(
      (x0 + 28) % 256,
      (y0 + 18) % 256,
      (x0 + 52) % 256,
      (y0 + 36) % 256,
      (x0 + 84) % 256,
      (y0 + 52) % 256,
    );
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

/**
 * Builds anatomical Left Ventricle (thick conical bullet apex angled anterior-inferior-left)
 */
function buildLeftVentricleGeo() {
  const geo = new THREE.SphereGeometry(0.78, 48, 36);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Anatomical ventricular apex pointing downward, anteriorly, and toward patient's left (+X in viewer right)
    const apexT = THREE.MathUtils.clamp((0.55 - y) / 1.30, 0, 1);
    const taper = 1.0 - 0.58 * Math.pow(apexT, 1.55);
    x *= 0.90 * taper;
    z *= 0.94 * taper;
    y *= 1.32;

    // Muscular anterior interventricular sulcal groove
    const groove = Math.sin(y * 7.5 + z * 4.5) * 0.018;
    x += 0.26 + apexT * 0.24 + groove;
    y -= 0.24;
    z += 0.05;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds anatomical Right Ventricle (crescent wrapper around IVS)
 */
function buildRightVentricleGeo() {
  const geo = new THREE.SphereGeometry(0.66, 44, 32);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const apexT = THREE.MathUtils.clamp((0.48 - y) / 1.18, 0, 1);
    const taper = 1.0 - 0.52 * Math.pow(apexT, 1.45);
    x *= 0.86 * taper;
    z *= 0.90 * taper;
    y *= 1.15;

    // Crescent wrap anteriorly and to patient's right (-X in screen coordinates)
    x -= 0.28 - apexT * 0.08;
    y -= 0.18;
    z += 0.24;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds anatomical Left Atrium with Left Atrial Appendage (LAA) and 4 Pulmonary Vein ostia
 */
function buildLeftAtriumGeo() {
  const geo = new THREE.SphereGeometry(0.42, 36, 28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 1.08;
    let y = pos.getY(i) * 0.95;
    let z = pos.getZ(i) * 1.05;

    // Crenated Left Atrial Appendage (LAA) protrusion anterior-lateral
    const laa = Math.exp(-Math.pow((x - 0.28) / 0.20, 2)) * Math.exp(-Math.pow((z - 0.15) / 0.22, 2)) * 0.12;
    x += laa;

    // Positioned on posterior-superior base of heart
    pos.setXYZ(i, x + 0.18, y + 0.44, z - 0.28);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds anatomical Right Atrium with Right Atrial Appendage (RAA), SVC/IVC junctions
 */
function buildRightAtriumGeo() {
  const geo = new THREE.SphereGeometry(0.44, 36, 28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 1.05;
    let y = pos.getY(i) * 1.05;
    let z = pos.getZ(i) * 0.98;

    // Triangular Right Atrial Appendage (RAA) overlapping aortic root anteriorly
    const raa = Math.exp(-Math.pow((x + 0.22) / 0.20, 2)) * Math.exp(-Math.pow((z - 0.18) / 0.22, 2)) * 0.14;
    x -= raa;

    pos.setXYZ(i, x - 0.42, y + 0.36, z + 0.08);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds Ascending Aorta & Arch with 3 major branches:
 * 1. Brachiocephalic trunk (Innominate)
 * 2. Left Common Carotid
 * 3. Left Subclavian
 */
function buildAortaGroup() {
  const group = new THREE.Group();
  const aortaMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0x991b1b,
    emissiveIntensity: 0.55,
    roughness: 0.28,
    metalness: 0.25,
    transparent: true,
    opacity: 0.95,
  });

  // Main Aorta Root & Arch Curve
  const archCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.05, 0.25, 0.05),   // Aortic root in LV center
    new THREE.Vector3(0.04, 0.72, 0.12),   // Ascending aorta
    new THREE.Vector3(0.08, 1.15, 0.04),   // Arch apex
    new THREE.Vector3(-0.05, 1.18, -0.22), // Arch curving back-left
    new THREE.Vector3(-0.18, 0.85, -0.42), // Descending thoracic aorta
    new THREE.Vector3(-0.22, 0.15, -0.52),
  ]);
  const archMesh = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 32, 0.12, 16, false), aortaMat);
  group.add(archMesh);

  // 1. Brachiocephalic Artery (Innominate)
  const innominateCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.05, 1.12, 0.08),
    new THREE.Vector3(-0.15, 1.48, 0.12),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(innominateCurve, 12, 0.038, 8, false), aortaMat));

  // 2. Left Common Carotid Artery
  const carotidCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.02, 1.16, 0.02),
    new THREE.Vector3(0.02, 1.54, 0.04),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(carotidCurve, 12, 0.032, 8, false), aortaMat));

  // 3. Left Subclavian Artery
  const subclavianCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.06, 1.16, -0.12),
    new THREE.Vector3(-0.12, 1.52, -0.10),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(subclavianCurve, 12, 0.032, 8, false), aortaMat));

  return group;
}

/**
 * Builds Pulmonary Trunk and Left/Right Pulmonary Arteries
 */
function buildPulmonaryArteryGroup() {
  const group = new THREE.Group();
  const paMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    emissive: 0x0369a1,
    emissiveIntensity: 0.52,
    roughness: 0.32,
    metalness: 0.22,
    transparent: true,
    opacity: 0.95,
  });

  // Pulmonary trunk arising anteriorly from RV infundibulum
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.16, 0.22, 0.28),
    new THREE.Vector3(-0.12, 0.65, 0.24),
    new THREE.Vector3(0.02, 0.88, 0.08),  // Bifurcation beneath aortic arch
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 20, 0.105, 14, false), paMat));

  // Right Pulmonary Artery (courses rightward beneath aortic arch)
  const rpaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.02, 0.88, 0.08),
    new THREE.Vector3(-0.48, 0.82, -0.14),
    new THREE.Vector3(-0.85, 0.78, -0.25),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(rpaCurve, 16, 0.052, 10, false), paMat));

  // Left Pulmonary Artery (courses leftward toward left lung hilum)
  const lpaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.02, 0.88, 0.08),
    new THREE.Vector3(0.48, 0.84, -0.08),
    new THREE.Vector3(0.85, 0.80, -0.22),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(lpaCurve, 16, 0.052, 10, false), paMat));

  return group;
}

/**
 * Builds Superior Vena Cava (SVC) and Inferior Vena Cava (IVC)
 */
function buildVenaCavaGroup() {
  const group = new THREE.Group();
  const vcMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    emissive: 0x075985,
    emissiveIntensity: 0.45,
    roughness: 0.35,
    metalness: 0.18,
    transparent: true,
    opacity: 0.92,
  });

  // SVC entering top of right atrium
  const svcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.48, 1.45, -0.06),
    new THREE.Vector3(-0.46, 0.95, -0.02),
    new THREE.Vector3(-0.44, 0.58, 0.04),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(svcCurve, 18, 0.088, 12, false), vcMat));

  // IVC entering inferior right atrium
  const ivcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.42, 0.18, -0.12),
    new THREE.Vector3(-0.42, -0.65, -0.15),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(ivcCurve, 14, 0.082, 12, false), vcMat));

  return group;
}

/**
 * Builds 4 Pulmonary Veins entering Left Atrium posteriorly
 */
function buildPulmonaryVeinsGroup() {
  const group = new THREE.Group();
  const pvMat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    emissive: 0x9f1239,
    emissiveIntensity: 0.48,
    roughness: 0.32,
    metalness: 0.2,
    transparent: true,
    opacity: 0.92,
  });

  const veinOffsets = [
    [0.45, 0.58, -0.42], // Left superior
    [0.45, 0.34, -0.44], // Left inferior
    [-0.15, 0.56, -0.46], // Right superior
    [-0.15, 0.32, -0.48], // Right inferior
  ];

  veinOffsets.forEach(([ox, oy, oz]) => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.18, 0.44, -0.28),
      new THREE.Vector3(ox, oy, oz),
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.036, 8, false), pvMat));
  });

  return group;
}

/**
 * Builds Coronary Arteries (LAD "widowmaker", LCx, RCA)
 */
function buildCoronaryArteriesGroup() {
  const group = new THREE.Group();
  const artMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xb91c1c,
    emissiveIntensity: 0.88,
    roughness: 0.22,
    metalness: 0.35,
    transparent: true,
    opacity: 0.98,
  });

  // LAD (Left Anterior Descending) down anterior interventricular groove to apex
  const ladCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.04, 0.32, 0.18),
    new THREE.Vector3(0.08, 0.12, 0.28),
    new THREE.Vector3(0.18, -0.15, 0.25),
    new THREE.Vector3(0.32, -0.45, 0.18),
    new THREE.Vector3(0.48, -0.76, 0.06), // Terminating at apical notch
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(ladCurve, 28, 0.016, 8, false), artMat));

  // LCx (Left Circumflex) wrapping in left AV groove
  const lcxCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.04, 0.32, 0.18),
    new THREE.Vector3(0.32, 0.28, 0.12),
    new THREE.Vector3(0.55, 0.18, -0.08),
    new THREE.Vector3(0.48, 0.02, -0.28),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(lcxCurve, 24, 0.014, 6, false), artMat));

  // RCA (Right Coronary Artery) coursing in right AV groove
  const rcaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.06, 0.30, 0.16),
    new THREE.Vector3(-0.35, 0.22, 0.18),
    new THREE.Vector3(-0.48, 0.02, 0.12),
    new THREE.Vector3(-0.42, -0.24, -0.05),
    new THREE.Vector3(-0.18, -0.45, -0.25), // Posterior Descending Artery (PDA)
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(rcaCurve, 26, 0.015, 6, false), artMat));

  return group;
}

/**
 * Builds Cardiac Conduction System:
 * - SA Node (pacemaker in RA)
 * - Internodal pathways
 * - AV Node (Koch triangle)
 * - Bundle of His & Left/Right Bundle Branches down the IVS
 * - Purkinje fibers
 */
function buildConductionSystemGroup() {
  const group = new THREE.Group();

  const condMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // SA Node beacon sphere
  const saGeo = new THREE.SphereGeometry(0.048, 12, 12);
  const saMesh = new THREE.Mesh(saGeo, condMat);
  saMesh.position.set(-0.46, 0.62, 0.02);
  group.add(saMesh);

  // AV Node beacon sphere
  const avGeo = new THREE.SphereGeometry(0.042, 12, 12);
  const avMesh = new THREE.Mesh(avGeo, condMat);
  avMesh.position.set(-0.06, 0.16, 0.04);
  group.add(avMesh);

  // Internodal Tract (SA to AV)
  const internodalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.46, 0.62, 0.02),
    new THREE.Vector3(-0.28, 0.42, 0.08),
    new THREE.Vector3(-0.06, 0.16, 0.04),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(internodalCurve, 18, 0.009, 6, false), condMat));

  // Bundle of His down the Interventricular Septum
  const hisCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.06, 0.16, 0.04),
    new THREE.Vector3(0.02, 0.02, 0.08),
    new THREE.Vector3(0.12, -0.18, 0.10),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(hisCurve, 16, 0.012, 6, false), condMat));

  // Right Bundle Branch (RBB)
  const rbbCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.12, -0.18, 0.10),
    new THREE.Vector3(-0.05, -0.32, 0.18),
    new THREE.Vector3(-0.18, -0.52, 0.16),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(rbbCurve, 16, 0.008, 6, false), condMat));

  // Left Bundle Branch (LBB) with anterior/posterior fascicles
  const lbbCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.12, -0.18, 0.10),
    new THREE.Vector3(0.24, -0.36, 0.12),
    new THREE.Vector3(0.38, -0.65, 0.04), // Apex
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(lbbCurve, 18, 0.008, 6, false), condMat));

  return { group, saMesh, avMesh };
}

/**
 * Builds Titanium Pacemaker Pulse Generator (Can) with Medical Header & Etching
 */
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

  // Medically realistic P-QRS-T complex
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
  const height = Math.max(260, containerEl.clientHeight || 420);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060914, 0.036);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  camera.position.set(...HEART_CAMERA_PRESETS.anterior.pos);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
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

  // Studio lighting rig with anatomical key, warm rim, and cool fill
  const hemiLight = new THREE.HemisphereLight(0xf43f5e, 0x051c2e, 1.45);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff1f2, 2.7);
  keyLight.position.set(4.0, 5.5, 4.5);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 2.4);
  rimLight.position.set(-4.5, 2.0, -4.0);
  scene.add(rimLight);

  const bottomWarm = new THREE.DirectionalLight(0xf43f5e, 1.4);
  bottomWarm.position.set(0, -3.5, 3.0);
  scene.add(bottomWarm);

  const paceFocalLight = new THREE.PointLight(0x38bdf8, 0, 4.0);
  paceFocalLight.position.set(-0.25, 0.15, 0.25);
  scene.add(paceFocalLight);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.0;
  controls.maxDistance = 7.5;
  controls.target.set(...HEART_CAMERA_PRESETS.anterior.target);

  let camAnim = null;
  controls.addEventListener('start', () => {
    camAnim = null;
  });

  const myoTex = createMyocardiumTexture(renderer);

  // Medically realistic PBR Myocardium Material
  const myoMat = new THREE.MeshPhysicalMaterial({
    color: 0x881337,
    emissive: 0x4c0519,
    emissiveIntensity: 0.42,
    map: myoTex,
    roughness: 0.28,
    metalness: 0.15,
    clearcoat: 0.88,
    clearcoatRoughness: 0.16,
    sheen: 0.65,
    sheenColor: new THREE.Color(0xfb7185),
    transparent: true,
    opacity: 0.94,
  });

  // Atrial thinner muscular wall material
  const atriumMat = new THREE.MeshPhysicalMaterial({
    color: 0x9f1239,
    emissive: 0x4c0519,
    emissiveIntensity: 0.48,
    map: myoTex,
    roughness: 0.32,
    metalness: 0.12,
    clearcoat: 0.82,
    transparent: true,
    opacity: 0.90,
  });

  // Master Heart Group with anatomical ~45° cardiac axis tilt
  const heartGroup = new THREE.Group();
  heartGroup.rotation.z = -0.16; // Anatomical apex tilted toward left
  heartGroup.rotation.y = 0.12;
  scene.add(heartGroup);

  // Anatomical Chambers
  const lvMesh = new THREE.Mesh(buildLeftVentricleGeo(), myoMat);
  lvMesh.userData = { structureKey: 'left_ventricle', name: 'Left Ventricle' };

  const rvMesh = new THREE.Mesh(buildRightVentricleGeo(), myoMat);
  rvMesh.userData = { structureKey: 'right_ventricle', name: 'Right Ventricle' };

  const laMesh = new THREE.Mesh(buildLeftAtriumGeo(), atriumMat);
  laMesh.userData = { structureKey: 'left_atrium', name: 'Left Atrium' };

  const raMesh = new THREE.Mesh(buildRightAtriumGeo(), atriumMat);
  raMesh.userData = { structureKey: 'right_atrium', name: 'Right Atrium' };

  heartGroup.add(lvMesh, rvMesh, laMesh, raMesh);

  // Great Vessels
  const aortaGroup = buildAortaGroup();
  aortaGroup.userData = { structureKey: 'aorta_arch', name: 'Aorta & Arch' };

  const paGroup = buildPulmonaryArteryGroup();
  paGroup.userData = { structureKey: 'pulmonary_artery', name: 'Pulmonary Artery' };

  const vcGroup = buildVenaCavaGroup();
  vcGroup.userData = { structureKey: 'superior_vena_cava', name: 'Vena Cava' };

  const pvGroup = buildPulmonaryVeinsGroup();
  pvGroup.userData = { structureKey: 'left_atrium', name: 'Pulmonary Veins' };

  heartGroup.add(aortaGroup, paGroup, vcGroup, pvGroup);

  // Coronary Arteries (LAD, LCx, RCA)
  const coronariesGroup = buildCoronaryArteriesGroup();
  coronariesGroup.userData = { structureKey: 'coronary_arteries', name: 'Coronary Vasculature' };
  heartGroup.add(coronariesGroup);

  // Cardiac Conduction Pathway
  const { group: conductionGroup, saMesh, avMesh } = buildConductionSystemGroup();
  conductionGroup.userData = { structureKey: 'conduction_system', name: 'Cardiac Conduction Pathway' };
  heartGroup.add(conductionGroup);

  // Transvenous Dual-Chamber Pacemaker System (IPG Can + Leads)
  const paceGroup = new THREE.Group();
  heartGroup.add(paceGroup);

  const canGeo = buildPacemakerCanGeo();
  const canMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.94,
    roughness: 0.18,
    envMapIntensity: 1.4,
  });
  const canMesh = new THREE.Mesh(canGeo, canMat);
  canMesh.position.set(-1.65, 0.95, 0.85); // Prepectoral pocket placement
  canMesh.rotation.set(0.2, 0.45, -0.15);
  canMesh.userData = { structureKey: 'pacemaker_leads', name: 'Pacemaker Pulse Generator' };

  // Medical header block
  const headerGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.18, 16);
  const headerMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.2,
    metalness: 0.5,
    transparent: true,
    opacity: 0.85,
  });
  const headerMesh = new THREE.Mesh(headerGeo, headerMat);
  headerMesh.position.set(-1.65, 1.15, 0.85);
  headerMesh.rotation.z = Math.PI / 2;

  // Dual-Chamber Transvenous Leads
  const leadMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.45,
    metalness: 0.2,
  });
  const tipMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.85,
    roughness: 0.2,
    metalness: 0.9,
  });

  // Atrial Lead entering SVC into RA Appendage
  const raLeadCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.62, 1.15, 0.85),
    new THREE.Vector3(-1.15, 1.35, 0.45),
    new THREE.Vector3(-0.55, 1.25, 0.05),
    new THREE.Vector3(-0.46, 0.92, -0.02),
    new THREE.Vector3(-0.42, 0.52, 0.12), // Anchored in RA Appendage
  ]);
  const raLeadMesh = new THREE.Mesh(new THREE.TubeGeometry(raLeadCurve, 32, 0.012, 8, false), leadMat);
  const raTipMesh = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), tipMat);
  raTipMesh.position.set(-0.42, 0.52, 0.12);

  // Ventricular Lead traversing Tricuspid Valve into RV Septum/Apex
  const rvLeadCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.62, 1.15, 0.85),
    new THREE.Vector3(-1.18, 1.32, 0.42),
    new THREE.Vector3(-0.52, 1.22, 0.02),
    new THREE.Vector3(-0.44, 0.85, -0.04),
    new THREE.Vector3(-0.35, 0.25, 0.14),
    new THREE.Vector3(-0.22, -0.08, 0.22),
    new THREE.Vector3(-0.05, -0.42, 0.18), // Anchored in RV apical trabeculae
  ]);
  const rvLeadMesh = new THREE.Mesh(new THREE.TubeGeometry(rvLeadCurve, 38, 0.013, 8, false), leadMat);
  const rvTipMesh = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), tipMat);
  rvTipMesh.position.set(-0.05, -0.42, 0.18);

  paceGroup.add(canMesh, headerMesh, raLeadMesh, raTipMesh, rvLeadMesh, rvTipMesh);
  paceGroup.visible = Boolean(initialState.showPacemaker);

  // Holo ground ring & coordinate reticle
  const holoRingGeo = new THREE.RingGeometry(1.65, 1.68, 72);
  const holoRingMat = new THREE.MeshBasicMaterial({
    color: 0xf43f5e,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const holoRing = new THREE.Mesh(holoRingGeo, holoRingMat);
  holoRing.rotation.x = Math.PI / 2;
  holoRing.position.y = -1.35;
  scene.add(holoRing);

  // Raycaster for chamber and lead interrogation
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  let hoveredKey = null;

  const inspectableObjects = [
    lvMesh, rvMesh, laMesh, raMesh, canMesh,
  ];

  const updatePointer = (ev) => {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  };

  const onPointerMove = (ev) => {
    updatePointer(ev);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(inspectableObjects, false);
    const hitObj = hits[0]?.object || null;
    const nextKey = hitObj?.userData?.structureKey || null;
    if (nextKey !== hoveredKey) {
      hoveredKey = nextKey;
      renderer.domElement.style.cursor = hoveredKey ? 'pointer' : 'grab';
      if (typeof initialState.onStructureHover === 'function') {
        const info = hoveredKey ? ANATOMICAL_CARDIAC_STRUCTURES[hoveredKey] : null;
        initialState.onStructureHover(info ? { key: hoveredKey, ...info } : null);
      }
    }
  };

  const onClick = (ev) => {
    updatePointer(ev);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(inspectableObjects, false);
    if (hits.length > 0) {
      const key = hits[0].object.userData.structureKey;
      const info = ANATOMICAL_CARDIAC_STRUCTURES[key];
      if (typeof initialState.onStructureSelect === 'function' && info) {
        initialState.onStructureSelect({ key, ...info });
      }
    }
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('click', onClick);

  let frameId = 0;
  let disposed = false;
  let currentBpm = initialState.bpm ?? 72;
  let currentRhythm = initialState.rhythm ?? 'nsr';
  let pacemakerMode = initialState.pacemakerMode ?? 'DDD';
  const clock = new THREE.Clock();
  let cardiacCycleTime = 0;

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
    const delta = Math.min(clock.getDelta(), 0.1);

    const safeBpm = Math.max(25, Math.min(220, currentBpm));
    const cyclePeriod = 60 / safeBpm;
    cardiacCycleTime = (cardiacCycleTime + delta) % cyclePeriod;
    const u = cardiacCycleTime / cyclePeriod; // Phase [0, 1)

    // Wiggers Physiologic Cardiac Cycle Mechanics:
    // u ~ 0.10 - 0.20: Atrial systole (P-wave) -> atria contract slightly, ventricles fill
    // u ~ 0.22 - 0.55: Ventricular systole (QRS-T) -> ventricles twist and wring down, ejecting blood
    // u ~ 0.55 - 1.00: Diastolic relaxation and passive filling

    let ventricularContraction = 0;
    let atrialContraction = 0;
    let apexTwist = 0;

    if (currentRhythm === 'vfib') {
      // Uncoordinated chaotic fibrillatory quivering (no effective stroke volume)
      ventricularContraction = 0.04 * Math.sin(clock.getElapsedTime() * 32.0);
      atrialContraction = 0.03 * Math.cos(clock.getElapsedTime() * 26.0);
      apexTwist = 0.02 * Math.sin(clock.getElapsedTime() * 18.0);
    } else if (currentRhythm === 'asystole') {
      // Standstill
      ventricularContraction = 0;
      atrialContraction = 0;
      apexTwist = 0;
    } else {
      // Atrial Systole
      if (u >= 0.08 && u <= 0.22) {
        const at = (u - 0.08) / 0.14;
        atrialContraction = Math.sin(at * Math.PI) * 0.14;
      }
      // Ventricular Systole (Powerful helical ejection)
      if (u >= 0.22 && u <= 0.56) {
        const vt = (u - 0.22) / 0.34;
        ventricularContraction = Math.sin(vt * Math.PI) * 0.24;
        apexTwist = Math.sin(vt * Math.PI) * 0.09;
      }
    }

    // Apply physiological deformations
    const lvScale = 1.0 - ventricularContraction * 0.18;
    lvMesh.scale.set(lvScale, 1.0 - ventricularContraction * 0.08, lvScale);
    lvMesh.rotation.y = apexTwist;

    const rvScale = 1.0 - ventricularContraction * 0.14;
    rvMesh.scale.set(rvScale, 1.0 - ventricularContraction * 0.06, rvScale);

    const atScale = 1.0 - atrialContraction * 0.12;
    laMesh.scale.set(atScale, atScale, atScale);
    raMesh.scale.set(atScale, atScale, atScale);

    // Conduction wave propagation flare
    const isAtrialDepol = u >= 0.08 && u <= 0.18;
    const isVentDepol = u >= 0.22 && u <= 0.32;

    if (saMesh) {
      saMesh.scale.setScalar(isAtrialDepol ? 1.55 : 1.0);
      saMesh.material.opacity = isAtrialDepol ? 1.0 : 0.65;
    }
    if (avMesh) {
      avMesh.scale.setScalar(isVentDepol ? 1.55 : 1.0);
      avMesh.material.opacity = isVentDepol ? 1.0 : 0.65;
    }

    // Pacemaker pacing flare
    if (paceGroup.visible && isVentDepol) {
      rvTipMesh.material.emissiveIntensity = 2.4;
      paceFocalLight.intensity = 1.8;
    } else if (paceGroup.visible) {
      rvTipMesh.material.emissiveIntensity = 0.85;
      paceFocalLight.intensity = 0.1;
    }

    // Slow ambient rotation
    heartGroup.rotation.y += delta * 0.12;

    // Camera preset animation
    if (camAnim) {
      camAnim.t += delta / camAnim.duration;
      const tNorm = Math.min(1, camAnim.t);
      const ease = 0.5 - 0.5 * Math.cos(Math.PI * tNorm);
      camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, ease);
      controls.target.lerpVectors(camAnim.fromTarget, camAnim.toTarget, ease);
      controls.update();
      if (tNorm >= 1) camAnim = null;
    } else {
      controls.update();
    }

    renderer.render(scene, camera);

    if (isSoftwareGl) afterDraw(tick);
    else frameId = requestAnimationFrame(tick);
  }

  frameId = requestAnimationFrame(tick);

  const onResize = () => {
    if (disposed || !containerEl) return;
    const w = Math.max(280, containerEl.clientWidth || 560);
    const h = Math.max(260, containerEl.clientHeight || 420);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };

  const resizeObserver = window.ResizeObserver ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(containerEl);
  window.addEventListener('resize', onResize);

  return {
    setBpm(bpm) {
      currentBpm = Number(bpm) || 72;
    },
    setRhythm(rhythm) {
      currentRhythm = String(rhythm || 'nsr').toLowerCase();
    },
    setPacemakerActive(active, mode = 'DDD') {
      paceGroup.visible = Boolean(active);
      pacemakerMode = mode;
    },
    setConductionVisible(visible) {
      conductionGroup.visible = visible;
    },
    setCoronariesVisible(visible) {
      coronariesGroup.visible = visible;
    },
    setViewPreset(presetKey) {
      const p = HEART_CAMERA_PRESETS[presetKey] || HEART_CAMERA_PRESETS.anterior;
      camAnim = {
        fromPos: camera.position.clone(),
        toPos: new THREE.Vector3(...p.pos),
        fromTarget: controls.target.clone(),
        toTarget: new THREE.Vector3(...p.target),
        t: 0,
        duration: 0.85,
      };
    },
    resetView() {
      this.setViewPreset('anterior');
    },
    zoom(factor) {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
      controls.update();
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('click', onClick);
      controls.dispose();
      lvMesh.geometry.dispose();
      rvMesh.geometry.dispose();
      laMesh.geometry.dispose();
      raMesh.geometry.dispose();
      canGeo.dispose();
      headerGeo.dispose();
      holoRingGeo.dispose();
      saMesh.geometry.dispose();
      avMesh.geometry.dispose();
      myoTex.dispose();
      envTex.dispose();
      myoMat.dispose();
      atriumMat.dispose();
      canMat.dispose();
      headerMat.dispose();
      leadMat.dispose();
      tipMat.dispose();
      holoRingMat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/**
 * Draws synchronized live Lead II ECG telemetry strip
 */
export function drawLiveEcgStrip(canvas, bpm = 72, rhythm = 'nsr', severity = 'nominal') {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 380;
  const h = 72;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#050a14';
  ctx.fillRect(0, 0, w, h);

  // Clinical ECG 1mm grid
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 12) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 12) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Draw ECG waveform trace
  const safeBpm = Math.max(25, Math.min(220, bpm));
  const beatsInWindow = (w / 120) * (safeBpm / 60);
  const cy = h / 2 + 4;
  const amp = 24;

  const strokeColor =
    severity === 'lethal'
      ? '#f43f5e'
      : severity === 'warning'
        ? '#f59e0b'
        : '#10b981';

  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.beginPath();

  for (let px = 0; px < w; px++) {
    const u = ((px / w) * beatsInWindow) % 1;
    const v = evaluateEcgCycle(u, rhythm);
    const py = cy - v * amp;
    if (px === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // ECG telemetry badge
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText(`Lead II · ${safeBpm} BPM · ${String(rhythm).toUpperCase()} · 25 mm/s`, 8, 14);
}
