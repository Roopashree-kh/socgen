from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pathlib import Path
from engine import RiskEngine

app = FastAPI(title="Phantom Shield API")

# Allow CORS for local dev
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

data_path = Path(__file__).parent / "simulated_telemetry.json"
engine = RiskEngine(data_path)

@app.on_event("startup")
async def startup_event():
    engine.load_data()
    engine.detect_anomalies()
    engine.cluster_incidents()

@app.get("/api/status")
async def get_status():
    return {
        "status": "online",
        "engines": {
            "ml_anomaly_detection": "online",
            "correlation_graph": "online",
            "llm_triage": "online" if engine.model else "mocked"
        },
        "summary": engine.get_summary()
    }

@app.get("/api/incidents")
async def get_incidents():
    return {
        "count": len(engine.incidents),
        "incidents": engine.incidents
    }

@app.get("/api/telemetry")
async def get_telemetry():
    if engine.events_df.empty:
        return {"events": []}
        
    # Return a sample of events for the burst chart and TTL distribution
    # We will sample to avoid overloading the frontend with 1000 events
    # Or aggregate them
    df = engine.events_df.copy()
    df['minute'] = df['timestamp'].dt.floor('Min')
    
    # Timeline
    timeline = df.groupby('minute').size().reset_index(name='count')
    timeline_data = [{"time": row['minute'].isoformat(), "count": row['count']} for _, row in timeline.iterrows()]
    
    # TTL distribution
    ttl_data = df['ttl_seconds'].tolist()
    
    return {
        "timeline": timeline_data,
        "ttls": ttl_data
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
