"""Official OnlyFlow optical-flow-conditioned video-to-video adapter."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from official_adapter import generate_official

def generate(payload):
    return generate_official(payload)
