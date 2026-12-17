#!/usr/bin/env python3
"""Generate candidate LIBRAS clip boundaries from motion minima.

This is a computer-vision pre-annotation aid only. It does not recognize
linguistic signs or assign Portuguese words/glosses.
"""
import argparse, json
from pathlib import Path
import cv2
import numpy as np


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--input",required=True)
    ap.add_argument("--output",required=True)
    ap.add_argument("--sample-fps",type=float,default=8.0)
    ap.add_argument("--min-gap",type=float,default=0.65)
    ap.add_argument("--min-duration",type=float,default=0.35)
    args=ap.parse_args()
    cap=cv2.VideoCapture(args.input)
    if not cap.isOpened(): raise SystemExit("Não foi possível abrir o vídeo.")
    fps=cap.get(cv2.CAP_PROP_FPS) or 25.0
    count=cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    duration=count/fps if count else 0.0
    step=max(1,round(fps/max(1.0,args.sample_fps)))
    previous=None; times=[]; energy=[]; index=0
    while True:
        ok,frame=cap.read()
        if not ok: break
        if index%step==0:
            h,w=frame.shape[:2]
            frame=cv2.resize(frame,(256,max(1,round(h*256/w))))
            gray=cv2.cvtColor(frame,cv2.COLOR_BGR2GRAY)
            if previous is not None:
                energy.append(float(np.mean(cv2.absdiff(gray,previous))))
                times.append(index/fps)
            previous=gray
        index+=1
    cap.release()
    if len(energy)<5: raise SystemExit("Vídeo curto demais para estimar pausas de movimento.")
    curve=np.asarray(energy,dtype=np.float32)
    kernel=max(1,round(.45/max(1e-6,step/fps)))
    smooth=np.convolve(curve,np.ones(kernel,dtype=np.float32)/kernel,mode="same")
    threshold=float(np.quantile(smooth,.22))
    candidates=[]
    for i in range(1,len(smooth)-1):
        t=float(times[i])
        if smooth[i]<=threshold and smooth[i]<=smooth[i-1] and smooth[i]<=smooth[i+1] and t>=args.min_gap and duration-t>=args.min_gap:
            if not candidates or t-candidates[-1]>=args.min_gap: candidates.append(t)
            elif smooth[i]<smooth[min(range(len(times)),key=lambda j:abs(times[j]-candidates[-1]))]: candidates[-1]=t
    bounds=[0.0]+candidates+[duration]
    segments=[]
    for start,end in zip(bounds,bounds[1:]):
        if end-start>=args.min_duration:
            segments.append({"startSeconds":round(start,3),"endSeconds":round(end,3),"durationSeconds":round(end-start,3),"confidence":"candidate-only","method":"motion-minima"})
    Path(args.output).write_text(json.dumps({"durationSeconds":duration,"sampleFps":args.sample_fps,"segments":segments,"notice":"Limites estimados por movimento; não identificam significado, palavra ou glosa. Revisão humana obrigatória."},ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({"candidateCount":len(segments),"durationSeconds":duration},ensure_ascii=False))


if __name__=="__main__":
    main()
