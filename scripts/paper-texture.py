#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["click==8.3.1", "loguru==0.7.3", "numpy==2.5.4", "pillow==12.1.0"]
# ///
"""Generate the seamless card paper textures, one tile for each strength."""

from pathlib import Path

import click
import numpy as np
from loguru import logger
from PIL import Image

LEVELS = {"mild": 3.2, "visible": 4.7, "strong": 9.5}
"""The mean alpha of each strength, out of 255, as the first 384 px tiles had."""


def blur(field: np.ndarray, sigma: float) -> np.ndarray:
    """Blur with a Gaussian in the frequency domain, which wraps at the edges and keeps the tile seamless."""
    f = np.fft.fftfreq(field.shape[0])
    g = np.exp(-2 * (np.pi * sigma) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    return np.fft.ifft2(np.fft.fft2(field) * g).real


def unit(field: np.ndarray) -> np.ndarray:
    """Shift and scale to zero mean and unit deviation."""
    return (field - field.mean()) / field.std()


def fibres(size: int, rng: np.random.Generator) -> np.ndarray:
    """Short light and dark strokes at random angles, wrapped around the tile edges."""
    count = size * size // 10
    length = rng.uniform(3, 10, count)
    angle = rng.uniform(0, np.pi, count)
    start = rng.uniform(0, size, (count, 2))
    sign = rng.choice((-1.0, 1.0), count, p=(0.35, 0.65))
    steps = np.linspace(0, 1, 16)
    y = start[:, :1] + np.sin(angle)[:, None] * length[:, None] * steps
    x = start[:, 1:] + np.cos(angle)[:, None] * length[:, None] * steps
    field = np.zeros((size, size))
    np.add.at(
        field,
        (y.astype(int) % size, x.astype(int) % size),
        np.repeat(sign, steps.size).reshape(count, steps.size),
    )
    return blur(field, 0.45)


def paper(size: int, seed: int) -> np.ndarray:
    """Make a seamless signed paper field of mottle, fibres, and fine grain, with zero mean and unit deviation."""
    rng = np.random.default_rng(seed)
    noise = rng.standard_normal((4, size, size))
    mottle = unit(blur(noise[0], 6)) + 0.6 * unit(blur(noise[1], 2.5)) + 0.4 * unit(blur(noise[2], 1.2))
    grain = blur(noise[3], 0.7)
    return unit(0.9 * unit(mottle) + 1.2 * unit(fibres(size, rng)) + 0.5 * unit(grain))


def tile(field: np.ndarray, mean: float) -> Image.Image:
    """White where the paper is lighter and black where it is darker, with the deviation as alpha."""
    depth = np.abs(field)
    alpha = np.clip(np.rint(depth * mean / depth.mean()), 0, 255).astype(np.uint8)
    shade = np.where(field > 0, 255, 0).astype(np.uint8)
    return Image.fromarray(np.dstack((shade, shade, shade, alpha)), "RGBA")


@click.command()
@click.option("-o", "--output", type=click.Path(file_okay=False, path_type=Path), required=True)
@click.option("-s", "--size", type=click.IntRange(64), default=1280, show_default=True)
@click.option("-S", "--seed", type=int, default=7, show_default=True)
def main(output: Path, size: int, seed: int) -> None:
    """Write card-paper-<strength>.webp for each strength into OUTPUT."""
    field = paper(size, seed)
    output.mkdir(parents=True, exist_ok=True)
    for name, mean in LEVELS.items():
        path = output / f"card-paper-{name}.webp"
        tile(field, mean).save(path, lossless=True, method=6)
        logger.info("{}: {} bytes", path, path.stat().st_size)


if __name__ == "__main__":
    main()
