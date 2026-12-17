#!/usr/bin/env python3
"""Fine-tune a video-frame classifier for reviewed LIBRAS gloss clips.

Expected directory layout:
  dataset/{train,validation,test}/GLOSS/*.mp4

Each clip is one reviewed sign example. Keep signer identities disjoint across
splits before running this script. This baseline averages frame embeddings; it
is not a continuous sentence recognizer.
"""
import argparse, json, random, time
from pathlib import Path
import cv2
import numpy as np
import torch
from torch import nn
from torch.utils.data import Dataset, DataLoader
from torchvision.models import resnet18, ResNet18_Weights


class ClipDataset(Dataset):
    def __init__(self, root, classes, frames=8, size=224):
        self.root=Path(root); self.classes=classes; self.frames=frames; self.size=size
        self.items=[(p,classes.index(p.parent.name)) for p in self.root.glob("*/*.mp4") if p.parent.name in classes]
    def __len__(self): return len(self.items)
    def __getitem__(self,index):
        path,label=self.items[index]
        cap=cv2.VideoCapture(str(path)); total=max(1,int(cap.get(cv2.CAP_PROP_FRAME_COUNT)))
        picks=np.linspace(0,total-1,self.frames).astype(int); frames=[]; current=0; wanted=set(picks.tolist()); cache={}
        while True:
            ok,frame=cap.read()
            if not ok: break
            if current in wanted:
                frame=cv2.cvtColor(cv2.resize(frame,(self.size,self.size)),cv2.COLOR_BGR2RGB)
                cache[current]=frame
            current+=1
        cap.release()
        for pick in picks:
            frame=cache.get(int(pick))
            if frame is None: frame=np.zeros((self.size,self.size,3),dtype=np.uint8)
            tensor=torch.from_numpy(frame.copy()).permute(2,0,1).float()/255
            mean=torch.tensor([.485,.456,.406])[:,None,None]; std=torch.tensor([.229,.224,.225])[:,None,None]
            frames.append((tensor-mean)/std)
        return torch.stack(frames),label


class FrameAverageClassifier(nn.Module):
    def __init__(self,nclasses):
        super().__init__()
        self.backbone=resnet18(weights=ResNet18_Weights.DEFAULT)
        self.backbone.fc=nn.Identity()
        self.head=nn.Sequential(nn.Dropout(.25),nn.Linear(512,nclasses))
    def forward(self,x):
        b,t,c,h,w=x.shape
        features=self.backbone(x.reshape(b*t,c,h,w)).reshape(b,t,512).mean(1)
        return self.head(features)


def evaluate(model,loader,device):
    model.eval(); correct=total=0
    with torch.no_grad():
        for x,y in loader:
            logits=model(x.to(device)); y=y.to(device)
            correct+=int((logits.argmax(1)==y).sum()); total+=len(y)
    return {"top1Accuracy":correct/total if total else None,"samples":total}


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--dataset",required=True); ap.add_argument("--output",required=True)
    ap.add_argument("--epochs",type=int,default=12); ap.add_argument("--batch-size",type=int,default=2)
    ap.add_argument("--frames",type=int,default=8); ap.add_argument("--learning-rate",type=float,default=1e-4)
    ap.add_argument("--seed",type=int,default=42)
    args=ap.parse_args(); random.seed(args.seed); np.random.seed(args.seed); torch.manual_seed(args.seed)
    root=Path(args.dataset); splits={s:root/s for s in ("train","validation","test")}
    for split,path in splits.items():
        if not path.is_dir(): raise SystemExit(f"Diretório ausente: {path}")
    classes=sorted({p.parent.name for p in splits["train"].glob("*/*.mp4")})
    if len(classes)<2: raise SystemExit("São necessárias pelo menos duas classes de glosa no treino.")
    datasets={s:ClipDataset(p,classes,args.frames) for s,p in splits.items()}
    if any(len(datasets[s])==0 for s in datasets): raise SystemExit("Treino, validação e teste precisam conter clipes.")
    device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
    loaders={s:DataLoader(datasets[s],batch_size=args.batch_size,shuffle=s=="train",num_workers=0) for s in datasets}
    model=FrameAverageClassifier(len(classes)).to(device)
    optimizer=torch.optim.AdamW(model.parameters(),lr=args.learning_rate)
    loss_fn=nn.CrossEntropyLoss(); best=-1; output=Path(args.output); output.mkdir(parents=True,exist_ok=True)
    started=time.time()
    for epoch in range(args.epochs):
        model.train(); total_loss=0
        for x,y in loaders["train"]:
            x,y=x.to(device),y.to(device); optimizer.zero_grad(); loss=loss_fn(model(x),y); loss.backward(); optimizer.step(); total_loss+=float(loss.item())
        val=evaluate(model,loaders["validation"],device)
        score=val["top1Accuracy"] if val["top1Accuracy"] is not None else -1
        if score>best:
            best=score; torch.save({"state_dict":model.state_dict(),"classes":classes,"frames":args.frames,"architecture":"resnet18-frame-average"},output/"model.pt")
        print(json.dumps({"epoch":epoch+1,"loss":total_loss/max(1,len(loaders["train"])),"validation":val}),flush=True)
    checkpoint=torch.load(output/"model.pt",map_location=device,weights_only=False); model.load_state_dict(checkpoint["state_dict"])
    test=evaluate(model,loaders["test"],device)
    manifest={"schemaVersion":1,"task":"LIBRAS-reviewed-clip-classification","modelId":"multiai-libras-resnet18-frame-average","architecture":"ResNet18 pretrained frame embeddings averaged across 8 sampled frames","classes":classes,"datasetCounts":{s:len(datasets[s]) for s in datasets},"evaluation":{"testTop1Accuracy":test["top1Accuracy"],"testSamples":test["samples"],"humanReviewRequired":True},"device":str(device),"trainingSeconds":round(time.time()-started,2),"limitations":["Classifies isolated, pre-segmented clips; does not detect continuous sign boundaries.","Does not translate free-form Portuguese sentences.","Requires signer-disjoint train/validation/test splits and independent linguistic review."]}
    (output/"model-manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({"status":"trained","output":str(output),"manifest":manifest},ensure_ascii=False,indent=2))


if __name__=="__main__": main()
