class KubernetesCluster3D {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.ready = false;
    this.normalPods = [];
    this.eventPods = [];
    this.labels = [];
    this.explosions = [];
    this.beams = [];
    this.attackPaths = [];
    this.attackParticles = [];
    this.podCount = 15;
    this.autoRotate = true;
    this.heatmapEnabled = false;
    this.frozen = false;
    this.isDragging = false;    // true while user holds mouse button — pauses auto-spin
    this._dragMoved = false;    // distinguishes click from drag for pod focus
    this.clock = null;
    this.pointer = null;
    this.raycaster = null;
    this.hoveredPod = null;
    this.tooltip = document.getElementById("node-tooltip");
    this.workloads = [
      "api-gateway", "auth-service", "payments-v3", "ledger-sync",
      "customer-360", "risk-engine", "trade-router", "market-data",
      "notification", "audit-stream", "reporting", "policy-agent",
      "vault-sidecar", "ingress-nginx", "fraud-model", "session-cache",
      "settlement", "recon-worker", "pricing-engine", "portfolio-api",
      "identity-broker", "event-bus", "metrics-agent", "order-book",
      "data-export", "kyc-service", "limits-engine", "batch-runner",
      "web-frontend", "doc-parser", "token-service", "backup-agent"
    ];

    if (!window.THREE || !this.webGLAvailable()) {
      this.createFallback();
      return;
    }
    this.init();
  }

  webGLAvailable() {
    try {
      const testCanvas = document.createElement("canvas");
      return Boolean(window.WebGLRenderingContext && (testCanvas.getContext("webgl") || testCanvas.getContext("experimental-webgl")));
    } catch {
      return false;
    }
  }

  createFallback() {
    this.canvas.style.display = "none";
    const fallback = document.getElementById("fallback-cluster");
    if(fallback) fallback.classList.add("active");
  }

  init() {
    this.container = document.getElementById("graph-wrapper") || document.body;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    // Fog density reduced so the Cloud IAM beacon (world y≈8.85) stays fully
    // visible at all zoom levels. Linear fog start/end keeps the background dark.
    this.scene.fog = new THREE.Fog(0x090d16, 40, 90);
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    // y=4.5 vertically centres the view across the full scene span (y -4.7 → +8.85)
    this.camera.position.set(0, 4.5, 33);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance"
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
    this.renderer.setSize(width, height);
    this.renderer.setClearColor(0x090d16, 1);
    this.renderer.outputEncoding = THREE.sRGBEncoding;

    this.controls = window.THREE.OrbitControls ? new THREE.OrbitControls(this.camera, this.canvas) : null;
    if (this.controls) {
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.06;
      this.controls.enablePan = true;          // allow nudging up/down to see IAM beacon
      this.controls.screenSpacePanning = false; // pan moves parallel to the ground plane
      this.controls.minDistance = 5;    // reduced to 5 to allow closer zoom on individual nodes
      this.controls.maxDistance = 44;   // allows a clean wide pull-back
      // Clamp vertical orbit: never go below the ground plane or straight overhead
      this.controls.minPolarAngle = Math.PI * 0.08;  // ~14° from top
      this.controls.maxPolarAngle = Math.PI * 0.70;  // ~126° — stops before going under
      this.controls.autoRotate = false;
      // Pivot on the geometric centre of the scene, not the floor
      this.controls.target.set(0, 2.0, 0);
      this.controls.update();
    }

    this.clock = new THREE.Clock();
    this.pointer = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();
    this.clusterGroup = new THREE.Group();
    this.clusterGroup.position.y = 0.35;
    this.scene.add(this.clusterGroup);

    this.addLights();
    this.addEnvironment();
    this.createCluster();
    this.bindEvents();
    this.ready = true;
    this.animate();
  }

  addLights() {
    this.scene.add(new THREE.AmbientLight(0x00f0ff, 0.25));
    const key = new THREE.PointLight(0x00f0ff, 2.5, 45);
    key.position.set(8, 12, 12);
    this.scene.add(key);
    const rim = new THREE.PointLight(0xbd5cff, 2.0, 36);
    rim.position.set(-12, -4, -8);
    this.scene.add(rim);
    const green = new THREE.PointLight(0x39ff14, 1.2, 24);
    green.position.set(0, -5, 5);
    this.scene.add(green);

    // Directional light from top-front-right for realistic metallic specular reflections
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.35);
    dirLight.position.set(8, 16, 12);
    this.scene.add(dirLight);
  }

  addEnvironment() {
    const grid = new THREE.PolarGridHelper(16, 16, 8, 64, 0x00f0ff, 0x111625);
    grid.position.y = -5.0; // align with bases of computing towers
    grid.material.transparent = true;
    grid.material.opacity = 0.12;
    this.scene.add(grid);

    const particles = new THREE.BufferGeometry();
    const positions = [];
    for (let index = 0; index < 120; index += 1) {
      positions.push((Math.random() - 0.5) * 40, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30);
    }
    particles.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    this.starField = new THREE.Points(
      particles,
      new THREE.PointsMaterial({ color: 0x00f0ff, size: 0.02, transparent: true, opacity: 0.25, depthWrite: false })
    );
    this.scene.add(this.starField);

    // Realistic real-time scanning discovery ring
    const scanRingGeom = new THREE.RingGeometry(0.95, 1.0, 48);
    const scanRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    this.scanRing = new THREE.Mesh(scanRingGeom, scanRingMat);
    this.scanRing.position.y = -4.95; // slightly above grid to avoid z-fighting
    this.scanRing.rotation.x = Math.PI / 2;
    this.scanRing.scale.setScalar(0.15);
    this.scene.add(this.scanRing);
    this.scanRingRadius = 0.15;

    // Nebula halo rings (large, faint background wireframe shapes adding depth)
    this.nebulaRings = [];
    const nebulaColors = [0xbd5cff, 0x00f0ff, 0x6366f1];
    for (let i = 0; i < 3; i++) {
      const ringGeom = new THREE.TorusGeometry(18.0 + i * 2.5, 0.03, 8, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: nebulaColors[i],
        transparent: true,
        opacity: 0.025,
        depthWrite: false
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      this.scene.add(ring);
      this.nebulaRings.push(ring);
    }
  }

  getAssetTypeByName(name) {
    if (name.includes("gateway") || name.includes("ingress") || name.includes("auth") || name.includes("policy") || name.includes("identity")) {
      return "gateway";
    }
    if (name.includes("vault") || name.includes("cache") || name.includes("ledger") || name.includes("db") || name.includes("order-book")) {
      return "storage";
    }
    if (name.includes("worker") || name.includes("runner") || name.includes("agent") || name.includes("router") || name.includes("sync") || name.includes("backup")) {
      return "worker";
    }
    return "pod";
  }

  createNamespaceMarker(text, colorHex) {
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 128;
    const context = canvas.getContext("2d");
    
    // Transparent background, no heavy pill
    const colorStr = `#${colorHex.toString(16).padStart(6, '0')}`;
    
    // Thin accent line at the bottom
    context.strokeStyle = colorStr;
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(40, 95);
    context.lineTo(472, 95);
    context.stroke();
    
    // Render text - centered, high contrast white
    context.fillStyle = "#ffffff";
    context.font = "bold 32px 'JetBrains Mono', monospace";
    context.textAlign = "center";
    context.fillText(text.toUpperCase(), 256, 70);
    
    const texture = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: true }));
    sprite.scale.set(2.0, 0.5, 1);
    return sprite;
  }

  createCluster() {
    this.nsCenters = {
      "kube-system": new THREE.Vector3(0, 1.2, 0),
      "production": new THREE.Vector3(0, 0.6, 0),
      "staging": new THREE.Vector3(0, 0.0, 0),
      "development": new THREE.Vector3(0, -0.6, 0),
      "default": new THREE.Vector3(0, -1.2, 0)
    };
    
    const nsRadiuses = {
      "kube-system": 2.4,
      "production": 4.2,
      "staging": 6.0,
      "development": 7.8,
      "default": 9.6
    };

    const nsCounts = { "kube-system": 0, "production": 0, "staging": 0, "development": 0, "default": 0 };
    const nsTotals = { "kube-system": 3, "production": 3, "staging": 3, "development": 3, "default": 3 };
    const nsColors = {
      "kube-system": 0x6366f1, // Indigo
      "production": 0xff0055, // Cyber Pink/Red
      "staging": 0x39ff14, // Toxic Green
      "development": 0xff7b00, // Cyber Orange
      "default": 0x00f0ff // Cyber Cyan
    };

    // 1. Central API Reactor / Core Group (Highly detailed nuclear fusion design)
    this.controlPlane = new THREE.Group();
    this.controlPlane.position.set(0, 3.5, 0);
    this.clusterGroup.add(this.controlPlane);

    // Inner Glowing Fusion Core (Additive Blending)
    const innerCoreGeom = new THREE.SphereGeometry(0.65, 32, 32);
    const innerCoreMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending
    });
    this.controlPlaneInnerCore = new THREE.Mesh(innerCoreGeom, innerCoreMat);
    this.controlPlane.add(this.controlPlaneInnerCore);

    // Concentric rotating wireframe shell
    const shellGeom = new THREE.IcosahedronGeometry(1.15, 1);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x0066ff,
      emissiveIntensity: 0.4,
      metalness: 0.9,
      roughness: 0.2,
      wireframe: true,
      transparent: true,
      opacity: 0.15
    });
    const outerShell = new THREE.Mesh(shellGeom, shellMat);
    this.controlPlane.add(outerShell);

    // Gyroscopic Ring Assembly (polished chrome hoops rotating on multiple axes)
    const gyroRingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x00f0ff,
      emissiveIntensity: 0.25,
      metalness: 0.95,
      roughness: 0.08
    });
    this.controlPlaneGyro1 = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.035, 8, 48), gyroRingMat);
    this.controlPlaneGyro2 = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.035, 8, 48), gyroRingMat);
    this.controlPlaneGyro3 = new THREE.Mesh(new THREE.TorusGeometry(1.60, 0.035, 8, 48), gyroRingMat);
    
    this.controlPlaneGyro2.rotation.x = Math.PI / 4;
    this.controlPlaneGyro3.rotation.y = Math.PI / 4;

    this.controlPlane.add(this.controlPlaneGyro1);
    this.controlPlane.add(this.controlPlaneGyro2);
    this.controlPlane.add(this.controlPlaneGyro3);

    this.controlPlaneLight = new THREE.PointLight(0x00f0ff, 2.5, 15);
    this.controlPlaneLight.position.set(0, 3.5, 0);
    this.clusterGroup.add(this.controlPlaneLight);

    const cpLabel = this.createNamespaceMarker("K8S CORE REACTOR", 0x00f0ff);
    cpLabel.position.set(0, 5.2, 0);
    this.clusterGroup.add(cpLabel);

    // 2. Cloud IAM Provider Beacon (Polished gyro core)
    this.iamBeacon = new THREE.Group();
    this.iamBeacon.position.set(0, 8.5, 0);
    
    const iamCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.52, 0),
      new THREE.MeshStandardMaterial({
        color: 0xbd5cff,
        emissive: 0x8b5cf6,
        emissiveIntensity: 2.2,
        metalness: 0.95,
        roughness: 0.05,
        transparent: true,
        opacity: 0.95
      })
    );
    // Tag the core so the click handler can identify it as the IAM beacon
    iamCore.userData.isIAMBeacon = true;
    iamCore.userData.beaconGroup = this.iamBeacon;
    this.iamBeacon.add(iamCore);
    this.iamBeaconCore = iamCore;  // keep a direct reference
    
    const ring1 = new THREE.Mesh(
      new THREE.TorusGeometry(1.0, 0.03, 8, 32),
      new THREE.MeshStandardMaterial({ color: 0xbd5cff, metalness: 0.9, roughness: 0.1, transparent: true, opacity: 0.5 })
    );
    ring1.rotation.x = Math.PI / 2;
    this.iamBeacon.add(ring1);
    
    this.iamBeacon.userData = { ring1, ring2: null, iamCore, basePos: new THREE.Vector3(0, 8.5, 0) };
    this.clusterGroup.add(this.iamBeacon);

    const iamLabel = this.createNamespaceMarker("CLOUD IAM SECURITY", 0xbd5cff);
    iamLabel.position.set(0, 10.0, 0);
    this.clusterGroup.add(iamLabel);

    // 3. Create Worker Node Cyber-Towers (Detailed mechanical server stack design)
    this.nodes = {};
    const nodeConfigs = [
      { id: "tower-1", label: "k8s-compute-prod", color: 0xff0055, pos: new THREE.Vector3(-4.5, -5.0, -4.5) },
      { id: "tower-2", label: "k8s-compute-staging", color: 0x39ff14, pos: new THREE.Vector3(4.5, -5.0, -4.5) },
      { id: "tower-3", label: "k8s-compute-dev", color: 0xff7b00, pos: new THREE.Vector3(-4.5, -5.0, 4.5) },
      { id: "tower-4", label: "k8s-compute-default", color: 0x00f0ff, pos: new THREE.Vector3(4.5, -5.0, 4.5) }
    ];

    nodeConfigs.forEach(cfg => {
      // Material that will glow/flash during spot VM hijack simulation
      const customMaterial = new THREE.MeshStandardMaterial({
        color: cfg.color,
        emissive: cfg.color,
        emissiveIntensity: 0.8,
        transparent: true,
        opacity: 0.5
      });

      // Central glowing core pylon (serves as the main animated pylon chassis)
      const glowingCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 3.8, 8),
        customMaterial
      );
      glowingCore.position.copy(cfg.pos).add(new THREE.Vector3(0, 2.0, 0));
      this.clusterGroup.add(glowingCore);

      // Create Stacked Server Slabs with front LED strips
      const slabGeom = new THREE.BoxGeometry(0.7, 0.26, 0.7);
      const slabMat = new THREE.MeshStandardMaterial({
        color: 0x141824,
        metalness: 0.95,
        roughness: 0.15
      });
      const ledGeom = new THREE.BoxGeometry(0.45, 0.03, 0.02);

      for (let i = 0; i < 4; i++) {
        const yOffset = -1.5 + i * 1.0; // stack from base to top
        
        // Server slab box
        const slab = new THREE.Mesh(slabGeom, slabMat);
        slab.position.set(0, yOffset, 0);
        glowingCore.add(slab);

        // Glowing LED strip sharing customMaterial
        const led = new THREE.Mesh(ledGeom, customMaterial);
        led.position.set(0, yOffset, 0.361);
        glowingCore.add(led);
      }

      // Top glowing energy beacon (sleeker glowing sphere)
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 16, 16),
        new THREE.MeshStandardMaterial({
          color: cfg.color,
          emissive: cfg.color,
          emissiveIntensity: 1.2,
          metalness: 0.9,
          roughness: 0.1,
          transparent: true,
          opacity: 0.9
        })
      );
      ball.position.copy(cfg.pos).add(new THREE.Vector3(0, 4.0, 0));
      this.clusterGroup.add(ball);
      this.nodeBeacons = this.nodeBeacons || [];
      this.nodeBeacons.push(ball);

      // Subtle base marker ring
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.5, 0.015, 4, 24),
        new THREE.MeshBasicMaterial({ color: cfg.color, transparent: true, opacity: 0.15 })
      );
      ring.position.copy(cfg.pos).add(new THREE.Vector3(0, 0.02, 0));
      ring.rotation.x = Math.PI / 2;
      this.clusterGroup.add(ring);

      this.nodes[cfg.id] = { plate: glowingCore, ring, pos: cfg.pos, color: cfg.color, ball };
    });

    // 4. Create Concentric Namespace Rings and scheduling Pods
    Object.keys(this.nsCenters).forEach(ns => {
      const center = this.nsCenters[ns];
      const radius = nsRadiuses[ns];
      const color = nsColors[ns];
      
      const ringGeom = new THREE.TorusGeometry(radius, 0.025, 4, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: color,
        transparent: true,
        opacity: 0.18,
        depthWrite: false
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.position.copy(center);
      ring.rotation.x = Math.PI / 2;
      this.clusterGroup.add(ring);
      
      const nsLabelAngles = {
        "kube-system": Math.PI * 0.2,
        "production": Math.PI * 0.6,
        "staging": Math.PI * 1.0,
        "development": Math.PI * 1.4,
        "default": Math.PI * 1.8
      };
      const labelAngle = nsLabelAngles[ns];
      const labelPos = new THREE.Vector3(
        center.x + radius * Math.cos(labelAngle),
        center.y + 0.6,
        center.z + radius * Math.sin(labelAngle)
      );
      const nsMarker = this.createNamespaceMarker(ns, color);
      nsMarker.position.copy(labelPos);
      this.clusterGroup.add(nsMarker);
    });

    // 5. Create Pods spaced evenly along namespace rings
    const namespaces = ["kube-system", "production", "staging", "development", "default"];
    for (let index = 0; index < this.podCount; index += 1) {
      const ns = namespaces[index % namespaces.length];
      
      const count = nsCounts[ns];
      nsCounts[ns] += 1;
      
      const center = this.nsCenters[ns];
      const radius = nsRadiuses[ns];
      const total = nsTotals[ns];
      
      const angle = (count / total) * Math.PI * 2;
      const position = new THREE.Vector3(
        center.x + radius * Math.cos(angle),
        center.y + 0.35 + Math.sin(count * 2) * 0.1, // float slightly above ring
        center.z + radius * Math.sin(angle)
      );

      const assetType = this.getAssetTypeByName(this.workloads[index]);
      const pod = this.createPod(position, "normal", this.workloads[index], index, assetType);
      
      pod.userData.namespace = ns;
      pod.userData.nodePos = center;
      this.normalPods.push(pod);
      this.clusterGroup.add(pod);
      
      const label = this.createLabel(this.workloads[index]);
      label.position.copy(position).add(new THREE.Vector3(0, 0.8, 0));
      label.visible = false;
      this.labels.push(label);
      this.clusterGroup.add(label);
    }

    this.createConnections();
  }

  fibonacciPosition(index, count, radius) {
    const phi = Math.acos(1 - 2 * (index + 0.5) / count);
    const theta = Math.PI * (1 + Math.sqrt(5)) * index;
    return new THREE.Vector3(
      radius * Math.cos(theta) * Math.sin(phi),
      radius * Math.cos(phi),
      radius * Math.sin(theta) * Math.sin(phi)
    );
  }

  getGeometryForAssetType(assetType, isNormal) {
    const size = isNormal ? 0.32 : 0.48;
    switch(assetType) {
      case "gateway": return new THREE.OctahedronGeometry(size * 1.15, 0);
      case "storage": return new THREE.CylinderGeometry(size * 0.8, size * 0.8, size * 1.3, 6);
      case "worker": return new THREE.BoxGeometry(size * 1.1, size * 1.1, size * 1.1);
      default: return new THREE.IcosahedronGeometry(size, 1);
    }
  }

  createPod(position, type, name, index = 0, assetType = "pod") {
    const baseColor = this.heatmapEnabled ? 0xf43f5e : 0x38bdf8;
    const baseEmissive = this.heatmapEnabled ? 0xbe123c : 0x0284c7;

    const palette = {
      normal: { color: baseColor, emissive: baseEmissive, intensity: 0.70 },
      attack: { color: 0xfb7185, emissive: 0xe11d48, intensity: 1.30 },
      critical: { color: 0xf43f5e, emissive: 0xbe123c, intensity: 1.60 },
      safe: { color: 0x10b981, emissive: 0x047857, intensity: 1.00 },
      dead: { color: 0x475569, emissive: 0x1e293b, intensity: 0.10 }
    };
    
    const style = palette[type] || palette.normal;
    const group = new THREE.Group();
    group.position.copy(position);
    group.userData = { isPod: true, type, name, index, phase: Math.random() * Math.PI * 2, originalStyle: style, assetType };

    const geometry = this.getGeometryForAssetType(assetType, type === "normal");
    const core = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: style.color,
        emissive: style.emissive,
        emissiveIntensity: style.intensity,
        metalness: 0.85,
        roughness: 0.15,
        transparent: true,
        opacity: 0.95
      })
    );
    core.userData.parentPod = group;
    group.add(core);
    group.userData.core = core;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(type === "normal" ? 0.52 : 0.70, 0.022, 5, 24), // Increased by 20%
      new THREE.MeshBasicMaterial({ color: style.color, transparent: true, opacity: 0.6 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.userData.parentPod = group;
    ring.visible = (type !== "normal"); // hide ring for normal pods to reduce clutter!
    group.add(ring);
    group.userData.ring = ring;

    if (type === "attack" || type === "critical") {
      const glow = new THREE.PointLight(style.color, 2, 8);
      group.add(glow);
      const glowSphere = new THREE.Mesh(
        new THREE.SphereGeometry(type === "normal" ? 0.45 : 0.65, 16, 16),
        new THREE.MeshBasicMaterial({ color: style.color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending })
      );
      group.add(glowSphere);
      group.userData.glowSphere = glowSphere;
    }

    // Micro particle halo orbit
    const haloGeo = new THREE.BufferGeometry();
    const haloPositions = [];
    const haloCount = 10;
    for (let i = 0; i < haloCount; i++) {
      const angle = (i / haloCount) * Math.PI * 2;
      const radius = 0.5 + Math.random() * 0.15;
      haloPositions.push(
        Math.cos(angle) * radius,
        (Math.random() - 0.5) * 0.2,
        Math.sin(angle) * radius
      );
    }
    haloGeo.setAttribute('position', new THREE.Float32BufferAttribute(haloPositions, 3));
    const haloMat = new THREE.PointsMaterial({
      color: style.color,
      size: 0.05,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending
    });
    const halo = new THREE.Points(haloGeo, haloMat);
    group.add(halo);
    group.userData.halo = halo;

    return group;
  }

  createConnections() {
    const positions = [];
    const schedulerPositions = [];
    
    // 1. Pod Schedule lines down to closest Host Node (Pillar) and Ring tracks
    this.normalPods.forEach((pod, index) => {
      // Find closest worker node tower
      let closestTower = null;
      let minDist = Infinity;
      Object.keys(this.nodes).forEach(key => {
        const dist = pod.position.distanceTo(this.nodes[key].pos);
        if (dist < minDist) {
          minDist = dist;
          closestTower = this.nodes[key];
        }
      });

      if (closestTower) {
        // Draw schedule line from pod to the top ball of the tower
        const targetPos = closestTower.pos.clone().add(new THREE.Vector3(0, 4.0, 0));
        schedulerPositions.push(pod.position.x, pod.position.y, pod.position.z, targetPos.x, targetPos.y, targetPos.z);
      }
      
      // Neighbor connections within the same namespace ring
      const distances = this.normalPods
        .map((other, otherIndex) => ({ other, otherIndex, distance: pod.position.distanceTo(other.position) }))
        .filter(item => item.otherIndex > index)
        .sort((a, b) => a.distance - b.distance);
        
      distances.forEach(({ other }) => {
        if (pod.userData.namespace === other.userData.namespace) {
          positions.push(pod.position.x, pod.position.y, pod.position.z, other.position.x, other.position.y, other.position.z);
        }
      });
    });
    
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    this.connectionMesh = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.01, blending: THREE.AdditiveBlending })
    );
    this.clusterGroup.add(this.connectionMesh);

    const schedGeom = new THREE.BufferGeometry();
    schedGeom.setAttribute("position", new THREE.Float32BufferAttribute(schedulerPositions, 3));
    this.schedulerMesh = new THREE.LineSegments(
      schedGeom,
      new THREE.LineBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.015 })
    );
    this.clusterGroup.add(this.schedulerMesh);
    
    // 2. Control plane backbone connects physical worker towers to central API Server Reactor
    const backbonePositions = [];
    const apiServerPos = new THREE.Vector3(0, 3.5, 0);
    
    Object.keys(this.nodes).forEach(key => {
      const targetPos = this.nodes[key].pos.clone().add(new THREE.Vector3(0, 4.0, 0));
      backbonePositions.push(targetPos.x, targetPos.y, targetPos.z, apiServerPos.x, apiServerPos.y, apiServerPos.z);
    });
    
    const bbGeom = new THREE.BufferGeometry();
    bbGeom.setAttribute("position", new THREE.Float32BufferAttribute(backbonePositions, 3));
    this.bbLineMesh = new THREE.LineSegments(
      bbGeom,
      new THREE.LineBasicMaterial({ color: 0x6366f1, transparent: true, opacity: 0.03 })
    );
    this.clusterGroup.add(this.bbLineMesh);

    // Telemetry data streams (glowing packets traveling in real time)
    this.dataStreams = [];
    Object.keys(this.nodes).forEach(key => {
      const startPos = this.nodes[key].pos.clone().add(new THREE.Vector3(0, 4.0, 0));
      const endPos = apiServerPos.clone();
      
      for (let i = 0; i < 2; i++) {
        const packet = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending })
        );
        this.clusterGroup.add(packet);
        this.dataStreams.push({
          mesh: packet,
          start: startPos,
          end: endPos,
          progress: i * 0.5
        });
      }
    });
  }

  createLabel(text) {
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 128;
    const context = canvas.getContext("2d");
    
    // Sleek minimal background
    context.fillStyle = "rgba(10, 15, 30, 0.85)";
    if (context.roundRect) {
      context.roundRect(40, 20, 432, 88, 12);
    } else {
      context.fillRect(40, 20, 432, 88);
    }
    context.fill();
    
    // Thin accent border
    context.strokeStyle = "rgba(0, 240, 255, 0.4)";
    context.lineWidth = 2;
    if (context.roundRect) {
      context.roundRect(40, 20, 432, 88, 12);
    } else {
      context.strokeRect(40, 20, 432, 88);
    }
    context.stroke();
    
    // Hover text value
    context.fillStyle = "#ffffff";
    context.font = "500 28px 'JetBrains Mono', monospace";
    context.textAlign = "center";
    context.fillText(text, 256, 72);
    
    const texture = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: true }));
    sprite.scale.set(1.5, 0.375, 1);
    return sprite;
  }

  bindEvents() {
    addEventListener("resize", () => this.resize());
    this.canvas.addEventListener("pointermove", event => this.handlePointer(event));
    this.canvas.addEventListener("pointerleave", () => this.clearHover());
    this.canvas.addEventListener("dblclick", event => this.handleDoubleClick(event));

    // ── Drag-detection for auto-rotate pause ─────────────────────────────────
    // Pause clusterGroup auto-spin while user is orbiting/dragging so that
    // mouse direction maps 1-to-1 onto orbit direction (no fighting the spin).
    this.canvas.addEventListener("pointerdown", () => {
      this.isDragging = true;
      this._dragMoved = false;
    });
    this.canvas.addEventListener("pointermove", () => {
      if (this.isDragging) this._dragMoved = true;
    }, { passive: true });
    this.canvas.addEventListener("pointerup", event => {
      const wasDrag = this._dragMoved;
      this.isDragging = false;
      this._dragMoved = false;
      // Resume auto-rotate after a 1.8 s idle so it doesn't restart mid-interaction
      clearTimeout(this._resumeTimer);
      this._resumeTimer = setTimeout(() => { this.isDragging = false; }, 1800);

      // Single-click (no drag movement) on a pod = smooth focus zoom
      if (!wasDrag && !this.frozen && this.raycaster) {
        const rect = this.canvas.getBoundingClientRect();
        const px = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const py = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera({ x: px, y: py }, this.camera);

        // Include the Cloud IAM beacon core in the hit-test
        const iamMeshes = this.iamBeaconCore ? [this.iamBeaconCore] : [];
        const podMeshes = [...this.normalPods, ...this.eventPods]
          .flatMap(pod => pod.children.filter(c => c.isMesh));
        const hit = this.raycaster.intersectObjects([...podMeshes, ...iamMeshes], false)[0];
        if (hit) {
          if (hit.object.userData.isIAMBeacon) {
            // Focus directly on the IAM beacon world position
            this.focusOnPosition(this.iamBeacon.position);
          } else {
            const pod = hit.object.userData.parentPod;
            this.focusOnPosition(pod.position);
          }
        }
      }
    });
  }

  handleDoubleClick(event) {
    if (!this.ready || !this.raycaster || this.frozen) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const iamMeshes = this.iamBeaconCore ? [this.iamBeaconCore] : [];
    const podMeshes = [...this.normalPods, ...this.eventPods].flatMap(pod => pod.children.filter(child => child.isMesh));
    const hit = this.raycaster.intersectObjects([...podMeshes, ...iamMeshes], false)[0];
    if (hit) {
      if (hit.object.userData.isIAMBeacon) {
        this.focusOnPosition(this.iamBeacon.position);
      } else {
        const pod = hit.object.userData.parentPod;
        this.focusOnPosition(pod.position);
      }
    } else {
      this.focusOnPosition(new THREE.Vector3(0, 0, 0));
    }
  }

  focusOnPosition(position) {
    if (!this.controls) return;

    let safeTarget, targetCamPos;

    if (position.x === 0 && position.y === 0 && position.z === 0) {
      // Reset view to original overview
      safeTarget = new THREE.Vector3(0, 2.0, 0);
      targetCamPos = new THREE.Vector3(0, 4.5, 33);
    } else {
      // World-space position: iamBeacon is inside clusterGroup, so offset by clusterGroup.position.y
      const worldY = position.y + (this.clusterGroup ? this.clusterGroup.position.y : 0);
      const isHighTarget = worldY > 6.5;  // true when focusing on the Cloud IAM beacon

      if (isHighTarget) {
        // Zoom in close to the Cloud IAM beacon (world Y ≈ 8.85)
        safeTarget = new THREE.Vector3(0, worldY, 0);
        targetCamPos = new THREE.Vector3(0, worldY + 1.2, 7.5);
      } else {
        // Normal pod focus: pull X/Z slightly toward center, clamp Y
        const targetY = Math.max(0.5, Math.min(5.5, position.y));
        safeTarget = new THREE.Vector3(position.x * 0.5, targetY, position.z * 0.5);
        const dir = new THREE.Vector3().subVectors(this.camera.position, safeTarget).normalize();
        const ZOOM_DIST = 9;
        targetCamPos = safeTarget.clone().add(dir.multiplyScalar(ZOOM_DIST));
      }
    }

    if (window.gsap) {
      gsap.to(this.controls.target, {
        x: safeTarget.x,
        y: safeTarget.y,
        z: safeTarget.z,
        duration: 0.75,
        ease: "power2.out"
      });
      gsap.to(this.camera.position, {
        x: targetCamPos.x,
        y: targetCamPos.y,
        z: targetCamPos.z,
        duration: 0.75,
        ease: "power2.out"
      });
    } else {
      this.controls.target.copy(safeTarget);
      this.camera.position.copy(targetCamPos);
    }
  }

  handlePointer(event) {
    if (!this.ready || !this.raycaster || this.frozen) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const iamMeshes = this.iamBeaconCore ? [this.iamBeaconCore] : [];
    const podMeshes = [...this.normalPods, ...this.eventPods].flatMap(pod => pod.children.filter(child => child.isMesh));
    const hit = this.raycaster.intersectObjects([...podMeshes, ...iamMeshes], false)[0];

    // Show pointer cursor on any clickable object (pod or IAM beacon)
    this.canvas.style.cursor = hit ? "pointer" : "grab";

    if (!hit) { this.clearHover(); return; }

    // IAM beacon hover — just show cursor, no pod-tooltip
    if (hit.object.userData.isIAMBeacon) {
      this.clearHover();
      return;
    }

    const pod = hit.object.userData.parentPod;
    if (this.hoveredPod !== pod) {
      this.clearHover();
      this.hoveredPod = pod;
      pod.userData.hovered = true;
    }
    if(this.tooltip) {
      this.tooltip.classList.add("visible");
      this.tooltip.style.left = `${Math.min(event.clientX + 15, innerWidth - 170)}px`;
      this.tooltip.style.top = `${Math.min(event.clientY + 15, innerHeight - 90)}px`;
      document.getElementById("tooltip-name").textContent = pod.userData.name;
    }
  }

  clearHover() {
    if (this.hoveredPod) this.hoveredPod.userData.hovered = false;
    this.hoveredPod = null;
    this.tooltip?.classList.remove("visible");
  }

  async simulate(type, callbacks = {}) {
    if (!this.ready) return null;
    const isCritical = type !== "legit";
    
    // Select an existing normal pod to compromise
    const availablePods = this.normalPods.filter(p => p.userData.type === "normal" && !p.userData.quarantined);
    if (availablePods.length === 0) return null;
    
    const pod = availablePods[Math.floor(Math.random() * availablePods.length)];
    pod.userData.type = isCritical ? "critical" : "safe";
    
    // Visually transform the compromised node
    const style = { color: 0xf43f5e, emissive: 0xbe123c, intensity: 2.5 };
    if (!isCritical) {
      style.color = 0x10b981;
      style.emissive = 0x047857;
      style.intensity = 1.5;
    }
    
    pod.userData.core.material.color.setHex(style.color);
    pod.userData.core.material.emissive.setHex(style.emissive);
    pod.userData.core.material.emissiveIntensity = style.intensity;
    pod.userData.ring.material.color.setHex(style.color);
    pod.userData.ring.visible = true;
    if (pod.userData.halo) {
      pod.userData.halo.material.color.setHex(style.color);
    }
    
    if (isCritical) {
      // Add Glow Effect & Animated Warning Ring
      const glow = new THREE.PointLight(style.color, 4.0, 18);
      pod.add(glow);
      const glowSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.8, 24, 24),
        new THREE.MeshBasicMaterial({ color: style.color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending })
      );
      pod.add(glowSphere);
      pod.userData.glow = glow;
      pod.userData.glowSphere = glowSphere;
      
      this.createQuarantine(pod.position);
      pod.userData.quarantined = true;

      // Item 2: COMPROMISED NODE EMPHASIS (Stronger pulsing glow, expanding ring, beacon effect)
      if (window.gsap) {
        gsap.to(glowSphere.scale, { x: 3.5, y: 3.5, z: 3.5, duration: 1.5, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(glowSphere.material, { opacity: 0.1, duration: 1.5, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(glow, { intensity: 8.0, duration: 0.5, repeat: -1, yoyo: true });
      }
    }
    
    this.eventPods.push(pod);
    
    if (window.gsap) {
      gsap.fromTo(pod.scale, {x:0.5, y:0.5, z:0.5}, { x: 2.0, y: 2.0, z: 2.0, duration: 1.0, ease: "elastic.out(1, 0.3)" });
    } else {
      pod.scale.setScalar(2.0);
    }

    callbacks.onSpawn?.(pod, pod.position.clone());
    
    // CUSTOM ATTACK ANIMATIONS
    if(type === "cicd_compromise") {
      // Find two random normal pods to corrupt
      const targets = this.normalPods.sort(() => 0.5 - Math.random()).slice(0, 2);
      targets.forEach(t => {
        t.userData.core.material.color.setHex(0xff3e57);
        t.userData.core.material.emissive.setHex(0xe00830);
      });
      setTimeout(() => this.drawAttackPath([pod, ...targets]), 400);
    } else if (type === "spot_hijack") {
      // Massive glow and host node tower compromise effect
      const glow = new THREE.PointLight(0xffaa00, 3, 15);
      pod.add(glow);
      pod.scale.setScalar(1.5);
      
      // Find closest worker node tower
      let closestTower = null;
      let minDist = Infinity;
      Object.keys(this.nodes).forEach(key => {
        const dist = pod.position.distanceTo(this.nodes[key].pos);
        if (dist < minDist) {
          minDist = dist;
          closestTower = this.nodes[key];
        }
      });
      
      if (closestTower && window.gsap) {
        const originalColor = closestTower.plate.material.color.getHex();
        const originalEmissive = closestTower.plate.material.emissive.getHex();
        const originalIntensity = closestTower.plate.material.emissiveIntensity;
        
        gsap.to(closestTower.plate.material.color, { r: 1.0, g: 0.35, b: 0.0, duration: 0.4, repeat: 9, yoyo: true });
        gsap.to(closestTower.plate.material, { emissiveIntensity: 2.0, duration: 0.4, repeat: 9, yoyo: true, onComplete: () => {
          closestTower.plate.material.color.setHex(originalColor);
          closestTower.plate.material.emissive.setHex(originalEmissive);
          closestTower.plate.material.emissiveIntensity = originalIntensity;
        }});
      }
    } else if (type === "iam_abuse") {
      // Data exfiltration beam to the Cloud IAM Provider Beacon
      const origin = new THREE.Vector3(0, 9.5, 0);
      const geom = new THREE.BufferGeometry().setFromPoints([pod.position, origin]);
      const mat = new THREE.LineBasicMaterial({ color: 0xe879f9, transparent: true, opacity: 0.95, depthTest: false });
      const beam = new THREE.Line(geom, mat);
      this.clusterGroup.add(beam);
      this.beams = this.beams || [];
      this.beams.push(beam);
      
      // Pulsate IAM Core
      if (this.iamBeacon && this.iamBeacon.userData.iamCore && window.gsap) {
        gsap.fromTo(this.iamBeacon.userData.iamCore.scale, {x:1.0, y:1.0, z:1.0}, {x:2.0, y:2.0, z:2.0, duration: 0.4, yoyo:true, repeat:5});
      }
    }

    await this.wait(520);
    
    callbacks.onSignal?.(pod);
    await this.wait(980);
    if(isCritical) this.neutralizePod(pod);
    callbacks.onDetected?.(pod);
    
    return pod;
  }

  neutralizePod(pod) {
    this.createExplosion(pod.position, 0xff183f);
    const core = pod.userData.core;
    if (window.gsap) {
      gsap.to(core.material.color, { r: 0.25, g: 0.28, b: 0.32, duration: 0.35 });
      gsap.to(core.material, { emissiveIntensity: 0.05, duration: 0.35 });
      gsap.to(pod.scale, { x: 0.08, y: 0.08, z: 0.08, duration: 0.75, delay: 0.22, ease: "power3.in" });
    } else {
      pod.visible = false;
    }
    pod.userData.type = "dead";
  }

  createExplosion(position, color) {
    const particles = [];
    for (let index = 0; index < 42; index += 1) {
      const mesh = new THREE.Mesh(new THREE.TetrahedronGeometry(Math.random() * 0.075 + 0.035), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 }));
      mesh.position.copy(position);
      mesh.userData.velocity = new THREE.Vector3((Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.22);
      mesh.userData.life = 1;
      this.clusterGroup.add(mesh);
      particles.push(mesh);
    }
    this.explosions.push(...particles);
  }

  // Item 3: ATTACK STEP INDICATOR
  showFloatingLabel(text, position) {
    const vector = position.clone();
    vector.project(this.camera);
    
    // Convert to CSS coordinates
    const x = (vector.x * 0.5 + 0.5) * this.container.clientWidth;
    const y = (-(vector.y * 0.5) + 0.5) * this.container.clientHeight;
    
    const label = document.createElement("div");
    label.className = "floating-attack-step";
    label.textContent = text;
    label.style.left = `${x}px`;
    label.style.top = `${y - 60}px`;
    this.container.appendChild(label);
    
    setTimeout(() => {
      label.remove();
    }, 2500); // 2.5s is the duration of the floatUp CSS animation
  }

  createQuarantine(position) {
    const group = new THREE.Group();
    group.position.copy(position);
    for (let index = 0; index < 3; index += 1) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.6 + index * 0.5, 0.03, 8, 48), new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.5 - index * 0.15 }));
      ring.rotation.set(index * 0.8, index * 0.5, index * 1.1);
      group.add(ring);
    }
    group.userData.quarantine = true;
    this.clusterGroup.add(group);
  }

  drawAttackPath(pods) {
    if(pods.length < 2) return;
    const positions = [];
    pods.forEach(p => {
      positions.push(p.position.x, p.position.y, p.position.z);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({ color: 0xf43f5e, linewidth: 3.5, transparent: true, opacity: 0.95, depthTest: false });
    const line = new THREE.Line(geometry, material);
    this.clusterGroup.add(line);
    this.attackPaths.push(line);
    
    if(window.gsap) {
      gsap.fromTo(material, { opacity: 0 }, { opacity: 0.9, duration: 0.5, repeat: 4, yoyo: true });
    }

    // Add animating particle along path
    for (let i = 0; i < pods.length - 1; i++) {
      const particle = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.95, depthTest: false })
      );
      const pLight = new THREE.PointLight(0xfb7185, 2, 4);
      particle.add(pLight);
      
      particle.userData = {
        startPos: pods[i].position.clone(),
        endPos: pods[i+1].position.clone(),
        progress: 0,
        speed: 0.015
      };
      particle.position.copy(particle.userData.startPos);
      this.clusterGroup.add(particle);
      this.attackParticles.push(particle);
    }
  }

  setRiskHeatmap(enabled) {
    this.heatmapEnabled = enabled;
    this.normalPods.forEach((pod) => {
      const core = pod.userData.core;
      if(enabled) {
        const risk = Math.random();
        const r = 0.2 + risk * 0.8;
        core.material.color.setRGB(r, 0, 0);
        core.material.emissive.setRGB(r*0.5, 0, 0);
      } else {
        core.material.color.setHex(pod.userData.originalStyle.color);
        core.material.emissive.setHex(pod.userData.originalStyle.emissive);
      }
    });
  }

  freeze(enabled) {
    this.frozen = enabled;
  }

  rotate(direction) {
    if (!this.clusterGroup) return;
    if (window.gsap) gsap.to(this.clusterGroup.rotation, { y: this.clusterGroup.rotation.y + direction * 0.65, duration: 0.7, ease: "power2.out" });
    else this.clusterGroup.rotation.y += direction * 0.65;
  }

  zoom(delta) {
    if (!this.camera) return;
    // Match the minDistance (5) and maxDistance (44) set on OrbitControls
    const targetZ = Math.max(5, Math.min(44, this.camera.position.z + delta));
    if (window.gsap) gsap.to(this.camera.position, { z: targetZ, duration: 0.55, ease: "power2.out" });
    else this.camera.position.z = targetZ;
  }

  resetEvents() {
    this.eventPods.forEach(pod => this.clusterGroup?.remove(pod));
    this.eventPods = [];
    this.attackPaths.forEach(p => this.clusterGroup?.remove(p));
    this.attackPaths = [];
    this.attackParticles.forEach(p => this.clusterGroup?.remove(p));
    this.attackParticles = [];
    if(this.beams) {
      this.beams.forEach(b => this.clusterGroup?.remove(b));
      this.beams = [];
    }
    if (this.clusterGroup) {
      [...this.clusterGroup.children].filter(c => c.userData.quarantine).forEach(c => this.clusterGroup.remove(c));
    }
    // Restore normal pods colors
    this.normalPods.forEach(p => {
      p.userData.type = "normal";
      p.userData.quarantined = false;
      if (p.userData.glow) p.remove(p.userData.glow);
      if (p.userData.glowSphere) p.remove(p.userData.glowSphere);
      p.userData.glow = null;
      p.userData.glowSphere = null;
      p.userData.core.material.color.setHex(p.userData.originalStyle.color);
      p.userData.core.material.emissive.setHex(p.userData.originalStyle.emissive);
      p.userData.core.material.emissiveIntensity = p.userData.originalStyle.intensity;
      p.userData.ring.material.color.setHex(p.userData.originalStyle.color);
      p.userData.ring.visible = false;
      if (p.userData.halo) {
        p.userData.halo.material.color.setHex(p.userData.originalStyle.color);
      }
      p.scale.setScalar(1);
    });
  }

  resize() {
    if (!this.ready) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width === 0 || height === 0) return; // Hidden
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
  }

  animate() {
    if (!this.ready) return;
    requestAnimationFrame(() => this.animate());
    const time = this.clock.getElapsedTime();
    // Pause clusterGroup auto-spin while the user is dragging/orbiting.
    // This makes drag-left = orbit-left feel 1:1 and predictable.
    if (!this.frozen && this.autoRotate && !this.hoveredPod && !this.isDragging) {
      this.clusterGroup.rotation.y += 0.00115;
    }
    
    if(!this.frozen) {
      // Rotate K8S CORE REACTOR and its gyroscopic rings
      if (this.controlPlane) {
        this.controlPlane.rotation.y += 0.0025;
        if (this.controlPlaneInnerCore) {
          const corePulse = 1.0 + Math.sin(time * 3.5) * 0.08;
          this.controlPlaneInnerCore.scale.setScalar(corePulse);
        }
        // Independent gyroscopic ring rotation
        if (this.controlPlaneGyro1) {
          this.controlPlaneGyro1.rotation.x += 0.012;
          this.controlPlaneGyro1.rotation.y += 0.008;
        }
        if (this.controlPlaneGyro2) {
          this.controlPlaneGyro2.rotation.y -= 0.008;
          this.controlPlaneGyro2.rotation.z += 0.012;
        }
        if (this.controlPlaneGyro3) {
          this.controlPlaneGyro3.rotation.z += 0.015;
          this.controlPlaneGyro3.rotation.x -= 0.006;
        }
      }
      // Rotate node beacons
      if (this.nodeBeacons) {
        this.nodeBeacons.forEach(b => {
          b.rotation.y += 0.012;
          b.rotation.x += 0.006;
        });
      }
      // Rotate and bob CLOUD IAM Provider Beacon
      if (this.iamBeacon) {
        this.iamBeacon.userData.ring1.rotation.y += 0.015;
        if (this.iamBeacon.userData.ring2) {
          this.iamBeacon.userData.ring2.rotation.x -= 0.012;
        }
        this.iamBeacon.userData.iamCore.rotation.z -= 0.01;
        this.iamBeacon.userData.iamCore.rotation.x += 0.005;
        // Bob up and down slowly using sine wave
        this.iamBeacon.position.y = 8.5 + Math.sin(time * 2.0) * 0.18;
      }
      // Animate discovery scan ring sweep on floor grid via scaling (GPU-accelerated, no geometry recreate)
      if (this.scanRing) {
        this.scanRingRadius += 0.095;
        if (this.scanRingRadius > 17.5) {
          this.scanRingRadius = 0.15;
        }
        this.scanRing.scale.set(this.scanRingRadius, this.scanRingRadius, 1);
        const progress = this.scanRingRadius / 17.5;
        this.scanRing.material.opacity = Math.max(0, (1 - progress) * 0.4);
      }

      // Rotate nebula background rings
      if (this.nebulaRings) {
        this.nebulaRings.forEach((ring, idx) => {
          ring.rotation.x += 0.0003 * (idx + 1);
          ring.rotation.y += 0.0002 * (idx + 1);
        });
      }

      // Rotate ambient particles starfield
      if (this.starField) {
        this.starField.rotation.y += 0.0005;
        this.starField.rotation.x += 0.0003;
      }

      // Animate real-time telemetry data streams on backbone lines
      if (this.dataStreams) {
        this.dataStreams.forEach(stream => {
          stream.progress += 0.008;
          if (stream.progress > 1.0) {
            stream.progress = 0.0;
          }
          stream.mesh.position.lerpVectors(stream.start, stream.end, stream.progress);
          stream.mesh.material.opacity = 0.5 + Math.sin(time * 5.0 + stream.progress * Math.PI) * 0.35;
        });
      }

      this.clusterGroup.rotation.x = Math.sin(time * 0.13) * 0.035;
      this.normalPods.forEach((pod, index) => {
        const pulse = 1 + Math.sin(time * 1.65 + pod.userData.phase) * 0.075;
        const hoverScale = pod.userData.hovered ? 1.55 : pulse;
        pod.scale.lerp(new THREE.Vector3(hoverScale, hoverScale, hoverScale), 0.12);
        pod.userData.ring.rotation.z += 0.007 + (index % 4) * 0.001;
        if (pod.userData.halo) {
          pod.userData.halo.rotation.y += 0.018;
        }
      });
      this.eventPods.forEach(pod => {
        if (pod.userData.type === "dead") return;
        const pulse = 1 + Math.sin(time * 9) * 0.2;
        pod.scale.setScalar(pod.userData.hovered ? 1.45 : pulse);
        pod.userData.ring.rotation.z += 0.045;
        if (pod.userData.halo) {
          pod.userData.halo.rotation.y += 0.045;
        }
      });
      this.explosions = this.explosions.filter(particle => {
        particle.position.add(particle.userData.velocity);
        particle.userData.life -= 0.026;
        particle.material.opacity = Math.max(0, particle.userData.life);
        if (particle.userData.life <= 0) {
          this.clusterGroup.remove(particle);
          return false;
        }
        return true;
      });

      this.attackParticles.forEach(particle => {
        particle.userData.progress += particle.userData.speed;
        if (particle.userData.progress > 1) {
          particle.userData.progress = 0; // Loop animation
        }
        particle.position.lerpVectors(particle.userData.startPos, particle.userData.endPos, particle.userData.progress);
      });
    }

    this.controls?.update();
    this.renderer.render(this.scene, this.camera);
  }

  wait(duration) {
    return new Promise(resolve => setTimeout(resolve, duration));
  }
}

window.KubernetesCluster3D = KubernetesCluster3D;
