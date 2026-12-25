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
        self.assertEqual(args,(str(self.lora),))
        self.assertEqual(kwargs['adapter_name'],'multiai_0')
        self.assertEqual(self.manager.pipeline.adapters,[('multiai_0',0.75)])
    def test_relative_lora_name_uses_model_lora_directory(self):
        self.manager._apply_loras([{'name':'detail.safetensors','weight':1.0}])
        args,kwargs=self.manager.pipeline.calls[0]
        self.assertEqual(args,(str(self.lora_root),))
        self.assertEqual(kwargs['weight_name'],'detail.safetensors')
    def test_rejects_lora_path_outside_model_lora_directory(self):
        outside=Path(self.temp.name)/'outside.safetensors';outside.write_bytes(b'x')
        with self.assertRaisesRegex(RuntimeError,'LoRA local não encontrada'):
            self.manager._apply_loras([{'path':str(outside)}])
    def test_rejects_out_of_range_lora_weight(self):
        with self.assertRaisesRegex(RuntimeError,'Peso LoRA deve estar entre 0 e 2'):
            self.manager._apply_loras([{'name':'detail.safetensors','weight':2.5}])

if __name__=='__main__': unittest.main()
