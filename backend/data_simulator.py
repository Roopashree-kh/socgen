import json
import random
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

# Mix distribution based on requirements
# Total events: ~1000
# Resource hijacking: ~5-8%
# Public exposure: ~3-5%
# Unexpected identity: ~5-8%
# CI/CD bursts: ~40-50%
# Routine: ~30-40%

def random_time(start: datetime, end: datetime) -> datetime:
    delta = end - start
    int_delta = (delta.days * 24 * 60 * 60) + delta.seconds
    random_second = random.randrange(int_delta)
    return start + timedelta(seconds=random_second)

def generate_events(num_events=1000):
    events = []
    end_time = datetime.now(timezone.utc)
    start_time = end_time - timedelta(hours=24)

    types = []
    types.extend(['hijacking'] * int(num_events * 0.06))
    types.extend(['exposure'] * int(num_events * 0.04))
    types.extend(['identity'] * int(num_events * 0.06))
    types.extend(['cicd_burst'] * int(num_events * 0.45))
    types.extend(['routine'] * int(num_events * 0.39))
    random.shuffle(types)

    # Bursts need to be clustered in time
    burst_time = random_time(start_time, end_time)
    hijack_time = random_time(start_time, end_time)
    
    for i, event_type in enumerate(types):
        timestamp = random_time(start_time, end_time)
        
        event = {
            "event_id": str(uuid.uuid4()),
            "timestamp": timestamp.isoformat(),
            "event_type": "CreateResource",
            "resource_type": "Pod",
            "resource_id": f"pod-{uuid.uuid4().hex[:6]}",
            "namespace": "default",
            "principal": "system:serviceaccount:default:default",
            "ip_address": f"10.42.{random.randint(0,255)}.{random.randint(1,254)}",
            "ttl_seconds": random.randint(300, 3600), # 5 min to 1 hour
            "cpu_millicores": 250,
            "privileged": False,
            "is_public": False,
            "tags": {"app": "worker"},
            "is_malicious": False,
            "scenario": event_type
        }

        if event_type == 'hijacking':
            # Crypto mining burst (spot instances or pods)
            event["timestamp"] = (hijack_time + timedelta(seconds=random.randint(0, 120))).isoformat()
            event["cpu_millicores"] = random.randint(4000, 8000)
            event["resource_type"] = "SpotVM" if random.choice([True, False]) else "Pod"
            event["tags"] = {"app": "metrics-worker", "pool": "autoscale"}
            event["principal"] = "compromised-ci-user"
            event["ttl_seconds"] = 300 # highly ephemeral
            event["is_malicious"] = True

        elif event_type == 'exposure':
            # Public IP on non-LB resource
            event["is_public"] = True
            event["privileged"] = True
            event["tags"] = {"purpose": "debug-quick"}
            event["ttl_seconds"] = 600
            event["is_malicious"] = True

        elif event_type == 'identity':
            # Unexpected assumed-role activity outside business hours
            hour = random.choice([2, 3, 4]) # 2 AM - 4 AM
            event_time = timestamp.replace(hour=hour)
            event["timestamp"] = event_time.isoformat()
            event["event_type"] = "AssumeRole"
            event["resource_type"] = "IAMRole"
            event["resource_id"] = "arn:aws:iam::123456789012:role/ProductionS3Access"
            event["principal"] = "lambda-execution-role"
            event["ttl_seconds"] = 900 # 15 min TTL
            event["is_malicious"] = True

        elif event_type == 'cicd_burst':
            # Legitimate HPA burst
            event["timestamp"] = (burst_time + timedelta(seconds=random.randint(0, 120))).isoformat()
            event["namespace"] = "production"
            event["principal"] = "system:serviceaccount:ci:release-bot"
            event["tags"] = {"pipeline": "release-102", "approved": "true"}
            event["ttl_seconds"] = random.randint(600, 7200)

        elif event_type == 'routine':
            event["namespace"] = random.choice(["staging", "development"])
            event["ttl_seconds"] = random.randint(3600, 86400) # up to 1 day

        events.append(event)
        
    return events

if __name__ == "__main__":
    events = generate_events(1000)
    out_file = Path(__file__).parent / "simulated_telemetry.json"
    with open(out_file, "w") as f:
        json.dump(events, f, indent=2)
    print(f"Generated {len(events)} events into {out_file}")
