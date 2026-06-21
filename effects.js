class EffectsManager {
  constructor(cluster) {
    this.cluster = cluster;
    this.homePosition = { x: 0, y: 3.2, z: 24 };
    this.homeTarget = { x: 0, y: 0, z: 0 };

    // Bind HUD close button
    const closeBtn = document.getElementById("hud-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", () => {
        const hud = document.getElementById("hud-overlay");
        if(hud) hud.classList.remove("show");
      });
    }
  }

  cinematicZoom(position, critical = false, type = "") {
    if (!this.cluster?.camera || !position) return;
    const camera = this.cluster.camera;
    const target = this.cluster.controls?.target;
    
    let targetPos = position.clone();
    let distance = critical ? 7 : 8.5;
    let yOffset = 1.2;

    if (type === "iam_abuse") {
      // Midpoint between the pod (at y=0) and the Cloud IAM beacon (world Y ≈ 8.85)
      targetPos.set(position.x * 0.5, 4.425, position.z * 0.5);
      distance = 14.0; // zoom out slightly to capture the entire vertical path
      yOffset = 2.0;   // raise camera higher to frame the Cloud IAM beacon properly
    }

    const direction = new THREE.Vector3().subVectors(camera.position, targetPos).normalize();
    const destination = targetPos.clone().add(direction.multiplyScalar(distance));

    if (window.gsap) {
      gsap.to(camera.position, {
        x: destination.x,
        y: destination.y + yOffset,
        z: destination.z,
        duration: 1.05,
        ease: "power3.inOut"
      });
      if (target) {
        gsap.to(target, {
          x: targetPos.x,
          y: targetPos.y,
          z: targetPos.z,
          duration: 1.05,
          ease: "power3.inOut"
        });
      }
    }
  }

  resetCamera(delay = 0) {
    if (!this.cluster?.camera) return;
    const camera = this.cluster.camera;
    const target = this.cluster.controls?.target;
    if (window.gsap) {
      gsap.to(camera.position, {
        ...this.homePosition,
        delay,
        duration: 1.5,
        ease: "power3.inOut"
      });
      if (target) {
        gsap.to(target, {
          ...this.homeTarget,
          delay,
          duration: 1.5,
          ease: "power3.inOut"
        });
      }
    } else {
      camera.position.set(this.homePosition.x, this.homePosition.y, this.homePosition.z);
      target?.set(this.homeTarget.x, this.homeTarget.y, this.homeTarget.z);
    }
  }

  screenFlash(color = "rgba(255, 65, 88, .12)") {
    const flash = document.createElement("div");
    Object.assign(flash.style, {
      position: "fixed",
      inset: "0",
      zIndex: "45",
      pointerEvents: "none",
      background: color,
      opacity: "0",
      transition: "opacity .14s"
    });
    document.body.appendChild(flash);
    requestAnimationFrame(() => {
      flash.style.opacity = "1";
      setTimeout(() => {
        flash.style.opacity = "0";
        setTimeout(() => flash.remove(), 180);
      }, 100);
    });
  }

  triggerCriticalMode(duration = 5000) {
    document.body.classList.add("critical-mode");
    setTimeout(() => {
      document.body.classList.remove("critical-mode");
    }, duration);
  }

  showWarningBanner(text, duration = 5000) {
    const banner = document.getElementById("critical-banner");
    const textEl = document.getElementById("banner-text");
    if(!banner || !textEl) return;
    
    textEl.textContent = text;
    banner.classList.add("show");
    
    setTimeout(() => {
      banner.classList.remove("show");
    }, duration);
  }

  showHUD(title, narrative, remediationItems = [], chain = [], timeline = [], duration = 8000) {
    const hud = document.getElementById("hud-overlay");
    if(!hud) return;
    
    document.getElementById("hud-title").textContent = title;
    document.getElementById("hud-narrative").textContent = narrative;
    
    const chainEl = document.getElementById("hud-chain");
    if(chain.length > 0) {
      chainEl.innerHTML = chain.map((node, i) => `<span class="hud-node">${node}</span>${i < chain.length - 1 ? '<span class="hud-arrow">→</span>' : ''}`).join('');
      chainEl.style.display = "flex";
    } else {
      chainEl.style.display = "none";
    }
    
    const timelineEl = document.getElementById("hud-timeline");
    if(timeline.length > 0) {
      timelineEl.innerHTML = timeline.map(item => `<div class="hud-timeline-item">${item}</div>`).join('');
      timelineEl.style.display = "flex";
    } else {
      timelineEl.style.display = "none";
    }
    
    const list = document.getElementById("hud-remediation");
    list.innerHTML = remediationItems.map(item => `<li>${item}</li>`).join('');
    
    hud.classList.add("show");
  }

  shake() {
    if (!window.gsap) return;
    gsap.fromTo("body", { x: -2 }, { x: 2, duration: 0.055, repeat: 5, yoyo: true, clearProps: "x" });
  }
}

window.EffectsManager = EffectsManager;
