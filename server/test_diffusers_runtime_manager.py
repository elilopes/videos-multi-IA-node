import os
import tempfile
import unittest
from pathlib import Path
from diffusers_runtime_manager import DiffusersRuntimeManager

class FakePipeline:
    def __init__(self): self.calls=[]; self.adapters=[]
    def load_lora_weights(self,*args,**kwargs): self.calls.append((args,kwargs))
    def set_adapters(self,names,adapter_weights): self.adapters=list(zip(names,adapter_weights))

class DiffusersRuntimeManagerTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.model=Path(self.temp.name)/'model'; self.lora_root=self.model/'loras'
        self.lora_root.mkdir(parents=True)
        self.lora=self.lora_root/'detail.safetensors'; self.lora.write_bytes(b'fake-weights')
        self.manager=DiffusersRuntimeManager(); self.manager.pipeline=FakePipeline()
        self.manager.model_id='test-model'; self.manager.spec={'lora':True}
        self.manager.options={'model_path':str(self.model)}
    def tearDown(self): self.temp.cleanup()
    def test_absolute_lora_path_is_loaded_as_file_not_as_weight_name(self):
        self.manager._apply_loras([{'path':str(self.lora),'weight':0.75}])
        args,kwargs=self.manager.pipeline.calls[0]
        self.assertEqual(Path(args[0]).resolve(), self.lora.resolve())
        self.assertEqual(kwargs['adapter_name'],'multiai_0')
        self.assertEqual(self.manager.pipeline.adapters,[('multiai_0',0.75)])
        self.assertEqual(self.manager.compatibility_report[0]['status'],'runtime-validated')
    def test_relative_lora_name_uses_model_lora_directory(self):
        self.manager._apply_loras([{'name':'detail.safetensors','weight':1.0}])
        args,kwargs=self.manager.pipeline.calls[0]
        self.assertEqual(Path(args[0]).resolve(), self.lora_root.resolve())
        self.assertEqual(kwargs['weight_name'],'detail.safetensors')
    def test_rejects_lora_path_outside_model_lora_directory(self):
        outside=Path(self.temp.name)/'outside.safetensors';outside.write_bytes(b'x')
        with self.assertRaisesRegex(RuntimeError,'LoRA local não encontrada'):
            self.manager._apply_loras([{'path':str(outside)}])
    def test_rejects_out_of_range_lora_weight(self):
        with self.assertRaisesRegex(RuntimeError,'Peso LoRA deve estar entre 0 e 2'):
            self.manager._apply_loras([{'name':'detail.safetensors','weight':2.5}])


    def test_generic_models_use_the_same_public_load_entrypoint(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class FakePipeline:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls(); instance.path = path; return instance
            def __call__(self, control_image=None, **kwargs): pass
            def to(self, device): self.device = device; return self
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.DiffusionPipeline = FakePipeline
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"; fake_torch.float16 = "float16"; fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = SimpleNamespace(is_available=lambda: False)
        fake_torch.backends = SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False))
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}):
            manager = DiffusersRuntimeManager()
            pipeline = manager.load("custom-video-model", folder, "text-to-video", {"device": "cpu", "dtype": "float32"})
            self.assertIsInstance(pipeline, FakePipeline)
            self.assertEqual(manager.model_id, "custom-video-model")
            self.assertFalse(hasattr(manager, "load_generic"))

    def test_controlnet_requires_an_explicit_video_pipeline_contract(self):
        manager = DiffusersRuntimeManager()
        class Pipeline:
            controlnet = None
            def __call__(self, prompt, **kwargs): pass
        manager.pipeline = Pipeline()
        manager.spec = {"controlnet": True}
        with self.assertRaisesRegex(RuntimeError, "não declara componente ControlNet"):
            manager.attach_controlnet("unused-controlnet")


    def test_unregistered_model_uses_the_same_load_entrypoint(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class GenericPipeline:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls()
                instance.path = path
                return instance
            def to(self, device):
                self.device = device
                return self
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.DiffusionPipeline = GenericPipeline
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"
        fake_torch.float16 = "float16"
        fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = SimpleNamespace(is_available=lambda: False)
        fake_torch.backends = SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False))
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}):
            manager = DiffusersRuntimeManager()
            result = manager.load("custom-video", folder, "text-to-video", {"device": "cpu", "dtype": "float32"})
            self.assertIsInstance(result, GenericPipeline)
            self.assertEqual(manager.model_id, "custom-video")
            self.assertFalse(hasattr(manager, "load_generic"))


    def test_control_video_uses_the_registered_cogvideox_fun_pipeline(self):
        import sys
        import diffusers_runtime_manager as runtime_module
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class ControlVideoPipeline:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls()
                instance.loaded_path = path
                return instance
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.__version__ = "0.35.0"
        fake_diffusers.CogVideoXFunControlPipeline = ControlVideoPipeline
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"
        fake_torch.float16 = "float16"
        fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = SimpleNamespace(is_available=lambda: False)
        fake_torch.backends = SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False))
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}), patch.object(runtime_module, "_version_ok", return_value=True):
            manager = DiffusersRuntimeManager()
            pipeline = manager.load("cog2", folder, "text-to-video", {"device": "cpu", "dtype": "float32", "control_video": True})
            self.assertIsInstance(pipeline, ControlVideoPipeline)
            self.assertEqual(pipeline.loaded_path, folder)


    def test_vae_component_is_placed_before_pipeline_offload_hooks(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class FakeVAE:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls(); instance.path = path; instance.moves = []; return instance
            def to(self, device): self.moves.append(device); return self
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch}), patch("diffusers_runtime_manager._resolve_class", return_value=FakeVAE):
            manager = DiffusersRuntimeManager()
            manager.pipeline = SimpleNamespace(vae=None)
            manager.spec = {"vae_class": "diffusers.AutoencoderKL"}
            manager.options = {"dtype": "float32", "offload": "model"}
            manager.device = "cuda"
            vae = manager.load_vae_component(folder)
            self.assertEqual(Path(vae.path).resolve(), Path(folder).resolve())
            self.assertEqual(vae.moves, [])
            self.assertEqual(manager.compatibility_report[-1]['status'], 'runtime-validated')

    def test_vae_component_moves_to_mps_without_cpu_offload(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class FakeVAE:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls(); instance.moves = []; return instance
            def to(self, device): self.moves.append(device); return self
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch}), patch("diffusers_runtime_manager._resolve_class", return_value=FakeVAE):
            manager = DiffusersRuntimeManager()
            manager.pipeline = SimpleNamespace(vae=None)
            manager.spec = {"vae_class": "diffusers.AutoencoderKL"}
            manager.options = {"dtype": "float32", "offload": "none"}
            manager.device = "mps"
            vae = manager.load_vae_component(folder)
            self.assertEqual(vae.moves, ["mps"])

    def test_dpmpp_sampler_aliases_select_distinct_solver_algorithms(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name('python')))
        import diffusers_worker
        from types import SimpleNamespace
        class Scheduler:
            @classmethod
            def from_config(cls, config, **kwargs):
                return SimpleNamespace(config=config, overrides=kwargs, name=cls.__name__)
        fake = SimpleNamespace(DPMSolverMultistepScheduler=type("DPM", (Scheduler,), {}))
        class FakePipe: pass
        pipe = FakePipe()
        pipe.scheduler = SimpleNamespace(config={"beta": "linear"})
        self.assertEqual(diffusers_worker.configure_scheduler(pipe, fake, "dpm++_2m"), "dpmpp_2m")
        self.assertEqual(pipe.scheduler.overrides["algorithm_type"], "dpmsolver++")
        self.assertEqual(diffusers_worker.configure_scheduler(pipe, fake, "dpm++_sde"), "dpmpp_sde")
        self.assertEqual(pipe.scheduler.overrides["algorithm_type"], "sde-dpmsolver++")

    def test_video_adapter_registry_includes_wan_hunyuan_ltx_and_animatediff_controlnet(self):
        from diffusers_runtime_manager import PIPELINE_REGISTRY
        self.assertEqual(PIPELINE_REGISTRY["wan"]["class"], "diffusers.WanPipeline")
        self.assertEqual(PIPELINE_REGISTRY["hunyuan"]["class"], "diffusers.HunyuanVideoPipeline")
        self.assertEqual(PIPELINE_REGISTRY["ltx"]["class"], "diffusers.LTXPipeline")
        self.assertTrue(PIPELINE_REGISTRY["animatediff-controlnet"]["requires_controlnet"])

    def test_animatediff_controlnet_loads_base_model_motion_adapter_and_controlnet(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class Component:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls()
                instance.path = path
                return instance
        class Pipeline:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls()
                instance.base_path = path
                instance.components = kwargs
                return instance
            def __call__(self, control_image=None, **kwargs): pass
            def to(self, device): self.device = device; return self
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.__version__ = "0.35.0"
        fake_diffusers.AnimateDiffControlNetPipeline = Pipeline
        fake_diffusers.ControlNetModel = Component
        fake_diffusers.MotionAdapter = Component
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"; fake_torch.float16 = "float16"; fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = SimpleNamespace(is_available=lambda: False)
        fake_torch.backends = SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False))
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}), patch("diffusers_runtime_manager._version_ok", return_value=True):
            root = Path(folder)
            base, control, motion = root / "base", root / "control", root / "motion"
            base.mkdir(); control.mkdir(); motion.mkdir()
            manager = DiffusersRuntimeManager()
            pipeline = manager.load("animatediff-controlnet", str(base), "text-to-video", {
                "device": "cpu", "dtype": "float32", "offload": "none", "quantization": "none",
                "controlnet_path": str(control), "motion_adapter_path": str(motion), "loras": [],
            })
            self.assertIsInstance(pipeline, Pipeline)
            self.assertEqual(pipeline.base_path, str(base))
            self.assertTrue(os.path.samefile(pipeline.components["controlnet"].path, str(control)))
            self.assertTrue(os.path.samefile(pipeline.components["motion_adapter"].path, str(motion)))
            self.assertEqual({item["kind"] for item in manager.compatibility_report}, {"controlnet", "motion_adapter"})
            self.assertTrue(all(item["status"] == "runtime-validated" for item in manager.compatibility_report))

    def test_wan_vace_uses_its_native_control_video_pipeline(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class Pipeline:
            @classmethod
            def from_pretrained(cls, path, **kwargs):
                instance = cls()
                instance.loaded_path = path
                return instance
            def to(self, device): self.device = device; return self
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.__version__ = "0.35.0"
        fake_diffusers.WanPipeline = Pipeline
        fake_diffusers.WanVACEPipeline = Pipeline
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"; fake_torch.float16 = "float16"; fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = SimpleNamespace(is_available=lambda: False)
        fake_torch.backends = SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False))
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}), patch("diffusers_runtime_manager._version_ok", return_value=True):
            manager = DiffusersRuntimeManager()
            pipeline = manager.load("wan-vace", folder, "text-to-video", {
                "device": "cpu", "dtype": "float32", "offload": "none",
                "quantization": "none", "control_video": True, "loras": [],
            })
            self.assertIsInstance(pipeline, Pipeline)
            self.assertEqual(Path(pipeline.loaded_path).resolve(), Path(folder).resolve())
            self.assertEqual(manager.spec["control_pipeline_class"], "diffusers.WanVACEPipeline")

    def test_hunyuan_and_ltx_do_not_claim_unimplemented_video_controlnet(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.__version__ = "0.35.0"
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"; fake_torch.float16 = "float16"; fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = SimpleNamespace(is_available=lambda: False)
        fake_torch.backends = SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False))
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}), patch("diffusers_runtime_manager._version_ok", return_value=True):
            for model_id in ("hunyuan", "ltx"):
                manager = DiffusersRuntimeManager()
                with self.assertRaisesRegex(RuntimeError, "não declara condicionamento de vídeo"):
                    manager.load(model_id, folder, "text-to-video", {
                        "device": "cpu", "dtype": "float32", "offload": "none",
                        "quantization": "none", "control_video": True,
                    })

    def test_persistent_worker_pipeline_cache_reuses_entries_and_evicts_lru(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        class FakeManager:
            def __init__(self): self.unloaded = False
            def unload(self): self.unloaded = True
        original_limit = diffusers_worker.PIPELINE_CACHE_LIMIT
        diffusers_worker.PIPELINE_MANAGERS.clear()
        diffusers_worker.PIPELINE_CACHE_LIMIT = 2
        try:
            first, hit, evicted = diffusers_worker.get_cached_pipeline_manager("first", FakeManager)
            self.assertFalse(hit)
            self.assertEqual(evicted, [])
            reused, hit, evicted = diffusers_worker.get_cached_pipeline_manager("first", FakeManager)
            self.assertTrue(hit)
            self.assertEqual(evicted, [])
            self.assertIs(first, reused)
            _, _, evicted = diffusers_worker.get_cached_pipeline_manager("second", FakeManager)
            self.assertEqual(evicted, [])
            _, _, evicted = diffusers_worker.get_cached_pipeline_manager("third", FakeManager)
            self.assertEqual(evicted, ["first"])
            self.assertNotIn("first", diffusers_worker.PIPELINE_MANAGERS)
            self.assertTrue(first.unloaded)
            self.assertEqual(list(diffusers_worker.PIPELINE_MANAGERS.keys()), ["second", "third"])
        finally:
            for manager in diffusers_worker.PIPELINE_MANAGERS.values(): manager.unload()
            diffusers_worker.PIPELINE_MANAGERS.clear()
            diffusers_worker.PIPELINE_CACHE_LIMIT = original_limit

    def test_diffusers_worker_source_compiles(self):
        worker = Path(__file__).with_name("python") / "diffusers_worker.py"
        compile(worker.read_text(encoding="utf-8"), str(worker), "exec")

    def test_worker_has_no_direct_vae_or_controlnet_model_loaders(self):
        worker = Path(__file__).with_name("python") / "diffusers_worker.py"
        source = worker.read_text(encoding="utf-8")
        self.assertIn("'vae_path':vae_path", source)
        self.assertIn("manager.load(model_id,model", source)
        self.assertIn("'controlnet_path':control_path", source)
        self.assertIn("'motion_adapter_path':motion_path", source)
        self.assertNotIn("AutoencoderKL.from_pretrained", source)
        self.assertNotIn("ControlNetModel.from_pretrained", source)

    def test_lora_metadata_rejects_a_different_architecture_family(self):
        import json
        self.manager.model_id = "wan"
        self.manager.spec = {"lora": True, "family": "wan"}
        sidecar = self.lora.with_suffix(self.lora.suffix + ".json")
        sidecar.write_text(json.dumps({"architecture": "cogvideox"}), encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "incompatível com wan"):
            self.manager._apply_loras([{"path": str(self.lora), "weight": 1.0}])

    def test_lora_metadata_accepts_explicit_compatible_model_list(self):
        import json
        self.manager.model_id = "wan"
        self.manager.spec = {"lora": True, "family": "wan"}
        sidecar = self.lora.with_suffix(self.lora.suffix + ".json")
        sidecar.write_text(json.dumps({"modelId": "wan-vace", "compatible_models": ["wan"]}), encoding="utf-8")
        self.manager._apply_loras([{"path": str(self.lora), "weight": 1.0}])
        self.assertEqual(self.manager.pipeline.adapters, [("multiai_0", 1.0)])
        self.assertEqual(self.manager.compatibility_report[0]["status"], "runtime-validated")

    def test_vae_metadata_rejects_a_component_class_from_another_architecture(self):
        import json
        from types import SimpleNamespace
        from unittest.mock import patch
        vae = Path(self.temp.name) / "vae"
        vae.mkdir()
        (vae / "config.json").write_text(json.dumps({"_class_name": "AutoencoderKLCogVideoX"}), encoding="utf-8")
        self.manager.model_id = "wan"
        self.manager.spec = {"family": "wan", "vae_class": "diffusers.AutoencoderKLWan"}
        self.manager.pipeline = SimpleNamespace(vae=None)
        self.manager.options = {"dtype": "float32", "offload": "none"}
        with patch("diffusers_runtime_manager._resolve_class") as resolve:
            with self.assertRaisesRegex(RuntimeError, "exige AutoencoderKLWan"):
                self.manager.load_vae_component(str(vae))
            resolve.assert_not_called()

    def test_scheduler_matrix_rejects_incompatible_model_scheduler_pairs(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        from types import SimpleNamespace
        class Scheduler:
            @classmethod
            def from_config(cls, config, **kwargs):
                return SimpleNamespace(config=config, overrides=kwargs)
        fake = SimpleNamespace(FlowMatchEulerDiscreteScheduler=Scheduler)
        pipe = SimpleNamespace(scheduler=SimpleNamespace(config={}))
        with self.assertRaisesRegex(RuntimeError, "não é compatível com a arquitetura wan"):
            diffusers_worker.configure_scheduler(pipe, fake, "euler", "wan")
        self.assertEqual(diffusers_worker.configure_scheduler(pipe, fake, "flowmatch_euler", "wan"), "flowmatch_euler")

    def test_weighted_prompt_conditioning_combines_prompt_embeddings(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        class Tensor:
            def __init__(self, value): self.value = value
            def __mul__(self, weight): return Tensor(self.value * weight)
            __rmul__ = __mul__
            def __add__(self, other): return Tensor(self.value + (other.value if isinstance(other, Tensor) else other))
            __radd__ = __add__
            def __truediv__(self, value): return Tensor(self.value / value)
        class Pipe:
            def __call__(self, prompt_embeds=None, negative_prompt_embeds=None): pass
            def encode_prompt(self, prompt, device=None, num_videos_per_prompt=1, do_classifier_free_guidance=False, negative_prompt=None):
                value = {"first": 2.0, "second": 6.0}[prompt]
                return Tensor(value), Tensor(-1.0)
        positive, negative = diffusers_worker.encode_weighted_prompt(Pipe(), [{"text": "first", "weight": 1}, {"text": "second", "weight": 2}], "avoid", "cpu")
        self.assertAlmostEqual(positive.value, 14.0 / 3.0)
        self.assertAlmostEqual(negative.value, -1.0)


    def test_cogvideox_scheduler_uses_its_registered_ddim_implementation(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        from types import SimpleNamespace
        class Scheduler:
            @classmethod
            def from_config(cls, config, **kwargs):
                return SimpleNamespace(config=config, overrides=kwargs)
        fake = SimpleNamespace(CogVideoXDDIMScheduler=Scheduler)
        pipe = SimpleNamespace(scheduler=SimpleNamespace(config={"beta": "linear"}))
        self.assertEqual(diffusers_worker.configure_scheduler(pipe, fake, "ddim", "cog5"), "ddim")
        with self.assertRaisesRegex(RuntimeError, "não é compatível com a arquitetura cog5"):
            diffusers_worker.configure_scheduler(pipe, fake, "euler", "cog5")


    def test_lora_base_model_repository_with_same_family_is_accepted(self):
        import json
        self.manager.model_id = "wan-vace"
        self.manager.spec = {"lora": True, "family": "wan"}
        sidecar = self.lora.with_suffix(self.lora.suffix + ".json")
        sidecar.write_text(json.dumps({"base_model_name_or_path": "Wan-AI/Wan2.1-T2V-14B-Diffusers"}), encoding="utf-8")
        self.manager._apply_loras([{"path": str(self.lora), "weight": 0.8}])
        self.assertEqual(self.manager.pipeline.adapters, [("multiai_0", 0.8)])
        self.assertEqual(self.manager.compatibility_report[0]["family"], "wan")



    def test_component_metadata_rejects_declared_incompatible_base_model(self):
        import json
        from diffusers_runtime_manager import validate_component_compatibility
        sidecar = self.lora.with_suffix(self.lora.suffix + ".json")
        sidecar.write_text(json.dumps({"base_model_name_or_path": "THUDM/CogVideoX-5B"}), encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "não com wan"):
            validate_component_compatibility("wan", str(self.lora), "LoRA", {"family": "wan", "lora": True})

    def test_component_metadata_reports_family_only_as_unverified_until_runtime_load(self):
        import json
        from diffusers_runtime_manager import validate_component_compatibility
        sidecar = self.lora.with_suffix(self.lora.suffix + ".json")
        sidecar.write_text(json.dumps({"base_model_name_or_path": "Wan-AI/Wan2.1-T2V-14B"}), encoding="utf-8")
        result = validate_component_compatibility("wan-vace", str(self.lora), "LoRA", {"family": "wan", "lora": True})
        self.assertEqual(result["status"], "family-only")
        self.assertEqual(result["family"], "wan")

    def test_controlnet_component_class_is_checked_before_loading(self):
        import json
        from diffusers_runtime_manager import validate_component_compatibility
        control = Path(self.temp.name) / "controlnet"
        control.mkdir()
        (control / "config.json").write_text(json.dumps({"_class_name": "AutoencoderKL"}), encoding="utf-8")
        spec = {"family": "animatediff", "controlnet_class": "diffusers.ControlNetModel"}
        with self.assertRaisesRegex(RuntimeError, "exige ControlNetModel"):
            validate_component_compatibility("animatediff-controlnet", str(control), "ControlNet", spec)

    def test_safetensors_metadata_is_merged_when_library_is_available(self):
        import sys
        from types import ModuleType
        from unittest.mock import patch
        from diffusers_runtime_manager import inspect_component_metadata
        fake = ModuleType("safetensors")
        class SafeHandle:
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def metadata(self): return {"ss_sd_model_name": "Wan-AI/Wan2.1", "ss_network_dim": "32"}
        fake.safe_open = lambda *args, **kwargs: SafeHandle()
        with patch.dict(sys.modules, {"safetensors": fake}):
            result = inspect_component_metadata(str(self.lora))
        self.assertEqual(result["ss_sd_model_name"], "Wan-AI/Wan2.1")
        self.assertEqual(result["ss_network_dim"], "32")
        self.assertIn("safetensors-metadata", result["_metadata_file"])

    def test_explicit_compatible_models_list_is_authoritative(self):
        import json
        from diffusers_runtime_manager import validate_component_compatibility
        sidecar = self.lora.with_suffix(self.lora.suffix + ".json")
        sidecar.write_text(json.dumps({"base_model_name_or_path": "Wan-AI/Wan2.1", "compatible_models": ["cogvideox"]}), encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "não declara compatibilidade"):
            validate_component_compatibility("wan", str(self.lora), "LoRA", {"family": "wan", "lora": True})



    def test_cogvideox_scheduler_alias_resolves_to_registered_ddim_class(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        from types import SimpleNamespace
        class Scheduler:
            @classmethod
            def from_config(cls, config, **kwargs):
                return SimpleNamespace(config=config, overrides=kwargs, name=cls.__name__)
        fake = SimpleNamespace(CogVideoXDDIMScheduler=type("CogDDIM", (Scheduler,), {}))
        pipe = type("FakePipe", (), {})()
        pipe.scheduler = SimpleNamespace(config={"beta": "linear"})
        self.assertEqual(diffusers_worker.configure_scheduler(pipe, fake, "cogvideox_ddim", "cog2"), "ddim")
        self.assertEqual(pipe.scheduler.name, "CogDDIM")

    def test_weighted_prompt_combines_positive_and_negative_embeddings(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        class Tensor:
            shape = (1, 1)
            def __init__(self, value): self.value = float(value)
            def __mul__(self, weight): return Tensor(self.value * weight)
            def __add__(self, other): return Tensor(self.value + other.value)
            def __truediv__(self, divisor): return Tensor(self.value / divisor)
        class Pipeline:
            def __call__(self, prompt_embeds=None, negative_prompt_embeds=None): pass
            def encode_prompt(self, prompt, device=None, num_videos_per_prompt=1,
                              do_classifier_free_guidance=True, negative_prompt=None):
                values = {"first": (1, 10), "second": (3, 20)}
                positive, negative = values[prompt]
                return Tensor(positive), Tensor(negative)
        positive, negative = diffusers_worker.encode_weighted_prompt(
            Pipeline(), [{"text": "first", "weight": 1}, {"text": "second", "weight": 2}],
            "avoid", "cpu", True)
        self.assertAlmostEqual(positive.value, 7 / 3)
        self.assertAlmostEqual(negative.value, 50 / 3)

    def test_weighted_prompt_rejects_missing_negative_embedding_for_guidance(self):
        import sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        class Tensor:
            shape = (1, 1)
            def __mul__(self, weight): return self
            def __add__(self, other): return self
            def __truediv__(self, divisor): return self
        class Pipeline:
            def __call__(self, prompt_embeds=None, negative_prompt_embeds=None): pass
            def encode_prompt(self, prompt, **kwargs): return Tensor(), None
        with self.assertRaisesRegex(RuntimeError, "negative_prompt_embeds"):
            diffusers_worker.encode_weighted_prompt(Pipeline(), [{"text": "x", "weight": 1}], "", "cpu", True)

    def test_vae_runtime_loader_rejects_wrong_returned_component_class(self):
        import sys
        from types import ModuleType, SimpleNamespace
        from unittest.mock import patch
        class ExpectedVAE:
            @classmethod
            def from_pretrained(cls, path, **kwargs): return object()
        fake_torch = ModuleType("torch")
        fake_torch.float32 = "float32"
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"torch": fake_torch}), patch("diffusers_runtime_manager._resolve_class", return_value=ExpectedVAE):
            manager = DiffusersRuntimeManager()
            manager.pipeline = SimpleNamespace(vae=None)
            manager.spec = {"vae_class": "diffusers.AutoencoderKL"}
            manager.options = {"dtype": "float32", "offload": "none"}
            manager.device = "cpu"
            with self.assertRaisesRegex(RuntimeError, "retornou object"):
                manager.load_vae_component(folder)

    def test_lora_stack_rolls_back_when_a_later_adapter_fails(self):
        second = self.lora_root / "second.safetensors"
        second.write_bytes(b"fake-weights")
        class RollbackPipeline(FakePipeline):
            def load_lora_weights(self, *args, **kwargs):
                if kwargs.get("adapter_name") == "multiai_1":
                    raise RuntimeError("simulated PEFT failure")
                super().load_lora_weights(*args, **kwargs)
            def delete_adapters(self, names):
                if not hasattr(self, "deleted"): self.deleted = []
                self.deleted.append(names)
        self.manager.pipeline = RollbackPipeline()
        with self.assertRaisesRegex(RuntimeError, "estado parcial foi revertido"):
            self.manager._apply_loras([
                {"name": "detail.safetensors", "weight": 0.8},
                {"name": "second.safetensors", "weight": 1.0},
            ])
        self.assertEqual(self.manager.pipeline.deleted, ["multiai_1", "multiai_0"])
        self.assertEqual(self.manager.adapter_names, [])
        self.assertEqual(self.manager.compatibility_report, [])

    def test_architecture_registry_distinguishes_controlnet_from_control_video(self):
        from diffusers_runtime_manager import PIPELINE_REGISTRY
        self.assertEqual(PIPELINE_REGISTRY["animatediff-controlnet"]["control_adapter"], "animatediff-controlnet")
        self.assertEqual(PIPELINE_REGISTRY["cog2"]["control_adapter"], "cogvideox-fun-control")
        self.assertEqual(PIPELINE_REGISTRY["cog5"]["control_adapter"], "cogvideox-fun-control")
        self.assertEqual(PIPELINE_REGISTRY["cog15"]["control_adapter"], "cogvideox-fun-control")
        self.assertEqual(PIPELINE_REGISTRY["wan-vace"]["control_adapter"], "wan-vace")
        self.assertNotIn("control_adapter", PIPELINE_REGISTRY["hunyuan"])
        self.assertNotIn("control_adapter", PIPELINE_REGISTRY["ltx"])

    def test_estimate_vram_marks_missing_weights_unavailable_and_counts_extra_components(self):
        from diffusers_runtime_manager import estimate_vram
        with tempfile.TemporaryDirectory() as folder:
            missing = estimate_vram(str(Path(folder) / "empty"), "float16", "none", 512, 512, 8)
            self.assertFalse(missing["estimable"])
            self.assertIsNone(missing["estimatedModelBytes"])
            self.assertIsNone(missing["estimatedPeakBytes"])
            self.assertEqual(missing["confidence"], "unavailable")

            model_dir = Path(folder) / "model"
            model_dir.mkdir()
            (model_dir / "weights.safetensors").write_bytes(b"a" * 1000)
            lora_file = Path(folder) / "style.safetensors"
            lora_file.write_bytes(b"b" * 200)
            available = estimate_vram(str(model_dir), "float16", "none", 64, 64, 4, extra_paths=[str(lora_file)])
            self.assertTrue(available["estimable"])
            self.assertEqual(available["confidence"], "heuristic")
            self.assertEqual(available["estimatedModelBytes"], 1000)
            self.assertEqual(available["estimatedExtraBytes"], 200)
            self.assertGreater(available["estimatedPeakBytes"], 1200)

    def test_unload_resets_metadata_and_load_rolls_back_on_post_load_failure(self):
        import sys
        from types import ModuleType
        from unittest.mock import patch
        class FailingLoRAPipeline(FakePipeline):
            def load_lora_weights(self, *args, **kwargs):
                raise RuntimeError("boom")
            @classmethod
            def from_pretrained(cls, *args, **kwargs):
                return cls()
        fake_torch = ModuleType("torch")
        fake_torch.float16 = "float16"
        fake_torch.float32 = "float32"
        fake_torch.bfloat16 = "bfloat16"
        fake_torch.cuda = ModuleType("cuda")
        fake_torch.cuda.is_available = lambda: False
        fake_torch.backends = ModuleType("backends")
        fake_torch.backends.mps = ModuleType("mps")
        fake_torch.backends.mps.is_available = lambda: False
        fake_diffusers = ModuleType("diffusers")
        fake_diffusers.__version__ = "0.35.0"
        with patch.dict(sys.modules, {"torch": fake_torch, "diffusers": fake_diffusers}), patch("diffusers_runtime_manager._version_ok", return_value=True), patch("diffusers_runtime_manager._resolve_class", return_value=FailingLoRAPipeline):
            manager = DiffusersRuntimeManager()
            with self.assertRaisesRegex(RuntimeError, "boom"):
                manager.load("cog5", str(self.lora_root.parent), "text-to-video", {
                    "device": "cpu", "dtype": "float32", "offload": "none", "quantization": "none",
                    "loras": [{"name": "detail.safetensors", "weight": 0.5}]
                })
            self.assertIsNone(manager.pipeline)
            self.assertIsNone(manager.model_id)
            self.assertIsNone(manager.model_path)
            self.assertEqual(manager.options, {})
            self.assertEqual(manager.device, "cpu")

    def test_worker_verifies_lora_sha256_and_never_mutates_sys_stdin(self):
        import hashlib, sys
        sys.path.insert(0, str(Path(__file__).with_name("python")))
        import diffusers_worker
        worker_source = (Path(__file__).with_name("python") / "diffusers_worker.py").read_text(encoding="utf-8")
        self.assertNotIn("sys.stdin=__import__('io').StringIO", worker_source)
        self.assertIn("finally:\n    manager.unload()", worker_source)
        lora = self.lora_root / "detail.safetensors"
        good = hashlib.sha256(lora.read_bytes()).hexdigest()
        self.assertEqual(diffusers_worker.verify_file_sha256(str(lora), good), good)
        with self.assertRaisesRegex(RuntimeError, "SHA-256"):
            diffusers_worker.verify_file_sha256(str(lora), "0" * 64)

    def test_device_spec_and_accelerator_resolution_supports_rocm_xpu_and_multi_gpu(self):
        from types import SimpleNamespace
        from diffusers_runtime_manager import parse_device_spec, resolve_torch_device, memory_snapshot
        self.assertEqual(parse_device_spec("cuda:1"), ("cuda", 1, "cuda:1"))
        self.assertEqual(parse_device_spec("rocm:0"), ("rocm", 0, "rocm:0"))
        self.assertEqual(parse_device_spec("xpu:0"), ("xpu", 0, "xpu:0"))
        self.assertEqual(parse_device_spec("directml:0"), ("directml", 0, "directml:0"))
        with self.assertRaisesRegex(RuntimeError, "inválida|não suportado"):
            parse_device_spec("cuda:abc")

        fake_cuda = SimpleNamespace(
            is_available=lambda: True,
            device_count=lambda: 2,
            get_device_name=lambda i: f"AMD Instinct MI300 #{i}",
            get_device_properties=lambda i: SimpleNamespace(total_memory=64 * 1024 ** 3),
            mem_get_info=lambda i: (60 * 1024 ** 3, 64 * 1024 ** 3),
            memory_allocated=lambda i: (i + 1) * 1024,
            memory_reserved=lambda i: (i + 1) * 2048,
            get_device_capability=lambda i: (9, 4),
        )
        fake_xpu = SimpleNamespace(
            is_available=lambda: True,
            device_count=lambda: 1,
            get_device_name=lambda i: "Intel Arc B580",
            get_device_properties=lambda i: SimpleNamespace(total_memory=12 * 1024 ** 3),
            memory_allocated=lambda i: 4096,
            memory_reserved=lambda i: 8192,
        )
        rocm_torch = SimpleNamespace(
            version=SimpleNamespace(hip="6.2.0", cuda=None),
            cuda=fake_cuda,
            xpu=fake_xpu,
            backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False)),
        )
        rocm_resolved = resolve_torch_device(rocm_torch, "rocm:1")
        self.assertEqual(rocm_resolved["backend"], "rocm")
        self.assertEqual(rocm_resolved["logicalDevice"], "rocm:1")
        self.assertEqual(rocm_resolved["torchDevice"], "cuda:1")
        xpu_resolved = resolve_torch_device(rocm_torch, "xpu:0")
        self.assertEqual(xpu_resolved["backend"], "xpu")
        self.assertEqual(xpu_resolved["torchDevice"], "xpu:0")

        snap = memory_snapshot(rocm_torch)
        self.assertTrue(snap["rocm"]["available"])
        self.assertFalse(snap["cuda"]["available"])
        self.assertEqual(len(snap["rocm"]["devices"]), 2)
        self.assertTrue(snap["xpu"]["available"])
        self.assertEqual(snap["xpu"]["devices"][0]["allocatedBytes"], 4096)

if __name__ == '__main__':
    unittest.main()
