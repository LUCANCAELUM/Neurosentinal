// Anatomically & Medically Accurate 3D Human Brain Observatory & Multi-Planar Slice Engine
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _color = new THREE.Color();

/**
 * Standard 10-20 Clinical International Electrode System Coordinates & Lobe Correlates
 */
export const ELECTRODE_SPECS = [
  { id: 'Fp1', lobe: 'Left Prefrontal', brodmann: 'BA 10/11', pos: [-0.46, 0.46, 1.30], function: 'Executive planning, working memory, attention' },
  { id: 'Fp2', lobe: 'Right Prefrontal', brodmann: 'BA 10/11', pos: [0.46, 0.46, 1.30], function: 'Impulse control, behavioral regulation' },
  { id: 'F7', lobe: 'Left Inferior Frontal', brodmann: 'BA 44/45 (Broca)', pos: [-1.02, 0.28, 0.86], function: 'Expressive speech production (Broca area)' },
  { id: 'F8', lobe: 'Right Inferior Frontal', brodmann: 'BA 44/45', pos: [1.02, 0.28, 0.86], function: 'Prosody, emotion recognition in vocal tone' },
  { id: 'F3', lobe: 'Left Dorsolateral Frontal', brodmann: 'BA 8/9', pos: [-0.68, 0.82, 0.68], function: 'Motor planning, cognitive flexibility' },
  { id: 'F4', lobe: 'Right Dorsolateral Frontal', brodmann: 'BA 8/9', pos: [0.68, 0.82, 0.68], function: 'Spatial working memory, vigilance' },
  { id: 'Fz', lobe: 'Midline Frontal', brodmann: 'BA 6/8', pos: [0.0, 0.94, 0.84], function: 'Supplementary motor area, error monitoring' },
  { id: 'C3', lobe: 'Left Sensorimotor Cortex', brodmann: 'BA 4/3/1/2 (Pre/Postcentral)', pos: [-0.94, 0.94, 0.04], function: 'Contralateral right-body somatic motor and sensory control' },
  { id: 'C4', lobe: 'Right Sensorimotor Cortex', brodmann: 'BA 4/3/1/2', pos: [0.94, 0.94, 0.04], function: 'Contralateral left-body somatic motor and sensory control' },
  { id: 'Cz', lobe: 'Vertex / Midline Central', brodmann: 'BA 4/3/1/2', pos: [0.0, 1.10, 0.02], function: 'Lower extremity motor and sensory representation' },
  { id: 'T3', lobe: 'Left Anterior/Mid Temporal', brodmann: 'BA 21/22', pos: [-1.28, 0.06, 0.14], function: 'Auditory association, verbal memory, seizure onset zone' },
  { id: 'T4', lobe: 'Right Anterior/Mid Temporal', brodmann: 'BA 21/22', pos: [1.28, 0.06, 0.14], function: 'Nonverbal memory, music perception, spatial orientation' },
  { id: 'T5', lobe: 'Left Posterior Temporal', brodmann: 'BA 22/37 (Wernicke)', pos: [-1.14, 0.12, -0.66], function: 'Language comprehension (Wernicke area)' },
  { id: 'T6', lobe: 'Right Posterior Temporal', brodmann: 'BA 22/37', pos: [1.14, 0.12, -0.66], function: 'Facial recognition, visual scene processing' },
  { id: 'P3', lobe: 'Left Parietal Lobe', brodmann: 'BA 7/39/40', pos: [-0.74, 0.82, -0.76], function: 'Somatosensory integration, reading, calculation (angular gyrus)' },
  { id: 'P4', lobe: 'Right Parietal Lobe', brodmann: 'BA 7/39/40', pos: [0.74, 0.82, -0.76], function: 'Visuospatial navigation, hemi-spatial attention' },
  { id: 'Pz', lobe: 'Midline Parietal', brodmann: 'BA 7', pos: [0.0, 0.98, -0.72], function: 'Precuneus associative integration' },
  { id: 'O1', lobe: 'Left Occipital Lobe', brodmann: 'BA 17/18/19', pos: [-0.44, 0.26, -1.36], function: 'Primary and associative visual cortex (right visual hemifield)' },
  { id: 'O2', lobe: 'Right Occipital Lobe', brodmann: 'BA 17/18/19', pos: [0.44, 0.26, -1.36], function: 'Primary and associative visual cortex (left visual hemifield)' },
];

export const CONNECTIVITY_PAIRS = [
  ['Fp1', 'F3'], ['F3', 'C3'], ['C3', 'P3'], ['P3', 'O1'],
  ['Fp1', 'F7'], ['F7', 'T3'], ['T3', 'T5'], ['T5', 'O1'],
  ['Fp2', 'F4'], ['F4', 'C4'], ['C4', 'P4'], ['P4', 'O2'],
  ['Fp2', 'F8'], ['F8', 'T4'], ['T4', 'T6'], ['T6', 'O2'],
  ['Fz', 'Cz'], ['Cz', 'Pz'],
  ['C3', 'Cz'], ['Cz', 'C4'],
  ['T3', 'C3'], ['C4', 'T4'],
  ['Fp1', 'Fp2'], ['O1', 'O2'],
];

/**
 * Anatomical brain structures with functional role and epilepsy/neurology significance
 */
export const ANATOMICAL_STRUCTURES = {
  frontal_lobe: {
    name: 'Frontal Lobe (Lobus Frontalis)',
    color: '#38bdf8',
    colorHex: 0x38bdf8,
    gyri: 'Precentral gyrus, superior/middle/inferior frontal gyri, gyrus rectus',
    function: 'Motor execution, speech formulation (Broca area), executive cognitive planning, working memory.',
    clinical: 'Frontal lobe seizures frequently produce hypermotor automatisms, vocalizations, nocturnal clustering, and asymmetric tonic posturing.',
  },
  parietal_lobe: {
    name: 'Parietal Lobe (Lobus Parietalis)',
    color: '#a855f7',
    colorHex: 0xa855f7,
    gyri: 'Postcentral gyrus (primary sensory cortex), superior parietal lobule, supramarginal & angular gyri',
    function: 'Somatosensory processing, multi-modal spatial integration, language comprehension, body schema.',
    clinical: 'Parietal foci cause somatosensory auras (tingling, numbness, pain, warm sensation) and body image distortion.',
  },
  temporal_lobe: {
    name: 'Temporal Lobe (Lobus Temporalis)',
    color: '#10b981',
    colorHex: 0x10b981,
    gyri: 'Superior, middle, inferior temporal gyri, fusiform gyrus, parahippocampal gyrus',
    function: 'Auditory processing, language receptive decoding (Wernicke), declarative memory consolidation, emotion.',
    clinical: 'Mesial Temporal Lobe Epilepsy (MTLE) is the most prevalent focal epilepsy syndrome; produces epigastric rising aura, déjà vu, oroalimentary automatisms, and impaired awareness.',
  },
  occipital_lobe: {
    name: 'Occipital Lobe (Lobus Occipitalis)',
    color: '#f59e0b',
    colorHex: 0xf59e0b,
    gyri: 'Cuneus, lingual gyrus, lateral occipital gyri, calcarine sulcus',
    function: 'Primary vision (Brodmann 17/V1), retinotopic visual field representation, motion/color perception.',
    clinical: 'Occipital seizures manifest with elementary visual hallucinations (colored flashing circles/spots), ictal blindness, and oculoclonic deviations.',
  },
  corpus_callosum: {
    name: 'Corpus Callosum',
    color: '#ec4899',
    colorHex: 0xec4899,
    gyri: 'Rostrum, genu, body, and splenium interhemispheric commissure',
    function: 'Bridges homologous neocortical areas of the two cerebral hemispheres, synchronizing cognitive processing.',
    clinical: 'Primary conduit for rapid secondary seizure generalization; target of palliative corpus callosotomy in intractable drop attacks (atonic/tonic).',
  },
  hippocampus_thalamus: {
    name: 'Deep Limbic & Thalamus (Hippocampus, Fornix & Thalamus)',
    color: '#f43f5e',
    colorHex: 0xf43f5e,
    gyri: 'Cornu ammonis (CA1-CA4), dentate gyrus, thalamic reticular and anterior nuclei',
    function: 'Episodic memory encoding, spatial mapping, thalamocortical sensory gating, generalized rhythm pacing.',
    clinical: 'Hippocampal sclerosis with pyramidal cell loss and gliosis is the pathognomonic lesion in MTLE; anterior thalamus is target for Deep Brain Stimulation (DBS).',
  },
  cerebellum: {
    name: 'Cerebellum (Little Brain)',
    color: '#06b6d4',
    colorHex: 0x06b6d4,
    gyri: 'Horizontal folia, cerebellar hemispheres (anterior/posterior lobes), vermis, flocculonodular lobe',
    function: 'Motor coordination, fine movement calibration, vestibulo-ocular reflex, timing and motor learning.',
    clinical: 'Cerebellar vermis and purkinje cell pathology causes ataxia, dysmetria, and intention tremor; target for neurostimulation in drug-resistant epilepsy.',
  },
  brainstem: {
    name: 'Brainstem (Truncus Encephali)',
    color: '#8b5cf6',
    colorHex: 0x8b5cf6,
    gyri: 'Midbrain (mesencephalon), pons (basilar bulge), medulla oblongata',
    function: 'Autonomic life support (respiratory center, vasomotor regulation, cardiac pacemaking), cranial nerve nuclei III–XII, reticular activating system (consciousness).',
    clinical: 'Brainstem respiratory network inhibition during generalized tonic-clonic seizures is implicated in SUDEP (Sudden Unexpected Death in Epilepsy).',
  },
  cerebral_arteries: {
    name: 'Circle of Willis & Cerebral Arteries',
    color: '#ef4444',
    colorHex: 0xef4444,
    gyri: 'Internal carotid, ACA, MCA, Basilar, PCA, ACom, PCom',
    function: 'Provides collateral arterial perfusion to cerebrum, safeguarding brain parenchyma against focal ischemic hypoperfusion.',
    clinical: 'MCA stroke produces contralateral hemiplegia and aphasia; arteriovenous malformations (AVMs) and aneurysms present with seizures and intracranial hemorrhage.',
  },
};

const CAMERA_PRESETS = {
  perspective: { pos: [2.65, 1.25, 3.25], target: [0, 0.05, 0] },
  sagittal: { pos: [4.20, 0.20, 0.02], target: [0, 0.05, 0] },
  coronal: { pos: [0.02, 0.20, 4.20], target: [0, 0.05, 0] },
  axial: { pos: [0.02, 4.35, 0.02], target: [0, 0.0, 0] },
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

/**
 * Procedural physiological gyri and sulci wave field
 * Mimics human cortical folding with primary sulci (Rolando, Sylvian, Parieto-occipital)
 */
function gyriField(x, y, z) {
  const n1 = Math.sin(x * 7.6 + Math.cos(z * 6.2)) * Math.cos(y * 7.0 + Math.sin(x * 4.9));
  const n2 = Math.sin(z * 11.2 + y * 9.1) * Math.cos(x * 10.4 - z * 7.6) * 0.52;
  const n3 = Math.cos((x + y + z) * 14.8) * 0.22;
  return 1.0 - Math.abs(n1 + n2 + n3) * 1.12;
}

/**
 * Builds an anatomically shaped cerebral hemisphere with physiological lobar boundaries:
 * - Frontal Pole & Prefrontal Cortex
 * - Central Sulcus of Rolando (separating precentral motor and postcentral sensory)
 * - Lateral Sulcus of Sylvius (separating temporal lobe)
 * - Parieto-occipital boundary
 * - Calcarine fissure & Occipital Pole
 */
function buildAnatomicalHemisphereGeometry(sideSign) {
  const geo = new THREE.IcosahedronGeometry(1.0, 5);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const lobeIds = new Float32Array(pos.count); // 0=Frontal, 1=Parietal, 2=Temporal, 3=Occipital

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Anatomical brain dimensions: Length (AP) > Height (DV) > Width (LR)
    const frontalTaper = z > 0 ? 1.0 - 0.20 * Math.pow(z, 1.4) : 1.0 - 0.12 * Math.pow(-z, 1.5);
    x *= 0.64 * frontalTaper;
    y *= 0.88;
    z *= 1.38;

    // Medial longitudinal cerebral fissure flattening
    const medialSide = x * sideSign < 0;
    if (medialSide) x *= 0.18;

    // Temporal lobe anterior inferior pouch (Middle & Inferior Temporal Gyri)
    const tempMask = Math.exp(-Math.pow((z - 0.12) / 0.52, 2)) * Math.exp(-Math.pow((y + 0.38) / 0.34, 2));
    if (!medialSide) {
      x += sideSign * tempMask * 0.26;
      y -= tempMask * 0.14;
    }

    // Sylvian / Lateral Fissure indention
    const sylvianMask = Math.exp(-Math.pow((z - 0.24) / 0.44, 2)) * Math.exp(-Math.pow((y + 0.06) / 0.16, 2));
    if (!medialSide) x -= sideSign * sylvianMask * 0.12;

    // Central sulcus of Rolando slight coronal furrow
    const centralSulcusMask = Math.exp(-Math.pow((z - 0.02) / 0.12, 2)) * Math.exp(-Math.pow((y - 0.55) / 0.45, 2));
    if (!medialSide) {
      y -= centralSulcusMask * 0.045;
    }

    // Occipital lobe wedge posterior-inferior
    if (z < -0.25 && y < -0.15) {
      y = -0.15 + (y + 0.15) * 0.46;
    }

    // Cortical Gyral & Sulcal displacement
    const fold = gyriField(x * 1.45, y * 1.45, z * 1.25);
    const foldStrength = medialSide ? 0.016 : 0.054;
    _v3.set(x, y, z).normalize();
    x += _v3.x * fold * foldStrength;
    y += _v3.y * fold * foldStrength;
    z += _v3.z * fold * foldStrength;

    // Anatomical offset from sagittal midline
    x += sideSign * 0.35;
    y += 0.18;

    pos.setXYZ(i, x, y, z);

    // Sulcal Depth Ambient Occlusion shading
    const ao = THREE.MathUtils.clamp(0.48 + fold * 0.48, 0.24, 1.0);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;

    // Anatomical Lobe Classification based on 3D stereotaxic coordinates
    if (y < 0.12 && z > -0.45 && z < 0.65) {
      lobeIds[i] = 2; // Temporal Lobe
    } else if (z > 0.02) {
      lobeIds[i] = 0; // Frontal Lobe
    } else if (z < -0.72) {
      lobeIds[i] = 3; // Occipital Lobe
    } else {
      lobeIds[i] = 1; // Parietal Lobe
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aLobeId', new THREE.BufferAttribute(lobeIds, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds anatomically segmented Cerebellum:
 * - Hemispheric lateral lobes with fine horizontal folia
 * - Medial Vermis
 */
function buildAnatomicalCerebellumGeometry(sideSign) {
  const geo = new THREE.SphereGeometry(0.44, 44, 34);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 1.08;
    let y = pos.getY(i) * 0.74;
    let z = pos.getZ(i) * 0.94;

    // Fine cerebellar folia parallel striations (3-4x denser than cerebral gyri)
    const folia = Math.sin(y * 38.0 + z * 10.0) * 0.022;
    x += folia * sideSign;
    z += folia;

    // Anatomical placement in posterior fossa beneath tentorium cerebelli
    pos.setXYZ(i, x + sideSign * 0.35, y - 0.52, z - 0.70);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds Cerebellar Vermis (midline coordinator)
 */
function buildCerebellarVermisGeometry() {
  const geo = new THREE.SphereGeometry(0.28, 28, 24);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 0.62;
    let y = pos.getY(i) * 0.92;
    let z = pos.getZ(i) * 0.92;
    const folia = Math.sin(y * 36.0) * 0.018;
    z += folia;
    pos.setXYZ(i, x, y - 0.52, z - 0.66);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds anatomically stratified Brainstem:
 * - Midbrain (Mesencephalon with cerebral peduncles)
 * - Pons (Basilar anterior bulge)
 * - Medulla Oblongata (Pyramids tapering into spinal cord)
 */
function buildAnatomicalBrainstemGeometry() {
  const pts = [
    new THREE.Vector2(0.02, -1.22), // Cervical spinal cord junction
    new THREE.Vector2(0.10, -1.12),
    new THREE.Vector2(0.13, -0.88), // Medulla oblongata
    new THREE.Vector2(0.24, -0.54), // Pons basilar anterior prominence
    new THREE.Vector2(0.25, -0.42),
    new THREE.Vector2(0.18, -0.22), // Midbrain / Cerebral peduncles
    new THREE.Vector2(0.24, -0.02), // Diencephalic junction / Thalamus base
    new THREE.Vector2(0.02, 0.04),
  ];
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.rotateX(0.22);
  geo.translate(0, -0.02, -0.16);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds Corpus Callosum arch (Genu, Trunk, Splenium)
 */
function buildCorpusCallosumGeometry() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.16, 0.62),   // Rostrum
    new THREE.Vector3(0, 0.38, 0.72),   // Genu
    new THREE.Vector3(0, 0.52, 0.35),   // Body / Trunk
    new THREE.Vector3(0, 0.50, -0.10),
    new THREE.Vector3(0, 0.38, -0.48),  // Splenium
    new THREE.Vector3(0, 0.22, -0.46),
  ]);
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, 0.045, 0.035, 0, Math.PI * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    extrudePath: curve,
    steps: 32,
    bevelEnabled: false,
  });
  return geo;
}

/**
 * Builds bilateral Thalamus and Hippocampus/Fornix deep limbic structures
 */
function buildDeepLimbicGeometry() {
  const group = new THREE.Group();

  // Bilateral Thalamus (egg-shaped sensory relay nuclei)
  const thalGeo = new THREE.SphereGeometry(0.22, 24, 20);
  thalGeo.scale(0.85, 0.95, 1.35);
  const thalMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0x9f1239,
    emissiveIntensity: 0.65,
    roughness: 0.35,
    metalness: 0.2,
    transparent: true,
    opacity: 0.92,
  });
  const leftThal = new THREE.Mesh(thalGeo, thalMat);
  leftThal.position.set(-0.20, 0.18, -0.06);
  const rightThal = new THREE.Mesh(thalGeo, thalMat);
  rightThal.position.set(0.20, 0.18, -0.06);
  group.add(leftThal, rightThal);

  // Bilateral Hippocampal C-shaped temporal ridges (Epileptogenic focus)
  const hippoMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xb45309,
    emissiveIntensity: 0.72,
    roughness: 0.3,
    metalness: 0.15,
    transparent: true,
    opacity: 0.90,
  });

  [-1, 1].forEach((sign) => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.48, -0.08, 0.32),  // Pes hippocampi (temporal pole)
      new THREE.Vector3(sign * 0.52, -0.02, 0.05),  // Body
      new THREE.Vector3(sign * 0.44, 0.14, -0.32),  // Tail
      new THREE.Vector3(sign * 0.26, 0.32, -0.42),  // Fornix crus
      new THREE.Vector3(sign * 0.08, 0.36, -0.22),  // Fornix column
    ]);
    const tube = new THREE.TubeGeometry(curve, 28, 0.032, 8, false);
    group.add(new THREE.Mesh(tube, hippoMat));
  });

  return group;
}

/**
 * Builds Cerebral Arterial Network (Circle of Willis & Major Branches):
 * - Internal Carotid Arteries
 * - Anterior Cerebral Arteries (ACA) & ACom
 * - Middle Cerebral Arteries (MCA) branching over Sylvian fissure
 * - Basilar Artery & Posterior Cerebral Arteries (PCA)
 */
function buildCerebralArteriesGroup() {
  const group = new THREE.Group();
  const artMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0x991b1b,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.35,
    transparent: true,
    opacity: 0.95,
  });

  // Basilar Artery ascending along ventral brainstem
  const basilarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.95, -0.12),
    new THREE.Vector3(0, -0.65, -0.08),
    new THREE.Vector3(0, -0.35, -0.05),
    new THREE.Vector3(0, -0.15, -0.02),
  ]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(basilarCurve, 20, 0.022, 8, false), artMat));

  // PCA bifurcation
  [-1, 1].forEach((sign) => {
    const pcaCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.15, -0.02),
      new THREE.Vector3(sign * 0.22, -0.08, -0.15),
      new THREE.Vector3(sign * 0.45, 0.05, -0.55),
      new THREE.Vector3(sign * 0.38, 0.18, -0.95), // Calcarine visual branch
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(pcaCurve, 24, 0.016, 6, false), artMat));
  });

  // Bilateral Internal Carotid & MCA arborization
  [-1, 1].forEach((sign) => {
    // Internal Carotid entering skull base
    const icaCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.26, -0.65, 0.05),
      new THREE.Vector3(sign * 0.24, -0.35, 0.10),
      new THREE.Vector3(sign * 0.22, -0.08, 0.12), // Carotid siphon
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(icaCurve, 16, 0.022, 8, false), artMat));

    // MCA sweeping laterally into Sylvian fissure
    const mcaCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.22, -0.08, 0.12),
      new THREE.Vector3(sign * 0.48, 0.02, 0.18),
      new THREE.Vector3(sign * 0.88, 0.16, 0.14),
      new THREE.Vector3(sign * 0.96, 0.45, -0.05), // Opercular motor/sensory branches
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(mcaCurve, 24, 0.018, 6, false), artMat));

    // ACA arching over corpus callosum
    const acaCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.22, -0.08, 0.12),
      new THREE.Vector3(sign * 0.08, 0.12, 0.38),
      new THREE.Vector3(sign * 0.06, 0.42, 0.55),
      new THREE.Vector3(sign * 0.06, 0.58, 0.18),
      new THREE.Vector3(sign * 0.08, 0.52, -0.22),
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(acaCurve, 26, 0.016, 6, false), artMat));
  });

  return group;
}

function createCorticalTexture(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#091f30';
  ctx.fillRect(0, 0, 256, 256);

  // Micro-capillary vascular arborization and synaptic neuropil texture
  for (let i = 0; i < 120; i++) {
    const x0 = (i * 73) % 256;
    const y0 = (i * 137) % 256;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(34, 211, 238, 0.22)' : 'rgba(16, 185, 129, 0.14)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(
      (x0 + 35) % 256,
      (y0 + 18) % 256,
      (x0 + 60) % 256,
      (y0 - 22 + 256) % 256,
      (x0 + 92) % 256,
      (y0 + 10) % 256,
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

export function createBrainVisualizer(containerEl, initialOptions = {}) {
  const isSoftwareGl = detectSoftwareGl();
  const width = Math.max(280, containerEl.clientWidth || 640);
  const height = Math.max(260, containerEl.clientHeight || 440);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x040914, 0.038);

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

  // Studio lighting rig with anatomical key and rim highlights
  const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x051c2e, 1.45);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xe0f2fe, 2.6);
  keyLight.position.set(4.5, 6.0, 4.0);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x22d3ee, 2.4);
  rimLight.position.set(-4.5, 1.8, -4.5);
  scene.add(rimLight);

  const backMagenta = new THREE.DirectionalLight(0x818cf8, 1.35);
  backMagenta.position.set(0, -3.5, -4.0);
  scene.add(backMagenta);

  const focalLight = new THREE.PointLight(0x10b981, 2.6, 6.5);
  focalLight.position.set(-0.95, 0.22, 0.25);
  scene.add(focalLight);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.2;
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
    uLobeMode: { value: initialOptions.anatomicalLobes ? 1.0 : 0.0 }, // 1.0 = Anatomical Lobes, 0.0 = Radiologic/Thermal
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
      `attribute float aLobeId;\nvarying vec3 vBrainPos;\nvarying vec3 vHoloNormal;\nvarying vec3 vHoloViewDir;\nvarying float vLobeId;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvBrainPos = position;\nvLobeId = aLobeId;\nvec4 holoMv = modelViewMatrix * vec4(position, 1.0);\nvHoloViewDir = normalize(-holoMv.xyz);\nvHoloNormal = normalize(normalMatrix * normal);`,
      );

    shader.fragmentShader =
      `varying vec3 vBrainPos;\nvarying vec3 vHoloNormal;\nvarying vec3 vHoloViewDir;\nvarying float vLobeId;\nuniform float uTime;\nuniform vec3 uHotspot;\nuniform float uRisk;\nuniform float uWaveSpeed;\nuniform float uLobeMode;\nuniform vec3 uBaseColor;\nuniform vec3 uMidColor;\nuniform vec3 uAlertColor;\nuniform vec3 uHoloRim;\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float dHot = distance(vBrainPos, uHotspot);
        float spread = mix(0.45, 1.15, uRisk);
        float heat = exp(- (dHot * dHot) / (spread * spread * 0.55));
        float wave = 0.5 + 0.5 * sin(dHot * 11.0 - uTime * uWaveSpeed * (1.0 + uRisk * 1.4));
        float sulciMask = smoothstep(0.32, 0.85, vColor.r);

        // Medically classified Lobe Coloration:
        // Frontal (cyan/blue 0x38bdf8), Parietal (purple 0xa855f7), Temporal (emerald 0x10b981), Occipital (amber 0xf59e0b)
        vec3 lobeColor = vec3(0.22, 0.74, 0.97); // 0 = Frontal
        if (vLobeId > 0.5 && vLobeId < 1.5) {
          lobeColor = vec3(0.66, 0.33, 0.97); // 1 = Parietal
        } else if (vLobeId > 1.5 && vLobeId < 2.5) {
          lobeColor = vec3(0.06, 0.72, 0.51); // 2 = Temporal
        } else if (vLobeId > 2.5) {
          lobeColor = vec3(0.96, 0.62, 0.04); // 3 = Occipital
        }

        vec3 thermal = mix(uBaseColor * 0.35, uMidColor, smoothstep(0.22, 0.62, heat));
        thermal = mix(thermal, uAlertColor, smoothstep(0.55, 0.95, heat * (0.55 + 0.65 * uRisk)));
        float pulseGlow = heat * (0.45 + 0.55 * wave) * (0.45 + uRisk * 1.15);

        // Volumetric Fresnel holographic rim
        float fresnel = pow(1.0 - clamp(abs(dot(normalize(vHoloNormal), normalize(vHoloViewDir))), 0.0, 1.0), 2.35);
        // Sweeping volumetric horizontal MRI scan beam
        float scanY = sin(uTime * 1.1) * 1.05;
        float scanBeam = exp(-pow((vBrainPos.y - scanY) * 13.0, 2.0));

        vec3 standardEmissive = thermal * (0.28 + pulseGlow) + uBaseColor * (1.0 - sulciMask) * 0.24;
        vec3 lobeEmissive = lobeColor * 0.55 + (thermal * pulseGlow * 0.65);
        vec3 finalEmissive = mix(standardEmissive, lobeEmissive, uLobeMode);

        totalEmissiveRadiance +=
          finalEmissive +
          uHoloRim * fresnel * 0.72 +
          uHoloRim * scanBeam * 0.55;`,
      );
  };

  // Master Brain Group
  const brainGroup = new THREE.Group();
  scene.add(brainGroup);

  // Left & Right Anatomical Hemispheres
  const leftGeo = buildAnatomicalHemisphereGeometry(-1);
  const rightGeo = buildAnatomicalHemisphereGeometry(1);
  const leftMesh = new THREE.Mesh(leftGeo, cortexMat);
  const rightMesh = new THREE.Mesh(rightGeo, cortexMat);
  leftMesh.userData = { structureKey: 'cerebrum', name: 'Left Cerebral Cortex' };
  rightMesh.userData = { structureKey: 'cerebrum', name: 'Right Cerebral Cortex' };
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

  // Anatomical Cerebellum (Hemispheres + Vermis)
  const cerebellumMat = new THREE.MeshStandardMaterial({
    color: 0x0f766e,
    emissive: 0x064e3b,
    emissiveIntensity: 0.55,
    roughness: 0.42,
    metalness: 0.16,
    transparent: true,
    opacity: 0.90,
  });
  const cerebLeft = new THREE.Mesh(buildAnatomicalCerebellumGeometry(-1), cerebellumMat);
  const cerebRight = new THREE.Mesh(buildAnatomicalCerebellumGeometry(1), cerebellumMat);
  const cerebVermis = new THREE.Mesh(buildCerebellarVermisGeometry(), cerebellumMat);
  cerebLeft.userData = { structureKey: 'cerebellum', name: 'Left Cerebellar Hemisphere' };
  cerebRight.userData = { structureKey: 'cerebellum', name: 'Right Cerebellar Hemisphere' };
  cerebVermis.userData = { structureKey: 'cerebellum', name: 'Cerebellar Vermis' };
  brainGroup.add(cerebLeft, cerebRight, cerebVermis);

  // Anatomical Brainstem (Midbrain, Pons, Medulla)
  const brainstemMat = new THREE.MeshStandardMaterial({
    color: 0x581c87,
    emissive: 0x3b0764,
    emissiveIntensity: 0.62,
    roughness: 0.38,
    metalness: 0.2,
    transparent: true,
    opacity: 0.92,
  });
  const brainstem = new THREE.Mesh(buildAnatomicalBrainstemGeometry(), brainstemMat);
  brainstem.userData = { structureKey: 'brainstem', name: 'Brainstem (Midbrain, Pons, Medulla)' };
  brainGroup.add(brainstem);

  // Corpus Callosum interhemispheric commissure
  const ccMat = new THREE.MeshStandardMaterial({
    color: 0xdb2777,
    emissive: 0x831843,
    emissiveIntensity: 0.72,
    roughness: 0.32,
    metalness: 0.2,
    transparent: true,
    opacity: 0.92,
  });
  const corpusCallosumMesh = new THREE.Mesh(buildCorpusCallosumGeometry(), ccMat);
  corpusCallosumMesh.userData = { structureKey: 'corpus_callosum', name: 'Corpus Callosum' };
  brainGroup.add(corpusCallosumMesh);

  // Deep Limbic (Thalamus & Hippocampal Ridges)
  const deepLimbicGroup = buildDeepLimbicGeometry();
  deepLimbicGroup.userData = { structureKey: 'hippocampus_thalamus', name: 'Thalamus & Hippocampus' };
  brainGroup.add(deepLimbicGroup);

  // Cerebral Arteries (Circle of Willis)
  const arteriesGroup = buildCerebralArteriesGroup();
  arteriesGroup.userData = { structureKey: 'cerebral_arteries', name: 'Circle of Willis & Cerebral Arteries' };
  brainGroup.add(arteriesGroup);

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

  for (let i = 0; i < 16; i++) {
    const t = (i / 15) * 2 - 1;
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

  // Gyroscopic Orbital Scanner Rings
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

  // Holographic Base Scanner Rings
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

  // Raycaster for interactive electrode and structure inspection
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
    const delta = Math.min(clock.getDelta(), 0.1);
    const elapsed = clock.getElapsedTime();

    shaderUniforms.uTime.value = elapsed;

    if (autoRotate && !camAnim) {
      brainGroup.rotation.y += delta * 0.16;
      gimbalRing1.rotation.z += delta * 0.11;
      gimbalRing2.rotation.y -= delta * 0.09;
      ringInner.rotation.z += delta * 0.22;
    }

    // Advance traveling white-matter synaptic pulses
    tractPulses.forEach((tp) => {
      tp.phase = (tp.phase + delta * tp.speed) % 1;
      tp.curve.getPointAt(tp.phase, _v3);
      tp.mesh.position.copy(_v3);
    });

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
    const w = Math.max(280, containerEl.clientWidth || 640);
    const h = Math.max(260, containerEl.clientHeight || 440);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };

  const resizeObserver = window.ResizeObserver ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(containerEl);
  window.addEventListener('resize', onResize);

  return {
    setRiskLevel(risk, hotspot = null) {
      const clamped = THREE.MathUtils.clamp(risk, 0.05, 1.0);
      shaderUniforms.uRisk.value = clamped;
      shaderUniforms.uWaveSpeed.value = 1.8 + clamped * 3.2;
      if (hotspot) {
        shaderUniforms.uHotspot.value.set(...hotspot);
        focalLight.position.set(...hotspot);
      }
      focalLight.color.setHex(clamped >= 0.65 ? 0xf43f5e : clamped >= 0.35 ? 0xf59e0b : 0x10b981);
    },
    setLobeMode(enabled) {
      shaderUniforms.uLobeMode.value = enabled ? 1.0 : 0.0;
    },
    setDeepStructuresVisible(visible) {
      corpusCallosumMesh.visible = visible;
      deepLimbicGroup.visible = visible;
      leftMesh.material.opacity = visible ? 0.35 : 0.88;
      rightMesh.material.opacity = visible ? 0.35 : 0.88;
    },
    setArteriesVisible(visible) {
      arteriesGroup.visible = visible;
    },
    setWireframe(enabled) {
      wireMat.opacity = enabled ? 0.32 : 0.09;
      leftWire.visible = true;
      rightWire.visible = true;
    },
    setElectrodesVisible(visible) {
      electrodesGroup.visible = visible;
    },
    setHoloGridVisible(visible) {
      gimbalGroup.visible = visible;
      baseGroup.visible = visible;
      gridHelper.visible = visible;
    },
    setViewPreset(presetKey) {
      const p = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.perspective;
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
      this.setViewPreset('perspective');
    },
    zoom(factor) {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
      controls.update();
    },
    setChannels(channelMetrics = []) {
      const metricMap = new Map();
      channelMetrics.forEach((m) => {
        if (m.name) metricMap.set(String(m.name).toUpperCase(), m);
      });

      let hottest = null;
      let maxScore = -1;

      for (const item of electrodeItems) {
        const key = item.spec.id.toUpperCase();
        const m = metricMap.get(key) || null;
        item.cap.userData.metric = m;

        const hasFlags = m?.screening_flags?.length > 0;
        const slowing = Number(m?.slowing_ratio ?? 0);
        const trans = Number(m?.transients_per_min ?? 0);
        const score = (hasFlags ? 0.5 : 0) + Math.min(0.4, slowing * 0.15) + Math.min(0.4, trans * 0.05);

        if (score >= 0.75) {
          item.mat.color.setHex(0xf43f5e);
          item.mat.emissive.setHex(0xe11d48);
          item.haloMat.color.setHex(0xf43f5e);
        } else if (score >= 0.35) {
          item.mat.color.setHex(0xf59e0b);
          item.mat.emissive.setHex(0xd97706);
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
      cerebVermis.geometry.dispose();
      brainstem.geometry.dispose();
      corpusCallosumMesh.geometry.dispose();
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
      brainstemMat.dispose();
      ccMat.dispose();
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
