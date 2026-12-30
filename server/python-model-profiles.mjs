/**
 * Dependency contract for native video-model families.
 * Keep this registry provider-independent: each local adapter resolves its own
 * implementation, while the Python profile owns the shared interpreter.
 */
const CORE = [
  "torch", "torchvision", "diffusers>=0.32", "transformers>=4.46",
  "accelerate>=1.0", "safetensors>=0.4", "Pillow", "imageio",
  "imageio-ffmpeg", "peft>=0.13", "packaging"
];

const PROFILES = {
  "wan": { packages: ["einops", "ftfy", "sentencepiece", "protobuf", "opencv-python", "decord"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "safetensors", "peft", "einops", "sentencepiece"] },
  "ltx": { packages: ["sentencepiece", "protobuf", "opencv-python", "av", "imageio-ffmpeg", "timm"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "safetensors", "sentencepiece", "av"] },
  "hunyuan": { packages: ["einops", "omegaconf", "hydra-core", "sentencepiece", "protobuf", "opencv-python", "decord", "timm"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "einops", "omegaconf", "hydra"] },
  "cogvideox": { packages: ["sentencepiece", "protobuf", "opencv-python", "imageio-ffmpeg"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "safetensors", "sentencepiece"] },
  "svd": { packages: ["opencv-python", "imageio-ffmpeg"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "safetensors"] },
  "animatediff": { packages: ["omegaconf", "einops", "ftfy", "opencv-python", "imageio-ffmpeg"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "omegaconf", "einops"] },
  "mochi": { packages: ["einops", "t einops".replace("t ",""), "timm", "imageio-ffmpeg", "av"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "einops", "timm", "av"] },
  "pyramid": { packages: ["einops", "timm", "sentencepiece", "imageio-ffmpeg"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "einops", "timm"] },
  "opensora": { packages: ["einops", "mmengine", "mmcv", "timm", "ftfy", "omegaconf", "hydra-core", "sentencepiece", "decord", "imageio-ffmpeg"], imports: ["torch", "torchvision", "einops", "mmengine", "timm", "omegaconf", "decord"] },
  "minimax": { packages: ["einops", "sentencepiece", "protobuf", "opencv-python", "imageio-ffmpeg"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "einops", "sentencepiece"] },
  "skyreels": { packages: ["einops", "sentencepiece", "protobuf", "opencv-python", "decord", "timm", "omegaconf", "hydra-core", "imageio-ffmpeg"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "einops", "sentencepiece", "timm", "omegaconf", "hydra"] },
  "onlyflow": { packages: ["einops", "ftfy", "opencv-python", "imageio-ffmpeg", "av"], imports: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "einops", "cv2", "av"] }
};

const MODEL_FAMILY = {
  wan21: "wan", "wan21-14b": "wan", wan22: "wan", "wan22-14b": "wan",
  ltx096: "ltx", ltx098: "ltx", ltx2: "ltx", ltx23: "ltx",
  hunyuan13: "hunyuan", hunyuan15: "hunyuan",
  cog2: "cogvideox", cog5: "cogvideox", cog15: "cogvideox",
  svd: "svd", onlyflow: "onlyflow", mochi: "mochi",
  pyramid: "pyramid", "pyramid-mini": "pyramid", opensora: "opensora",
  "minimax-h3": "minimax", skyv1: "skyreels", skyv2: "skyreels",
  skyv3: "skyreels", skya: "skyreels", skya1: "skyreels"
};

export function resolvePythonModelProfile(modelId) {
  const id = String(modelId || "").trim().toLowerCase();
  const family = MODEL_FAMILY[id];
  if (!family) throw Object.assign(new Error("Não existe perfil Python homologável cadastrado para o modelo: " + id), { code: "PYTHON_MODEL_PROFILE_UNKNOWN", status: 400 });
  const profile = PROFILES[family];
  return {
    modelId: id,
    family,
    profileId: "video-" + family,
    pythonVersion: "3.12",
    torchPackages: ["torch", "torchvision"],
    packages: [...new Set([...CORE.slice(2), ...profile.packages])],
    imports: [...new Set(profile.imports)],
    requiredDistributions: ["torch", "torchvision", "diffusers", "transformers", "accelerate", "safetensors", "peft"],
    acceleratorSmokeTest: true
  };
}

export function listPythonModelProfiles() {
  return Object.keys(PROFILES).sort();
}
