import json
import pandas as pd
from datetime import datetime
from pathlib import Path
from sklearn.ensemble import IsolationForest
import google.generativeai as genai
import networkx as nx
import os

class RiskEngine:
    def __init__(self, data_path: Path):
        self.data_path = data_path
        self.events_df = pd.DataFrame()
        self.incidents = []
        
        # Configure Gemini API (mock if key is not set)
        self.api_key = os.environ.get("GEMINI_API_KEY")
        if self.api_key:
            genai.configure(api_key=self.api_key)
            self.model = genai.GenerativeModel('gemini-1.5-pro')
        else:
            self.model = None

    def load_data(self):
        if not self.data_path.exists():
            return
        
        with open(self.data_path, 'r') as f:
            data = json.load(f)
            
        df = pd.DataFrame(data)
        df['timestamp'] = pd.to_datetime(df['timestamp'])
        self.events_df = df

    def detect_anomalies(self):
        if self.events_df.empty:
            return

        # Feature engineering
        df = self.events_df.copy()
        df['is_public_int'] = df['is_public'].astype(int)
        df['privileged_int'] = df['privileged'].astype(int)
        df['hour'] = df['timestamp'].dt.hour
        
        # Simple Isolation Forest for anomaly detection
        features = ['ttl_seconds', 'cpu_millicores', 'is_public_int', 'privileged_int', 'hour']
        X = df[features].fillna(0)
        
        clf = IsolationForest(contamination=0.1, random_state=42)
        df['anomaly_score'] = clf.fit_predict(X)
        df['is_anomaly'] = df['anomaly_score'] == -1

        # Heuristic rules
        df['risk_score'] = 0
        df.loc[df['is_public'] & (df['resource_type'] != 'LB'), 'risk_score'] += 3
        df.loc[df['privileged'] & (df['namespace'] != 'kube-system'), 'risk_score'] += 3
        df.loc[(df['event_type'] == 'AssumeRole') & ((df['hour'] < 6) | (df['hour'] > 20)), 'risk_score'] += 4
        df.loc[df['cpu_millicores'] > 2000, 'risk_score'] += 2
        df.loc[df['is_anomaly'], 'risk_score'] += 3
        
        self.events_df = df

    def cluster_incidents(self):
        if self.events_df.empty:
            return
            
        df = self.events_df[self.events_df['risk_score'] >= 5].copy()
        df = df.sort_values('timestamp')
        
        # Build NetworkX graph for correlation
        G = nx.Graph()
        
        for idx, row in df.iterrows():
            G.add_node(row['event_id'], **row.to_dict())
            
        # Add edges for events within 5 mins & same namespace or principal
        event_ids = df['event_id'].tolist()
        for i in range(len(event_ids)):
            for j in range(i+1, len(event_ids)):
                e1 = df.iloc[i]
                e2 = df.iloc[j]
                
                time_diff = abs((e2['timestamp'] - e1['timestamp']).total_seconds())
                
                if time_diff <= 300: # 5 min window
                    if e1['namespace'] == e2['namespace'] or e1['principal'] == e2['principal']:
                        G.add_edge(e1['event_id'], e2['event_id'])
        
        # Extract clusters
        clusters = list(nx.connected_components(G))
        
        self.incidents = []
        for i, cluster in enumerate(clusters):
            cluster_events = df[df['event_id'].isin(cluster)].to_dict('records')
            
            # Summarize incident
            max_score = max(e['risk_score'] for e in cluster_events)
            principals = list(set(e['principal'] for e in cluster_events))
            
            incident = {
                "incident_id": f"INC-2026-{i+1:03d}",
                "timestamp": cluster_events[0]['timestamp'].isoformat(),
                "event_count": len(cluster_events),
                "max_risk_score": max_score,
                "principals": principals,
                "events": [
                    {
                        "event_id": e['event_id'],
                        "type": e['event_type'],
                        "resource": e['resource_id']
                    } for e in cluster_events
                ]
            }
            
            incident['narrative'] = self.generate_narrative(incident)
            self.incidents.append(incident)

    def generate_narrative(self, incident):
        if self.model is None:
            return f"Simulated narrative for {incident['incident_id']}: Detected a burst of {incident['event_count']} suspicious events from principal {', '.join(incident['principals'])}. High risk score of {incident['max_risk_score']} due to anomalies in TTL, CPU usage or privileged access."
            
        prompt = f"Analyze this cloud security incident and provide a concise, 2-sentence analyst narrative: {json.dumps(incident)}"
        try:
            response = self.model.generate_content(prompt)
            return response.text
        except Exception as e:
            return f"Failed to generate narrative via LLM: {str(e)}"

    def get_summary(self):
        if self.events_df.empty:
            return {}
            
        return {
            "total_events": len(self.events_df),
            "ephemeral_assets": len(self.events_df[self.events_df['ttl_seconds'] < 3600]),
            "anomalies_detected": int(self.events_df['is_anomaly'].sum()),
            "incidents_clustered": len(self.incidents),
            "avg_ttl_minutes": round(self.events_df['ttl_seconds'].mean() / 60, 2)
        }
