import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const canvas = document.querySelector("#scene");
const labelLayer = document.querySelector("#labels");
const defaultViewButton = document.querySelector("#default-view");
const autoRotateButton = document.querySelector("#auto-rotate");
const connectedDesignButton = document.querySelector("#connected-design");

const CONFIG = {
  density: 90,
  radius: 15,
  seed: 27
};

const GROUPS = [
  {
    id: "intelligence",
    label: "Intelligence",
    color: "#ef3f46",
    direction: new THREE.Vector3(-1, 0, 0),
    anchor: new THREE.Vector3(-0.78, 0, -0.24)
  },
  {
    id: "design",
    label: "Design",
    color: "#ffd94d",
    direction: new THREE.Vector3(0, 1, 0),
    anchor: new THREE.Vector3(-0.36, 0, 0.18)
  },
  {
    id: "evaluation",
    label: "Evaluation",
    color: "#ff8a22",
    direction: new THREE.Vector3(1, 0, 0),
    anchor: new THREE.Vector3(0.08, 0, -0.12)
  },
  {
    id: "activation",
    label: "Activation",
    color: "#ff55ad",
    direction: new THREE.Vector3(0, -1, 0),
    anchor: new THREE.Vector3(0.52, 0, 0.26)
  },
  {
    id: "signal",
    label: "Signal",
    color: "#5ff6ff",
    direction: new THREE.Vector3(1, 0, 0),
    anchor: new THREE.Vector3(0.96, 0, -0.02)
  }
];

const groupById = new Map(GROUPS.map((group) => [group.id, group]));
const CONNECTED_SEQUENCE = ["intelligence", "design", "evaluation", "activation", "signal"];
const CONNECTED_TITLE = "CONNECTED";
const CONNECTED_TITLE_Z_OFFSETS = [-2.4, 1.35, -1.1, 2.5, -0.45, 1.85, -2.85, 0.7, 2.15];
const CONNECTED_TITLE_TARGET_HEIGHT = 56;
const CONNECTED_TITLE_NODE_GAP = 106;
const DEFAULT_VIEW_DISTANCE_SCALE = 1.55;
const CONNECTED_TITLE_ZOOM_FADE_END_SCALE = 0.72;
const SEQUENCE_LABEL_DURATION = 1.08;
const SEQUENCE_PATH_START_OFFSET = 0.78;
const SEQUENCE_PATH_DRAW_DURATION = 1.17;
const SEQUENCE_PATH_FADE_DURATION = 0.55;
const SEQUENCE_STEP_DURATION = SEQUENCE_PATH_START_OFFSET + SEQUENCE_PATH_DRAW_DURATION;
const SIGNAL_ROUTE_PROFILES = [
  {
    detour: new THREE.Vector3(0, 2.85, -2.15),
    wobble: new THREE.Vector3(0, -0.48, 0.76),
    delay: 0,
    opacity: 0.72
  },
  {
    detour: new THREE.Vector3(0, -3.15, -2.95),
    wobble: new THREE.Vector3(0, 0.64, -0.52),
    delay: 0.05,
    opacity: 1
  },
  {
    detour: new THREE.Vector3(0, 1.05, 2.35),
    wobble: new THREE.Vector3(0, -0.1, 0.58),
    delay: 0.1,
    opacity: 0.58
  },
  {
    detour: new THREE.Vector3(0, -1.05, 2.75),
    wobble: new THREE.Vector3(0, 0.1, -0.7),
    delay: 0.14,
    opacity: 0.54
  }
];
const SIGNAL_ROUTE_REUSE_PENALTY = 8;
const SIGNAL_ROUTE_DEVIATION_WEIGHT = 0.22;
const CONNECTED_SEQUENCE_CYCLE = CONNECTED_SEQUENCE.length * SEQUENCE_STEP_DURATION + SEQUENCE_PATH_FADE_DURATION + 0.35;

const state = {
  pointerInside: false,
  pointerNdc: new THREE.Vector2(2, 2),
  pointerClient: new THREE.Vector2(0, 0),
  hovered: -1,
  hoverSignals: new Float32Array(0),
  lastInteractionTime: 0,
  reveal: 0,
  sequenceSignals: new Float32Array(0),
  signalPathSignals: new Float32Array(0),
  signalPathOrder: -1,
  signalPathProgress: 0,
  signalPathOpacity: 0,
  defaultViewWeight: 1,
  defaultCameraDistance: 1,
  autoRotateY: false,
  connectedDesignActive: false,
  connectedDesignStart: 0
};

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(new THREE.Color("#05070b"), 0.016);

const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 220);
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance"
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.setClearColor(new THREE.Color("#05070b"), 1);

const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.92, 0.68, 0.56);
const outputPass = new OutputPass();
composer.addPass(renderPass);
composer.addPass(bloomPass);
composer.addPass(outputPass);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enablePan = false;
controls.autoRotate = false;
controls.minDistance = 10;
controls.maxDistance = 140;
controls.minPolarAngle = 0.14;
controls.maxPolarAngle = Math.PI - 0.14;

const raycaster = new THREE.Raycaster();
raycaster.params.Points.threshold = 0.95;

const networkGroup = new THREE.Group();
scene.add(networkGroup);

let nodes = [];
let edges = [];
let labelAnchors = [];
let nodesMesh = null;
let linesMesh = null;
let guideGroup = null;
let signalPath = null;
let connectedTitleGroup = null;
let connectedTitleLetters = [];
let starField = null;
let nodeMaterial = null;
let nodeSignalAttribute = null;
let nodeColorAttribute = null;
let nodePositionAttribute = null;
let linePositionAttribute = null;
let lineColorAttribute = null;
let signalPathPositionAttribute = null;
let displaySignals = new Float32Array(0);

const clock = new THREE.Clock();

const nodeVertexShader = `
  attribute float aSize;
  attribute float aSignal;
  attribute float aAnchor;
  attribute vec3 aColor;

  uniform float uPixelRatio;
  uniform float uReveal;

  varying vec3 vColor;
  varying float vSignal;
  varying float vAnchor;
  varying float vReveal;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float signal = clamp(aSignal, 0.0, 2.7);
    float depthScale = 300.0 / max(18.0, -mvPosition.z);
    gl_PointSize = aSize * uPixelRatio * depthScale * (1.0 + signal * 1.04 + aAnchor * 0.22);
    gl_Position = projectionMatrix * mvPosition;
    vColor = aColor;
    vSignal = signal;
    vAnchor = aAnchor;
    vReveal = max(max(uReveal, aAnchor), smoothstep(0.04, 0.45, signal) * 0.96);
  }
`;

const nodeFragmentShader = `
  varying vec3 vColor;
  varying float vSignal;
  varying float vAnchor;
  varying float vReveal;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv);
    float core = smoothstep(0.42, 0.18, dist);
    float center = smoothstep(0.24, 0.04, dist);
    float activeHalo = smoothstep(0.5, 0.05, dist) * smoothstep(0.02, 1.15, vSignal);

    if (core < 0.01 && activeHalo < 0.01) {
      discard;
    }

    vec3 quietNode = vColor * (0.34 + vAnchor * 0.14) * core * vReveal;
    vec3 hotCenter = mix(vColor, vec3(1.0), min(vSignal * 0.32, 0.72));
    vec3 activeNode = (vColor * vSignal * (1.15 * core + 1.7 * activeHalo) + hotCenter * center * vSignal * 0.34) * vReveal;
    float alpha = (core * (0.74 + vAnchor * 0.08) + activeHalo * min(vSignal, 1.8) * 0.46) * vReveal;

    gl_FragColor = vec4(quietNode + activeNode, min(alpha, 1.0));
  }
`;

createStarField();
buildNetwork();
resize();
resetCamera();
animate();

window.addEventListener("resize", resize);

canvas.addEventListener("pointermove", (event) => {
  markInteraction();
  state.pointerInside = true;
  updatePointer(event);
});

canvas.addEventListener("pointerleave", () => {
  markInteraction();
  state.pointerInside = false;
  state.pointerNdc.set(2, 2);
  state.hovered = -1;
});

canvas.addEventListener("click", (event) => {
  markInteraction();
  state.pointerInside = true;
  updatePointer(event);
  const index = pickClickableAnchor();
  if (index === -1) return;
  activateNearestNodes(index);
});

canvas.addEventListener("pointerdown", markInteraction);
window.addEventListener("keydown", markInteraction);
window.addEventListener("wheel", markInteraction, { passive: true });

defaultViewButton.addEventListener("click", () => {
  markInteraction();
  goToDefaultView();
});

autoRotateButton.addEventListener("click", () => {
  markInteraction();
  toggleAutoRotate();
});

connectedDesignButton.addEventListener("click", () => {
  markInteraction();
  toggleConnectedDesign();
});

function buildNetwork() {
  clearNetworkObjects();

  const rng = mulberry32(CONFIG.seed * 4099 + CONFIG.density * 23 + Math.round(CONFIG.radius * 17));
  nodes = [];
  edges = [];

  const shellSpecs = weightedShells(
    CONFIG.density,
    CONFIG.radius,
    [0.22, 0.32, 0.46],
    [0.45, 0.72, 1.0],
    [0.18, 0.24, 0.32]
  );

  shellSpecs.forEach((spec, shell) => {
    addFibonacciShell(spec.count, spec.radius, shell, spec.jitter, rng);
  });

  assignGroups();
  selectLabelAnchors();

  const edgeKeys = new Set();
  connectNetwork(edgeKeys);

  createPointCloud();
  createConnections();
  createGuide();
  createSignalPath();
  createConnectedTitle();
  createLabels();
  refreshColors();
}

function weightedShells(total, radius, weights, multipliers, jitters) {
  const specs = [];
  let used = 0;

  weights.forEach((weight, index) => {
    const count = index === weights.length - 1
      ? total - used
      : Math.max(4, Math.round(total * weight));
    used += count;
    specs.push({
      count,
      radius: radius * multipliers[index],
      jitter: jitters[index]
    });
  });

  return specs;
}

function addFibonacciShell(count, radius, shell, jitter, rng) {
  const offset = rng() * Math.PI * 2;
  for (let i = 0; i < count; i += 1) {
    const direction = fibonacciDirection(i, count, offset);
    const radialJitter = (rng() - 0.5) * jitter;
    const position = direction.multiplyScalar(radius + radialJitter);
    addNode(position, shell, 2.05 + shell * 0.42 + rng() * 0.42, rng());
  }
}

function fibonacciDirection(index, total, offset) {
  if (total <= 1) return new THREE.Vector3(0, 1, 0);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - (index / (total - 1)) * 2;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = index * goldenAngle + offset;
  return new THREE.Vector3(Math.cos(theta) * radius, y, Math.sin(theta) * radius).normalize();
}

function addNode(position, shell, size, seed) {
  const basePosition = position.clone();
  const normal = basePosition.clone().normalize();
  const tangentA = new THREE.Vector3(-normal.z, 0, normal.x);
  if (tangentA.lengthSq() < 0.001) tangentA.set(1, 0, 0);
  tangentA.normalize();
  const tangentB = normal.clone().cross(tangentA).normalize();

  nodes.push({
    index: nodes.length,
    position: basePosition.clone(),
    basePosition,
    normal,
    tangentA,
    tangentB,
    motionPhase: seed * Math.PI * 2,
    motionSpeed: 0.12 + seed * 0.13,
    motionAmplitude: 0.16 + shell * 0.045,
    shell,
    size,
    seed,
    groupId: "",
    signal: 0,
    neighbors: [],
    isLabelAnchor: false,
    baseColor: new THREE.Color()
  });
}

function assignGroups() {
  nodes.forEach((node) => {
    let bestGroup = GROUPS[0];
    let bestScore = Number.POSITIVE_INFINITY;

    GROUPS.forEach((group) => {
      const target = group.anchor.clone().multiplyScalar(CONFIG.radius);
      const score = node.position.distanceToSquared(target);
      if (score < bestScore) {
        bestGroup = group;
        bestScore = score;
      }
    });

    node.groupId = bestGroup.id;
  });
}

function selectLabelAnchors() {
  labelAnchors = GROUPS.map((group) => {
    const target = group.anchor.clone().multiplyScalar(CONFIG.radius);
    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;

    nodes.forEach((node) => {
      if (node.groupId !== group.id) return;
      const score = node.position.distanceToSquared(target) + Math.abs(node.position.z) * 0.2;
      if (score < bestScore) {
        best = node;
        bestScore = score;
      }
    });

    if (!best) return null;
    setNodeBasePosition(best, target);
    best.isLabelAnchor = true;
    best.size += 1.1;
    return {
      group,
      nodeIndex: best.index,
      element: null
    };
  }).filter(Boolean);
}

function setNodeBasePosition(node, position) {
  node.basePosition.copy(position);
  node.basePosition.y = 0;
  node.position.copy(node.basePosition);
  node.normal.copy(node.basePosition).normalize();
  if (node.normal.lengthSq() < 0.001) node.normal.set(0, 0, 1);
  node.tangentA.set(1, 0, 0);
  node.tangentB.set(0, 0, 1);
  node.motionAmplitude = 0.1;
}

function connectNetwork(edgeKeys) {
  const shells = collectShells();
  const groups = collectGroups();

  shells.forEach((indices) => {
    connectNearest(indices, indices, 3, edgeKeys, 0.44);
  });

  for (let shell = 1; shell < shells.length; shell += 1) {
    const from = shells[shell] || [];
    const to = shells[shell - 1] || [];
    from.forEach((index, order) => {
      connectNearest([index], to, 2, edgeKeys, 0.48);
      if (order % 5 === 0) connectNearest([index], nodes.map((node) => node.index), 1, edgeKeys, 0.24);
    });
  }

  groups.forEach((indices) => {
    connectNearest(indices, indices, 3, edgeKeys, 0.58);
  });

  labelAnchors.forEach((anchor) => {
    const groupNodes = groups.get(anchor.group.id) || [];
    connectNearest([anchor.nodeIndex], groupNodes, 7, edgeKeys, 0.72);
  });
}

function collectShells() {
  const shells = [];
  nodes.forEach((node) => {
    if (!shells[node.shell]) shells[node.shell] = [];
    shells[node.shell].push(node.index);
  });
  return shells;
}

function collectGroups() {
  const groups = new Map(GROUPS.map((group) => [group.id, []]));
  nodes.forEach((node) => {
    groups.get(node.groupId)?.push(node.index);
  });
  return groups;
}

function connectNearest(from, to, count, edgeKeys, strength) {
  from.forEach((fromIndex) => {
    const source = nodes[fromIndex];
    const nearest = to
      .filter((targetIndex) => targetIndex !== fromIndex)
      .map((targetIndex) => ({
        index: targetIndex,
        distance: source.position.distanceToSquared(nodes[targetIndex].position)
      }))
      .sort((a, b) => a.distance - b.distance);

    nearest.slice(0, count).forEach((target, order) => {
      connect(fromIndex, target.index, strength * (1 - order * 0.08), edgeKeys);
    });
  });
}

function connect(a, b, strength, edgeKeys) {
  if (a === b) return;
  const key = a < b ? `${a}:${b}` : `${b}:${a}`;
  if (edgeKeys.has(key)) return;
  edgeKeys.add(key);
  nodes[a].neighbors.push(b);
  nodes[b].neighbors.push(a);
  edges.push({
    a,
    b,
    strength,
    baseColor: new THREE.Color()
  });
}

function createPointCloud() {
  const positions = new Float32Array(nodes.length * 3);
  const colors = new Float32Array(nodes.length * 3);
  const sizes = new Float32Array(nodes.length);
  const anchors = new Float32Array(nodes.length);
  displaySignals = new Float32Array(nodes.length);

  nodes.forEach((node, index) => {
    positions[index * 3] = node.position.x;
    positions[index * 3 + 1] = node.position.y;
    positions[index * 3 + 2] = node.position.z;
    sizes[index] = node.size;
    anchors[index] = node.isLabelAnchor ? 1 : 0;
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("aSignal", new THREE.BufferAttribute(displaySignals, 1));
  geometry.setAttribute("aAnchor", new THREE.BufferAttribute(anchors, 1));
  state.hoverSignals = new Float32Array(nodes.length);

  nodeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uReveal: { value: state.reveal }
    },
    vertexShader: nodeVertexShader,
    fragmentShader: nodeFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending
  });

  nodesMesh = new THREE.Points(geometry, nodeMaterial);
  networkGroup.add(nodesMesh);
  nodePositionAttribute = geometry.getAttribute("position");
  nodeSignalAttribute = geometry.getAttribute("aSignal");
  nodeColorAttribute = geometry.getAttribute("aColor");
  state.sequenceSignals = new Float32Array(nodes.length);
  state.signalPathSignals = new Float32Array(nodes.length);
}

function createConnections() {
  const positions = new Float32Array(edges.length * 2 * 3);
  const colors = new Float32Array(edges.length * 2 * 3);

  edges.forEach((edge, index) => {
    const a = nodes[edge.a].position;
    const b = nodes[edge.b].position;
    const offset = index * 6;
    positions[offset] = a.x;
    positions[offset + 1] = a.y;
    positions[offset + 2] = a.z;
    positions[offset + 3] = b.x;
    positions[offset + 4] = b.y;
    positions[offset + 5] = b.z;
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const material = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  linesMesh = new THREE.LineSegments(geometry, material);
  networkGroup.add(linesMesh);
  linePositionAttribute = geometry.getAttribute("position");
  lineColorAttribute = geometry.getAttribute("color");
}

function createGuide() {
  guideGroup = new THREE.Group();
  const material = new THREE.LineBasicMaterial({
    color: new THREE.Color("#dbe6f8"),
    transparent: true,
    opacity: 0.045,
    depthWrite: false
  });

  const radius = CONFIG.radius;
  [-0.52, 0, 0.52].forEach((yFactor) => {
    const y = radius * yFactor;
    const ringRadius = Math.sqrt(Math.max(0, radius * radius - y * y));
    guideGroup.add(makeRing(ringRadius, new THREE.Vector3(0, y, 0), new THREE.Euler(0, 0, 0), material));
  });

  guideGroup.add(makeRing(radius, new THREE.Vector3(), new THREE.Euler(Math.PI / 2, 0, 0), material));
  guideGroup.add(makeRing(radius, new THREE.Vector3(), new THREE.Euler(0, Math.PI / 2, 0), material));
  networkGroup.add(guideGroup);
}

function createSignalPath() {
  const transitions = CONNECTED_SEQUENCE.map((groupId, order) => {
    const nextGroupId = CONNECTED_SEQUENCE[(order + 1) % CONNECTED_SEQUENCE.length];
    const startAnchor = getLabelAnchor(groupId);
    const endAnchor = getLabelAnchor(nextGroupId);
    if (!startAnchor || !endAnchor) return null;

    return {
      order,
      fromGroupId: groupId,
      toGroupId: nextGroupId,
      startNodeIndex: startAnchor.nodeIndex,
      endNodeIndex: endAnchor.nodeIndex,
      color: getSequenceTransitionColor(groupId, nextGroupId),
      routes: buildSignalRoutes(startAnchor.nodeIndex, endAnchor.nodeIndex)
    };
  }).filter(Boolean);

  const segmentCount = transitions.reduce((total, transition) => {
    return total + transition.routes.reduce((sum, route) => sum + route.nodeIndices.length - 1, 0);
  }, 0);
  if (!segmentCount) return;

  const vertices = new Float32Array(segmentCount * 2 * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));

  const material = new THREE.LineBasicMaterial({
    color: "#ffffff",
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const group = new THREE.Group();
  const line = new THREE.LineSegments(geometry, material);
  line.renderOrder = 2;
  group.add(line);

  group.visible = false;
  signalPath = { group, line, transitions };
  networkGroup.add(group);
  signalPathPositionAttribute = geometry.getAttribute("position");
  updateSignalPath();
}

function getSequenceTransitionColor(fromGroupId, toGroupId) {
  const fromColor = new THREE.Color(groupById.get(fromGroupId)?.color || "#ffffff");
  const toColor = new THREE.Color(groupById.get(toGroupId)?.color || "#ffffff");
  return fromColor.lerp(toColor, 0.48).multiplyScalar(1.32);
}

function makeRing(radius, position, rotation, material) {
  const segments = 160;
  const vertices = [];
  for (let i = 0; i < segments; i += 1) {
    const theta = (i / segments) * Math.PI * 2;
    vertices.push(Math.cos(theta) * radius, 0, Math.sin(theta) * radius);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  const ring = new THREE.LineLoop(geometry, material);
  ring.position.copy(position);
  ring.rotation.copy(rotation);
  return ring;
}

function createConnectedTitle() {
  connectedTitleGroup = new THREE.Group();
  connectedTitleLetters = CONNECTED_TITLE.split("").map((letter, index) => {
    const textureData = createLetterTexture(letter);
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({
      map: textureData.texture,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 4;
    mesh.userData.zOffset = CONNECTED_TITLE_Z_OFFSETS[index] || 0;
    mesh.userData.aspect = textureData.aspect;
    connectedTitleGroup.add(mesh);
    return mesh;
  });

  scene.add(connectedTitleGroup);
  updateConnectedTitleLayout();
}

function createLetterTexture(letter) {
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = 160;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = "900 112px Inter, Arial, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.shadowColor = "rgba(255, 255, 255, 0.28)";
  context.shadowBlur = 18;
  context.fillStyle = "#ffffff";
  context.fillText(letter, canvas.width / 2, canvas.height / 2 + 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const metrics = context.measureText(letter);
  return {
    texture,
    aspect: Math.max(0.52, (metrics.width + 18) / 112)
  };
}

function updateConnectedTitleLayout() {
  if (!connectedTitleGroup || !connectedTitleLetters.length) return;

  const projectedNodes = labelAnchors
    .map((anchor) => nodes[anchor.nodeIndex])
    .filter(Boolean)
    .map((node) => {
      const world = node.basePosition.clone();
      networkGroup.localToWorld(world);
      const projected = world.project(camera);
      return {
        x: (projected.x * 0.5 + 0.5) * window.innerWidth,
        y: (-projected.y * 0.5 + 0.5) * window.innerHeight
      };
    });

  if (!projectedNodes.length) return;

  const bounds = projectedNodes.reduce((box, point) => ({
    minX: Math.min(box.minX, point.x),
    maxX: Math.max(box.maxX, point.x),
    minY: Math.min(box.minY, point.y)
  }), { minX: Number.POSITIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, minY: Number.POSITIVE_INFINITY });

  const heightPx = Math.max(46, Math.min(68, CONNECTED_TITLE_TARGET_HEIGHT * Math.min(window.innerHeight / 720, 1.18)));
  const spacingPx = heightPx * 0.04;
  const widths = connectedTitleLetters.map((mesh) => mesh.userData.aspect * heightPx);
  const totalWidth = widths.reduce((sum, width) => sum + width, 0) + spacingPx * (widths.length - 1);
  const startX = (bounds.minX + bounds.maxX) * 0.5 - totalWidth * 0.5;
  const targetY = Math.max(92, bounds.minY - CONNECTED_TITLE_NODE_GAP * Math.min(window.innerHeight / 720, 1.18));
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const tan = Math.tan(fov / 2);
  const aspect = Math.max(camera.aspect || 1, 0.1);

  let cursorX = startX;
  connectedTitleLetters.forEach((mesh, index) => {
    const widthPx = widths[index];
    const centerX = cursorX + widthPx * 0.5;
    const ndcX = (centerX / window.innerWidth) * 2 - 1;
    const ndcY = -((targetY / window.innerHeight) * 2 - 1);
    const z = mesh.userData.zOffset;
    const depth = Math.max(1, camera.position.z - z);
    const worldHeight = (heightPx / window.innerHeight) * 2 * depth * tan;
    const worldWidth = worldHeight * mesh.userData.aspect;

    mesh.position.set(
      ndcX * depth * tan * aspect,
      ndcY * depth * tan,
      z
    );
    mesh.scale.set(worldWidth, worldHeight, 1);
    cursorX += widthPx + spacingPx;
  });
}

function updateConnectedTitle() {
  if (!connectedTitleGroup) return;
  const distance = camera.position.distanceTo(controls.target);
  const fitDistance = getFitDistance();
  const fadeEndDistance = fitDistance * CONNECTED_TITLE_ZOOM_FADE_END_SCALE;
  const zoomWeight = distance >= fitDistance ? 1 : smoothStep(fadeEndDistance, fitDistance, distance);
  const opacity = THREE.MathUtils.clamp(state.defaultViewWeight * zoomWeight, 0, 1);
  connectedTitleGroup.visible = opacity > 0.01;
  connectedTitleLetters.forEach((mesh) => {
    mesh.material.opacity = opacity;
    mesh.lookAt(camera.position);
  });
}

function createLabels() {
  labelLayer.innerHTML = "";

  labelAnchors.forEach((anchor) => {
    const label = document.createElement("div");
    label.className = "node-label";
    label.textContent = getShortLabel(anchor.group);
    label.setAttribute("aria-label", anchor.group.label);
    label.style.setProperty("--label-color", anchor.group.color);
    labelLayer.appendChild(label);
    anchor.element = label;
  });
}

function getShortLabel(group) {
  return group.label.slice(0, 1).toUpperCase();
}

function refreshColors() {
  if (!nodeColorAttribute || !lineColorAttribute) return;

  nodes.forEach((node, index) => {
    const group = groupById.get(node.groupId);
    const color = new THREE.Color(group.color);
    if (node.shell === 0) color.lerp(new THREE.Color("#ffffff"), 0.12);
    if (node.isLabelAnchor) color.lerp(new THREE.Color("#ffffff"), 0.2);
    node.baseColor.copy(color);
    nodeColorAttribute.setXYZ(index, color.r, color.g, color.b);
  });
  nodeColorAttribute.needsUpdate = true;

  edges.forEach((edge) => {
    edge.baseColor.copy(nodes[edge.a].baseColor).lerp(nodes[edge.b].baseColor, 0.5);
  });

  updateSignalAttributes();
  updateLineColors();
}

function updateSignalAttributes(dt = 0.016) {
  if (!nodeSignalAttribute) return;

  const rise = 1 - Math.exp(-dt * 8.5);
  const fall = 1 - Math.exp(-dt * 3.4);

  nodes.forEach((node, index) => {
    let hoverTarget = 0;
    if (index === state.hovered) hoverTarget = 0.95;

    const currentHover = state.hoverSignals[index] || 0;
    const factor = hoverTarget > currentHover ? rise : fall;
    const hoverSignal = currentHover + (hoverTarget - currentHover) * factor;
    state.hoverSignals[index] = hoverSignal;

    const sequenceSignal = state.sequenceSignals[index] || 0;
    const pathSignal = state.signalPathSignals[index] || 0;
    const signal = Math.max(node.signal, hoverSignal, sequenceSignal, pathSignal);
    displaySignals[index] = signal;
    nodeSignalAttribute.setX(index, signal);
  });

  nodeSignalAttribute.needsUpdate = true;
}

function updateLineColors() {
  if (!lineColorAttribute) return;

  edges.forEach((edge, index) => {
    const active = Math.max(
      nodes[edge.a].signal,
      nodes[edge.b].signal,
      state.sequenceSignals[edge.a] || 0,
      state.sequenceSignals[edge.b] || 0,
      state.signalPathSignals[edge.a] || 0,
      state.signalPathSignals[edge.b] || 0
    );
    const sequenceLine = getConnectedDesignLineSignal(edge);
    const revealedBase = (0.4 + edge.strength * 0.42) * state.reveal;
    const activeBoost = Math.min(active, 2.2) * 0.28;
    const sequenceBoost = sequenceLine * 0.58;
    const multiplier = revealedBase + activeBoost + sequenceBoost;
    const color = edge.baseColor;
    const offset = index * 2;
    lineColorAttribute.setXYZ(offset, color.r * multiplier, color.g * multiplier, color.b * multiplier);
    lineColorAttribute.setXYZ(offset + 1, color.r * multiplier, color.g * multiplier, color.b * multiplier);
  });

  lineColorAttribute.needsUpdate = true;
}

function getConnectedDesignLineSignal(edge) {
  if (!state.connectedDesignActive || state.reveal < 0.08) return 0;

  let signal = 0;
  labelAnchors.forEach((anchor) => {
    if (edge.a !== anchor.nodeIndex && edge.b !== anchor.nodeIndex) return;
    signal = Math.max(signal, state.sequenceSignals[anchor.nodeIndex] || 0);
  });
  return signal;
}

function getLabelAnchor(groupId) {
  return labelAnchors.find((anchor) => anchor.group.id === groupId) || null;
}

function buildSignalRoutes(signalIndex, intelligenceIndex) {
  const reused = new Set();
  const routes = SIGNAL_ROUTE_PROFILES.map((profile) => {
    const route = findSignalRoute(signalIndex, intelligenceIndex, profile, reused);
    route.slice(1, -1).forEach((nodeIndex) => reused.add(nodeIndex));
    return {
      nodeIndices: route,
      delay: profile.delay,
      opacity: profile.opacity
    };
  });

  return routes.filter((route) => route.nodeIndices.length > 1);
}

function findSignalRoute(startIndex, endIndex, profile, reused) {
  const candidates = getSignalRouteCandidates(startIndex, endIndex, profile, reused);

  for (const candidate of candidates.slice(0, 14)) {
    const firstLeg = shortestSignalPath(startIndex, candidate.index, profile, reused);
    const secondLeg = shortestSignalPath(candidate.index, endIndex, profile, reused);
    if (!firstLeg.length || !secondLeg.length) continue;

    const route = firstLeg.concat(secondLeg.slice(1));
    if (route.length >= 4) return route;
  }

  const fallback = shortestSignalPath(startIndex, endIndex, profile, reused);
  return fallback.length ? fallback : [startIndex, endIndex];
}

function getSignalRouteCandidates(startIndex, endIndex, profile, reused) {
  const start = nodes[startIndex].basePosition;
  const end = nodes[endIndex].basePosition;

  return nodes
    .filter((node) => !node.isLabelAnchor && node.index !== startIndex && node.index !== endIndex)
    .map((node) => {
      const stop = getRouteStop(node.basePosition, start, end);
      const guide = getSignalRouteGuidePoint(start, end, profile, stop);
      const middlePenalty = Math.abs(stop - 0.5) * 4;
      const reusePenalty = reused.has(node.index) ? SIGNAL_ROUTE_REUSE_PENALTY : 0;
      return {
        index: node.index,
        score: node.basePosition.distanceTo(guide) + middlePenalty + reusePenalty
      };
    })
    .sort((a, b) => a.score - b.score);
}

function shortestSignalPath(startIndex, endIndex, profile, reused) {
  const distances = new Float32Array(nodes.length);
  const previous = new Int32Array(nodes.length);
  const visited = new Uint8Array(nodes.length);
  distances.fill(Number.POSITIVE_INFINITY);
  previous.fill(-1);
  distances[startIndex] = 0;

  for (let step = 0; step < nodes.length; step += 1) {
    let current = -1;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let index = 0; index < nodes.length; index += 1) {
      if (visited[index] || distances[index] >= bestDistance) continue;
      current = index;
      bestDistance = distances[index];
    }

    if (current === -1 || current === endIndex) break;
    visited[current] = 1;

    nodes[current].neighbors.forEach((neighborIndex) => {
      if (visited[neighborIndex]) return;
      if (nodes[neighborIndex].isLabelAnchor && neighborIndex !== endIndex) return;

      const cost = getSignalRouteEdgeCost(current, neighborIndex, startIndex, endIndex, profile, reused);
      const nextDistance = distances[current] + cost;
      if (nextDistance >= distances[neighborIndex]) return;

      distances[neighborIndex] = nextDistance;
      previous[neighborIndex] = current;
    });
  }

  if (!Number.isFinite(distances[endIndex])) return [];

  const route = [];
  let cursor = endIndex;
  while (cursor !== -1) {
    route.push(cursor);
    if (cursor === startIndex) break;
    cursor = previous[cursor];
  }

  return route[route.length - 1] === startIndex ? route.reverse() : [];
}

function getSignalRouteEdgeCost(fromIndex, toIndex, startIndex, endIndex, profile, reused) {
  const from = nodes[fromIndex].basePosition;
  const to = nodes[toIndex].basePosition;
  const start = nodes[startIndex].basePosition;
  const end = nodes[endIndex].basePosition;
  const stop = getRouteStop(to, start, end);
  const guide = getSignalRouteGuidePoint(start, end, profile, stop);
  const deviation = to.distanceTo(guide) * SIGNAL_ROUTE_DEVIATION_WEIGHT;
  const reusePenalty = reused.has(toIndex) ? SIGNAL_ROUTE_REUSE_PENALTY : 0;
  return from.distanceTo(to) + deviation + reusePenalty;
}

function getRouteStop(position, start, end) {
  const span = end.clone().sub(start);
  const lengthSq = Math.max(span.lengthSq(), 0.0001);
  return THREE.MathUtils.clamp(position.clone().sub(start).dot(span) / lengthSq, 0, 1);
}

function getSignalRouteGuidePoint(start, end, profile, stop) {
  const detour = Math.sin(stop * Math.PI);
  const wobble = Math.sin(stop * Math.PI * 2) * detour;
  return start
    .clone()
    .lerp(end, stop)
    .addScaledVector(profile.detour, detour)
    .addScaledVector(profile.wobble, wobble);
}

function updateSignalPath() {
  if (state.signalPathSignals.length) state.signalPathSignals.fill(0);
  if (!signalPath || !signalPathPositionAttribute) return;

  const activeTransition = signalPath.transitions[state.signalPathOrder] || null;
  const active = Boolean(state.connectedDesignActive && activeTransition && state.signalPathOpacity > 0.001);
  signalPath.group.visible = active;
  signalPath.line.material.opacity = active ? state.signalPathOpacity * 0.68 : 0;
  if (active) signalPath.line.material.color.copy(activeTransition.color);

  let offset = 0;

  signalPath.transitions.forEach((transition) => {
    const transitionActive = active && transition === activeTransition;

    transition.routes.forEach((route) => {
      const routeProgress = transitionActive ? getRailProgress(state.signalPathProgress, route.delay) : 0;
      const segmentCount = route.nodeIndices.length - 1;
      const drawnSegments = routeProgress * segmentCount;

      for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
        const startNode = nodes[route.nodeIndices[segmentIndex]];
        const endNode = nodes[route.nodeIndices[segmentIndex + 1]];
        const segmentProgress = transitionActive ? THREE.MathUtils.clamp(drawnSegments - segmentIndex, 0, 1) : 0;
        const startPoint = startNode.position;
        const endPoint = startNode.position.clone().lerp(endNode.position, segmentProgress);

        signalPathPositionAttribute.setXYZ(offset, startPoint.x, startPoint.y, startPoint.z);
        signalPathPositionAttribute.setXYZ(offset + 1, endPoint.x, endPoint.y, endPoint.z);
        offset += 2;
      }

      if (!transitionActive) return;

      route.nodeIndices.forEach((nodeIndex, order) => {
        const stop = segmentCount === 0 ? 1 : order / segmentCount;
        const arrival = order === 0 ? 1 : smoothStep(stop - 0.11, stop + 0.03, routeProgress);
        const node = nodes[nodeIndex];
        const anchorBoost = node.isLabelAnchor ? 1.38 : 1.08;
        const nodeGlow = arrival * state.signalPathOpacity * route.opacity * anchorBoost;
        state.signalPathSignals[nodeIndex] = Math.max(state.signalPathSignals[nodeIndex] || 0, nodeGlow);
      });
    });
  });

  signalPathPositionAttribute.needsUpdate = true;
}

function getRailProgress(progress, delay) {
  if (progress <= delay) return 0;
  return THREE.MathUtils.clamp((progress - delay) / (1 - delay), 0, 1);
}

function smoothStep(edge0, edge1, value) {
  return THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(value, edge0, edge1), edge0, edge1);
}

function updateReveal(dt) {
  const distance = camera.position.distanceTo(controls.target);
  const direction = camera.position.clone().sub(controls.target).normalize();
  const angle = Math.acos(THREE.MathUtils.clamp(direction.dot(new THREE.Vector3(0, 0, 1)), -1, 1));
  const target = THREE.MathUtils.smoothstep(angle, 0.035, 0.26);
  state.defaultViewWeight = getDefaultViewWeight(angle);
  const ease = 1 - Math.exp(-dt * 4.2);
  state.reveal += (target - state.reveal) * ease;

  if (nodeMaterial) nodeMaterial.uniforms.uReveal.value = state.reveal;
  if (guideGroup) {
    guideGroup.children.forEach((ring) => {
      ring.material.opacity = 0.045 * state.reveal;
    });
  }
}

function getDefaultViewWeight(cameraAngle) {
  const cameraWeight = 1 - smoothStep(0.018, 0.12, cameraAngle);
  const rotationDelta = Math.abs(Math.atan2(Math.sin(networkGroup.rotation.y), Math.cos(networkGroup.rotation.y)));
  const rotationWeight = 1 - smoothStep(0.02, 0.18, rotationDelta);
  return cameraWeight * rotationWeight;
}

function activateNearestNodes(index) {
  const origin = nodes[index].position.clone();
  nodes[index].signal = Math.max(nodes[index].signal, 2.7);

  nodes
    .filter((node) => node.index !== index)
    .map((node) => ({
      index: node.index,
      distance: origin.distanceTo(node.position)
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 10)
    .forEach((target, order) => {
      const falloff = 1 - order / 12;
      const strength = 0.72 + falloff * 0.72;
      nodes[target.index].signal = Math.max(nodes[target.index].signal, strength);
    });
}

function updateConnectedDesignLoop() {
  if (!state.sequenceSignals.length) return;

  if (!state.connectedDesignActive) {
    state.sequenceSignals.fill(0);
    state.signalPathOrder = -1;
    state.signalPathProgress = 0;
    state.signalPathOpacity = 0;
    return;
  }

  state.sequenceSignals.fill(0);
  const elapsed = (clock.elapsedTime - state.connectedDesignStart) % CONNECTED_SEQUENCE_CYCLE;

  CONNECTED_SEQUENCE.forEach((groupId, order) => {
    const anchor = labelAnchors.find((item) => item.group.id === groupId);
    if (!anchor) return;

    const phase = elapsed - order * SEQUENCE_STEP_DURATION;
    if (phase < 0 || phase >= SEQUENCE_LABEL_DURATION) return;

    const envelope = Math.sin((phase / SEQUENCE_LABEL_DURATION) * Math.PI);
    state.sequenceSignals[anchor.nodeIndex] = envelope * (groupId === "signal" ? 1.5 : 1.35);
  });

  state.signalPathOrder = -1;
  state.signalPathProgress = 0;
  state.signalPathOpacity = 0;

  for (let order = 0; order < CONNECTED_SEQUENCE.length; order += 1) {
    const pathStart = order * SEQUENCE_STEP_DURATION + SEQUENCE_PATH_START_OFFSET;
    const pathElapsed = elapsed - pathStart;
    if (pathElapsed < 0 || pathElapsed > SEQUENCE_PATH_DRAW_DURATION + SEQUENCE_PATH_FADE_DURATION) continue;

    state.signalPathOrder = order;
    state.signalPathProgress = THREE.MathUtils.clamp(pathElapsed / SEQUENCE_PATH_DRAW_DURATION, 0, 1);

    if (pathElapsed <= SEQUENCE_PATH_DRAW_DURATION) {
      state.signalPathOpacity = smoothStep(0, 0.12, state.signalPathProgress);
    } else {
      const fadeElapsed = pathElapsed - SEQUENCE_PATH_DRAW_DURATION;
      state.signalPathOpacity = 1 - smoothStep(0, SEQUENCE_PATH_FADE_DURATION, fadeElapsed);
    }
    break;
  }
}

function updateNodeMotion(time) {
  if (!nodePositionAttribute) return;

  nodes.forEach((node, index) => {
    const phase = node.motionPhase;
    const speed = node.motionSpeed;
    const amplitude = node.motionAmplitude;
    const tangentShiftA = Math.sin(time * speed + phase) * amplitude;
    const tangentShiftB = Math.cos(time * speed * 0.73 + phase * 1.7) * amplitude * 0.72;
    const radialShift = Math.sin(time * speed * 0.47 + phase * 2.3) * amplitude * 0.24;

    node.position
      .copy(node.basePosition)
      .addScaledVector(node.tangentA, tangentShiftA)
      .addScaledVector(node.tangentB, tangentShiftB)
      .addScaledVector(node.normal, radialShift);

    nodePositionAttribute.setXYZ(index, node.position.x, node.position.y, node.position.z);
  });

  nodePositionAttribute.needsUpdate = true;
  updateLinePositions();
}

function updateLinePositions() {
  if (!linePositionAttribute) return;

  edges.forEach((edge, index) => {
    const a = nodes[edge.a].position;
    const b = nodes[edge.b].position;
    const offset = index * 2;
    linePositionAttribute.setXYZ(offset, a.x, a.y, a.z);
    linePositionAttribute.setXYZ(offset + 1, b.x, b.y, b.z);
  });

  linePositionAttribute.needsUpdate = true;
}

function updatePointer(event) {
  const rect = canvas.getBoundingClientRect();
  state.pointerClient.set(event.clientX, event.clientY);
  state.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  state.pointerNdc.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
}

function markInteraction() {
  state.lastInteractionTime = clock.elapsedTime;
}

function goToDefaultView() {
  setAutoRotate(false);
  networkGroup.rotation.y = 0;
  resetCamera(true);
  state.reveal = 0;
  state.defaultViewWeight = 1;
  if (nodeMaterial) nodeMaterial.uniforms.uReveal.value = 0;
  if (guideGroup) {
    guideGroup.children.forEach((ring) => {
      ring.material.opacity = 0;
    });
  }
}

function toggleAutoRotate() {
  setAutoRotate(!state.autoRotateY);
}

function setAutoRotate(active) {
  state.autoRotateY = active;
  autoRotateButton.classList.toggle("active", state.autoRotateY);
  autoRotateButton.setAttribute("aria-pressed", state.autoRotateY ? "true" : "false");
}

function toggleConnectedDesign() {
  state.connectedDesignActive = !state.connectedDesignActive;
  state.connectedDesignStart = clock.elapsedTime;
  state.sequenceSignals.fill(0);
  state.signalPathSignals.fill(0);
  state.signalPathOrder = -1;
  state.signalPathProgress = 0;
  state.signalPathOpacity = 0;
  connectedDesignButton.classList.toggle("active", state.connectedDesignActive);
}

function pickNode() {
  if (!nodesMesh) return -1;
  raycaster.setFromCamera(state.pointerNdc, camera);
  const intersections = raycaster.intersectObject(nodesMesh, false);
  return intersections.length ? intersections[0].index : pickNearestProjectedNode();
}

function pickClickableAnchor() {
  const selected = pickNode();
  if (selected !== -1 && nodes[selected]?.isLabelAnchor) return selected;
  return pickNearestProjectedLabelAnchor();
}

function pickNearestProjectedLabelAnchor() {
  const maxDistance = Math.max(48, Math.min(window.innerWidth, window.innerHeight) * 0.09);
  const maxDistanceSq = maxDistance * maxDistance;
  let bestIndex = -1;
  let bestDistance = maxDistanceSq;

  labelAnchors.forEach((anchor) => {
    const node = nodes[anchor.nodeIndex];
    if (!node) return;

    const world = node.position.clone();
    networkGroup.localToWorld(world);
    const projected = world.project(camera);
    if (projected.z < -1 || projected.z > 1) return;

    const x = (projected.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-projected.y * 0.5 + 0.5) * window.innerHeight;
    const dx = x - state.pointerClient.x;
    const dy = y - state.pointerClient.y;
    const distanceSq = dx * dx + dy * dy;

    if (distanceSq < bestDistance) {
      bestDistance = distanceSq;
      bestIndex = node.index;
    }
  });

  return bestIndex;
}

function pickNearestProjectedNode() {
  const maxDistance = Math.max(42, Math.min(window.innerWidth, window.innerHeight) * 0.11);
  const maxDistanceSq = maxDistance * maxDistance;
  let bestIndex = -1;
  let bestDistance = maxDistanceSq;

  nodes.forEach((node, index) => {
    const world = node.position.clone();
    networkGroup.localToWorld(world);
    const projected = world.project(camera);
    if (projected.z < -1 || projected.z > 1) return;

    const x = (projected.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-projected.y * 0.5 + 0.5) * window.innerHeight;
    const dx = x - state.pointerClient.x;
    const dy = y - state.pointerClient.y;
    const distanceSq = dx * dx + dy * dy;

    if (distanceSq < bestDistance) {
      bestDistance = distanceSq;
      bestIndex = index;
    }
  });

  return bestIndex;
}

function updateHover() {
  if (!state.pointerInside) {
    state.hovered = -1;
    return;
  }

  state.hovered = state.reveal < 0.08 ? pickClickableAnchor() : pickNode();
}

function updateLabels() {
  labelAnchors.forEach((anchor) => {
    const node = nodes[anchor.nodeIndex];
    if (!node || !anchor.element) return;

    const world = node.position.clone();
    networkGroup.localToWorld(world);
    const projected = world.project(camera);
    const visible = projected.z > -1 && projected.z < 1;

    const x = (projected.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-projected.y * 0.5 + 0.5) * window.innerHeight;
    const clampedX = THREE.MathUtils.clamp(x, 58, window.innerWidth - 58);
    const clampedY = THREE.MathUtils.clamp(y - 38, 20, window.innerHeight - 20);
    const hovered = state.hovered === anchor.nodeIndex;

    anchor.element.textContent = hovered ? anchor.group.label : getShortLabel(anchor.group);
    anchor.element.classList.toggle("is-hovered", hovered);
    anchor.element.style.opacity = visible ? "1" : "0";
    anchor.element.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0) translate(-50%, -100%)`;
  });
}

function createStarField() {
  const rng = mulberry32(120394);
  const count = 520;
  const positions = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 1) {
    const direction = randomUnitVector(rng);
    const distance = 68 + rng() * 82;
    positions[i * 3] = direction.x * distance;
    positions[i * 3 + 1] = direction.y * distance;
    positions[i * 3 + 2] = direction.z * distance;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xcfd9ff,
    size: 0.13,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.35,
    depthWrite: false
  });

  starField = new THREE.Points(geometry, material);
  scene.add(starField);
}

function randomUnitVector(rng) {
  const z = rng() * 2 - 1;
  const theta = rng() * Math.PI * 2;
  const radius = Math.sqrt(Math.max(0, 1 - z * z));
  return new THREE.Vector3(Math.cos(theta) * radius, z, Math.sin(theta) * radius);
}

function decaySignals(dt) {
  const decay = Math.exp(-dt * 2.35);
  nodes.forEach((node) => {
    node.signal *= decay;
    if (node.signal < 0.003) node.signal = 0;
  });
}

function clearNetworkObjects() {
  labelLayer.innerHTML = "";
  state.hovered = -1;
  state.hoverSignals = new Float32Array(0);
  state.sequenceSignals = new Float32Array(0);
  state.signalPathSignals = new Float32Array(0);
  state.signalPathOrder = -1;
  state.signalPathProgress = 0;
  state.signalPathOpacity = 0;
  state.reveal = 0;

  if (connectedTitleGroup) {
    connectedTitleGroup.traverse((child) => {
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((material) => {
          material.map?.dispose();
          material.dispose();
        });
      } else if (child.material) {
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
    scene.remove(connectedTitleGroup);
  }

  [nodesMesh, linesMesh, guideGroup, signalPath?.group].forEach((object) => {
    if (!object) return;
    object.traverse?.((child) => {
      child.geometry?.dispose();
      if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
      else child.material?.dispose();
    });
    networkGroup.remove(object);
  });

  nodesMesh = null;
  linesMesh = null;
  guideGroup = null;
  signalPath = null;
  connectedTitleGroup = null;
  connectedTitleLetters = [];
  nodeMaterial = null;
  nodePositionAttribute = null;
  nodeSignalAttribute = null;
  nodeColorAttribute = null;
  linePositionAttribute = null;
  lineColorAttribute = null;
  signalPathPositionAttribute = null;
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  bloomPass.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  if (nodeMaterial) nodeMaterial.uniforms.uPixelRatio.value = pixelRatio;
  updateCameraLimits();
  updateConnectedTitleLayout();
}

function resetCamera(updateControls = true) {
  const distance = getFitDistance() * DEFAULT_VIEW_DISTANCE_SCALE;
  state.defaultCameraDistance = distance;
  updateCameraLimits(distance);
  camera.position.set(0, 0, distance);
  controls.target.set(0, 0, 0);
  if (updateControls) controls.update();
  updateConnectedTitleLayout();
}

function updateCameraLimits(defaultDistance = state.defaultCameraDistance || getFitDistance() * DEFAULT_VIEW_DISTANCE_SCALE) {
  controls.minDistance = Math.max(9, CONFIG.radius * 0.66);
  controls.maxDistance = Math.max(CONFIG.radius * 9, defaultDistance * 2.6);
}

function getFitDistance() {
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const tan = Math.tan(fov / 2);
  const aspect = Math.max(camera.aspect || 1, 0.1);
  const anchorRadius = GROUPS.reduce((max, group) => {
    return Math.max(max, group.anchor.length() * CONFIG.radius);
  }, CONFIG.radius);
  const radius = Math.max(CONFIG.radius * 1.2, anchorRadius * 1.18);
  const verticalFit = radius / tan;
  const horizontalFit = radius / (tan * aspect);
  return Math.max(CONFIG.radius * 2.75, verticalFit, horizontalFit);
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.045);
  const time = clock.elapsedTime;

  controls.update();
  if (state.autoRotateY) networkGroup.rotation.y += dt * 0.18;
  decaySignals(dt);
  updateNodeMotion(time);
  updateConnectedDesignLoop();
  updateSignalPath();
  updateHover();
  updateSignalAttributes(dt);
  updateLineColors();
  updateReveal(dt);

  if (guideGroup) guideGroup.rotation.y += dt * 0.018 * state.reveal;
  if (starField) starField.rotation.y -= dt * 0.006;

  updateConnectedTitle();
  updateLabels();
  composer.render();
}

function mulberry32(seed) {
  let value = seed >>> 0;
  return function nextRandom() {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
