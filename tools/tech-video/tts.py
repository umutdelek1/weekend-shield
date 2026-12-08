import sys, soundfile as sf
sys.path.insert(0,'/home/claude/tech-video'); from scenes import S
from kokoro_onnx import Kokoro
k=Kokoro("/tmp/tts/kokoro.onnx","/tmp/tts/voices.bin")
for i,s in enumerate(S,1):
    a,sr=k.create(s['n'],voice="af_heart",speed=1.05,lang="en-us")
    sf.write(f"/home/claude/tech-video/aud/n{i:02d}.wav",a,sr); print(round(len(a)/sr,2),end=" ")
