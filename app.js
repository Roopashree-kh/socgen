class PhantomShieldDashboard {
  constructor() {
    this.initPlatformState();
    this.busy = false;
    this.incidents = [];
    this.currentFilter = "ALL";
    this.attackTypes = ["miner", "backdoor", "data_exfil", "credential_abuse", "burst", "cicd_compromise", "spot_hijack", "iam_abuse", "public_debug", "privilege_escalation_mount", "rogue_sa", "insider_activity"];
    this.drawerTimeout = null;
    
    this.canvas = document.getElementById("cluster-canvas");
    this.cluster = new KubernetesCluster3D(this.canvas);
    this.effects = new EffectsManager(this.cluster);
    this.audio = new AudioManager();
    
    this.bindUI();
    this.updateClock();
    setInterval(() => this.updateClock(), 1000);
    this.initCharts();
    this.loadBackendStatus();
    this.loadTelemetry();
    this.runLaunchScenario();
  }

  bindUI() {
    // Scenario Buttons
    document.querySelectorAll("[data-simulate]").forEach(button => {
      button.addEventListener("click", () => this.simulate(button.dataset.simulate));
    });
    document.getElementById("reset-button").addEventListener("click", () => this.reset());
    const demoBtn = document.getElementById("demo-story-btn");
    if(demoBtn) demoBtn.addEventListener("click", () => this.runAttackStory());

    // Navigation Router
    document.querySelectorAll(".nav-btn").forEach(btn => {
      btn.addEventListener("click", (e) => {
        this.navigateTo(e.currentTarget.dataset.page, e.currentTarget);
      });
    });

    // Drawer Close
    const closeBtn = document.getElementById("modal-close") || document.getElementById("drawer-close");
    if (closeBtn) closeBtn.addEventListener("click", () => {
      const modal = document.getElementById("incident-modal") || document.getElementById("incident-drawer");
      if(modal) modal.classList.remove("show");
    });

    // Project Info Modal Bindings
    const infoBtn = document.getElementById("btn-project-info");
    const infoClose = document.getElementById("project-info-close");
    const infoModal = document.getElementById("project-info-modal");
    
    if (infoBtn && infoModal) {
      infoBtn.addEventListener("click", () => {
        infoModal.style.display = "block";
        setTimeout(() => infoModal.classList.add("show"), 10);
      });
    }
    if (infoClose && infoModal) {
      infoClose.addEventListener("click", () => {
        infoModal.classList.remove("show");
        setTimeout(() => {
          if (!infoModal.classList.contains("show")) {
            infoModal.style.display = "none";
          }
        }, 400);
      });
    }
    addEventListener("click", (e) => {
      if (infoModal && infoModal.classList.contains("show") && e.target === infoModal) {
        infoModal.classList.remove("show");
        setTimeout(() => {
          if (!infoModal.classList.contains("show")) {
            infoModal.style.display = "none";
          }
        }, 400);
      }
    });

    addEventListener("keydown", event => this.handleKeyboard(event));
  }

  navigateTo(pageId, btnElement = null) {
    if(btnElement) {
      document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
      btnElement.classList.add("active");
    } else {
      document.querySelectorAll(".nav-btn").forEach(b => {
        if(b.dataset.page === pageId) b.classList.add("active");
        else b.classList.remove("active");
      });
    }

    document.querySelectorAll(".page-view").forEach(p => {
      p.classList.remove("active");
      p.scrollTop = 0;
    });
    document.body.scrollTop = 0;
    document.documentElement.scrollTop = 0;
    document.getElementById(pageId).classList.add("active");
  }

  async loadBackendStatus() {
    try {
      const response = await fetch("/api/status", { signal: AbortSignal.timeout(1500) });
      if (!response.ok) return;
      const data = await response.json();
      if (Number.isFinite(data.pods)) this.platformState.ephemeralAssetsTotal = data.pods;
      if (Number.isFinite(data.threats_blocked)) this.platformState.activeIncidents = data.threats_blocked;
      this.renderGlobalState();
    } catch {
      // API fallback
    }
  }

  async loadTelemetry() {
    try {
      const response = await fetch("/api/telemetry", { signal: AbortSignal.timeout(2000) });
      if (!response.ok) return;
      const data = await response.json();
      if (data.ttl_values && data.ttl_values.length === 5) {
        this.platformState.chartData.ttlValues = data.ttl_values;
      }
      if (data.burst_events && data.burst_events.length === 6) {
        this.platformState.chartData.burstEvents = data.burst_events;
        this.platformState.chartData.burstTime = data.burst_labels;
      }
      this.updateCharts();
    } catch (e) {
      console.error("Failed to load telemetry:", e);
    }
  }

  async requestIncident(type) {
    try {
      const response = await fetch(`/api/simulate/${encodeURIComponent(type)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(2500)
      });
      if (!response.ok) throw new Error(`API returned ${response.status}`);
      return await response.json();
    } catch (error) {
      return this.buildFallbackIncident(type);
    }
  }

  runLaunchScenario() {
    const scenario = new URLSearchParams(location.search).get("scenario");
    if ([...this.attackTypes, "legit"].includes(scenario)) {
      setTimeout(() => this.simulate(scenario), 900);
    }
  }

  async runAttackStory() {
    if (this.busy) return;
    this.busy = true;
    this.setScenarioButtons(true);
    
    const cicd = await this.simulate("cicd_compromise", true);
    
    setTimeout(async () => {
      const iam = await this.simulate("iam_abuse", true);
      
      setTimeout(async () => {
        const spot = await this.simulate("spot_hijack", true);
        
        setTimeout(() => {
          this.cluster.drawAttackPath([cicd.pod, iam.pod, spot.pod]);
          setTimeout(() => {
            this.completeThreatIncident(spot.incident, true);
          }, 1500);
        }, 3000);
      }, 3500);
    }, 3500);
  }

  async simulate(type, silent = false) {
    if (!silent && this.busy) return;
    if (!silent) {
      this.busy = true;
      this.setScenarioButtons(true);
      this.audio.playScan();
    }
    
    const safe = type === "legit";

    this.updateGlobalAttackState("NORMAL");

    const incident = await this.requestIncident(type);
    this.incidents.unshift(incident);
    const critical = incident.severity === "CRITICAL";

    // TRIGGER CINEMATIC STORYTELLING IMMEDIATELY
    if(!silent && critical) {
      const titles = {
        "cicd_compromise": "CI/CD PIPELINE COMPROMISE",
        "spot_hijack": "GPU SPOT VM HIJACKED",
        "iam_abuse": "TEMPORARY SESSION ABUSED"
      };
      this.effects.showWarningBanner(titles[type] || "THREAT DETECTED", 5000);
      this.effects.triggerCriticalMode(5000);
      
      // Add standard detailed incident card immediately
      this.addAlert(incident);
      // Stream initial attack steps
      this.streamAlert(incident.incident_id, "Resource Spawned", false);
    }

    let createdPod = null;

    await this.cluster.simulate(type, {
      visualSignature: incident.visual_signature,
      onSpawn: (pod, position) => {
        createdPod = pod;
        const ns = pod.userData.namespace;
        if (ns && type !== "legit") {
          const healthEl = document.getElementById(`ns-health-${ns}`);
          if (healthEl) {
            const statusSpan = healthEl.querySelector("span:last-child");
            if (statusSpan) {
              statusSpan.style.color = "var(--red)";
              statusSpan.style.textShadow = "0 0 8px var(--red-glow)";
              statusSpan.textContent = "● COMPROMISED";
              statusSpan.classList.add("risk-pulse-red");
            }
          }
        }
        if(!silent) {
          this.effects.cinematicZoom(position, critical, type);
          if (critical) {
            const chip = document.getElementById("graph-status-chip");
            if (chip) {
              chip.className = "graph-status-chip investigating";
              chip.textContent = "INVESTIGATING";
            }
            const trustScore = document.getElementById("id-trust");
            const privScore = document.getElementById("id-priv");
            if(trustScore) trustScore.classList.add("risk-pulse-red");
            if(privScore) privScore.classList.add("risk-pulse-orange");
            
            if (incident.scenario_type === "cicd_compromise") {
                this.cluster.showFloatingLabel("Malicious Image Pulled", position);
            } else if (incident.scenario_type === "spot_hijack") {
                this.cluster.showFloatingLabel("Anomalous Traffic Spike", position);
            } else {
                this.cluster.showFloatingLabel("Impossible Travel Detected", position);
            }
          }
        }
      },
      onSignal: () => {
        if(!silent && critical) {
           this.streamAlert(incident.incident_id, "Suspicious Activity Detected", true);
           const chip = document.getElementById("graph-status-chip");
           if (chip) {
             chip.className = "graph-status-chip compromised";
             chip.textContent = "COMPROMISED";
           }
           
           this.updateGlobalAttackState("ACTIVE", incident.scenario_type);

           if (incident.scenario_type === "cicd_compromise") {
               this.cluster.showFloatingLabel("Container Escape", createdPod.position);
               setTimeout(() => {
                   if(this.cluster && !this.busy) this.cluster.showFloatingLabel("IAM Token Extracted", createdPod.position);
               }, 1000);
           } else if (incident.scenario_type === "spot_hijack") {
               this.cluster.showFloatingLabel("Arbitrary Code Execution", createdPod.position);
           } else {
               this.cluster.showFloatingLabel("sts:AssumeRole Triggered", createdPod.position);
           }
        }
      },
      onDetected: () => {
        if(!silent) {
          if(critical) {
             this.streamAlert(incident.incident_id, "Workload Neutralized", true);
             const chip = document.getElementById("graph-status-chip");
             if (chip) {
               chip.className = "graph-status-chip contained";
               chip.textContent = "CONTAINED";
             }
             
             if (incident.scenario_type === "cicd_compromise") {
                 this.cluster.showFloatingLabel("XMRig Miner Deployed", createdPod.position);
             } else if (incident.scenario_type === "spot_hijack") {
                 this.cluster.showFloatingLabel("GPU Utilization 100%", createdPod.position);
             } else {
                 this.cluster.showFloatingLabel("High Volume Secrets Read", createdPod.position);
             }
             this.updateGlobalAttackState("CONTAINED", incident.scenario_type);
          }
          this.completeThreatIncident(incident);
        }
      },
      onSafe: () => {
        if(!silent) this.completeSafeIncident(incident);
      }
    });

    if(!silent) {
      this.effects.resetCamera(0.75);
      setTimeout(() => {
        this.busy = false;
        this.setScenarioButtons(false);
      }, safe ? 3000 : 4200);
    }

    return { pod: createdPod, incident };
  }

  showIncidentDrawer(incident) {
    this.showIncidentModal(incident);
  }

  showIncidentModal(incident) {
    const drawer = document.getElementById("incident-modal") || document.getElementById("incident-drawer");
    if (!drawer) return;
    
    document.getElementById("drawer-title").textContent = incident.title;
    document.getElementById("drawer-risk").textContent = incident.risk_score;
    document.getElementById("drawer-mitre").textContent = incident.risk_analysis.classification.includes("CICD") ? "T1078" : "T1496";
    document.getElementById("drawer-identity").textContent = this.escapeHTML(incident.resource.creator_identity).split(":")[0];
    document.getElementById("drawer-namespace").textContent = this.escapeHTML(incident.resource.namespace);
    
    const btn = document.getElementById("drawer-investigate");
    btn.onclick = () => {
      drawer.classList.remove("show");
      this.populateIncidentView(incident, Math.floor(Math.random() * 40) + 5);
      this.navigateTo("page-incidents");
    };

    drawer.classList.add("show");
    
    if (this.drawerTimeout) clearTimeout(this.drawerTimeout);
    // Auto-close timeout removed so the user can read the telemetry at leisure.
  }

  // Alias for original Vault generation script
  generateEvidenceVault(incident) {
    this.populateIncidentView(incident, Math.floor(Math.random() * 40) + 5);
  }

  completeThreatIncident(incident, isStory = false) {
    this.platformState.activeIncidents += 1;
    this.platformState.ephemeralDestroyed += 1;
    this.renderGlobalState();
    
    this.audio.playDetection(incident.severity === "CRITICAL");
    this.effects.screenFlash();
    if (incident.severity === "CRITICAL") this.effects.shake();
    
    this.populateIncidentView(incident, Math.floor(Math.random() * 40) + 5);
    
    // SHOW CINEMATIC HUD
    if(!isStory && incident.scenario_type !== "legit") {
      let remediation = [];
      let chain = [];
      let timeline = [];
      
      if (incident.scenario_type === "cicd_compromise") {
        remediation = ["Runner Quarantined", "IAM Token Revoked", "Workload Terminated", "Evidence Preserved"];
        chain = ["Developer", "GitHub Actions", "Malicious Runner", "Cryptomining Workload"];
        timeline = ["14:02:05 - Malicious Image Pulled", "14:02:12 - Container Escape Detected", "14:02:18 - IAM Token Extracted", "14:02:30 - XMRig Miner Deployed"];
      } else if (incident.scenario_type === "spot_hijack") {
        remediation = ["GPU Instance Terminated", "Network Isolated", "Financial Impact Averted ($450,000)"];
        chain = ["Public API", "Exploited Vulnerability", "GPU Spot VM", "Resource Hijacking"];
        timeline = ["09:14:12 - Anomalous Traffic Spike", "09:14:22 - Arbitrary Code Execution", "09:14:45 - GPU Utilization 100%"];
      } else {
        remediation = ["Session Revoked", "Lateral Movement Blocked", "Key Rotated"];
        chain = ["Phished User", "Temporary Token", "Kube-System Namespace", "Secrets Exfiltration"];
        timeline = ["11:22:01 - Impossible Travel Detected", "11:22:15 - sts:AssumeRole Triggered", "11:22:45 - High Volume Secrets Read"];
      }
      
      this.effects.showHUD(`ATTACK CONTAINED`, incident.narrative, remediation, chain, timeline, 8000);

      // FIX: Incident Feed must consume the SAME timeline data simultaneously with the popup
      const feed = document.getElementById("alerts-feed");
      feed.innerHTML = `<h4 class="feed-header">ACTIVE INCIDENTS</h4>`;
      
      const addedCards = [];
      [...timeline].reverse().forEach(item => {
        const parts = item.split(" - ");
        const timeStr = parts[0] + " UTC";
        const title = parts[1];
        
        let badge = "badge-high";
        let icon = "🟠";
        let level = "HIGH";
        if(title.includes("Compromise") || title.includes("Miner") || title.includes("Hijacked") || title.includes("Abused") || title.includes("Triggered") || title.includes("100%")) {
          badge = "badge-critical"; icon = "🔴"; level = "CRITICAL";
        }
        
        const card = document.createElement("article");
        card.className = "alert-card threat";
        card.innerHTML = `
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span class="alert-badge ${badge}">${icon} ${level}</span>
            <span class="alert-timestamp">${timeStr}</span>
          </div>
          <strong class="alert-title">${title}</strong>
        `;
        card.addEventListener("click", () => {
          this.populateIncidentView(incident, Math.floor(Math.random() * 40) + 5);
          this.navigateTo("page-incidents");
        });
        feed.prepend(card);
        addedCards.push(card);
      });

      // Item 1: Synchronized Feed Highlighting & Scrolling
      addedCards.reverse().forEach((card, index) => {
          setTimeout(() => {
              if(!this.busy) return; // cancel if reset
              const feed = document.getElementById("alerts-feed");
              if (feed) {
                  const cardTop = card.offsetTop;
                  const cardHeight = card.offsetHeight;
                  const feedHeight = feed.clientHeight;
                  feed.scrollTo({
                      top: cardTop - (feedHeight / 2) + (cardHeight / 2),
                      behavior: 'smooth'
                  });
              }
              card.classList.add('pulse-highlight');
              setTimeout(() => card.classList.remove('pulse-highlight'), 2000);
          }, index * 2000);
      });
    }
    
    // Show drawer instead of navigating away immediately, unless it's the demo story auto-nav
    if(isStory) {
      setTimeout(() => {
        this.busy = false;
        this.setScenarioButtons(false);
        this.navigateTo("page-incidents");
      }, 5000);
    } else {
      this.showIncidentModal(incident);
    }
  }

  completeSafeIncident(incident) {
    this.platformState.ephemeralSpawned += 1;
    this.platformState.ephemeralAssetsTotal += 1;
    this.renderGlobalState();
    this.addAlert(incident);
    this.audio.playSuccess();
    this.effects.screenFlash("rgba(66, 245, 167, .09)");
    this.populateIncidentView(incident, 0);
  }

  streamAlert(id, step, isCritical) {
    this.platformState.activeIncidents += Math.floor(Math.random() * 20) + 5;
    this.renderGlobalState();
    const feed = document.getElementById("alerts-feed");
    const emptyState = document.getElementById("feed-empty");
    if(emptyState) emptyState.remove();
    const card = document.createElement("article");
    card.className = `alert-card ${isCritical ? "threat" : "safe"}`;
    card.innerHTML = `
      <div class="alert-header">
        <span class="alert-id">${id.slice(-8)}</span>
        <span class="alert-risk">${isCritical ? "ALERT" : "LOG"}</span>
      </div>
      <div class="alert-meta">
        <span><strong>Action:</strong> <strong>${step}</strong></span>
      </div>`;
    feed.prepend(card);
    while (feed.children.length > 5) feed.lastElementChild.remove();
  }

  addAlert(incident) {
    const safe = incident.scenario_type === "legit";
    if (!safe) {
      this.platformState.activeIncidents += Math.floor(Math.random() * 40) + 5;
      this.renderGlobalState();
    }
    const feed = document.getElementById("alerts-feed");
    
    const emptyState = document.getElementById("feed-empty");
    if(emptyState) emptyState.remove();

    const card = document.createElement("article");
    const correlated = safe ? 0 : Math.floor(Math.random() * 40) + 5;
    
    card.className = `alert-card ${safe ? "safe" : "threat"}`;
    card.innerHTML = `
      <div class="alert-header">
        <span class="alert-id">${incident.incident_id.slice(-8)}</span>
        <span class="alert-risk">${safe ? "SAFE" : incident.risk_score}</span>
      </div>
      <div class="alert-meta">
        <span><strong>Identity:</strong> <strong>${this.escapeHTML(incident.resource.creator_identity).split(":")[0]}</strong></span>
        <span><strong>Namespace:</strong> <strong>${this.escapeHTML(incident.resource.namespace)}</strong></span>
      </div>`;
    
    card.addEventListener("click", () => {
      this.populateIncidentView(incident, correlated);
      this.navigateTo("page-incidents");
    });
    feed.prepend(card);
    while (feed.children.length > 5) feed.lastElementChild.remove();
  }

  populateIncidentView(incident, correlatedEvents=42) {
    const safe = incident.scenario_type === "legit";
    
    // Page: Incident Investigator
    document.getElementById("inv-empty").classList.add("hidden");
    document.getElementById("inv-content").classList.remove("hidden");
    document.getElementById("inv-title").textContent = safe ? "DEPLOYMENT VERIFIED" : `${incident.title.toUpperCase()} CONTAINED`;
    document.getElementById("inv-risk").textContent = Number(incident.risk_score).toFixed(1);
    document.getElementById("inv-correlated").textContent = correlatedEvents;
    document.getElementById("inv-confidence").textContent = safe ? "100%" : "98%";
    document.getElementById("inv-namespace").textContent = incident.resource.namespace;
    document.getElementById("inv-narrative").textContent = incident.narrative;
    
    const mitreTags = document.getElementById("inv-mitre");
    const frameworks = [...new Set(incident.compliance.map(item => item.framework))];
    const mitre = incident.risk_analysis.classification.includes("CICD") ? "T1078" : "T1496";
    mitreTags.innerHTML = safe ? `<span class="tag">VERIFIED</span>` : `<span class="tag mitre">${mitre}</span>${frameworks.map(item => `<span class="tag">${this.escapeHTML(item)}</span>`).join("")}`;

    // Update the timeline dynamically
    const timeline = document.getElementById("inv-timeline");
    timeline.innerHTML = safe 
      ? `<div><i></i><span>Identity Assumed</span></div><div><i></i><span>Workload Scheduled</span></div><div class="success"><i></i><span>Signature Verified</span></div>`
      : `<div><i></i><span>Identity Assumed</span></div><div><i></i><span>Spot VM Created</span></div><div><i></i><span>Anomaly Detected</span></div><div class="critical"><i></i><span>Workload Neutralized</span></div>`;

    // Dynamic Attack Path mapping (New Enrichment)
    const attackPath = document.getElementById("inv-attack-path");
    if(attackPath) {
      if(safe) {
        attackPath.innerHTML = `<div class="path-node">Authorized<br>Release Bot</div><div class="path-arrow">→</div><div class="path-node">Signature<br>Verified</div><div class="path-arrow">→</div><div class="path-node success">Deployment<br>Succeeded</div>`;
      } else {
        const title1 = incident.risk_analysis.classification.includes("CICD") ? "Pipeline<br>Compromised" : "Identity<br>Assumed";
        const title2 = incident.risk_analysis.classification.includes("CICD") ? "Privilege<br>Escalation" : "VM<br>Hijacked";
        const title3 = incident.risk_analysis.classification.includes("CICD") ? "Data<br>Exfil" : "Cryptomining<br>Execution";
        attackPath.innerHTML = `<div class="path-node">${title1}</div><div class="path-arrow">→</div><div class="path-node alert">${title2}</div><div class="path-arrow">→</div><div class="path-node alert">${title3}</div>`;
      }
    }

    // Page: Forensic Vault
    document.getElementById("vault-empty").classList.add("hidden");
    document.getElementById("vault-content").classList.remove("hidden");
    document.getElementById("vault-id").textContent = incident.incident_id;
    
    const yaml = `apiVersion: v1\nkind: Pod\nmetadata:\n  name: ${incident.resource.name}\n  namespace: ${incident.resource.namespace}\nspec:\n  containers:\n  - name: main\n    image: ${incident.resource.image}\n    securityContext:\n      privileged: ${incident.resource.privileged || false}\n  serviceAccountName: ${incident.resource.service_account}`;
    document.getElementById("vault-yaml").textContent = yaml;
    document.getElementById("vault-iam").textContent = `Identity: ${incident.resource.creator_identity}\nLifespan: ${incident.evidence.planned_lifespan_minutes}m\nToken ID: AIDA5YZ...`;
  }

  initPlatformState() {
    this.platformState = {
      status: "NORMAL",
      activeIncidents: 0,
      activeSessions: 3, 
      trustScore: 92,
      privilegeScore: 65,
      highRiskIdentities: 0,
      highRiskAssets: 12,
      financialExposure: 1200000,
      assetsMonitored: 14204,
      ephemeralAssetsTotal: 3491,
      ephemeralSpawned: 142,
      ephemeralDestroyed: 138,
      inventory: [
        { name: "actions-runner-x99", namespace: "ci-cd-system", identity: "github-actions", type: "Container", status: "8m", risk: 95 },
        { name: "gpu-spot-worker", namespace: "batch-processing", identity: "contractor-1", type: "Spot VM", status: "55m", risk: 85 },
        { name: "session-manager-pod", namespace: "kube-system", identity: "Session-991", type: "Pod", status: "14m", risk: 98 },
        { name: "release-api-049", namespace: "staging", identity: "ci-release-bot", type: "Pod", status: "12m", risk: 12 }
      ],
      compliance: {
        nist_cm8: 100, nist_si4: 100, cis_k8s: 85, gdpr: 100,
        ac2_status: "ok", cis514_status: "ok"
      },
      chartData: {
        ttlLabels: ['0-15m', '15-60m', '1-12h', '12h-24h', 'Persistent'],
        ttlValues: [450, 1200, 850, 420, 571],
        burstTime: ['-5m', '-4m', '-3m', '-2m', '-1m', 'Now'],
        burstEvents: [12, 15, 8, 14, 11, 5]
      }
    };
  }

  updateGlobalAttackState(state, incidentType) {
    this.platformState.status = state;
    
    if (state === "NORMAL") {
      this.initPlatformState();
      this.loadTelemetry();
      // Reset Namespace Health Panel
      const namespaces = ["kube-system", "production", "staging", "development", "default"];
      namespaces.forEach(ns => {
        const el = document.getElementById(`ns-health-${ns}`);
        if (el) {
          const statusSpan = el.querySelector("span:last-child");
          if (statusSpan) {
            statusSpan.style.color = "var(--green)";
            statusSpan.style.textShadow = "0 0 8px var(--green-glow)";
            statusSpan.textContent = "● HEALTHY";
            statusSpan.classList.remove("risk-pulse-red");
          }
        }
      });
    } else if (state === "ACTIVE") {
      this.platformState.activeSessions = 27;
      this.platformState.highRiskIdentities = Math.floor(Math.random() * 5) + 3;
      this.platformState.highRiskAssets = 13;
      this.platformState.financialExposure = 1650000;
      this.platformState.ephemeralSpawned += 1;
      this.platformState.ephemeralAssetsTotal += 1;
      
      if (incidentType === "cicd_compromise") {
        this.platformState.trustScore = 41;
        this.platformState.privilegeScore = 95;
        this.platformState.compliance.nist_cm8 = 94;
        this.platformState.compliance.cis514_status = "violation";
        this.platformState.inventory[0].status = "QUARANTINED";
        this.platformState.inventory[0].risk = 99;
      } else if (incidentType === "spot_hijack") {
        this.platformState.trustScore = 58;
        this.platformState.privilegeScore = 81;
        this.platformState.compliance.cis_k8s = 70;
        this.platformState.inventory.push({ name: "rogue-miner-pod", namespace: "batch-processing", identity: "system:anonymous", type: "Pod", status: "1m", risk: 99 });
      } else {
        this.platformState.trustScore = 18;
        this.platformState.privilegeScore = 100;
        this.platformState.compliance.ac2_status = "violation";
        this.platformState.chartData.burstEvents = [12, 15, 8, 45, 120, 85];
      }
      
      if (incidentType === "spot_hijack" || incidentType === "cicd_compromise") {
        this.platformState.chartData.ttlValues = [850, 1200, 850, 420, 571]; // Spiked highly ephemeral
        this.platformState.chartData.burstEvents = [12, 15, 22, 110, 80, 45]; // Spiked creation rate
      }
      
    } else if (state === "CONTAINED") {
      this.platformState.trustScore = Math.floor((this.platformState.trustScore + 92) / 2);
      this.platformState.privilegeScore = Math.floor((this.platformState.privilegeScore + 65) / 2);
      this.platformState.compliance.nist_cm8 = 98;
      this.platformState.compliance.cis_k8s = 80;
      if (incidentType === "cicd_compromise") {
        this.platformState.ephemeralDestroyed += 1;
      } else if (incidentType === "spot_hijack") {
        this.platformState.inventory[this.platformState.inventory.length - 1].status = "QUARANTINED";
        this.platformState.ephemeralDestroyed += 1;
      }
    }
    
    this.renderGlobalState();
  }

  renderGlobalState() {
    this.animateNumber("top-incidents", this.platformState.activeIncidents);
    this.animateNumber("top-sessions", this.platformState.activeSessions);
    
    const activeSessionsId = document.getElementById("id-active-sessions");
    if(activeSessionsId) activeSessionsId.textContent = this.platformState.activeSessions;
    
    const trustScore = document.getElementById("id-trust");
    if(trustScore) {
      if (this.platformState.status === "ACTIVE") {
        trustScore.className = "warning-text risk-pulse-red";
      } else {
        trustScore.className = "success-text";
      }
      this.animateScore("id-trust", this.platformState.trustScore);
    }
    
    const privScore = document.getElementById("id-priv");
    if(privScore) {
      if (this.platformState.status === "ACTIVE") {
        privScore.className = "warning-text risk-pulse-orange";
      } else {
        privScore.className = "warning-text";
      }
      this.animateScore("id-priv", this.platformState.privilegeScore);
    }
    
    const githubAvatar = document.getElementById("id-github-actions-avatar");
    const githubRisk = document.getElementById("id-github-actions-risk");
    if (this.platformState.status === "ACTIVE") {
      if(githubAvatar) githubAvatar.className = "id-avatar red risk-pulse-red";
      if(githubRisk) githubRisk.textContent = "Risk: 99 | 8m TTL";
    } else if (this.platformState.status === "NORMAL") {
      if(githubAvatar) githubAvatar.className = "id-avatar orange";
      if(githubRisk) githubRisk.textContent = "Risk: 84 | 8m TTL";
    } else {
      if(githubAvatar) githubAvatar.className = "id-avatar orange";
    }

    const execMonitored = document.getElementById("exec-monitored");
    if(execMonitored) execMonitored.textContent = this.platformState.assetsMonitored.toLocaleString();
    
    const execEphemeralTotal = document.getElementById("exec-ephemeral-total");
    if(execEphemeralTotal) execEphemeralTotal.textContent = this.platformState.ephemeralAssetsTotal.toLocaleString();
    
    const execHighRisk = document.getElementById("exec-high-risk");
    if(execHighRisk) execHighRisk.textContent = this.platformState.highRiskAssets;
    
    const execFinancial = document.getElementById("exec-financial");
    if(execFinancial) {
      const valStr = (this.platformState.financialExposure / 1000000).toFixed(1);
      execFinancial.textContent = `$${valStr}M`;
    }
    
    const spawnedMetric = document.getElementById("id-spawned-metric");
    if(spawnedMetric) spawnedMetric.textContent = this.platformState.ephemeralSpawned;
    
    const destroyedMetric = document.getElementById("id-destroyed-metric");
    if(destroyedMetric) destroyedMetric.textContent = this.platformState.ephemeralDestroyed;
    
    const nistBar = document.getElementById("comp-nist-cm8-bar");
    if(nistBar) {
      nistBar.style.width = this.platformState.compliance.nist_cm8 + "%";
      nistBar.className = this.platformState.compliance.nist_cm8 < 100 ? "fill yellow" : "fill green";
    }
    
    const ac2Tag = document.getElementById("comp-ac2-tag");
    if(ac2Tag) {
      if(this.platformState.compliance.ac2_status === "violation") {
        ac2Tag.className = "tag mitre risk-pulse-red";
      } else {
        ac2Tag.className = "tag";
      }
    }
    
    const cis514Tag = document.getElementById("comp-cis514-tag");
    if(cis514Tag) {
      if(this.platformState.compliance.cis514_status === "violation") {
        cis514Tag.className = "tag mitre risk-pulse-red";
      } else {
        cis514Tag.className = "tag";
      }
    }
    
    const tbody = document.getElementById("ephemeral-table-body");
    if(tbody) {
      tbody.innerHTML = this.platformState.inventory.map((asset, index) => {
        const isQuarantined = asset.status === "QUARANTINED";
        const riskClass = asset.risk >= 80 ? "alert-text" : "success-text";
        const badge = isQuarantined ? "<span class='badge-critical'></span>" : "";
        const statusHtml = isQuarantined ? "<span class='alert-text'>QUARANTINED</span>" : asset.status;
        return `<tr><td>${asset.name} ${badge}</td><td>${asset.namespace}</td><td>${asset.identity}</td><td>${asset.type}</td><td>${statusHtml}</td><td class="${riskClass}">${asset.risk}</td></tr>`;
      }).join("");
    }
    
    this.updateCharts();
  }

  initCharts() {
    const ttlCtx = document.getElementById('ttlChart');
    if (ttlCtx && window.Chart) {
      this.ttlChart = new Chart(ttlCtx, {
        type: 'bar',
        data: {
          labels: this.platformState.chartData.ttlLabels,
          datasets: [{
            label: 'Asset Count',
            data: this.platformState.chartData.ttlValues,
            backgroundColor: ['#ff3366', '#ffaa00', '#2d79b8', '#2d79b8', '#2d79b8']
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.1)' }, ticks: { color: '#a0aabf' } },
            x: { grid: { display: false }, ticks: { color: '#a0aabf' } }
          },
          plugins: { legend: { display: false } }
        }
      });
    }

    const burstCtx = document.getElementById('burstChart');
    if (burstCtx && window.Chart) {
      this.burstChart = new Chart(burstCtx, {
        type: 'line',
        data: {
          labels: this.platformState.chartData.burstTime,
          datasets: [{
            label: 'Events/Min',
            data: this.platformState.chartData.burstEvents,
            borderColor: '#ffaa00',
            backgroundColor: 'rgba(255, 170, 0, 0.2)',
            fill: true,
            tension: 0.4
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.1)' }, ticks: { color: '#a0aabf' } },
            x: { grid: { display: false }, ticks: { color: '#a0aabf' } }
          },
          plugins: { legend: { display: false } }
        }
      });
    }
  }

  updateCharts() {
    if (this.ttlChart) {
      this.ttlChart.data.datasets[0].data = this.platformState.chartData.ttlValues;
      this.ttlChart.update();
    }
    if (this.burstChart) {
      if (this.platformState.status === "ACTIVE") {
        this.burstChart.data.datasets[0].borderColor = '#ff3366';
        this.burstChart.data.datasets[0].backgroundColor = 'rgba(255, 51, 102, 0.2)';
      } else {
        this.burstChart.data.datasets[0].borderColor = '#ffaa00';
        this.burstChart.data.datasets[0].backgroundColor = 'rgba(255, 170, 0, 0.2)';
      }
      this.burstChart.data.datasets[0].data = this.platformState.chartData.burstEvents;
      this.burstChart.update();
    }
  }

  renderStats() {
    this.renderGlobalState();
  }

  animateScore(id, target) {
    const element = document.getElementById(id);
    if(!element) return;
    const start = parseInt(element.textContent) || 0;
    const started = performance.now();
    const step = now => {
      const progress = Math.min(1, (now - started) / 500);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = Math.round(start + (target - start) * eased) + "/100";
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  animateNumber(id, target) {
    const element = document.getElementById(id);
    if(!element) return;
    const start = Number(element.textContent) || 0;
    const started = performance.now();
    const step = now => {
      const progress = Math.min(1, (now - started) / 500);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = Math.round(start + (target - start) * eased);
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  setScenarioButtons(disabled) {
    document.querySelectorAll("[data-simulate], #demo-story-btn").forEach(button => {
      button.disabled = disabled;
    });
  }

  reset() {
    this.cluster.resetEvents();
    this.effects.resetCamera();
    this.incidents = [];
    this.busy = false;
    this.setScenarioButtons(false);
    
    this.updateGlobalAttackState("NORMAL");

    // Reset newly added SOC status indicators
    const chip = document.getElementById("graph-status-chip");
    if(chip) {
      chip.className = "graph-status-chip";
      chip.textContent = "NORMAL";
    }

    document.getElementById("alerts-feed").innerHTML = `
      <div id="feed-empty" class="feed-empty">
        Monitoring telemetry streams...<br>No active threats detected.
      </div>
    `;
    document.getElementById("inv-empty").classList.remove("hidden");
    document.getElementById("inv-content").classList.add("hidden");
    document.getElementById("vault-empty").classList.remove("hidden");
    document.getElementById("vault-content").classList.add("hidden");
    const modal = document.getElementById("incident-modal") || document.getElementById("incident-drawer");
    if(modal) modal.classList.remove("show");
    const projectInfo = document.getElementById("project-info-modal");
    if(projectInfo) {
      projectInfo.classList.remove("show");
      projectInfo.style.display = "none";
    }
    
    // Reset scroll positions of page views and main body/document elements
    document.querySelectorAll(".page-view").forEach(p => p.scrollTop = 0);
    document.body.scrollTop = 0;
    document.documentElement.scrollTop = 0;
  }

  handleKeyboard(event) {
    if (event.repeat) return;
    const shortcuts = {
      "1": "miner", "2": "backdoor", "3": "data_exfil", "4": "credential_abuse",
      "5": "burst", "6": "legit", "7": "cicd_compromise", "8": "spot_hijack",
      "9": "iam_abuse", "0": "public_debug", "q": "privilege_escalation_mount",
      "w": "rogue_sa", "e": "insider_activity"
    };
    if (shortcuts[event.key]) this.simulate(shortcuts[event.key]);
    if (event.code === "Space") {
      event.preventDefault();
      const randomType = this.attackTypes[Math.floor(Math.random() * this.attackTypes.length)];
      this.simulate(randomType);
    }
    if (event.key.toLowerCase() === "r") this.reset();
  }

  buildFallbackIncident(type) {
    const safe = type === "legit";
    const metadata = {
      miner: ["Cryptomining operation", "xmr-worker", "default", "xmr-miner", "₿", 47, 9.2],
      backdoor: ["Privileged backdoor", "coredns-sync", "kube-system", "alpine", "⌁", 4.2, 10],
      data_exfil: ["Data exfiltration", "nightly-backup", "production", "mysql-client", "⇡", 6, 9.6],
      credential_abuse: ["Credential abuse", "token-refresh", "default", "alpine/curl", "◇", 3, 9.1],
      burst: ["Resource burst", "worker-swarm", "public-edge", "busybox", "✣", 1, 9.4],
      legit: ["Signed deployment", "release-api", "staging", "payments", "✓", 12, 0.8],
      cicd_compromise: ["CI/CD Compromise", "actions-runner", "ci-cd", "ubuntu", "☠", 8, 9.5],
      spot_hijack: ["Spot Hijacking", "gpu-spot", "batch", "cuda", "⚡", 55, 8.5],
      iam_abuse: ["IAM Abuse", "session-manager", "kube-system", "aws-cli", "🔑", 14, 9.8],
      public_debug: ["Debug Pod Exposure", "debug-utils", "default", "netshoot", "⚠", 120, 8.2],
      privilege_escalation_mount: ["Privilege Escalation", "log-collector", "logging", "fluentd", "🛡", 10, 9.9],
      rogue_sa: ["Rogue Service Account", "legacy-cleanup", "kube-system", "alpine", "🤖", 2, 8.1],
      insider_activity: ["Insider Threat", "db-dump-tool", "production", "postgres", "👤", 4, 9.7]
    }[type];
    return {
      incident_id: `INC-${Date.now()}`,
      scenario_type: type,
      title: metadata[0],
      severity: safe ? "LOW" : "CRITICAL",
      risk_score: metadata[6],
      resource: {
        name: metadata[1], namespace: metadata[2], image: metadata[3],
        creator_identity: safe ? "ci-release-bot" : "unknown-identity",
        service_account: safe ? "ci-cd" : "default",
        privileged: false
      },
      risk_analysis: { classification: safe ? "NORMAL_CICD" : `EPHEMERAL_${type.toUpperCase()}` },
      evidence: { latency_seconds: safe ? 0.6 : 0.8, planned_lifespan_minutes: metadata[5] },
      compliance: [{ framework: "NIST", control: "SI-4" }, { framework: "CIS Kubernetes", control: "5.2" }],
      visual_signature: { icon: metadata[4] },
      narrative: `${metadata[0]} analyzed locally.`
    };
  }

  updateClock() {
    const el = document.getElementById("clock");
    if(el) el.textContent = `${new Date().toLocaleTimeString("en-GB", { hour12: false, timeZone: "UTC" })} UTC`;
  }

  async updateThreshold(value) {
    const minutes = Math.max(1, Math.min(120, parseInt(value, 10)));
    // Update both display elements immediately for snappy UX
    const displayEl = document.getElementById('threshold-display');
    const badgeEl   = document.getElementById('threshold-backend-badge');
    const sliderEl  = document.getElementById('threshold-slider');
    if (displayEl) displayEl.textContent = `${minutes} min`;
    if (sliderEl)  sliderEl.value = minutes;
    try {
      const response = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ephemeral_threshold_minutes: minutes }),
        signal: AbortSignal.timeout(2000)
      });
      if (response.ok) {
        const data = await response.json();
        const confirmed = Math.round(data.ephemeral_threshold_minutes ?? minutes);
        if (badgeEl) badgeEl.textContent = `${confirmed} min`;
        console.log(`[phantom-shield] Ephemeral threshold updated to ${confirmed} min`);
      } else {
        console.warn('[phantom-shield] Threshold update rejected by backend');
        if (badgeEl) badgeEl.textContent = `${minutes} min (pending)`;
      }
    } catch (err) {
      console.warn('[phantom-shield] Could not reach /api/config:', err.message);
      if (badgeEl) badgeEl.textContent = `${minutes} min (offline)`;
    }
  }

  escapeHTML(value) {
    const element = document.createElement("span");
    element.textContent = String(value ?? "");
    return element.innerHTML;
  }
}

addEventListener("DOMContentLoaded", () => {
  window.dashboard = new PhantomShieldDashboard();
});

// Restore global attack execution wrappers for automated test compatibility
window.runCiCdCompromise = () => {
  console.log("CI/CD attack started");
  if(window.dashboard) window.dashboard.simulate('cicd_compromise');
};

window.runSpotHijack = () => {
  console.log("Spot Hijack attack started");
  if(window.dashboard) window.dashboard.simulate('spot_hijack');
};

window.runIamAbuse = () => {
  console.log("IAM Abuse attack started");
  if(window.dashboard) window.dashboard.simulate('iam_abuse');
};
