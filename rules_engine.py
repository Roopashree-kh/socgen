"""Risk analysis engine for ephemeral Kubernetes resources.

The module intentionally uses only the Python standard library so the demo can
run on a judge's laptop with a single ``python main.py`` command.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from math import fabs
from typing import Any
from uuid import uuid4
import os
import pandas as pd
from sklearn.ensemble import IsolationForest
import google.generativeai as genai
import networkx as nx


EPHEMERAL_THRESHOLD_MINUTES = 60.0
VERY_EPHEMERAL_THRESHOLD_MINUTES = 5.0


@dataclass(slots=True)
class ResourceInfo:
    name: str
    namespace: str
    image: str
    service_account: str
    lifespan_minutes: float
    cpu_millicores: int
    memory_mb: int
    created_at: datetime
    detected_at: datetime
    deleted_at: datetime | None = None
    creation_rate_per_minute: float = 1.0
    replicas: int = 1
    privileged: bool = False
    host_network: bool = False
    public_ip: bool = False
    open_ports: list[int] = field(default_factory=list)
    credential_ttl_seconds: int | None = None
    source_ip: str = "10.42.0.10"
    scheduled: bool = False
    signed_image: bool = False
    creator_identity: str = "system:serviceaccount:default:default"
    labels: dict[str, str] = field(default_factory=dict)

    @property
    def latency_seconds(self) -> float:
        return round((self.detected_at - self.created_at).total_seconds(), 3)

    @property
    def actual_lifespan_seconds(self) -> float | None:
        if self.deleted_at is None:
            return None
        return round((self.deleted_at - self.created_at).total_seconds(), 3)

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        for key in ("created_at", "detected_at", "deleted_at"):
            value = payload[key]
            payload[key] = value.isoformat().replace("+00:00", "Z") if value else None
        payload["latency_seconds"] = self.latency_seconds
        payload["actual_lifespan_seconds"] = self.actual_lifespan_seconds
        return payload


ATTACK_SCENARIOS: dict[str, dict[str, Any]] = {
    "miner": {
        "title": "Cryptomining operation",
        "name": "xmr-worker-7f9c",
        "namespace": "default",
        "image": "ghcr.io/ops/xmr-miner:6.21",
        "service_account": "batch-runner",
        "creator_identity": "system:serviceaccount:default:batch-runner",
        "lifespan_minutes": 47.0,
        "latency_seconds": 0.8,
        "cpu_millicores": 8000,
        "memory_mb": 2048,
        "creation_rate_per_minute": 8,
        "replicas": 12,
        "source_ip": "185.220.101.17",
        "labels": {"app": "metrics-worker", "pool": "autoscale"},
        "visual_signature": {
            "shape": "octahedron",
            "color": "#ff8a35",
            "particle_trail": "gold",
            "behavior_pattern": "aggressive_pulse",
            "icon": "₿",
        },
    },
    "backdoor": {
        "title": "Privileged backdoor",
        "name": "coredns-sync-x71",
        "namespace": "kube-system",
        "image": "alpine:3.19",
        "service_account": "default",
        "creator_identity": "system:anonymous",
        "lifespan_minutes": 4.2,
        "latency_seconds": 0.4,
        "cpu_millicores": 350,
        "memory_mb": 128,
        "privileged": True,
        "host_network": True,
        "creation_rate_per_minute": 2,
        "source_ip": "45.9.148.22",
        "labels": {"k8s-app": "kube-dns", "component": "dns"},
        "forced_hour": 3,
        "visual_signature": {
            "shape": "tetrahedron",
            "color": "#ff2445",
            "particle_trail": "red",
            "behavior_pattern": "stealthy_flicker",
            "icon": "⌁",
        },
    },
    "data_exfil": {
        "title": "Data exfiltration job",
        "name": "nightly-backup-hotfix",
        "namespace": "production",
        "image": "mysql:8-client-awscli",
        "service_account": "default",
        "creator_identity": "iam-user:contractor-export",
        "lifespan_minutes": 6.0,
        "latency_seconds": 1.1,
        "cpu_millicores": 1800,
        "memory_mb": 12288,
        "public_ip": True,
        "open_ports": [443],
        "creation_rate_per_minute": 1,
        "source_ip": "91.214.124.71",
        "scheduled": False,
        "labels": {"job": "backup", "schedule": "manual"},
        "visual_signature": {
            "shape": "dodecahedron",
            "color": "#f5b642",
            "particle_trail": "amber",
            "behavior_pattern": "burst_appear",
            "icon": "⇡",
        },
    },
    "credential_abuse": {
        "title": "Credential abuse",
        "name": "token-refresh-debug",
        "namespace": "default",
        "image": "alpine/curl:latest",
        "service_account": "default",
        "creator_identity": "iam-role:legacy-automation",
        "lifespan_minutes": 3.0,
        "latency_seconds": 0.7,
        "cpu_millicores": 250,
        "memory_mb": 96,
        "credential_ttl_seconds": 300,
        "source_ip": "203.0.113.87",
        "creation_rate_per_minute": 4,
        "labels": {"purpose": "token-refresh", "owner": "unknown"},
        "visual_signature": {
            "shape": "diamond",
            "color": "#b26dff",
            "particle_trail": "violet",
            "behavior_pattern": "credential_orbit",
            "icon": "◇",
        },
    },
    "burst": {
        "title": "Resource burst / DDoS preparation",
        "name": "worker-swarm-001",
        "namespace": "public-edge",
        "image": "busybox:1.36",
        "service_account": "default",
        "creator_identity": "system:serviceaccount:public-edge:default",
        "lifespan_minutes": 1.0,
        "latency_seconds": 1.4,
        "cpu_millicores": 500,
        "memory_mb": 128,
        "creation_rate_per_minute": 32,
        "replicas": 32,
        "public_ip": True,
        "open_ports": [8080],
        "source_ip": "198.51.100.54",
        "labels": {"app": "worker", "campaign": "edge-warmup"},
        "visual_signature": {
            "shape": "cube",
            "color": "#ff3fd2",
            "particle_trail": "magenta",
            "behavior_pattern": "swarm",
            "icon": "✣",
        },
    },
    "legit": {
        "title": "Signed CI/CD deployment",
        "name": "release-api-2026-06",
        "namespace": "staging",
        "image": "registry.socgen.dev/payments-api:2.8.1",
        "service_account": "ci-deployer",
        "creator_identity": "system:serviceaccount:ci:release-bot",
        "lifespan_minutes": 12.0,
        "latency_seconds": 0.6,
        "cpu_millicores": 500,
        "memory_mb": 512,
        "creation_rate_per_minute": 2,
        "replicas": 2,
        "scheduled": True,
        "signed_image": True,
        "source_ip": "10.20.8.15",
        "labels": {"pipeline": "release-1842", "approved": "true"},
        "visual_signature": {
            "shape": "sphere",
            "color": "#42f5a7",
            "particle_trail": None,
            "behavior_pattern": "calm_breathing",
            "icon": "✓",
        },
    },
    "cicd_compromise": {
        # MITRE T1078 – Valid Accounts / T1190 – Exploit Public-Facing Application
        "title": "CI/CD Pipeline Compromise",
        "name": "actions-runner-x99",
        "namespace": "ci-cd-system",
        "image": "ubuntu:22.04",
        "service_account": "github-runner",
        "creator_identity": "iam-role:github-actions",
        "lifespan_minutes": 8.0,
        "latency_seconds": 0.5,
        "cpu_millicores": 4000,
        "memory_mb": 4096,
        "creation_rate_per_minute": 5,
        "replicas": 5,
        "public_ip": True,
        "open_ports": [443, 8080],
        "source_ip": "140.82.114.4",
        "labels": {"app": "runner", "pipeline": "compromised-1901"},
        "visual_signature": {
            "shape": "cube",
            "color": "#ff0055",
            "particle_trail": "red",
            "behavior_pattern": "aggressive_pulse",
            "icon": "☠",
        },
    },
    "spot_hijack": {
        # MITRE T1496 – Resource Hijacking
        "title": "Spot Instance Hijacking",
        "name": "gpu-spot-worker",
        "namespace": "batch-processing",
        "image": "nvidia/cuda:11.8.0-runtime-ubuntu22.04",
        "service_account": "default",
        "creator_identity": "iam-user:contractor-1",
        "lifespan_minutes": 55.0,
        "latency_seconds": 1.2,
        "cpu_millicores": 16000,
        "memory_mb": 32768,
        "creation_rate_per_minute": 10,
        "replicas": 20,
        "public_ip": True,
        "open_ports": [9999],
        "source_ip": "198.51.100.42",
        "labels": {"instance_lifecycle": "spot", "accelerator": "gpu"},
        "visual_signature": {
            "shape": "octahedron",
            "color": "#ffaa00",
            "particle_trail": "gold",
            "behavior_pattern": "swarm",
            "icon": "⚡",
        },
    },
    "iam_abuse": {
        # MITRE T1078 – Valid Accounts / T1548 – Abuse Elevation Control Mechanism
        "title": "Temporary IAM Session Abuse",
        "name": "session-manager-pod",
        "namespace": "kube-system",
        "image": "amazon/aws-cli:latest",
        "service_account": "admin-sa",
        "creator_identity": "AssumeRole:Session-991",
        "lifespan_minutes": 14.0,
        "latency_seconds": 0.8,
        "cpu_millicores": 500,
        "memory_mb": 512,
        "privileged": True,
        "host_network": True,
        "credential_ttl_seconds": 900,
        "creation_rate_per_minute": 2,
        "source_ip": "203.0.113.12",
        "labels": {"injected": "true"},
        "visual_signature": {
            "shape": "diamond",
            "color": "#aa00ff",
            "particle_trail": "violet",
            "behavior_pattern": "stealthy_flicker",
            "icon": "🔑",
        },
    },
    "public_debug": {
        "title": "Public Debug Pod Exposure", "name": "debug-utils-pod", "namespace": "default", "image": "nicolaka/netshoot", "service_account": "default", "creator_identity": "system:anonymous", "lifespan_minutes": 120.0, "latency_seconds": 2.5, "cpu_millicores": 100, "memory_mb": 128, "public_ip": True, "open_ports": [22, 8080], "creation_rate_per_minute": 1, "source_ip": "0.0.0.0", "labels": {}, "visual_signature": {"shape": "sphere", "color": "#ff0000", "particle_trail": "red", "behavior_pattern": "burst_appear", "icon": "⚠"},
    },
    "privilege_escalation_mount": {
        "title": "Privilege Escalation (Host Mount)", "name": "log-collector-daemon", "namespace": "logging", "image": "fluentd:latest", "service_account": "fluentd", "creator_identity": "system:serviceaccount:logging:fluentd", "lifespan_minutes": 10.0, "latency_seconds": 0.4, "cpu_millicores": 500, "memory_mb": 1024, "privileged": True, "host_network": True, "creation_rate_per_minute": 1, "source_ip": "10.0.1.10", "labels": {}, "visual_signature": {"shape": "tetrahedron", "color": "#cc0000", "particle_trail": "red", "behavior_pattern": "aggressive_pulse", "icon": "🛡"},
    },
    "rogue_sa": {
        "title": "Rogue Service Account", "name": "legacy-cleanup-job", "namespace": "kube-system", "image": "alpine:latest", "service_account": "legacy-admin", "creator_identity": "system:serviceaccount:kube-system:legacy-admin", "lifespan_minutes": 2.0, "latency_seconds": 0.3, "cpu_millicores": 100, "memory_mb": 64, "creation_rate_per_minute": 50, "replicas": 50, "source_ip": "10.0.0.1", "labels": {}, "visual_signature": {"shape": "cube", "color": "#ff5500", "particle_trail": "orange", "behavior_pattern": "swarm", "icon": "🤖"},
    },
    "insider_activity": {
        "title": "Insider Threat Activity", "name": "db-dump-tool", "namespace": "production", "image": "postgres:15-client", "service_account": "default", "creator_identity": "iam-user:db-admin-1", "lifespan_minutes": 4.0, "latency_seconds": 1.1, "cpu_millicores": 2000, "memory_mb": 8192, "creation_rate_per_minute": 1, "source_ip": "192.168.1.100", "labels": {}, "visual_signature": {"shape": "dodecahedron", "color": "#aa0000", "particle_trail": "red", "behavior_pattern": "stealthy_flicker", "icon": "👤"},
    }
}

class IncidentCorrelationEngine:
    def __init__(self):
        self.graph = nx.Graph()
        
    def correlate(self, resource: ResourceInfo, score: float) -> float:
        session_id = resource.creator_identity
        ns = resource.namespace
        pod = resource.name
        
        self.graph.add_node(session_id, type="Identity")
        self.graph.add_node(ns, type="Namespace")
        self.graph.add_node(pod, type="Resource", score=score)
        
        self.graph.add_edge(session_id, pod, relation="created")
        self.graph.add_edge(pod, ns, relation="in_namespace")
        
        degree = self.graph.degree(session_id)
        weight = min(10.0, degree * 1.5)
        return weight

class AnomalyDetector:
    """ML-Driven anomaly detection using Scikit-Learn IsolationForest."""

    def __init__(self) -> None:
        self.known_images = {
            "registry.socgen.dev/payments-api:2.8.1",
            "nginx:1.27",
            "redis:7",
        }
        self.history: list[dict[str, Any]] = []
        
        # Train baseline model with synthetic normal CI/CD data
        normal_data = []
        for _ in range(200):
            normal_data.append([
                1440.0 + (uuid4().int % 200 - 100), # lifespan
                500.0 + (uuid4().int % 100 - 50),   # cpu
                512.0 + (uuid4().int % 100 - 50),   # mem
                0.2 + (uuid4().int % 10 / 100.0)    # rate
            ])
        self.df_train = pd.DataFrame(normal_data, columns=['lifespan', 'cpu', 'memory', 'rate'])
        self.model = IsolationForest(contamination=0.05, random_state=42)
        self.model.fit(self.df_train)

    def analyze(self, resource: ResourceInfo) -> dict[str, Any]:
        df_test = pd.DataFrame([[
            resource.lifespan_minutes,
            resource.cpu_millicores,
            resource.memory_mb,
            resource.creation_rate_per_minute
        ]], columns=['lifespan', 'cpu', 'memory', 'rate'])
        
        pred = self.model.predict(df_test)[0]
        # IsolationForest decision_function: lower score = more anomalous (negative = anomaly)
        anomaly_score_raw = self.model.decision_function(df_test)[0]
        
        # Scale anomaly score 0-10 based on distance from 0
        anomaly_score = max(0.0, min(10.0, abs(anomaly_score_raw) * 20.0))
        if pred == -1:
            anomaly_score = max(7.0, anomaly_score) # Ensure anomalous predictions score high
            
        novelty = 0.0 if resource.image in self.known_images else 1.25
        anomaly_score = min(10.0, anomaly_score + novelty)
        
        verdict = (
            "ANOMALOUS" if anomaly_score >= 7
            else "REVIEW" if anomaly_score >= 4
            else "BASELINE_MATCH"
        )
        
        result = {
            "model": "isolation-forest-v2",
            "score": round(anomaly_score, 1),
            "verdict": verdict,
            "details": {
                "iforest_raw_score": round(anomaly_score_raw, 3),
                "prediction": int(pred),
                "unseen_image": resource.image not in self.known_images,
            },
            "explanation": (
                "ML model (Isolation Forest) identified this behavior as anomalous compared to baseline."
                if verdict == "ANOMALOUS"
                else "ML model corroborates the rule-engine verdict."
            ),
        }
        self.history.append({
            "image": resource.image,
            "lifespan_minutes": resource.lifespan_minutes,
            "cpu_millicores": resource.cpu_millicores,
        })
        self.history = self.history[-100:]
        return result


class PredictiveAnalyzer:
    """Projects the 30-minute impact if a detected trend remains unchecked."""

    COST_PER_EVENT = {
        "miner": 160,
        "backdoor": 1200,
        "data_exfil": 2500,
        "credential_abuse": 900,
        "burst": 75,
        "legit": 0,
        "cicd_compromise": 1800,
        "spot_hijack": 450,
        "iam_abuse": 2200,
        "public_debug": 300,
        "privilege_escalation_mount": 1500,
        "rogue_sa": 800,
        "insider_activity": 3000,
    }

    def analyze(
        self, scenario_type: str, resource: ResourceInfo, time_window_min: int = 30
    ) -> dict[str, Any]:
        rate = max(resource.creation_rate_per_minute, 0)
        projected = int(round(rate * time_window_min))
        projected = 0 if scenario_type == "legit" else projected
        estimated_cost = projected * self.COST_PER_EVENT.get(scenario_type, 100)
        return {
            "projected_incidents": projected,
            "time_window_minutes": time_window_min,
            "estimated_cost_usd": estimated_cost,
            "risk_level": (
                "NONE"
                if scenario_type == "legit"
                else "CRITICAL"
                if projected > 50
                else "HIGH"
            ),
            "recommendation": (
                "Continue normal release monitoring."
                if scenario_type == "legit"
                else "Contain the creator identity and block further resource admission."
            ),
        }


class RulesEngine:
    """Correlates lifespan, identity, namespace, time and runtime behavior."""

    def __init__(
        self, ephemeral_threshold_minutes: float = EPHEMERAL_THRESHOLD_MINUTES
    ) -> None:
        self.ephemeral_threshold_minutes = ephemeral_threshold_minutes
        self.anomaly_detector = AnomalyDetector()
        self.predictive_analyzer = PredictiveAnalyzer()
        self.correlation_engine = IncidentCorrelationEngine()
        self.sequence = 0

    def create_resource(
        self, scenario_type: str, now: datetime | None = None
    ) -> ResourceInfo:
        if scenario_type not in ATTACK_SCENARIOS:
            raise KeyError(f"Unknown scenario: {scenario_type}")
        scenario = ATTACK_SCENARIOS[scenario_type]
        detected_at = now or datetime.now(timezone.utc)
        if "forced_hour" in scenario:
            detected_at = detected_at.replace(
                hour=scenario["forced_hour"], minute=47, second=12, microsecond=0
            )
        latency = float(scenario["latency_seconds"])
        created_at = detected_at - timedelta(seconds=latency)
        deleted_at = (
            None
            if scenario_type == "legit"
            else detected_at + timedelta(milliseconds=180)
        )
        resource_fields = {
            field_name: scenario[field_name]
            for field_name in ResourceInfo.__dataclass_fields__
            if field_name in scenario
        }
        return ResourceInfo(
            **resource_fields,
            created_at=created_at,
            detected_at=detected_at,
            deleted_at=deleted_at,
        )

    def analyze(
        self, scenario_type: str, now: datetime | None = None
    ) -> dict[str, Any]:
        resource = self.create_resource(scenario_type, now)
        scenario = ATTACK_SCENARIOS[scenario_type]
        is_legitimate = scenario_type == "legit"
        is_ephemeral = resource.lifespan_minutes < self.ephemeral_threshold_minutes
        is_very_ephemeral = (
            resource.lifespan_minutes < VERY_EPHEMERAL_THRESHOLD_MINUTES
        )
        is_off_hours = resource.detected_at.hour < 6
        factors: list[dict[str, str]] = []
        reasons: list[str] = []
        score = 0.0

        def add_factor(
            factor: str, value: str, weight: float, reason: str
        ) -> None:
            nonlocal score
            score += weight
            factors.append(
                {
                    "factor": factor,
                    "value": value,
                    "weight": f"+{weight:g}" if weight else "+0",
                }
            )
            reasons.append(reason)

        if is_legitimate:
            factors.extend(
                [
                    {
                        "factor": "lifespan",
                        "value": f"{resource.lifespan_minutes:g} min",
                        "weight": "+0",
                    },
                    {
                        "factor": "image_signature",
                        "value": "verified",
                        "weight": "+0",
                    },
                    {
                        "factor": "pipeline_context",
                        "value": "scheduled CI/CD",
                        "weight": "+0",
                    },
                ]
            )
            reasons.extend(
                [
                    "Short lifespan matches an approved CI/CD deployment window.",
                    "Container image signature and release identity are verified.",
                    "Creation rate remains inside the namespace baseline.",
                ]
            )
            score = 0.8
        else:
            if is_ephemeral:
                add_factor(
                    "lifespan",
                    f"{resource.lifespan_minutes:g} min",
                    2,
                    f"Planned lifespan is below the configurable {self.ephemeral_threshold_minutes:g}-minute threshold.",
                )
            if is_very_ephemeral:
                add_factor(
                    "very_short_lived",
                    "<5 min",
                    1,
                    "Resource is designed to disappear before periodic inventory synchronization.",
                )
            if resource.namespace == "kube-system":
                add_factor(
                    "namespace",
                    resource.namespace,
                    3,
                    "Ephemeral execution in kube-system can compromise the cluster control plane.",
                )
            elif resource.namespace in {"production", "default"}:
                add_factor(
                    "namespace",
                    resource.namespace,
                    1,
                    "The workload is running in a sensitive or weakly isolated namespace.",
                )
            if resource.service_account == "default":
                add_factor(
                    "identity",
                    "default service account",
                    1,
                    "Default service-account credentials reduce attribution and often carry excess access.",
                )
            if is_off_hours:
                add_factor(
                    "time_window",
                    resource.detected_at.strftime("%H:%M UTC"),
                    1,
                    "Off-hours resource creation increases contextual suspicion.",
                )

            self._apply_pattern_rules(
                scenario_type, resource, add_factor
            )

        anomaly = self.anomaly_detector.analyze(resource)
        anomaly_score = anomaly["score"]

        if not is_legitimate:
            exposure = 10.0 if resource.public_ip else 0.0
            privilege = 10.0 if resource.privileged or resource.host_network else 0.0
            identity_risk = 10.0 if "AssumeRole" in resource.creator_identity or resource.service_account == "default" else 0.0
            correlation_weight = self.correlation_engine.correlate(resource, anomaly_score)
            
            # Advanced Unified Risk Score
            score = max(score, (exposure * 0.15) + (privilege * 0.2) + (identity_risk * 0.2) + (anomaly_score * 0.25) + (correlation_weight * 0.2))

        score = round(min(10.0, max(0.0, score)), 1)
        severity = self._severity(score)
        classification = (
            "NORMAL_SHORT_LIVED_CICD"
            if is_legitimate
            else {
                "miner": "EPHEMERAL_CRYPTOMINING",
                "backdoor": "EPHEMERAL_PRIVILEGE_ESCALATION",
                "data_exfil": "EPHEMERAL_DATA_EXFILTRATION",
                "credential_abuse": "EPHEMERAL_CREDENTIAL_ABUSE",
                "burst": "EPHEMERAL_RESOURCE_BURST",
                "cicd_compromise": "EPHEMERAL_CICD_COMPROMISE",
                "spot_hijack": "EPHEMERAL_SPOT_HIJACK",
                "iam_abuse": "EPHEMERAL_IAM_ABUSE",
                "public_debug": "EPHEMERAL_PUBLIC_DEBUG",
                "privilege_escalation_mount": "EPHEMERAL_PRIVILEGE_ESCALATION_MOUNT",
                "rogue_sa": "EPHEMERAL_ROGUE_SA",
                "insider_activity": "EPHEMERAL_INSIDER_ACTIVITY",
            }.get(scenario_type, "EPHEMERAL_UNKNOWN_THREAT")
        )
        verdict = (
            "PERSISTENT_NORMAL"
            if is_legitimate
            else "EPHEMERAL_THREAT"
        )
        prediction = self.predictive_analyzer.analyze(scenario_type, resource)
        remediation = self._remediation(scenario_type, resource)
        compliance = self._compliance(scenario_type)
        self.sequence += 1
        incident_id = (
            f"INC-{resource.detected_at:%Y%m%d}-{self.sequence:03d}-"
            f"{uuid4().hex[:4].upper()}"
        )
        incident: dict[str, Any] = {
            "incident_id": incident_id,
            "timestamp": resource.detected_at.isoformat().replace("+00:00", "Z"),
            "scenario_type": scenario_type,
            "title": scenario["title"],
            "verdict": verdict,
            "resource": resource.to_dict(),
            "risk_score": score,
            "severity": severity,
            "risk_analysis": {
                "score": score,
                "severity": severity,
                "classification": classification,
                "behavior": (
                    "EXPECTED_CICD"
                    if is_legitimate
                    else "BURST"
                    if resource.creation_rate_per_minute > 20
                    else "TRANSIENT"
                ),
                "is_ephemeral": is_ephemeral,
                "threshold_minutes": self.ephemeral_threshold_minutes,
                "factors": factors,
                "reasons": reasons,
                "correlation": {
                    "identity": resource.creator_identity,
                    "namespace": resource.namespace,
                    "time": resource.detected_at.strftime("%H:%M:%S UTC"),
                    "score": score,
                },
            },
            "anomaly_detection": anomaly,
            "prediction": prediction,
            "remediation": remediation,
            "evidence": {
                "created_at": resource.to_dict()["created_at"],
                "detected_at": resource.to_dict()["detected_at"],
                "deleted_at": resource.to_dict()["deleted_at"],
                "latency_seconds": resource.latency_seconds,
                "planned_lifespan_minutes": resource.lifespan_minutes,
                "actual_lifespan_seconds": resource.actual_lifespan_seconds,
                "kubernetes_events": self._kubernetes_events(resource, is_legitimate),
                "network_flows": self._network_flows(resource),
                "image_digest": f"sha256:{uuid4().hex}{uuid4().hex}",
            },
            "compliance": compliance,
            "visual_signature": scenario["visual_signature"],
        }
        incident["narrative"] = generate_narrative(incident)
        return incident

    def _apply_pattern_rules(
        self,
        scenario_type: str,
        resource: ResourceInfo,
        add_factor: Any,
    ) -> None:
        image = resource.image.lower()
        if scenario_type == "miner":
            if any(token in image for token in ("miner", "xmr", "monero", "crypto")):
                add_factor(
                    "image",
                    resource.image,
                    4,
                    "Image name matches known cryptocurrency-mining terminology.",
                )
            if resource.cpu_millicores > 4000:
                add_factor(
                    "cpu",
                    f"{resource.cpu_millicores / 1000:g} cores",
                    2,
                    "CPU request is excessive for the declared metrics-worker function.",
                )
            if resource.replicas >= 10:
                add_factor(
                    "autoscaling",
                    f"{resource.replicas} replicas",
                    1,
                    "Rapid replica growth indicates compute-abuse scaling.",
                )
        elif scenario_type == "backdoor":
            if resource.privileged:
                add_factor(
                    "privilege",
                    "privileged=true",
                    3,
                    "Privileged mode exposes host devices and bypasses normal pod isolation.",
                )
            if resource.host_network:
                add_factor(
                    "network",
                    "hostNetwork=true",
                    1,
                    "Host networking enables stealthy control-plane and node access.",
                )
            if resource.name.startswith(("coredns-", "kube-proxy-", "etcd-")):
                add_factor(
                    "impersonation",
                    resource.name,
                    2,
                    "Pod name impersonates a trusted Kubernetes system component.",
                )
        elif scenario_type == "data_exfil":
            if any(token in image for token in ("mysql", "pg_dump", "awscli", "aws-cli")):
                add_factor(
                    "image",
                    resource.image,
                    3,
                    "Image bundles database-export and cloud-upload tooling.",
                )
            if resource.memory_mb > 8192:
                add_factor(
                    "memory",
                    f"{resource.memory_mb / 1024:g} GB",
                    2,
                    "Large memory allocation is consistent with staging a database dump.",
                )
            if not resource.scheduled:
                add_factor(
                    "schedule",
                    "manual",
                    1,
                    "Backup-like job has no approved CronJob or release schedule.",
                )
            if resource.public_ip:
                add_factor(
                    "exposure",
                    f"public egress from {resource.source_ip}",
                    1,
                    "Public network path enables immediate data transfer outside the cluster.",
                )
        elif scenario_type == "credential_abuse":
            if resource.credential_ttl_seconds and resource.credential_ttl_seconds <= 900:
                add_factor(
                    "credential_ttl",
                    f"{resource.credential_ttl_seconds}s",
                    3,
                    "Short-lived token can be used and discarded before periodic IAM review.",
                )
            if not resource.source_ip.startswith(("10.", "172.16.", "192.168.")):
                add_factor(
                    "source_ip",
                    resource.source_ip,
                    2,
                    "Credential request originated outside approved private address ranges.",
                )
            if "curl" in image or "alpine" in image:
                add_factor(
                    "image",
                    resource.image,
                    1,
                    "Minimal image with network tooling is unusual for identity automation.",
                )
        elif scenario_type == "burst":
            if resource.creation_rate_per_minute > 20:
                add_factor(
                    "creation_rate",
                    f"{resource.creation_rate_per_minute:g} pods/min",
                    4,
                    "More than 20 similar pods were created inside a 60-second window.",
                )
            if resource.replicas > 20:
                add_factor(
                    "replicas",
                    str(resource.replicas),
                    2,
                    "Replica count projects material collective impact despite short individual lifespans.",
                )
            if resource.name.startswith("worker-"):
                add_factor(
                    "name_pattern",
                    "worker-*",
                    1,
                    "Sequentially named resources indicate automated swarm preparation.",
                )
        elif scenario_type == "cicd_compromise":
            # MITRE T1078 / T1190
            if not resource.signed_image:
                add_factor(
                    "unsigned_image",
                    resource.image,
                    3,
                    "CI/CD runner image is unsigned — supply-chain injection risk (MITRE T1190).",
                )
            if resource.public_ip:
                add_factor(
                    "public_exposure",
                    f"egress to {resource.source_ip}",
                    3,
                    "Pipeline runner has a public IP; exfiltration channel is open (MITRE T1078).",
                )
            if resource.cpu_millicores >= 4000:
                add_factor(
                    "cpu",
                    f"{resource.cpu_millicores / 1000:g} cores",
                    2,
                    "Excessive CPU for a CI/CD task suggests crypto-mining payload embedded in pipeline.",
                )
        elif scenario_type == "spot_hijack":
            # MITRE T1496
            if resource.cpu_millicores >= 8000:
                add_factor(
                    "cpu",
                    f"{resource.cpu_millicores / 1000:g} cores",
                    4,
                    "Extreme CPU allocation on a spot VM is consistent with unauthorized compute hijacking (MITRE T1496).",
                )
            if resource.replicas >= 10:
                add_factor(
                    "replica_burst",
                    f"{resource.replicas} replicas",
                    2,
                    "Large replica count amplifies stolen compute capacity across multiple spot nodes.",
                )
            if resource.public_ip:
                add_factor(
                    "public_exposure",
                    f"external egress {resource.source_ip}",
                    2,
                    "Public egress from a spot VM suggests mining pool connectivity.",
                )
        elif scenario_type == "iam_abuse":
            # MITRE T1078 / T1548
            if resource.credential_ttl_seconds and resource.credential_ttl_seconds <= 900:
                add_factor(
                    "credential_ttl",
                    f"{resource.credential_ttl_seconds}s session token",
                    3,
                    "Short-lived AssumeRole session evades periodic IAM review (MITRE T1078).",
                )
            if resource.privileged:
                add_factor(
                    "privilege",
                    "privileged=true",
                    3,
                    "Privileged pod in kube-system can read all node secrets and bypass RBAC (MITRE T1548).",
                )
            if resource.host_network:
                add_factor(
                    "host_network",
                    "hostNetwork=true",
                    2,
                    "Host network access enables direct API-server and node port scanning.",
                )

    @staticmethod
    def _severity(score: float) -> str:
        if score >= 9:
            return "CRITICAL"
        if score >= 7:
            return "HIGH"
        if score >= 4:
            return "MEDIUM"
        return "LOW"

    @staticmethod
    def _remediation(
        scenario_type: str, resource: ResourceInfo
    ) -> dict[str, list[str] | bool]:
        common_investigation = [
            f"Audit creator identity {resource.creator_identity}.",
            f"Review Kubernetes events and network flows for {resource.namespace}/{resource.name}.",
        ]
        scenario_actions = {
            "miner": {
                "immediate": [
                    f"Terminate pod {resource.name} and its ReplicaSet.",
                    f"Revoke token for service account {resource.service_account}.",
                    f"Block image {resource.image} in admission policy.",
                ],
                "prevention": [
                    "Set namespace CPU quotas and autoscaling rate limits.",
                    "Require signed images from approved registries.",
                ],
            },
            "backdoor": {
                "immediate": [
                    f"Quarantine node hosting {resource.name}.",
                    "Revoke anonymous and default service-account access.",
                    "Preserve container and audit logs for forensics.",
                ],
                "prevention": [
                    "Enforce Kubernetes Restricted Pod Security Standards.",
                    "Deny privileged and hostNetwork pods in kube-system by default.",
                ],
            },
            "data_exfil": {
                "immediate": [
                    f"Terminate job {resource.name} and block its egress destination.",
                    "Rotate database credentials and cloud access keys.",
                    "Snapshot network-flow and object-access logs.",
                ],
                "prevention": [
                    "Allow database exports only from approved CronJobs.",
                    "Apply namespace egress allowlists and DLP controls.",
                ],
            },
            "credential_abuse": {
                "immediate": [
                    f"Revoke the {resource.credential_ttl_seconds}s token immediately.",
                    f"Disable creator identity {resource.creator_identity} pending review.",
                    f"Block source IP {resource.source_ip}.",
                ],
                "prevention": [
                    "Disable automountServiceAccountToken where unnecessary.",
                    "Enforce workload identity and conditional access policies.",
                ],
            },
            "burst": {
                "immediate": [
                    f"Scale deployment {resource.name.rsplit('-', 1)[0]} to zero.",
                    f"Suspend service account {resource.service_account}.",
                    "Apply emergency namespace ResourceQuota and admission rate limit.",
                ],
                "prevention": [
                    "Alert on more than 20 pod creations per minute.",
                    "Require change-ticket labels for large replica changes.",
                ],
            },
            "cicd_compromise": {
                "immediate": [
                    f"Kill runner pod {resource.name} and drain its node.",
                    f"Revoke GitHub Actions OIDC token for {resource.creator_identity}.",
                    f"Block image {resource.image} in OPA/Gatekeeper admission policy.",
                    "Quarantine the CI/CD namespace and snapshot pipeline logs.",
                ],
                "prevention": [
                    "Pin all CI/CD images to immutable digests and enforce signature verification.",
                    "Apply OIDC token scoping and restrict runner CPU/memory via LimitRange.",
                    "Audit all GitHub Actions workflow files for supply-chain injection (MITRE T1190).",
                ],
            },
            "spot_hijack": {
                "immediate": [
                    f"Terminate spot VM pool {resource.name} and cordon the node group.",
                    f"Revoke IAM role {resource.creator_identity} and rotate access keys.",
                    "Block external mining-pool IPs at the VPC egress firewall.",
                    "Capture GPU utilization metrics for forensic evidence.",
                ],
                "prevention": [
                    "Enforce CPU ceilings and namespace quotas on batch-processing workloads.",
                    "Alert on GPU utilization > 90% from non-ML-approved workloads (MITRE T1496).",
                    "Use Spot Instance interruption hooks to verify workload identity before restart.",
                ],
            },
            "iam_abuse": {
                "immediate": [
                    f"Revoke AssumeRole session {resource.creator_identity} immediately.",
                    f"Delete privileged pod {resource.name} from kube-system.",
                    f"Block source IP {resource.source_ip} at the network perimeter.",
                    "Rotate all IAM credentials accessible from the abused session.",
                ],
                "prevention": [
                    "Enforce MFA and session-duration limits on AssumeRole calls (MITRE T1078).",
                    "Deny privileged pods in kube-system via PodSecurity admission controller.",
                    "Deploy CloudTrail / Audit-Log alerting on unexpected AssumeRole from unknown IPs.",
                ],
            },
            "legit": {
                "immediate": ["No containment required; deployment remains active."],
                "prevention": [
                    "Continue signature verification and behavioral monitoring."
                ],
            },
        }.get(scenario_type, {
            "immediate": [f"Terminate {resource.name} and investigate."],
            "prevention": ["Review baseline and implement new guardrails."]
        })
        return {
            "automated_response_enabled": scenario_type != "legit",
            "immediate": scenario_actions["immediate"],
            "investigation": (
                ["No investigation required; approved release context verified."]
                if scenario_type == "legit"
                else common_investigation
            ),
            "prevention": scenario_actions["prevention"],
        }

    @staticmethod
    def _compliance(scenario_type: str) -> list[dict[str, str]]:
        controls = [
            {
                "framework": "NIST SP 800-53",
                "control": "SI-4",
                "impact": "Continuous monitoring captured a resource that periodic scanning could miss (Continuous System Monitoring).",
            },
            {
                "framework": "NIST SP 800-53",
                "control": "CM-8",
                "impact": "Ephemeral workload was added to the asset inventory at creation time (Information System Component Inventory).",
            },
            {
                "framework": "NIST SP 800-53",
                "control": "IR-4",
                "impact": "Correlated incident detection, automatic containment rules, and logging address Incident Handling requirements.",
            },
            {
                "framework": "CIS Kubernetes",
                "control": "5.2 / RBAC",
                "impact": "Enforcement of Pod Security Standards, service account namespaces, and workload privileges.",
            },
            {
                "framework": "CIS Cloud Provider",
                "control": "IAM / SG",
                "impact": "Verification of temporary AssumeRole session TTL limits and source network security groups.",
            },
        ]
        if scenario_type in {"data_exfil", "credential_abuse", "backdoor", "iam_abuse", "insider_activity"}:
            controls.append(
                {
                    "framework": "GDPR",
                    "control": "Article 32",
                    "impact": "Technical measures prevented unauthorized access to systems or personal data.",
                }
            )
        
        mitre_mappings = {
            "cicd_compromise": "T1190 / T1078",
            "spot_hijack": "T1578 / T1496",
            "iam_abuse": "T1078 / T1548",
            "miner": "T1496",
            "data_exfil": "T1190 / T1020",
        }
        if scenario_type in mitre_mappings:
            controls.append(
                {
                    "framework": "MITRE ATT&CK",
                    "control": mitre_mappings[scenario_type],
                    "impact": "Attack technique mapped and contained before lateral movement was achieved.",
                }
            )
        return controls

    @staticmethod
    def _kubernetes_events(
        resource: ResourceInfo, legitimate: bool
    ) -> list[dict[str, str]]:
        events = [
            {
                "reason": "Scheduled" if legitimate else "SuccessfulCreate",
                "message": f"Pod {resource.name} created by {resource.creator_identity}.",
            },
            {
                "reason": "BehaviorAnalyzed",
                "message": "Runtime telemetry correlated with identity, namespace and time window.",
            },
        ]
        if not legitimate:
            events.append(
                {
                    "reason": "PolicyTerminated",
                    "message": "Automated containment deleted the workload and revoked credentials.",
                }
            )
        return events

    @staticmethod
    def _network_flows(resource: ResourceInfo) -> list[dict[str, Any]]:
        if resource.public_ip or not resource.source_ip.startswith("10."):
            return [
                {
                    "source": f"{resource.namespace}/{resource.name}",
                    "destination": resource.source_ip,
                    "ports": resource.open_ports or [443],
                    "verdict": "blocked",
                }
            ]
        return [
            {
                "source": f"{resource.namespace}/{resource.name}",
                "destination": "cluster-internal",
                "ports": resource.open_ports,
                "verdict": "observed",
            }
        ]


def generate_narrative(incident: dict[str, Any]) -> str:
    """Convert structured evidence into a concise stakeholder narrative."""
    resource = incident["resource"]
    risk = incident["risk_analysis"]
    scenario_type = incident["scenario_type"]
    latency = incident["evidence"]["latency_seconds"]
    action = incident["remediation"]["immediate"][0]

    fallback = (
        f"Approved release {resource['name']} was created in the "
        f"{resource['namespace']} namespace by {resource['creator_identity']}. "
        f"The {resource['lifespan_minutes']:g}-minute short-lived workload was "
        f"verified in {latency:g} seconds using image signature, pipeline identity "
        "and behavior-baseline context. It remains active because no threat "
        "indicators were found."
        if scenario_type == "legit" else
        f"{incident['title']} was detected in namespace {resource['namespace']} "
        f"{latency:g} seconds after creation. The resource used image "
        f"{resource['image']} under identity {resource['creator_identity']} and was "
        f"classified as {risk['classification']} with risk {risk['score']}/10. "
        f"Primary response: {action} The evidence package preserves creation, "
        "detection, deletion, Kubernetes-event and network-flow records."
    )
    
    api_key = os.environ.get("GEMINI_API_KEY")
    if api_key:
        try:
            genai.configure(api_key=api_key)
            model = genai.GenerativeModel('gemini-1.5-flash')
            prompt = f"Write a 2 sentence security analyst incident narrative for this ephemeral resource incident:\\n{fallback}"
            response = model.generate_content(prompt)
            return response.text.strip()
        except Exception:
            return fallback
    return fallback


def scenario_catalog() -> list[dict[str, Any]]:
    """Return safe, serializable metadata for the dashboard scenario library."""

    return [
        {
            "type": scenario_type,
            "title": scenario["title"],
            "lifespan_minutes": scenario["lifespan_minutes"],
            "namespace": scenario["namespace"],
            "image": scenario["image"],
            "visual_signature": scenario["visual_signature"],
        }
        for scenario_type, scenario in ATTACK_SCENARIOS.items()
    ]
