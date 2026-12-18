/**
 * Experimental retarget preview for the user-supplied "Difícil" reference clip.
 * The video is 3.24s/29.97fps. Key positions are normalized authoring offsets,
 * NOT measured 3D coordinates. The production entry is explicitly user-authorized,
 * but linguistic validation remains pending and composition must show that warning.
 */
type DemoKey = {
  frame:number; bone:string; x:number; y:number; z:number;
  rx:number; ry:number; rz:number;
};
const frames = [
  {frame:1, x:0, y:0, z:0, curl:0.0, thumb:0.0},
  {frame:20,x:-0.025,y:0.16,z:0.08,curl:0.0,thumb:0.0},
  {frame:32,x:-0.055,y:0.31,z:0.13,curl:0.15,thumb:0.35},
  {frame:46,x:-0.075,y:0.34,z:0.17,curl:0.22,thumb:0.42},
  {frame:62,x:-0.105,y:0.31,z:0.16,curl:0.28,thumb:0.42},
  {frame:76,x:-0.07,y:0.20,z:0.12,curl:0.18,thumb:0.25},
  {frame:97,x:0,y:0,z:0,curl:0.0,thumb:0.0},
];
const digits = ["Index","Middle","Ring","Pinky"] as const;
const keys:DemoKey[]=[];
for(const pose of frames){
  keys.push({
    frame:pose.frame,bone:"RightHandIKTarget",
    x:pose.x,y:pose.y,z:pose.z,rx:0,ry:0,rz:0
  });
  // The reference visibly keeps the index more extended while the remaining
  // fingers close; the thumb is partially flexed. Local axes remain uncalibrated.
  for(const digit of digits){
    const curl=digit==="Index"?pose.curl:pose.curl+(digit==="Pinky"?0.12:0.32);
    for(const segment of [1,2,3]){
      const amount=segment===1?curl*0.65:segment===2?curl:curl*0.55;
      keys.push({
        frame:pose.frame,bone:`RightHand${digit}${segment}`,
        x:0,y:0,z:0,rx:amount*57.2958,ry:0,rz:0
      });
    }
  }
  for(const segment of [1,2,3]){
    const amount=segment===1?pose.thumb:pose.thumb*0.55;
    keys.push({
      frame:pose.frame,bone:`RightHandThumb${segment}`,
      x:0,y:0,z:0,rx:amount*57.2958,ry:segment===1?8:3,rz:segment===1?12:5
    });
  }
}
export const DIFFICIL_DEMO_KEYS:DemoKey[]=keys;

export const DIFFICIL_DEMO_METADATA = {
  gloss: "DIFÍCIL",
  displayName: "Difícil",
  sourceVideo: "1000040310.mp4",
  sourceSha256: "b3153f5239314d549a527c628d9c9eb48534e9979818d32c75f686b68b034adf",
  durationSeconds: 3.2366,
  fps: 29.97003,
  status: "user_authorized_not_human_validated" as const,
  productionEligible: true,
  compositionAllowed: true,
  humanValidationRequired: true,
  coordinateCalibrationRequired: true,
  releaseAuthorization: "user_requested",
};

/** Production dictionary registration; this entry remains visibly unvalidated. */
export const LIBRAS_PRODUCTION_DICTIONARY = {
  DIFÍCIL: {
    ...DIFFICIL_DEMO_METADATA,
    keyframes: DIFFICIL_DEMO_KEYS,
  },
} as const;
