"""The Android app's encoder and staff finder in 16-bit numbers, for a GPU that
has them (gpu-worker.js): about 30% less time on a Mali phone, and as many
mistakes as the 32-bit ones.

    uv run --no-project --python 3.12 --with onnx==1.23.2 --with onnxruntime make.py

Run again when a model changes. The weights aren't in what it writes: only
app/web/<name>16.onnx, the model's steps, and <name>16.json, where in the app's
own 32-bit model each weight is (the app makes the 16-bit ones from those), and
what the 32-bit model answers for a test picture, which the app holds its GPU to.
"""
import json
import os
import re

import numpy as np
import onnx
import onnxruntime
from onnx import TensorProto as T
from onnx import helper, numpy_helper

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
resources = json.load(open("native/app/src-tauri/tauri.conf.json"))["bundle"]["resources"]
name_of = {v: re.sub(r".*/", "", k) for k, v in resources.items()}


def picture(w, h):
    """Where there is ink: five lines and some notes (gpu-worker.js draws the same)."""
    y, x = np.mgrid[0:h, 0:w]
    lines = (y >= 90) & (y < 156) & ((y - 90) % 16 < 2)
    top = 82 + (x >> 6) * 5 % 9 * 8
    heads = (x % 64 >= 20) & (x % 64 < 38) & (y >= top) & (y < top + 14)
    stems = (x % 64 >= 36) & (x % 64 < 38) & (y >= top - 45) & (y < top)
    return lines | heads | stems


def make(name, dims, ink, paper, every, classes):
    file = name_of[f"models/{name}.onnx"]
    data = open(f"models/{file}", "rb").read()
    m = onnx.load_from_string(data)
    g = m.graph
    source, result = g.input[0].name, g.output[0].name

    asked = np.where(picture(dims[3], dims[2]), np.float32(ink), np.float32(paper))
    asked = np.broadcast_to(asked, dims).astype(np.float32)
    answer = onnxruntime.InferenceSession(data, providers=["CPUExecutionProvider"]).run(None, {source: asked})[0]
    if classes:
        answer = answer[0].argmax(0)
        print(name, "classes in the test picture", np.bincount(answer.flatten()))
        known = "".join(map(str, answer.flatten()[::every]))
    else:
        known = [round(float(v), 4) for v in answer.flatten()[::every]]

    # Weights too small for 16-bit numbers to hold well (the staff finder's first,
    # which meet a picture's 0 to 255; a GPU may take the smallest for nothing):
    # made larger, and what they meet smaller by as much.
    scale = {}
    for n in list(g.node):
        w = next((t for t in g.initializer if n.op_type == "Conv" and t.name == n.input[1]), None)
        if w and np.abs(numpy_helper.to_array(w)).max() < 0.01:
            scale[w.name] = 256
            g.initializer.append(numpy_helper.from_array(np.float32(1 / 256), f"{w.name}.less"))
            g.node.insert(list(g.node).index(n), helper.make_node("Mul", [n.input[0], f"{w.name}.less"], [f"{w.name}.met"]))
            n.input[0] = f"{w.name}.met"
            print(name, w.name, "times 256")

    weights, at, seen = [], 0, 0
    for t in g.initializer:
        if t.data_type != T.FLOAT:
            continue
        raw, times = t.raw_data, scale.get(t.name, 1)
        assert raw and len(raw) == 4 * int(np.prod(t.dims or [1])), t.name
        v = np.abs(np.frombuffer(raw, np.float32)) * times
        assert v.max() < 65504, t.name
        tiny = ((v > 0) & (v < 2**-14)).mean()
        if tiny > 0.1:
            print(f"{name} {t.name}: {tiny:.0%} of its weights are below 16-bit's normal numbers, largest {v.max():.4g}")
        if t.name.endswith(".less"):
            t.CopyFrom(numpy_helper.from_array(np.float16(1 / 256), t.name))
            continue
        seen = data.find(raw, seen) if data.find(raw, seen) >= 0 else data.index(raw)
        weights.append([seen, len(raw) // 4, at] + [times] * (times != 1))
        t.ClearField("raw_data")
        t.data_type, t.data_location = T.FLOAT16, T.EXTERNAL
        for k, v in [("location", "weights"), ("offset", at), ("length", len(raw) // 2)]:
            t.external_data.add(key=k, value=str(v))
        at += (len(raw) // 2 + 63) // 64 * 64
    for n in g.node:
        assert n.op_type != "Cast"
        for a in n.attribute:
            if a.type == onnx.AttributeProto.TENSOR and a.t.data_type == T.FLOAT:
                a.t.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(a.t).astype(np.float16), a.t.name))
        for names in (n.input, n.output):
            for k, v in enumerate(names):
                names[k] = {source: "in16", result: "out16"}.get(v, v)
    del g.value_info[:]
    g.node.insert(0, helper.make_node("Cast", [source], ["in16"], to=T.FLOAT16))
    if classes:  # the class of each pixel, worked out on the GPU too (the first on a tie)
        g.node.append(helper.make_node("ArgMax", ["out16"], ["class"], axis=1, keepdims=0))
        g.node.append(helper.make_node("Cast", ["class"], [result], to=T.INT32))
        g.output[0].CopyFrom(helper.make_tensor_value_info(result, T.INT32, ["batch_size", *dims[2:]]))
    else:
        g.output[0].type.tensor_type.elem_type = T.FLOAT16
        g.node[-1].output[0] = result
    onnx.save(m, f"native/app/web/{name}16.onnx")
    json.dump({"model": file, "bytes": len(data), "size": at, "weights": weights, "ink": ink, "paper": paper, "every": every, "known": known}, open(f"native/app/web/{name}16.json", "w"), separators=(",", ":"))


make("encoder", (1, 1, 256, 1280), -3.0, 1.19, 641, False)
make("segnet", (1, 3, 320, 320), 20.0, 255.0, 7, True)
