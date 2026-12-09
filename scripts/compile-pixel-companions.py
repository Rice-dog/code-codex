"""Compile the editable Pixel Companions atlases into synchronous canvas data."""

import argparse
from itertools import groupby
import json
from pathlib import Path
import sys

from PIL import Image


ROOT = Path(__file__).resolve().parents[1] / "packages/explorer-ui/src/effects/pixel-companions"
WIDTH, HEIGHT = 40, 32
BASELINE = 28
POSES = {"rest", "held", "sleep"}
REQUIRED = POSES | {"blink", "click", "hover", "complete"}


def compile_character(directory):
    manifest = json.loads((directory / "actions.json").read_text(encoding="utf-8"))
    names, actions = manifest["frames"], manifest["actions"]
    if not names or len(set(names)) != len(names) or not REQUIRED <= actions.keys():
        raise ValueError("Provide unique frame names and every required action")
    used = set()
    for name, sequence in actions.items():
        if not sequence or (name in POSES and len(sequence) != 1):
            raise ValueError(f"{name}: expected a nonempty sequence or a single persistent pose")
        for item in sequence:
            if (len(item) != (1 if name in POSES else 2) or item[0] not in names
                    or (len(item) == 2 and (type(item[1]) is not int or item[1] <= 0))):
                raise ValueError(f"{name}: invalid frame or duration: {item}")
            used.add(item[0])
    if set(names) != used:
        raise ValueError("Every indexed frame must be referenced by an action")

    with Image.open(directory / "frames.png") as image:
        if image.width % WIDTH or image.height % HEIGHT:
            raise ValueError(f"Atlas dimensions must be multiples of {WIDTH} × {HEIGHT}")
        atlas = image.convert("RGBA")
    columns, rows = atlas.width // WIDTH, atlas.height // HEIGHT
    if len(names) > columns * rows:
        raise ValueError("Atlas has fewer cells than indexed frames")
    palette = {}
    frames = {}
    for index, name in enumerate(names):
        left, top = index % columns * WIDTH, index // columns * HEIGHT
        frame = atlas.crop((left, top, left + WIDTH, top + HEIGHT))
        bounds = frame.getchannel("A").getbbox()
        if not bounds or (name == actions["rest"][0][0] and bounds[3] != BASELINE):
            raise ValueError(f"{name}: expected a visible frame and rest at baseline y={BASELINE}")
        runs = []
        pixels = frame.load()
        for y in range(HEIGHT):
            x = 0
            for color, group in groupby(pixels[column, y] for column in range(WIDTH)):
                width = len(list(group))
                if color[3]:
                    shade = palette.setdefault(color, len(palette))
                    runs.append([y * WIDTH + x, width, shade])
                x += width
        frames[name] = runs
    return {
        "palette": ["#" + bytes(rgba).hex() for rgba in palette],
        "frames": frames,
        "actions": actions,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare with the compiled file without writing")
    args = parser.parse_args()
    catalog = json.loads((ROOT / "catalog.json").read_text(encoding="utf-8"))
    ids = catalog["characters"]
    if catalog["default"] not in ids:
        parser.error("The default character must appear in the catalog")
    sprites = {}
    for character in ids:
        try:
            sprites[character] = compile_character(ROOT / "characters" / character)
        except (ValueError, OSError, TypeError, KeyError) as error:
            parser.error(f"{character}: {error}")
    lines = [f'  "{name}": {json.dumps(sprite, separators=(",", ":"))}' for name, sprite in sprites.items()]
    contents = "{\n" + ",\n".join(lines) + "\n}\n"
    output = ROOT / "sprites.generated.json"
    if args.check:
        if not output.exists() or output.read_text(encoding="utf-8") != contents:
            sys.exit("Pixel Companions data is out of date. Run scripts/compile-pixel-companions.py.")
    else:
        output.write_text(contents, encoding="utf-8", newline="\n")
    print(f"Pixel Companions: {len(sprites)} characters, {sum(len(sprite['frames']) for sprite in sprites.values())} frames")


if __name__ == "__main__":
    main()
