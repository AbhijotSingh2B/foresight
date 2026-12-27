"""Small changes to a chunk of float samples."""
import array


def to_mono(raw, channels):
    samples = array.array('f')
    samples.frombytes(raw)
    if channels == 1:
        return samples
    if channels == 2:
        return array.array('f', [(left + right) * 0.5 for left, right in zip(samples[0::2], samples[1::2])])
    columns = [samples[i::channels] for i in range(channels)]
    return array.array('f', [sum(frame) / channels for frame in zip(*columns)])


def fade(data, start, end, channels):
    """The same float samples, louder or quieter: from `start` times to `end` times, evenly over the chunk so it can't click."""
    if start == end == 1.0:
        return data
    values = array.array('f', data)
    if start == end:
        return array.array('f', [v * end for v in values]).tobytes()
    step = (end - start) / max(1, len(values) // channels)
    return array.array('f', [v * (start + step * (i // channels + 1)) for i, v in enumerate(values)]).tobytes()


def reshape(chunk, have, want, fb):
    """`want` frames from `have` frames by repeating or dropping single frames, spread evenly along the chunk."""
    n = abs(want - have)
    if n == 0 or have < 2 * n:
        return chunk[:want * fb] + (chunk[-fb:] * (want - have) if want > have and chunk else b'')
    parts = []
    start = 0
    for i in range(n):
        end = (i + 1) * have // n
        segment = chunk[start * fb:end * fb]
        parts.append(segment + segment[-fb:] if want > have else segment[:-fb])
        start = end
    return b''.join(parts)
