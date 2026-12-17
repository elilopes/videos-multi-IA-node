#!/usr/bin/env python3
"""Predict gloss classes for one pre-segmented LIBRAS clip."""
import argparse,json
from pathlib import Path
import cv2,numpy as np,torch
from torch import nn
from torchvision.models import resnet18


class FrameAverageClassifier(nn.Module):
    def __init__(self,nclasses):
        super().__init__()
        self.backbone=resnet18(weights=None);self.backbone.fc=nn.Identity()
        self.head=nn.Sequential(nn.Dropout(.25),nn.Linear(512,nclasses))
    def forward(self,x):
        b,t,c,h,w=x.shape
        return self.head(self.backbone(x.reshape(b*t,c,h,w)).reshape(b,t,512).mean(1))


def main():
    ap=argparse.ArgumentParser();ap.add_argument('--input',required=True);ap.add_argument('--model',required=True);ap.add_argument('--top-k',type=int,default=5);ap.add_argument('--frames',type=int,default=8);args=ap.parse_args()
    checkpoint=torch.load(args.model,map_location='cpu',weights_only=False);classes=checkpoint['classes'];frames=args.frames or int(checkpoint.get('frames',8))
    cap=cv2.VideoCapture(args.input);total=max(1,int(cap.get(cv2.CAP_PROP_FRAME_COUNT)));picks=np.linspace(0,total-1,frames).astype(int);wanted=set(picks.tolist());cache={};idx=0
    while True:
        ok,frame=cap.read()
        if not ok:break
        if idx in wanted:cache[idx]=cv2.cvtColor(cv2.resize(frame,(224,224)),cv2.COLOR_BGR2RGB)
        idx+=1
    cap.release();batch=[]
    mean=torch.tensor([.485,.456,.406])[:,None,None];std=torch.tensor([.229,.224,.225])[:,None,None]
    for pick in picks:
        arr=cache.get(int(pick),np.zeros((224,224,3),dtype=np.uint8));batch.append((torch.from_numpy(arr.copy()).permute(2,0,1).float()/255-mean)/std)
    model=FrameAverageClassifier(len(classes));model.load_state_dict(checkpoint['state_dict']);model.eval()
    with torch.no_grad():probs=torch.softmax(model(torch.stack(batch).unsqueeze(0))[0],dim=0)
    values,indices=torch.topk(probs,min(args.top_k,len(classes)))
    print(json.dumps({'predictions':[{'gloss':classes[int(i)],'confidence':float(v)} for v,i in zip(values,indices)],'model':'multiai-libras-resnet18-frame-average','task':'isolated-sign-clip-classification','notice':'Predições experimentais; confirme cada glosa com revisão humana.'},ensure_ascii=False))


if __name__=='__main__':main()
