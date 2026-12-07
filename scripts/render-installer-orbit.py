"""Render the installer-header artwork from Sapifortis's approved vector symbol."""

import argparse
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw


ASSETS = Path(__file__).resolve().parents[1] / "assets" / "branding"
WIDTH, HEIGHT = 144, 52
FRAME_COUNT = 42
FPS = 15
BACKGROUND = "#1C1635"
ACCENT = "#9DD6F9"
TEXT = "#E8E5FA"


def load_symbol():
    root = ET.parse(ASSETS / "sapifortis-symbol.svg").getroot()
    left, top, width, height = map(float, root.get("viewBox").split())
    paths = []
    for path in root.iter("{http://www.w3.org/2000/svg}path"):
        tokens = iter(re.findall(r"[A-Za-z]|-?\d+(?:\.\d+)?", path.get("d")))
        contours = []
        for token in tokens:
            if token == "M":
                contours.append([])
            if token in ("M", "L"):
                x, y = float(next(tokens)), float(next(tokens))
                contours[-1].append(((x - left) / height, (y - top) / height))
            elif token != "Z":
                raise ValueError(f"Unsupported symbol path command {token}")
        paths.append((path.get("fill"), contours))
    return 40 * width / height, paths


SYMBOL_WIDTH, SYMBOL = load_symbol()


def orbit(angle):
    return 72 + 57 * math.cos(angle), 26 + 16 * math.sin(angle) - 4 * math.cos(angle)


def frame(scale, index):
    image = Image.new("RGB", (round(WIDTH * scale), round(HEIGHT * scale)), BACKGROUND)
    draw = ImageDraw.Draw(image)

    def point(x, y):
        return round(x * scale), round(y * scale)

    def track(first, last, color, thickness):
        coordinates = [point(*orbit(first + (last - first) * i / 96)) for i in range(97)]
        draw.line(coordinates, fill=color, width=max(1, round(thickness * scale)))

    def marker(angle, radius, color):
        x, y = orbit(angle)
        draw.ellipse((*point(x - radius, y - radius), *point(x + radius, y + radius)), fill=color)

    # Draw the far half behind the emblem and the near half over it.
    phase = math.tau * index / FRAME_COUNT
    track(math.pi, math.tau, "#55447E", 1.2)
    for anchor in (3.42, 4.16, 5.17, 5.89):
        marker(anchor, 1.3, "#8973BD")
    if phase >= math.pi:
        track(max(phase - 0.44, math.pi), phase, "#7777AA", 1.6)

    for fill, contours in SYMBOL:
        mask = Image.new("1", image.size)
        for contour in contours:
            layer = Image.new("1", image.size)
            ImageDraw.Draw(layer).polygon([point(72 - SYMBOL_WIDTH / 2 + 40 * x, 6 + 40 * y)
                                           for x, y in contour], fill=1)
            mask = ImageChops.logical_xor(mask, layer)
        image.paste(fill, (0, 0, *image.size), mask)

    track(0, math.pi, "#7662A4", 1.25)
    for anchor in (0.24, 0.90, 2.22, 2.76):
        marker(anchor, 1.25, "#A796CD")
    if phase < math.pi:
        track(max(phase - 0.44, 0), phase, "#79B8E8", 1.55)

    # A small document travels continuously around the orbit.
    x, y = orbit(phase)
    ink = ACCENT if phase < math.pi else "#B3A3DF"
    tile = [point(x - 3.2, y - 4.4), point(x + 0.9, y - 4.4), point(x + 3.2, y - 2.0),
            point(x + 3.2, y + 4.4), point(x - 3.2, y + 4.4)]
    draw.polygon(tile, fill=BACKGROUND, outline=ink, width=max(1, round(scale)))
    draw.line([point(x - 1.25, y + 0.15), point(x + 1.25, y + 0.15)], fill=TEXT,
              width=max(1, round(scale * 0.8)))
    draw.line([point(x - 1.25, y + 2.1), point(x + 0.6, y + 2.1)], fill=ink,
              width=max(1, round(scale * 0.7)))
    return image


def render_sheet(output):
    width, height = WIDTH * 2, HEIGHT * 2
    sheet = Image.new("RGB", (width, height * FRAME_COUNT))
    for index in range(FRAME_COUNT):
        image = frame(6, index).resize((width, height), Image.Resampling.LANCZOS)
        sheet.paste(image, (0, index * height))
    sheet.save(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", type=Path, help="Save a full-resolution still for review.")
    parser.add_argument("--preview-loop", type=Path, help="Save a high-resolution animated GIF for review.")
    args = parser.parse_args()
    render_sheet(ASSETS / "nsis-orbit-frames.bmp")
    if args.preview:
        args.preview.parent.mkdir(parents=True, exist_ok=True)
        frame(8, 5).resize((WIDTH * 5, HEIGHT * 5), Image.Resampling.LANCZOS).save(args.preview)
    if args.preview_loop:
        args.preview_loop.parent.mkdir(parents=True, exist_ok=True)
        frames = [frame(6, index).resize((WIDTH * 4, HEIGHT * 4), Image.Resampling.LANCZOS)
                  for index in range(FRAME_COUNT)]
        gif_delays = [10 * ((index + 1) * 100 // FPS - index * 100 // FPS) for index in range(FRAME_COUNT)]
        frames[0].save(args.preview_loop, save_all=True, append_images=frames[1:], loop=0, duration=gif_delays)


if __name__ == "__main__":
    main()
