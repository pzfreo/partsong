"""The staff finder (segnet) and the note reader's encoder as Core ML models, for
the iPhone app to run on the Neural Engine (src-tauri/src/coreml.rs).

    convert.py segnet <segnet.onnx> <out.mlpackage>
    convert.py encoder <encoder.onnx> <out.mlpackage>

Each ONNX graph is read and built again step by step (Core ML's own converter
no longer takes ONNX), in 16-bit numbers, which is all the Neural Engine has.
A step this doesn't know stops it. convert.sh runs it and compiles the result.
"""
import sys

import coremltools as ct
import numpy as np
import onnx
from coremltools.converters.mil import Builder as mb
from coremltools.converters.mil.mil import types
from onnx import numpy_helper

which, src, out = sys.argv[1:4]
graph = onnx.load(src).graph
W = {t.name: numpy_helper.to_array(t) for t in graph.initializer}
for n in graph.node:
    if n.op_type == "Constant":
        W[n.output[0]] = numpy_helper.to_array(n.attribute[0].t)
SOURCE, RESULT = graph.input[0].name, graph.output[0].name


def attributes(n):
    return {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}


def padding(a):  # ONNX: all the starts, then all the ends
    p = a["pads"]
    return [p[0], p[2], p[1], p[3]]


def segnet(tiles):
    """A tile to the class of each of its pixels."""
    v = {SOURCE: tiles}
    get = lambda k: v[k] if k in v else W[k].astype(np.float32)
    for n in graph.node:
        a, o, i = attributes(n), n.output[0], list(n.input)
        if n.op_type in ("Constant", "Shape") or (n.op_type == "Concat" and a["axis"] == 0):
            continue  # (the sizes to grow to: always twice)
        if n.op_type == "Sub":
            v[o] = mb.sub(x=get(i[0]), y=get(i[1]))
        elif n.op_type == "Div":
            v[o] = mb.real_div(x=get(i[0]), y=get(i[1]))
        elif n.op_type == "Conv":
            v[o] = mb.conv(x=get(i[0]), weight=W[i[1]], bias=W[i[2]] if len(i) > 2 else None, strides=a["strides"], groups=a.get("group", 1), pad_type="custom", pad=padding(a))
        elif n.op_type == "Relu":
            v[o] = mb.relu(x=get(i[0]))
        elif n.op_type == "MaxPool":
            v[o] = mb.max_pool(x=get(i[0]), kernel_sizes=a["kernel_shape"], strides=a["strides"], pad_type="custom", pad=padding(a))
        elif n.op_type == "Add":
            v[o] = mb.add(x=get(i[0]), y=get(i[1]))
        elif n.op_type == "Concat":
            v[o] = mb.concat(values=[get(k) for k in i], axis=a["axis"])
        elif n.op_type == "Resize":
            assert a["mode"] == b"nearest"
            v[o] = mb.upsample_nearest_neighbor(x=get(i[0]), scale_factor_height=2, scale_factor_width=2)
        else:
            raise SystemExit(f"segnet: {n.op_type}?")
    return mb.reduce_argmax(x=v[RESULT], axis=1, keep_dims=False, name="classes")


def encoder(staff):
    """A staff's image to its context. Channels first throughout, the Neural
    Engine's own layout: the graph's turns to channels last and back are left
    out, and its matrix products are 1 x 1 convolutions. The norm is written out
    and GELU is one step: on an iPhone SE (A13) a staff took 127 ms so, 225 with
    Core ML's own norm."""
    v, last = {SOURCE: staff}, {SOURCE: False}  # last: the graph has it channels last
    users, done = {}, set()
    for n in graph.node:
        for k in n.input:
            users.setdefault(k, []).append(n)

    def constant(a, channels_last):
        a = np.asarray(a, np.float32)
        if a.size == 1:
            return np.float32(a.reshape(()))
        return np.transpose(a.reshape((1,) * (4 - a.ndim) + a.shape), (0, 3, 1, 2)).copy() if channels_last else a

    for n in graph.node:
        a, o, i = attributes(n), n.output[0], list(n.input)
        if n.op_type == "Constant" or o in done:
            continue
        if n.op_type == "Div" and users[o][0].op_type == "Erf":  # x * (erf(x / sqrt 2) + 1) / 2
            erf = users[o][0]
            add = users[erf.output[0]][0]
            mul = users[add.output[0]][0]
            half = users[mul.output[0]][0]
            # times x then a half (509), or a half then times x (617)
            assert (add.op_type, mul.op_type, half.op_type) == ("Add", "Mul", "Mul") and (i[0] in mul.input or i[0] in half.input)
            done |= {s.output[0] for s in (erf, add, mul, half)}
            v[half.output[0]], last[half.output[0]] = mb.gelu(x=v[i[0]], mode="EXACT"), last[i[0]]
        elif n.op_type == "Conv":
            assert not last[i[0]]
            v[o], last[o] = mb.conv(x=v[i[0]], weight=W[i[1]], bias=W[i[2]], strides=a["strides"], groups=a["group"], pad_type="custom", pad=padding(a)), False
        elif n.op_type == "Transpose":
            assert list(a["perm"]) in ([0, 2, 3, 1], [0, 3, 1, 2])
            v[o], last[o] = v[i[0]], list(a["perm"]) == [0, 2, 3, 1]
        elif n.op_type == "LayerNormalization":
            assert last[i[0]]
            x = mb.sub(x=v[i[0]], y=mb.reduce_mean(x=v[i[0]], axes=[1], keep_dims=True))
            r = mb.rsqrt(x=mb.reduce_mean(x=mb.square(x=x), axes=[1], keep_dims=True), epsilon=np.float32(a["epsilon"]))
            scale, shift = (W[k].reshape(1, -1, 1, 1) for k in i[1:3])
            v[o], last[o] = mb.add(x=mb.mul(x=mb.mul(x=x, y=r), y=scale), y=shift), True
        elif n.op_type == "MatMul":
            assert last[i[0]]
            v[o], last[o] = mb.conv(x=v[i[0]], weight=np.ascontiguousarray(W[i[1]].T)[:, :, None, None], pad_type="valid"), True
        elif n.op_type == "Gemm":  # 617: the matrix product and its bias in one step
            assert last[i[0]] and a.get("transA", 0) == 0 and a.get("transB", 0) == 0 and a.get("alpha", 1.0) == 1.0 and a.get("beta", 1.0) == 1.0
            v[o], last[o] = mb.conv(x=v[i[0]], weight=np.ascontiguousarray(W[i[1]].T)[:, :, None, None], bias=W[i[2]], pad_type="valid"), True
        elif n.op_type in ("Add", "Mul"):
            last[o] = any(last[k] for k in i if k in v)
            made, other = sorted(i, key=lambda k: k not in v)
            v[o] = {"Add": mb.add, "Mul": mb.mul}[n.op_type](x=v[made], y=v[other] if other in v else constant(W[other], last[o]))
        elif n.op_type == "Reshape" and o != RESULT:
            # 617 flattens to rows of channels around each matrix product and back:
            # nothing to do with the channels kept first and the products as 1 x 1 convolutions
            assert last[i[0]] and int(W[i[1]][-1]) in (-1, 96, 192, 384, 512)
            v[o], last[o] = v[i[0]], last[i[0]]
        elif n.op_type == "Reshape":
            assert last[i[0]]
            v[o] = mb.transpose(x=mb.reshape(x=v[i[0]], shape=[1, 512, 1280]), perm=[0, 2, 1], name="context")
        else:
            raise SystemExit(f"encoder: {n.op_type}?")
    return v[RESULT]


# (mb.program builds at once: only the one asked for)
build, shape = {"segnet": (segnet, (1, 3, 320, 320)), "encoder": (encoder, (1, 1, 256, 1280))}[which]
program = mb.program(input_specs=[mb.TensorSpec(shape=shape, dtype=types.fp32)], opset_version=ct.target.iOS16)(build)
ct.convert(program, convert_to="mlprogram", minimum_deployment_target=ct.target.iOS16, compute_precision=ct.precision.FLOAT16).save(out)
