"""Glowing 3D Lilies — generative CRT / point-cloud animation in Python.

Recreates the glowing ASCII/point-cloud lilies aesthetic with:
- Two 3D open lilies, one closed lily bud, curved stems, and pointed leaves
- 6-petal lily geometry with midrib veins, throat glow, and golden-tipped stamens
- Flowing wispy pink/magenta smoke aura
- Twinkling 4-point star sparkles
- Horizontal CRT scanlines and additive Gaussian bloom
"""

from __future__ import annotations

import argparse
import math
import tkinter as tk
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageFilter, ImageTk

TAU = 2.0 * math.pi


def smoothstep(edge0: float, edge1: float, x: np.ndarray | float) -> np.ndarray | float:
    """Hermite interpolation between 0 and 1."""
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def rotation_matrix(axis: Tuple[float, float, float], angle: float) -> np.ndarray:
    """Return a 3x3 Rodrigues rotation matrix for unit/non-unit axis and angle (rad)."""
    ax = np.asarray(axis, dtype=np.float32)
    norm = np.linalg.norm(ax)
    if norm < 1e-8:
        return np.eye(3, dtype=np.float32)
    x, y, z = ax / norm
    c = math.cos(angle)
    s = math.sin(angle)
    t = 1.0 - c
    return np.array(
        [
            [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
            [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
            [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
        ],
        dtype=np.float32,
    )


def orient_frame(forward: Tuple[float, float, float], up_hint: Tuple[float, float, float] = (0.0, 1.0, 0.0)) -> np.ndarray:
    """Build a 3x3 orthonormal basis whose local +Z points along `forward`."""
    f = np.asarray(forward, dtype=np.float32)
    f = f / np.linalg.norm(f)
    u = np.asarray(up_hint, dtype=np.float32)
    if abs(float(np.dot(f, u))) > 0.98:
        u = np.array([1.0, 0.0, 0.0], dtype=np.float32)
    r = np.cross(u, f)
    r = r / np.linalg.norm(r)
    u2 = np.cross(f, r)
    return np.column_stack([r, u2, f]).astype(np.float32)


def build_lily_flower(
    rng: np.random.Generator,
    scale: float,
    center: Tuple[float, float, float],
    forward: Tuple[float, float, float],
    roll: float = 0.0,
) -> Tuple[np.ndarray, np.ndarray]:
    """Generate 3D points and RGB colors (0..1) for a 6-petal open lily with stamens."""
    pts_list: List[np.ndarray] = []
    cols_list: List[np.ndarray] = []

    n_u = 68
    n_v = 36
    u = np.linspace(0.0, 1.0, n_u, dtype=np.float32)
    v = np.linspace(-1.0, 1.0, n_v, dtype=np.float32)
    uu, vv = np.meshgrid(u, v, indexing="ij")
    uu = uu.ravel()
    vv = vv.ravel()

    # Subtle jitter breaks grid moire while preserving luminous point texture
    uu = np.clip(uu + rng.uniform(-0.008, 0.008, size=uu.shape).astype(np.float32), 0.0, 1.0)
    vv = np.clip(vv + rng.uniform(-0.025, 0.025, size=vv.shape).astype(np.float32), -1.0, 1.0)

    for idx in range(6):
        is_inner = idx % 2 == 1
        phi = idx * (TAU / 6.0) + roll
        width_scale = 0.25 if is_inner else 0.29
        length_scale = (0.95 if is_inner else 1.05) * scale

        # Pointed lily petal profile with distinct separation between petals
        envelope = np.sin(np.pi * (uu ** 0.68)) * (1.0 - 0.16 * uu)
        ruffle = 0.035 * np.sin(uu * 14.0 + idx) * (np.abs(vv) ** 1.4)
        half_w = width_scale * scale * envelope

        r_dist = uu * length_scale
        lateral = vv * half_w

        # Trumpet cup + graceful outward recurve at the tip
        cup = 0.36 * scale * (uu ** 1.15) - 0.42 * scale * (np.maximum(0.0, uu - 0.55) ** 2.0) * 3.2
        cup += (0.07 if is_inner else 0.0) * scale * uu
        cup += ruffle * scale - 0.08 * scale * (vv ** 2) * np.sin(np.pi * uu)

        # Local petal coordinates (pointing along +X in XY plane, cupped along +Z)
        px = r_dist
        py = lateral
        pz = cup

        cp, sp = math.cos(phi), math.sin(phi)
        wx = px * cp - py * sp
        wy = px * sp + py * cp
        wz = pz
        petal_pts = np.column_stack([wx, wy, wz])

        # Coloring: bright white throat + midrib, rich rose/pink blade, luminous rim
        throat = np.exp(-((uu / 0.24) ** 2))
        midrib = np.exp(-((vv / 0.13) ** 2)) * (1.0 - 0.45 * uu)
        rim = smoothstep(0.68, 1.0, np.abs(vv)) * (1.0 - 0.25 * uu)
        tip_glow = smoothstep(0.82, 1.0, uu) * 0.25

        # Subtle dark-magenta speckles near the inner throat
        speckle_zone = (uu > 0.14) & (uu < 0.58) & (np.abs(vv) < 0.65)
        speckle = speckle_zone & (rng.random(uu.shape) < 0.05)

        base_pink = np.array([0.84, 0.24, 0.49], dtype=np.float32)
        light_pink = np.array([1.0, 0.72, 0.86], dtype=np.float32)
        white_glow = np.array([1.0, 0.96, 0.98], dtype=np.float32)

        col = np.broadcast_to(base_pink, (uu.size, 3)).copy()
        col = col * (1.0 - 0.45 * rim[:, None]) + light_pink * (0.45 * rim[:, None])
        col = col * (1.0 - 0.55 * midrib[:, None]) + white_glow * (0.55 * midrib[:, None])
        col = col * (1.0 - 0.82 * throat[:, None]) + white_glow * (0.82 * throat[:, None])
        col = np.clip(col + light_pink * tip_glow[:, None], 0.0, 1.0)
        col[speckle] *= 0.42

        pts_list.append(petal_pts)
        cols_list.append(col)

    # 6 Stamens + 1 central pistil
    t_s = np.linspace(0.05, 1.0, 26, dtype=np.float32)
    for idx in range(6):
        phi = idx * (TAU / 6.0) + 0.22 + roll
        s_len = 0.62 * scale
        sr = 0.14 * scale * np.sin(t_s * 1.4) + 0.24 * scale * t_s
        sz = s_len * (t_s ** 0.85)
        sx = sr * math.cos(phi)
        sy = sr * math.sin(phi)
        filament = np.column_stack([sx, sy, sz])
        f_col = np.tile(np.array([0.92, 0.98, 0.84], dtype=np.float32), (t_s.size, 1))
        pts_list.append(filament)
        cols_list.append(f_col)

        # Anther tip (golden-orange pollen)
        anther_offsets = rng.normal(0.0, 0.018 * scale, size=(28, 3)).astype(np.float32)
        anther_offsets[:, 0] *= 1.8
        anther_pts = filament[-1] + anther_offsets
        anther_col = np.tile(np.array([1.0, 0.68, 0.24], dtype=np.float32), (28, 1))
        pts_list.append(anther_pts)
        cols_list.append(anther_col)

    # Central pistil
    pz = np.linspace(0.06, 0.72 * scale, 28, dtype=np.float32)
    pistil = np.column_stack([0.02 * scale * np.sin(pz * 3.0), np.zeros_like(pz), pz])
    p_col = np.tile(np.array([0.85, 1.0, 0.82], dtype=np.float32), (pz.size, 1))
    pts_list.append(pistil)
    cols_list.append(p_col)

    all_pts = np.vstack(pts_list)
    all_cols = np.vstack(cols_list)

    basis = orient_frame(forward)
    world_pts = (all_pts @ basis.T) + np.asarray(center, dtype=np.float32)
    return world_pts, all_cols


def build_lily_bud(
    rng: np.random.Generator,
    scale: float,
    center: Tuple[float, float, float],
    forward: Tuple[float, float, float],
) -> Tuple[np.ndarray, np.ndarray]:
    """Generate 3D points and RGB colors for a closed, elongated lily bud."""
    n_u, n_theta = 42, 34
    u = np.linspace(0.0, 1.0, n_u, dtype=np.float32)
    theta = np.linspace(0.0, TAU, n_theta, endpoint=False, dtype=np.float32)
    uu, tt = np.meshgrid(u, theta, indexing="ij")
    uu = uu.ravel()
    tt = tt.ravel()

    uu = np.clip(uu + rng.uniform(-0.01, 0.01, size=uu.shape).astype(np.float32), 0.0, 1.0)
    tt = tt + rng.uniform(-0.05, 0.05, size=tt.shape).astype(np.float32)

    # Tapered teardrop profile with 3 subtle petal ridges
    ridge = 1.0 + 0.08 * np.cos(3.0 * tt)
    radius = 0.25 * scale * (np.maximum(0.0, np.sin(np.pi * (uu ** 0.78))) ** 0.85) * ridge
    x = radius * np.cos(tt)
    y = radius * np.sin(tt)
    z = 0.92 * scale * uu
    pts = np.column_stack([x, y, z])

    # Pink body with bright white-pink ridges and soft green-ish base
    base_col = np.array([0.82, 0.30, 0.54], dtype=np.float32)
    hi_col = np.array([1.0, 0.86, 0.94], dtype=np.float32)
    green_base = np.array([0.48, 0.72, 0.42], dtype=np.float32)

    ridge_hi = np.clip(0.5 + 0.5 * np.cos(3.0 * tt), 0.0, 1.0) ** 2.0
    col = base_col * (1.0 - 0.6 * ridge_hi[:, None]) + hi_col * (0.6 * ridge_hi[:, None])
    base_mix = np.exp(-((uu / 0.18) ** 2))[:, None]
    col = col * (1.0 - 0.75 * base_mix) + green_base * (0.75 * base_mix)

    basis = orient_frame(forward)
    world_pts = (pts @ basis.T) + np.asarray(center, dtype=np.float32)
    return world_pts, np.clip(col, 0.0, 1.0)


def build_stem(
    rng: np.random.Generator,
    p0: Tuple[float, float, float],
    p1: Tuple[float, float, float],
    p2: Tuple[float, float, float],
    radius: float = 0.028,
) -> Tuple[np.ndarray, np.ndarray]:
    """Generate a curved cylindrical green stem along a quadratic Bezier curve."""
    n_t, n_ring = 55, 10
    t = np.linspace(0.0, 1.0, n_t, dtype=np.float32)[:, None]
    a = np.asarray(p0, dtype=np.float32)
    b = np.asarray(p1, dtype=np.float32)
    c = np.asarray(p2, dtype=np.float32)

    spine = ((1.0 - t) ** 2) * a + 2.0 * (1.0 - t) * t * b + (t ** 2) * c
    angles = np.linspace(0.0, TAU, n_ring, endpoint=False, dtype=np.float32)
    offsets = np.column_stack([np.cos(angles), np.zeros_like(angles), np.sin(angles)]) * radius

    pts = (spine[:, None, :] + offsets[None, :, :]).reshape(-1, 3)
    pts += rng.normal(0.0, radius * 0.18, size=pts.shape).astype(np.float32)

    # Brighter lime-green highlights on the stem
    t_rep = np.repeat(t.ravel(), n_ring)
    c0 = np.array([0.28, 0.56, 0.25], dtype=np.float32)
    c1 = np.array([0.56, 0.84, 0.44], dtype=np.float32)
    shade = 0.35 + 0.65 * np.sin(t_rep * np.pi)
    cols = c0 * (1.0 - shade[:, None]) + c1 * shade[:, None]
    return pts, cols


def build_leaf(
    rng: np.random.Generator,
    base: Tuple[float, float, float],
    direction: Tuple[float, float, float],
    length: float,
    width: float,
    arch: float = 0.18,
) -> Tuple[np.ndarray, np.ndarray]:
    """Generate a pointed, arching lily leaf."""
    n_u, n_v = 34, 14
    u = np.linspace(0.0, 1.0, n_u, dtype=np.float32)
    v = np.linspace(-1.0, 1.0, n_v, dtype=np.float32)
    uu, vv = np.meshgrid(u, v, indexing="ij")
    uu = uu.ravel()
    vv = vv.ravel()
    uu = np.clip(uu + rng.uniform(-0.01, 0.01, size=uu.shape).astype(np.float32), 0.0, 1.0)

    env = np.sin(np.pi * (uu ** 0.65))
    x = uu * length
    y = vv * width * env
    z = arch * length * np.sin(np.pi * uu) - 0.12 * width * (vv ** 2) * env
    pts = np.column_stack([x, y, z])

    basis = orient_frame((1.0, 0.0, 0.0), (0.0, 0.0, 1.0))
    # Rotate local +X to `direction`
    dir_basis = orient_frame(direction)
    # Local leaf has length along +Z if we swap X<->Z:
    pts_z = np.column_stack([y, z, x])
    _ = basis  # unused
    world_pts = (pts_z @ dir_basis.T) + np.asarray(base, dtype=np.float32)

    mid = np.exp(-((vv / 0.25) ** 2))
    c_dark = np.array([0.20, 0.48, 0.22], dtype=np.float32)
    c_light = np.array([0.52, 0.80, 0.42], dtype=np.float32)
    cols = c_dark * (1.0 - 0.65 * mid[:, None]) + c_light * (0.65 * mid[:, None])
    return world_pts, cols


class GlowingLiliesScene:
    """Prebuilds the 3D lily bouquet and renders animated CRT/bloom frames."""

    def __init__(self, width: int = 420, height: int = 520, seed: int = 42) -> None:
        self.width = width
        self.height = height
        self.rng = np.random.default_rng(seed)

        pts_parts: List[np.ndarray] = []
        col_parts: List[np.ndarray] = []

        # 1. Upper-right hero lily
        p, c = build_lily_flower(
            self.rng, scale=0.80, center=(0.14, 0.74, 0.06), forward=(-0.18, -0.10, 0.98), roll=0.22
        )
        pts_parts.append(p)
        col_parts.append(c)

        # 2. Lower-left lily
        p, c = build_lily_flower(
            self.rng, scale=0.70, center=(-0.48, -0.02, 0.16), forward=(-0.34, 0.14, 0.93), roll=0.68
        )
        pts_parts.append(p)
        col_parts.append(c)

        # 3. Lower-right closed lily bud
        p, c = build_lily_bud(
            self.rng, scale=0.78, center=(0.48, -0.44, 0.02), forward=(0.24, 0.92, 0.28)
        )
        pts_parts.append(p)
        col_parts.append(c)

        # 4. Stems
        for p0, p1, p2, r in [
            ((0.02, -1.25, -0.10), (0.08, -0.25, -0.02), (0.14, 0.62, 0.02), 0.028),
            ((-0.02, -1.25, -0.08), (-0.28, -0.58, 0.05), (-0.42, -0.12, 0.12), 0.025),
            ((0.04, -1.25, -0.10), (0.28, -0.85, -0.02), (0.48, -0.46, 0.02), 0.024),
        ]:
            p, c = build_stem(self.rng, p0, p1, p2, radius=r)
            pts_parts.append(p)
            col_parts.append(c)

        # 5. Pointed leaves
        for base, direction, length, width in [
            ((0.02, -1.05, -0.04), (0.72, 0.42, 0.20), 0.92, 0.13),
            ((0.00, -0.92, -0.02), (-0.75, 0.35, 0.24), 0.85, 0.12),
            ((0.10, 0.18, -0.02), (0.78, 0.38, 0.12), 0.72, 0.11),
            ((0.12, 0.24, -0.04), (-0.68, 0.45, 0.10), 0.66, 0.10),
            ((0.30, -0.78, 0.00), (0.70, 0.64, 0.18), 0.76, 0.11),
            ((-0.18, -0.68, 0.04), (-0.74, -0.12, 0.28), 0.74, 0.11),
        ]:
            p, c = build_leaf(self.rng, base, direction, length, width)
            pts_parts.append(p)
            col_parts.append(c)

        self.points = np.vstack(pts_parts).astype(np.float32)
        self.colors = np.vstack(col_parts).astype(np.float32)

        # Precompute normalized smoke coordinate grid (at half-res for speed)
        sw, sh = int(width // 2), int(height // 2)
        self.smoke_size = (sw, sh)
        sx = np.linspace(-1.0, 1.0, num=sw, dtype=np.float32)
        sy = np.linspace(-1.0, 1.0, num=sh, dtype=np.float32)
        self.sx, self.sy = np.meshgrid(sx, sy)

        # Precompute CRT scanline mask (every 3rd row darker, soft sine modulation)
        yy = np.arange(height, dtype=np.float32)[:, None, None]
        self.scanline_mask = (0.52 + 0.48 * np.cos(yy * (TAU / 3.0))).astype(np.float32)

        # Twinkling 4-point star sparkles
        n_stars = 26
        self.star_x = self.rng.uniform(0.06, 0.94, size=n_stars).astype(np.float32)
        self.star_y = self.rng.uniform(0.06, 0.94, size=n_stars).astype(np.float32)
        self.star_phase = self.rng.uniform(0.0, TAU, size=n_stars).astype(np.float32)
        self.star_speed = self.rng.uniform(1.4, 3.2, size=n_stars).astype(np.float32)
        self.star_size = self.rng.integers(3, 7, size=n_stars)

    def _render_smoke(self, seconds: float) -> np.ndarray:
        """Render flowing pink/magenta smoke veils and wisps at half resolution."""
        x = self.sx
        y = self.sy
        t = seconds * 0.75

        # Organic swirling wave field
        warp_x = x + 0.18 * np.sin(y * 3.1 + t * 0.9) + 0.08 * np.cos(y * 6.2 - t * 1.3)
        wave = 0.5 + 0.5 * np.sin(warp_x * 4.4 - y * 2.6 - t * 1.4)
        b = warp_x * 7.5 + y * 4.0 - t * 2.1

        radial = np.exp(-((x * 0.78) ** 2 + ((y + 0.02) * 0.68) ** 2) * 0.72)
        veil = smoothstep(0.38, 0.92, wave)
        edge = np.exp(-(((wave - 0.55) / 0.10) ** 2))
        wisp = (0.25 + 0.75 * veil) * (np.clip(0.5 + 0.5 * np.cos(b), 0.0, 1.0) ** 2.6)

        strength = radial * (0.36 * veil + 0.52 * edge + 0.55 * wisp + 0.08)
        smoke_col = np.array([0.48, 0.18, 0.36], dtype=np.float32)
        crest_col = np.array([0.85, 0.52, 0.72], dtype=np.float32)
        rgb = (smoke_col[None, None, :] + crest_col[None, None, :] * np.minimum(0.7 * wisp, 0.5)[:, :, None]) * strength[:, :, None]
        return np.clip(rgb, 0.0, 1.0)

    def render_frame(self, seconds: float) -> Image.Image:
        """Render a single RGB PIL Image for the given timestamp in seconds."""
        w, h = self.width, self.height
        loop_seconds = 8.0
        phase = TAU * (seconds / loop_seconds)

        # Gentle 3D roll & sway
        roll = math.radians(4.5) * math.sin(phase + 0.9)
        sway = math.radians(10.0) * math.sin(phase)
        pitch = math.radians(3.0) * math.cos(phase * 0.5)
        turn = (
            rotation_matrix((0.0, 0.0, 1.0), roll)
            @ rotation_matrix((0.0, 1.0, 0.0), sway)
            @ rotation_matrix((1.0, 0.0, 0.0), pitch)
        )

        rot_pts = self.points @ turn.T

        # Perspective projection
        cam_z = 3.1
        z_depth = cam_z - rot_pts[:, 2]
        valid = z_depth > 0.3
        rot_pts = rot_pts[valid]
        cols = self.colors[valid]
        z_depth = z_depth[valid]

        scale = min(w, h) * 0.96
        px = np.rint(w * 0.5 + (rot_pts[:, 0] / z_depth) * scale).astype(np.int32)
        py = np.rint(h * 0.52 - (rot_pts[:, 1] / z_depth) * scale).astype(np.int32)

        in_bounds = (px >= 0) & (px < w) & (py >= 0) & (py < h)
        px = px[in_bounds]
        py = py[in_bounds]
        cols = cols[in_bounds]
        z_depth = z_depth[in_bounds]

        # Painter's order (far to near) so foreground petals occlude background
        order = np.argsort(-z_depth)
        px = px[order]
        py = py[order]
        cols = cols[order]

        # Start with wispy smoke background upsampled smoothly
        smoke_small = Image.fromarray((self._render_smoke(seconds) * 255.0).astype(np.uint8), mode="RGB")
        smoke_full = smoke_small.resize((w, h), resample=Image.Resampling.BILINEAR)
        canvas = np.asarray(smoke_full, dtype=np.float32) / 255.0

        # Splat 3D points onto canvas (painter's order overwrites background stems cleanly)
        canvas[py, px] = cols
        px_r = np.minimum(px + 1, w - 1)
        canvas[py, px_r] = np.maximum(canvas[py, px_r], cols * 0.85)

        # Twinkling 4-point sparkles
        for i in range(len(self.star_x)):
            twinkle = 0.5 + 0.5 * math.sin(seconds * float(self.star_speed[i]) + float(self.star_phase[i]))
            if twinkle < 0.25:
                continue
            sx = int(self.star_x[i] * w)
            sy = int(self.star_y[i] * h)
            rad = int(self.star_size[i])
            bright = twinkle * 0.95
            for d in range(-rad, rad + 1):
                falloff = bright * (1.0 - abs(d) / (rad + 1.0))
                if 0 <= sx + d < w:
                    canvas[sy, sx + d] = np.maximum(canvas[sy, sx + d], falloff)
                if 0 <= sy + d < h:
                    canvas[sy + d, sx] = np.maximum(canvas[sy + d, sx], falloff)

        # Apply CRT horizontal scanlines
        scanlined = canvas * self.scanline_mask
        base_img = Image.fromarray(np.clip(scanlined * 255.0, 0, 255).astype(np.uint8), mode="RGB")

        # Additive Gaussian bloom for authentic glowing CRT feel
        glow = base_img.filter(ImageFilter.GaussianBlur(radius=6.0))
        glow_arr = np.asarray(glow, dtype=np.float32)
        base_arr = np.asarray(base_img, dtype=np.float32)
        final_arr = np.clip(base_arr + glow_arr * 0.85, 0.0, 255.0).astype(np.uint8)
        return Image.fromarray(final_arr, mode="RGB")


def run_viewer(scene: GlowingLiliesScene) -> None:
    """Open a Tkinter window playing the glowing lilies animation in real time."""
    root = tk.Tk()
    root.title("Glowing Lilies")
    root.configure(bg="black")
    root.resizable(False, False)

    label = tk.Label(root, bg="black", borderwidth=0)
    label.pack()

    state = {"t": 0.0, "photo": None}
    dt = 1.0 / 24.0

    def tick() -> None:
        img = scene.render_frame(state["t"])
        photo = ImageTk.PhotoImage(img)
        state["photo"] = photo
        label.configure(image=photo)
        state["t"] += dt
        root.after(int(dt * 1000), tick)

    root.bind("<Escape>", lambda _e: root.destroy())
    tick()
    root.mainloop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Render glowing 3D CRT lilies.")
    parser.add_argument("--save-frame", type=str, default="", help="Save a single PNG frame and exit.")
    parser.add_argument("--time", type=float, default=1.2, help="Timestamp (seconds) for --save-frame.")
    args = parser.parse_args()

    scene = GlowingLiliesScene(width=420, height=520)
    if args.save_frame:
        img = scene.render_frame(args.time)
        img.save(args.save_frame)
        print(f"Saved frame to {args.save_frame}")
    else:
        run_viewer(scene)


if __name__ == "__main__":
    main()
