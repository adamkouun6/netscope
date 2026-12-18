"""Build the offline NetScope compound-spike classifier.
Python 3.12, numpy==2.3.5, tflite==2.18.0, flatbuffers==25.2.10.
The synthetic classes encode a product heuristic, not labels for malicious traffic.
"""
from pathlib import Path
import numpy as np
import flatbuffers
import tflite as t

rng = np.random.default_rng(150)


def observations(n):
    # Four log-scaled, positive deviations in Metric order.
    # Ordinary variation and single large transfers are negative examples.
    x = np.clip(rng.normal(.24, .37, (n, 4)), 0, 4)
    y = rng.integers(0, 2, (n, 1))
    for row, label in zip(x, y[:, 0]):
        if label:
            selected = rng.choice(4, rng.integers(2, 5), replace=False)
            row[selected] = rng.uniform(1.35, 3.8, len(selected))
        elif rng.random() < .7:
            row[rng.integers(4)] = rng.uniform(1, 4)
        # Inactive upload is part of upload. Correlated movement alone
        # should never produce a compound alert.
        if not label and rng.random() < .25:
            row[0] = row[3] = rng.uniform(1, 4)
            row[1:3] *= .3
        if label and row[1:3].max() < 1.35:
            row[rng.integers(1, 3)] = rng.uniform(1.35, 3.8)
    return x, y


def train():
    x, y = observations(16384)
    w = rng.normal(0, .45, (12, 4))
    a = np.full(12, .1)
    v = rng.normal(0, .25, (1, 12))
    b = np.zeros(1)
    for epoch in range(65):
        for idx in np.split(rng.permutation(len(x)), 128):
            h = np.maximum(x[idx] @ w.T + a, 0)
            error = (1 / (1 + np.exp(-(h @ v.T + b))) - y[idx]) / len(idx)
            dh = (error @ v) * (h > 0)
            v -= .08 * error.T @ h
            b -= .08 * error.sum(axis=0)
            w -= .08 * dh.T @ x[idx]
            a -= .08 * dh.sum(axis=0)
    return [p.astype('<f4') for p in (w, a, v, b)]


def export(params, name='compound_v1', description='NetScope synthetic compound spikes v1'):
    f = flatbuffers.Builder(2048)

    def table(kind, **fields):
        getattr(t, kind + 'Start')(f)
        for k, value in fields.items():
            getattr(t, kind + 'Add' + k)(f, value)
        return getattr(t, kind + 'End')(f)

    def offsets(values):
        f.StartVector(4, len(values), 4)
        for item in reversed(values):
            f.PrependUOffsetTRelative(item)
        return f.EndVector()

    def ints(*values):
        return f.CreateNumpyVector(np.asarray(values, dtype='<i4'))

    buffers = [table('Buffer')]
    for p in params:
        buffers.append(table('Buffer', Data=f.CreateByteVector(p.tobytes())))
    tensors = []
    w, a, v, b = params
    for label, shape, buf in [('features', (1, w.shape[1]), 0), ('w1', w.shape, 1),
                              ('b1', a.shape, 2), ('hidden', (1, a.size), 0),
                              ('w2', v.shape, 3), ('b2', b.shape, 4),
                              ('logit', (1, b.size), 0), ('score', (1, b.size), 0)]:
        tensors.append(table('Tensor', Name=f.CreateString(label), Shape=ints(*shape),
                             Type=t.TensorType.FLOAT32, Buffer=buf))
    codes = [table('OperatorCode', BuiltinCode=op, DeprecatedBuiltinCode=op, Version=1)
             for op in (t.BuiltinOperator.FULLY_CONNECTED, t.BuiltinOperator.LOGISTIC if b.size == 1 else t.BuiltinOperator.SOFTMAX)]
    ops = []
    for start, activation in [(0, t.ActivationFunctionType.RELU), (3, t.ActivationFunctionType.NONE)]:
        opts = table('FullyConnectedOptions', FusedActivationFunction=activation)
        ops.append(table('Operator', OpcodeIndex=0, Inputs=ints(start, start+1, start+2),
                         Outputs=ints(start+3), BuiltinOptionsType=t.BuiltinOptions.FullyConnectedOptions,
                         BuiltinOptions=opts))
    options = {} if b.size == 1 else dict(BuiltinOptionsType=t.BuiltinOptions.SoftmaxOptions,
                                         BuiltinOptions=table('SoftmaxOptions', Beta=1.0))
    ops.append(table('Operator', OpcodeIndex=1, Inputs=ints(6), Outputs=ints(7), **options))
    graph = table('SubGraph', Tensors=offsets(tensors), Inputs=ints(0), Outputs=ints(7),
                  Operators=offsets(ops), Name=f.CreateString(name))
    model = table('Model', Version=3, OperatorCodes=offsets(codes), Subgraphs=offsets([graph]),
                  Buffers=offsets(buffers), Description=f.CreateString(description))
    f.Finish(model, file_identifier=b'TFL3')
    return f.Output()


if __name__ == '__main__':
    weights = train()
    w, a, v, b = weights
    x, y = observations(4096)
    def predict(features):
        return 1 / (1 + np.exp(-(np.maximum(features @ w.T + a, 0) @ v.T + b)))
    decisions = predict(x) >= .9
    print('Synthetic holdout only, model threshold .9')
    for label in (0, 1):
        print('label', label, 'above threshold', decisions[y == label].sum(), 'of', (y == label).sum())
    print('Reference scores', predict(np.array([[0,0,0,0], [3,0,0,0], [2,2,2,0], [1.5,1.5,0,0]])))
    dst = Path(__file__).resolve().parents[1] / 'app/src/main/assets/compound_v1.tflite'
    dst.write_bytes(export(weights))
    print(dst, dst.stat().st_size)
