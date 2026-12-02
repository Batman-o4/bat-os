"""Rebuild Bat-os's Electron ASAR using the current UI bundle and local assistant files."""
import copy
import json
import os
import struct
import sys


ARCHIVE = r"D:\os\Bat-os\resources\app.asar"
SOURCE = r"D:\os\bat-os-assistant-source"
REPLACEMENTS = {
    "_boot.js": os.path.join(SOURCE, "_boot.js"),
    "_renderer.js": os.path.join(SOURCE, "_renderer.js"),
    "package.json": os.path.join(SOURCE, "package.json"),
    "ui.html": os.path.join(SOURCE, "ui.html"),
    "classes/ai_assistant.class.js": os.path.join(SOURCE, "classes", "ai_assistant.class.js"),
    "classes/desktop_platform.class.js": os.path.join(SOURCE, "classes", "desktop_platform.class.js"),
    "classes/browser_bridge.class.js": os.path.join(SOURCE, "classes", "browser_bridge.class.js"),
    "classes/filesystem.class.js": os.path.join(SOURCE, "classes", "filesystem.class.js"),
    "classes/locationGlobe.class.js": os.path.join(SOURCE, "classes", "locationGlobe.class.js"),
    "classes/conninfo.class.js": os.path.join(SOURCE, "classes", "conninfo.class.js"),
    "classes/netstat.class.js": os.path.join(SOURCE, "classes", "netstat.class.js"),
    "classes/cpuinfo.class.js": os.path.join(SOURCE, "classes", "cpuinfo.class.js"),
    "classes/ramwatcher.class.js": os.path.join(SOURCE, "classes", "ramwatcher.class.js"),
    "classes/toplist.class.js": os.path.join(SOURCE, "classes", "toplist.class.js"),
    "classes/sysinfo.class.js": os.path.join(SOURCE, "classes", "sysinfo.class.js"),
    "assets/css/ai_assistant.css": os.path.join(SOURCE, "assets", "css", "ai_assistant.css"),
    "assets/models/holograming_man.png": os.path.join(SOURCE, "assets", "models", "holograming_man.png"),
    "assets/models/bat-logo.svg": os.path.join(SOURCE, "assets", "models", "bat-logo.svg"),
}


def read_archive(path):
    with open(path, "rb") as archive:
        prefix = archive.read(16)
        json_size = struct.unpack("<I", prefix[12:16])[0]
        header = json.loads(archive.read(json_size))
        data_start = 16 + ((json_size + 3) // 4) * 4
        archive.seek(data_start)
        data = archive.read()
    return header, data


def iter_files(node, prefix=""):
    for name, entry in node.get("files", {}).items():
        path = (prefix + "/" + name).lstrip("/")
        if "files" in entry:
            yield from iter_files(entry, path)
        elif "link" not in entry:
            yield path, entry


def ensure_parent(header, path):
    pieces = path.split("/")
    node = header
    for piece in pieces[:-1]:
        files = node.setdefault("files", {})
        node = files.setdefault(piece, {"files": {}})
    return node.setdefault("files", {}), pieces[-1]


def write_archive(path, header, data_parts):
    raw = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    padded_size = (len(raw) + 3) & ~3
    pad = b"\0" * (padded_size - len(raw))
    pickle_payload_size = 4 + padded_size
    prefix = struct.pack("<IIII", 4, 4 + pickle_payload_size, pickle_payload_size, len(raw))
    temporary = path + ".new"
    with open(temporary, "wb") as archive:
        archive.write(prefix)
        archive.write(raw)
        archive.write(pad)
        for chunk in data_parts:
            archive.write(chunk)
    os.replace(temporary, path)


def main():
    archive_path = sys.argv[1] if len(sys.argv) > 1 else ARCHIVE
    header, old_data = read_archive(archive_path)
    replacements = {name: open(path, "rb").read() for name, path in REPLACEMENTS.items()}
    files = list(iter_files(header))
    found = {path for path, _ in files}
    for path in replacements:
        if path not in found and path not in ("classes/ai_assistant.class.js", "classes/desktop_platform.class.js", "classes/browser_bridge.class.js", "assets/css/ai_assistant.css", "assets/models/holograming_man.png", "assets/models/bat-logo.svg"):
            raise RuntimeError(f"Expected existing ASAR entry missing: {path}")

    new_header = copy.deepcopy(header)
    offset = 0
    data_parts = []
    for path, entry in files:
        if entry.get("unpacked"):
            continue
        if path in replacements:
            chunk = replacements[path]
            parent, name = ensure_parent(new_header, path)
            target = parent.setdefault(name, {})
            target["size"] = len(chunk)
            target["offset"] = str(offset)
        else:
            start = int(entry["offset"])
            chunk = old_data[start:start + entry["size"]]
            if len(chunk) != entry["size"]:
                raise RuntimeError(f"Short ASAR read for {path}")
            parent, name = ensure_parent(new_header, path)
            new_entry = parent[name]
            new_entry["offset"] = str(offset)
        data_parts.append(chunk)
        offset += len(chunk)

    for path in replacements.keys() - found:
        chunk = replacements[path]
        parent, name = ensure_parent(new_header, path)
        parent[name] = {"size": len(chunk), "offset": str(offset)}
        data_parts.append(chunk)
        offset += len(chunk)

    write_archive(archive_path, new_header, data_parts)
    print(f"Packed {len(data_parts)} files, {offset:,} bytes")


if __name__ == "__main__":
    main()
