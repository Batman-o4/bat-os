#!/usr/bin/env python3
"""Assemble the current Bat-os ASAR and source overlay into a Linux app tree."""

import argparse
import json
import shutil
import struct
from pathlib import Path, PurePosixPath


def read_asar(archive_path):
    with archive_path.open("rb") as archive:
        prefix = archive.read(16)
        if len(prefix) != 16:
            raise RuntimeError("The app.asar header is incomplete.")
        json_size = struct.unpack("<I", prefix[12:16])[0]
        header = json.loads(archive.read(json_size))
        data_start = 16 + ((json_size + 3) // 4) * 4
        archive.seek(data_start)
        data = archive.read()
    return header, data


def iter_files(node, prefix=""):
    for name, entry in node.get("files", {}).items():
        relative = f"{prefix}/{name}".lstrip("/")
        if "files" in entry:
            yield from iter_files(entry, relative)
        elif "link" not in entry:
            yield relative, entry


def safe_output_path(root, relative):
    posix_path = PurePosixPath(relative)
    if posix_path.is_absolute() or ".." in posix_path.parts:
        raise RuntimeError(f"Unsafe ASAR path: {relative}")
    result = root.joinpath(*posix_path.parts)
    result.parent.mkdir(parents=True, exist_ok=True)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path, required=True, help="Path to the customized resources/app.asar")
    parser.add_argument("--source", type=Path, required=True, help="Path to bat-os-assistant-source")
    parser.add_argument("--output", type=Path, required=True, help="Staging folder for the Linux app")
    args = parser.parse_args()

    archive_path = args.archive.resolve()
    source = args.source.resolve()
    output = args.output.resolve()
    if not archive_path.is_file():
        raise SystemExit(f"ASAR archive not found: {archive_path}")
    if not source.is_dir():
        raise SystemExit(f"Assistant source folder not found: {source}")
    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)

    header, data = read_asar(archive_path)
    extracted = 0
    for relative, entry in iter_files(header):
        if entry.get("unpacked"):
            continue
        start = int(entry["offset"])
        size = int(entry["size"])
        content = data[start:start + size]
        if len(content) != size:
            raise RuntimeError(f"ASAR file was truncated: {relative}")
        safe_output_path(output, relative).write_bytes(content)
        extracted += 1

    for item in source.rglob("*"):
        if not item.is_file() or "backups" in item.relative_to(source).parts or "__pycache__" in item.parts:
            continue
        relative = item.relative_to(source)
        destination = safe_output_path(output, relative.as_posix())
        shutil.copy2(item, destination)

    manifest_path = output / "package.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.update({"name": "bat-os", "productName": "Bat-os", "description": "Bat-os sci-fi desktop assistant"})
    manifest.setdefault("scripts", {})["build:linux"] = "electron-builder --linux AppImage --x64"
    manifest["devDependencies"] = {
        **manifest.get("devDependencies", {}),
        "electron": "12.1.0",
        "electron-builder": "22.14.5",
        "@electron/rebuild": "3.7.2",
    }
    manifest["build"] = {
        "appId": "com.batos.desktop",
        "productName": "Bat-os",
        "asar": True,
        "asarUnpack": ["**/*.node"],
        "npmRebuild": False,
        "directories": {"output": "dist"},
        "linux": {"target": ["AppImage"], "category": "System", "synopsis": "Bat-os sci-fi desktop assistant"},
        "appImage": {"artifactName": "Bat-os-Linux-${arch}.${ext}"},
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {extracted} ASAR files with the current Bat-os source overlay at {output}")


if __name__ == "__main__":
    main()
