"""Render the supplied rigged GLB into a transparent cyan hologram sprite."""
import json
import math
import os
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "assets", "models", "holograming_man.glb")
OUTPUT = os.path.join(HERE, "assets", "models", "holograming_man.png")
WIDTH, HEIGHT, AA = 560, 840, 2


def load_glb(path):
    with open(path, "rb") as source:
        magic, version, total = struct.unpack("<4sII", source.read(12))
        if magic != b"glTF" or version != 2:
            raise ValueError("Expected a glTF 2.0 binary model")
        json_length, json_type = struct.unpack("<II", source.read(8))
        if json_type != 0x4E4F534A:
            raise ValueError("Missing GLB JSON chunk")
        document = json.loads(source.read(json_length))
        binary_length, binary_type = struct.unpack("<II", source.read(8))
        if binary_type != 0x004E4942:
            raise ValueError("Missing GLB binary chunk")
        binary = source.read(binary_length)
    return document, binary


def accessor(document, binary, index):
    item = document["accessors"][index]
    view = document["bufferViews"][item["bufferView"]]
    offset = view.get("byteOffset", 0) + item.get("byteOffset", 0)
    components = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[item["type"]]
    formats = {5121: "<u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
    dtype = formats[item["componentType"]]
    count = item["count"] * components
    data = np.frombuffer(binary, dtype=dtype, count=count, offset=offset)
    if item.get("normalized") and item["componentType"] != 5126:
        maximum = 255 if item["componentType"] == 5121 else 65535
        data = data.astype(np.float32) / maximum
    return data.reshape(item["count"], components)


def local_matrix(node):
    if "matrix" in node:
        return np.asarray(node["matrix"], dtype=np.float64).reshape((4, 4), order="F")
    tx, ty, tz = node.get("translation", (0, 0, 0))
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    sx, sy, sz = node.get("scale", (1, 1, 1))
    rotation = np.array([
        [1 - 2 * (y*y + z*z), 2 * (x*y - z*w), 2 * (x*z + y*w)],
        [2 * (x*y + z*w), 1 - 2 * (x*x + z*z), 2 * (y*z - x*w)],
        [2 * (x*z - y*w), 2 * (y*z + x*w), 1 - 2 * (x*x + y*y)],
    ], dtype=np.float64)
    matrix = np.eye(4)
    matrix[:3, :3] = rotation @ np.diag((sx, sy, sz))
    matrix[:3, 3] = (tx, ty, tz)
    return matrix


def posed_vertices(document, binary, primitive, skin_index):
    positions = accessor(document, binary, primitive["attributes"]["POSITION"]).astype(np.float64)
    indices = accessor(document, binary, primitive["indices"]).reshape(-1).astype(np.int64)
    parents = {}
    for parent, node in enumerate(document["nodes"]):
        for child in node.get("children", []):
            parents[child] = parent
    globals_cache = {}

    def global_matrix(node_index):
        if node_index not in globals_cache:
            node = document["nodes"][node_index]
            parent = parents.get(node_index)
            globals_cache[node_index] = local_matrix(node) if parent is None else global_matrix(parent) @ local_matrix(node)
        return globals_cache[node_index]

    skin = document["skins"][skin_index]
    inverse_bind = accessor(document, binary, skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
    joints = accessor(document, binary, primitive["attributes"]["JOINTS_0"]).astype(np.int64)
    weights = accessor(document, binary, primitive["attributes"]["WEIGHTS_0"]).astype(np.float64)
    skin_matrices = np.asarray([
        global_matrix(joint) @ inverse_bind[index]
        for index, joint in enumerate(skin["joints"])
    ])

    homogeneous = np.column_stack((positions, np.ones(len(positions))))
    result = np.zeros((len(positions), 3), dtype=np.float64)
    for influence in range(joints.shape[1]):
        for joint_index in np.unique(joints[:, influence]):
            mask = joints[:, influence] == joint_index
            if not np.any(mask):
                continue
            transformed = homogeneous[mask] @ skin_matrices[int(joint_index)].T
            result[mask] += weights[mask, influence, None] * transformed[:, :3]

    return result, indices


def render():
    document, binary = load_glb(MODEL)
    mesh_node = next(node for node in document["nodes"] if "mesh" in node and "skin" in node)
    primitive = document["meshes"][mesh_node["mesh"]]["primitives"][0]
    vertices, indices = posed_vertices(document, binary, primitive, mesh_node["skin"])

    # A subtle three-quarter view makes the provided model read as a hologram.
    angle = math.radians(9)
    turn = np.array([[math.cos(angle), 0, math.sin(angle)], [0, 1, 0], [-math.sin(angle), 0, math.cos(angle)]])
    vertices = (vertices - vertices.mean(axis=0)) @ turn.T
    lo, hi = vertices.min(axis=0), vertices.max(axis=0)
    height_units = hi[1] - lo[1]
    scale = HEIGHT * AA * 0.83 / height_units
    center_x = WIDTH * AA * 0.5
    base_y = HEIGHT * AA * 0.88
    screen = np.column_stack((center_x + vertices[:, 0] * scale,
                              base_y - (vertices[:, 1] - lo[1]) * scale,
                              vertices[:, 2]))

    canvas = Image.new("RGBA", (WIDTH * AA, HEIGHT * AA), (0, 0, 0, 0))
    glow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow, "RGBA")
    draw = ImageDraw.Draw(canvas, "RGBA")
    triangles = indices.reshape(-1, 3)
    order = sorted(range(len(triangles)), key=lambda i: float(screen[triangles[i], 2].mean()))

    for face_index in order:
        tri = triangles[face_index]
        a, b, c = vertices[tri]
        normal = np.cross(b - a, c - a)
        norm = np.linalg.norm(normal)
        facing = abs(float(normal[2] / norm)) if norm else 0.0
        shade = int(50 + min(1.0, facing * 1.7) * 125)
        pts = [(int(screen[v, 0]), int(screen[v, 1])) for v in tri]
        draw.polygon(pts, fill=(30, shade, min(255, shade + 70), 34 + int(facing * 48)))
        if face_index % 18 == 0:
            draw.line(pts + [pts[0]], fill=(91, 250, 255, 126), width=AA)
        if face_index % 240 == 0:
            glow_draw.line(pts + [pts[0]], fill=(65, 238, 255, 130), width=2 * AA)

    bloom = glow.filter(ImageFilter.GaussianBlur(20 * AA))
    canvas.alpha_composite(bloom)
    canvas.alpha_composite(glow)
    canvas = canvas.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    canvas.save(OUTPUT, optimize=True)
    print(f"Rendered hologram sprite: {OUTPUT} ({os.path.getsize(OUTPUT):,} bytes)")


if __name__ == "__main__":
    render()
