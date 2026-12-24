"""Deterministic custom nodes used only by the real ComfyUI integration test."""

class MultiAITestSource:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"value": ("INT", {"default": 42, "min": 0, "max": 1000})}}

    RETURN_TYPES = ("INT",)
    RETURN_NAMES = ("value",)
    FUNCTION = "execute"
    CATEGORY = "multi_ai/integration"

    def execute(self, value):
        return (int(value),)


class MultiAITestPassThrough:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"value": ("INT", {"forceInput": True})}}

    RETURN_TYPES = ("INT",)
    RETURN_NAMES = ("value",)
    FUNCTION = "execute"
    CATEGORY = "multi_ai/integration"

    def execute(self, value):
        return (int(value),)


class MultiAITestSink:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"value": ("INT", {"forceInput": True})}}

    RETURN_TYPES = ()
    FUNCTION = "execute"
    OUTPUT_NODE = True
    CATEGORY = "multi_ai/integration"

    def execute(self, value):
        return {"ui": {"text": [str(int(value))]}}


class MultiAITestFailure:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"value": ("INT", {"forceInput": True})}}

    RETURN_TYPES = ()
    FUNCTION = "execute"
    OUTPUT_NODE = True
    CATEGORY = "multi_ai/integration"

    def execute(self, value):
        raise RuntimeError("MultiAI deterministic failure fixture: " + str(value))


NODE_CLASS_MAPPINGS = {
    "MultiAITestSource": MultiAITestSource,
    "MultiAITestSink": MultiAITestSink,
    "MultiAITestPassThrough": MultiAITestPassThrough,
    "MultiAITestFailure": MultiAITestFailure,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MultiAITestSource": "MultiAI Integration Test Source",
    "MultiAITestSink": "MultiAI Integration Test Sink",
    "MultiAITestPassThrough": "MultiAI Integration Test Pass Through",
    "MultiAITestFailure": "MultiAI Integration Test Failure",
}
