# Phantom Shield: Ephemeral Cloud & K8s Resource Risk Detection

An interactive, cinematic Kubernetes runtime-security platform built for the **Cloud Security Governance & Risk** hackathon track. This project directly addresses **Option A: ML-Driven Detection + LLM Triage** by combining a high-performance 3D cluster visualization with a true machine-learning backend and cloud AI integration.

## 🎯 Hackathon Objective Mapping

We solved the enterprise challenge of ephemeral cloud resources (which exist for minutes to hours) by moving away from traditional slow quarterly scans to a real-time, ML-powered approach:

1. **Simulate Realistic K8s Event Streams:** Dynamically generates telemetry for various threat vectors (Cryptominers, Privileged Backdoors, Data Exfiltration, Resource Bursts) mixed with normal CI/CD churn.
2. **ML-Driven Anomaly Detection:** Replaces static rule-engines with a **Scikit-Learn `IsolationForest`** model. It trains on a baseline of normal CI/CD behavior and statistically scores new ephemeral resources in real-time using Pandas.
3. **Cloud Integration & LLM Triage:** Automatically passes high-confidence anomalies to the **Google Gemini LLM API** (`google.generativeai`) to generate instant, human-readable security analyst narratives.
4. **Interactive 3D Dashboard:** A dynamic Three.js visualization that actively tracks the ephemeral inventory, displays visual signatures of attacks, and provides a live incident feed with LLM drill-downs.

## 🏗 Architecture

- **Frontend:** Pure HTML/JS/CSS utilizing **Three.js** and **GSAP** for a lightweight, immersive 3D cluster topology visualization. No heavy frontend frameworks required.
- **Backend:** A unified Python `http.server` that serves the frontend and handles API requests. 
- **AI/ML Engine:** 
  - `pandas` and `scikit-learn` for data processing and `IsolationForest` anomaly scoring.
  - `google-generativeai` for cloud integration to automatically write triage reports.

## 🚀 How to Run

1. **Install dependencies:**
   Ensure you have Python installed, then install the ML and Cloud packages:
   ```powershell
   pip install pandas scikit-learn google-generativeai
   ```

2. **Set your Cloud API Key (Optional but recommended for LLM Triage):**
   ```powershell
   # Windows PowerShell
   $env:GEMINI_API_KEY="your_api_key_here"
   ```
   *(If the API key is not provided, the engine gracefully falls back to deterministic rule-based narratives).*

3. **Start the server:**
   ```powershell
   python main.py
   ```

4. **Access the Dashboard:**
   Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

## 🎮 Demo Controls

- `1` — Simulate Cryptominer scenario
- `2` — Simulate Privileged backdoor scenario
- `3` — Simulate Legitimate signed deployment
- `Space` — Pause or resume cluster rotation
- `R` — Reset environment
- `M` — Mute audio
- **Mouse drag** — Orbit camera
- **Mouse wheel** — Zoom camera

*(Note: Three.js, OrbitControls, GSAP, and interface fonts are loaded via CDN. A CSS fallback cluster is provided if WebGL is unavailable).*
