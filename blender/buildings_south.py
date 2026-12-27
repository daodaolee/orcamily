#!/usr/bin/env python3
"""
Orcamily v0.4 Lane C — South 3 Sculpted Buildings Generator (Blender 5.3.1).

Builds 3 cozy, handcrafted low-poly courtyard buildings matching `studio-av.glb` craft & palette:
  - `bldg_bot-12` (warm-paw-cabin): warm cedar pet cabin w/ overhanging shingled roof,
      ridge beam, recessed arched plank door, paw-crest awning & porch steps, brick side chimney,
      warm recessed windows + flower box & garden rail.
  - `bldg_bot-8`  (granary-library): cozy round thatched bakery/ramen hut w/ multi-tier
      scalloped ochre thatch dome/brim, vertical dark timber ribs, recessed counter window +
      wooden shelf awning & bowls/loaves, stout oven chimney, rounded arched doorway & crates.
  - `bldg_bot-7`  (letter-pavilion): scholarly hexagonal writing pavilion w/ upturned
      double-tier dark-slate flying eaves & crisp fascia, 6 dark timber columns on stone bases,
      open wooden lattice panels w/ warm backlit screens, raised hexagonal stone plinth & steps,
      interior calligraphy scroll table & hanging scholar lantern.

Shared GLB Contract:
  - Root Empty names: `bldg_bot-12`, `bldg_bot-8`, `bldg_bot-7`, each at local (0, 0, 0)
  - Grounded at y = 0 with base plinth skirt extending to y = -0.22; front door faces +Z (glTF)
  - Shared matte vertex-color material `BuildingMat` (roughness 0.78) for opaque geometry
  - Shared glowing window material `WindowGlass` (soft celadon base + warm amber #ffd599 emissive)
  - Output: `assets/models/buildings-south.glb` (strictly < 600 KiB)
  - Visual preview: `tmp/south-preview.png` (or `ORCAMILY_SOUTH_PREVIEW` env var)

Run:
  /opt/homebrew/bin/blender --background --python blender/buildings_south.py
"""

from __future__ import annotations

import math
import os
from pathlib import Path
from typing import Callable, Sequence

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_GLB = ROOT_DIR / "assets" / "models" / "buildings-south.glb"
PREVIEW_PNG = Path(os.environ.get("ORCAMILY_SOUTH_PREVIEW", str(ROOT_DIR / "tmp" / "south-preview.png")))


# ---------------------------------------------------------------------------
# Coordinate & Color Utilities
# Three.js (Y-up, +Z forward) -> Blender (Z-up, -Y forward) so export_yup=True
# lands every vertex, normal, and front door cleanly facing +Z in glTF!
# ---------------------------------------------------------------------------


def t2b(x: float, y: float, z: float) -> Vector:
    return Vector((float(x), float(-z), float(y)))


def b2t(v: Vector) -> Vector:
    return Vector((float(v.x), float(v.z), float(-v.y)))


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(hex_val: int) -> tuple[float, float, float]:
    r = ((hex_val >> 16) & 0xFF) / 255.0
    g = ((hex_val >> 8) & 0xFF) / 255.0
    b = (hex_val & 0xFF) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def hex_to_linear_rgba(hex_val: int, shade: float = 1.0) -> tuple[float, float, float, float]:
    rl, gl, bl = hex_to_linear_rgb(hex_val)
    return (
        max(0.0, min(1.0, rl * shade)),
        max(0.0, min(1.0, gl * shade)),
        max(0.0, min(1.0, bl * shade)),
        1.0,
    )


def lerp_rgb(
    c0: tuple[float, float, float],
    c1: tuple[float, float, float],
    t: float,
) -> tuple[float, float, float]:
    u = max(0.0, min(1.0, t))
    return (
        c0[0] + (c1[0] - c0[0]) * u,
        c0[1] + (c1[1] - c0[1]) * u,
        c0[2] + (c1[2] - c0[2]) * u,
    )


def clear_scene() -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for col in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for block in list(col):
            if block.users == 0:
                col.remove(block)


# ---------------------------------------------------------------------------
# Shared Materials (GLB Contract)
# ---------------------------------------------------------------------------


def make_building_material() -> bpy.types.Material:
    mat = bpy.data.materials.new(name="BuildingMat")
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Metallic"].default_value = 0.04

    vc_node = nodes.new("ShaderNodeVertexColor")
    vc_node.layer_name = "Col"

    links.new(vc_node.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat


def make_window_glass_material() -> bpy.types.Material:
    """
    Shared `WindowGlass` material:
    Soft celadon base (#CBE5DC) + warm amber emissive (#FFD599) so Three.js
    drives day/night emissiveIntensity uniformly across all glowing windows!
    """
    mat = bpy.data.materials.new(name="WindowGlass")
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(0xCBE5DC)
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Emission Color"].default_value = hex_to_linear_rgba(0xFFD599)
    bsdf.inputs["Emission Strength"].default_value = 0.95

    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat


# ---------------------------------------------------------------------------
# Architectural Sculpting BMesh Builder (Three.js Coordinate Space)
# ---------------------------------------------------------------------------


class ArchBuilder:
    """
    Builds crisp, beveled, handcrafted low-poly architectural meshes in Three.js
    coordinates (Y-up, +Z front), storing per-vertex linear RGBA colors for
    compact POINT-domain vertex colors with zero bleeding between distinct parts.
    """

    def __init__(self, use_vcol: bool = True) -> None:
        self.bm = bmesh.new()
        self.use_vcol = use_vcol
        self.vcol_layer = self.bm.verts.layers.float_color.new("VColTmp") if use_vcol else None

    def _merge_tmp(
        self,
        tmp: bmesh.types.BMesh,
        center: tuple[float, float, float],
        rot_euler_xyz: tuple[float, float, float],
        rgba_or_fn: tuple[float, float, float, float]
        | Callable[[Vector], tuple[float, float, float, float]],
        smooth: bool = False,
    ) -> None:
        rot = Euler(rot_euler_xyz, "XYZ").to_matrix()
        offset = Vector(center)
        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))

        vmap: dict[int, bmesh.types.BMVert] = {}
        for v in tmp.verts:
            p3 = rot @ v.co + offset
            nv = self.bm.verts.new(t2b(p3.x, p3.y, p3.z))
            if self.vcol_layer is not None:
                nv[self.vcol_layer] = rgba_or_fn(p3) if callable(rgba_or_fn) else rgba_or_fn
            vmap[v.index] = nv

        for f in tmp.faces:
            verts = [vmap[v.index] for v in f.verts]
            try:
                nf = self.bm.faces.new(verts)
                nf.smooth = smooth
            except ValueError:
                pass

    def add_box(
        self,
        center: tuple[float, float, float],
        size: tuple[float, float, float],
        hex_color: int,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
        bevel_segs: int = 1,
        smooth: bool = False,
        shade: float = 1.0,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
        if bevel > 1e-5:
            max_b = min(size[0], size[1], size[2]) * 0.42
            bmesh.ops.bevel(
                tmp,
                geom=list(tmp.edges),
                offset=min(bevel, max_b),
                segments=max(1, bevel_segs),
                profile=0.5,
                affect="EDGES",
            )
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_to_linear_rgba(hex_color, shade), smooth)
        tmp.free()

    def add_cylinder(
        self,
        center: tuple[float, float, float],
        r_bottom: float,
        r_top: float,
        height: float,
        segments: int,
        hex_color: int,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        smooth: bool = False,
        shade: float = 1.0,
        cap_ends: bool = True,
    ) -> None:
        """Creates a Y-axis cylinder/frustum/cone in Three.js space."""
        tmp = bmesh.new()
        # create_cone builds along Z in local tmp; rotate -90 deg around X -> aligns with +Y!
        bmesh.ops.create_cone(
            tmp,
            cap_ends=cap_ends,
            cap_tris=False,
            segments=segments,
            radius1=max(0.0005, r_bottom),
            radius2=max(0.0005, r_top),
            depth=height,
        )
        m_z2y = Euler((-math.pi * 0.5, 0.0, 0.0), "XYZ").to_matrix()
        for v in tmp.verts:
            v.co = m_z2y @ v.co
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_to_linear_rgba(hex_color, shade), smooth)
        tmp.free()

    def add_sphere(
        self,
        center: tuple[float, float, float],
        radii: tuple[float, float, float],
        u_segs: int,
        v_segs: int,
        hex_color: int,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        smooth: bool = True,
        shade: float = 1.0,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=u_segs, v_segments=v_segs, radius=1.0)
        for v in tmp.verts:
            v.co.x *= radii[0]
            v.co.y *= radii[1]
            v.co.z *= radii[2]
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_to_linear_rgba(hex_color, shade), smooth)
        tmp.free()

    def add_loft(
        self,
        rings: list[list[tuple[float, float, float]]],
        ring_colors: list[int | tuple[float, float, float, float]] | int,
        cap_start: bool = True,
        cap_end: bool = True,
        smooth: bool = False,
        vert_rgba_fn: Callable[[Vector, int, int], tuple[float, float, float, float]] | None = None,
    ) -> None:
        """
        Lofts closed rings in Three.js space into a manifold sub-mesh with
        consistent outward-facing normals recalculated locally.
        """
        tmp = bmesh.new()
        tmp_vcol = tmp.verts.layers.float_color.new("TmpCol")

        bm_rings: list[list[bmesh.types.BMVert]] = []
        for r_idx, ring in enumerate(rings):
            c_spec = (
                ring_colors[min(r_idx, len(ring_colors) - 1)]
                if isinstance(ring_colors, list)
                else ring_colors
            )
            base_rgba = hex_to_linear_rgba(c_spec) if isinstance(c_spec, int) else c_spec
            row: list[bmesh.types.BMVert] = []
            for v_idx, (x, y, z) in enumerate(ring):
                nv = tmp.verts.new(Vector((x, y, z)))
                nv[tmp_vcol] = (
                    vert_rgba_fn(Vector((x, y, z)), r_idx, v_idx)
                    if vert_rgba_fn is not None
                    else base_rgba
                )
                row.append(nv)
            bm_rings.append(row)

        n_seg = len(bm_rings[0])
        for r_idx in range(len(bm_rings) - 1):
            r0 = bm_rings[r_idx]
            r1 = bm_rings[r_idx + 1]
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    tmp.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
                except ValueError:
                    pass

        if cap_start and n_seg >= 3:
            cx = sum(p[0] for p in rings[0]) / n_seg
            cy = sum(p[1] for p in rings[0]) / n_seg
            cz = sum(p[2] for p in rings[0]) / n_seg
            cv = tmp.verts.new(Vector((cx, cy, cz)))
            c0 = ring_colors[0] if isinstance(ring_colors, list) else ring_colors
            base0 = hex_to_linear_rgba(c0) if isinstance(c0, int) else c0
            cv[tmp_vcol] = (
                vert_rgba_fn(Vector((cx, cy, cz)), 0, 0) if vert_rgba_fn is not None else base0
            )
            r0 = bm_rings[0]
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    tmp.faces.new((cv, r0[ni], r0[i]))
                except ValueError:
                    pass

        if cap_end and n_seg >= 3:
            cx = sum(p[0] for p in rings[-1]) / n_seg
            cy = sum(p[1] for p in rings[-1]) / n_seg
            cz = sum(p[2] for p in rings[-1]) / n_seg
            cv = tmp.verts.new(Vector((cx, cy, cz)))
            c1 = ring_colors[-1] if isinstance(ring_colors, list) else ring_colors
            base1 = hex_to_linear_rgba(c1) if isinstance(c1, int) else c1
            cv[tmp_vcol] = (
                vert_rgba_fn(Vector((cx, cy, cz)), len(rings) - 1, 0)
                if vert_rgba_fn is not None
                else base1
            )
            rn = bm_rings[-1]
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    tmp.faces.new((cv, rn[i], rn[ni]))
                except ValueError:
                    pass

        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))

        vmap: dict[int, bmesh.types.BMVert] = {}
        for v in tmp.verts:
            nv = self.bm.verts.new(t2b(v.co.x, v.co.y, v.co.z))
            if self.vcol_layer is not None:
                c = v[tmp_vcol]
                nv[self.vcol_layer] = (c[0], c[1], c[2], c[3])
            vmap[v.index] = nv

        for f in tmp.faces:
            try:
                nf = self.bm.faces.new([vmap[v.index] for v in f.verts])
                nf.smooth = smooth
            except ValueError:
                pass
        tmp.free()

    def add_prism_xy(
        self,
        poly_xy: list[tuple[float, float]],
        z_front: float,
        z_back: float,
        hex_color: int,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        center: tuple[float, float, float] = (0.0, 0.0, 0.0),
        smooth: bool = False,
        shade: float = 1.0,
    ) -> None:
        """Extrudes a 2D polygon in the XY plane from z_back to z_front (great for gable walls & arches!)."""
        ring_back = [(x, y, z_back) for (x, y) in poly_xy]
        ring_front = [(x, y, z_front) for (x, y) in poly_xy]
        rot = Euler(rot_euler_xyz, "XYZ").to_matrix()
        off = Vector(center)

        def xform(ring: list[tuple[float, float, float]]) -> list[tuple[float, float, float]]:
            out = []
            for p in ring:
                wp = rot @ Vector(p) + off
                out.append((wp.x, wp.y, wp.z))
            return out

        rgba = hex_to_linear_rgba(hex_color, shade)
        self.add_loft([xform(ring_back), xform(ring_front)], [rgba, rgba], cap_start=True, cap_end=True, smooth=smooth)

    def add_beam_between(
        self,
        p0: tuple[float, float, float] | Vector,
        p1: tuple[float, float, float] | Vector,
        width: float,
        height: float,
        hex_color: int,
        extend: float = 0.0,
        shade: float = 1.0,
    ) -> None:
        """Creates a rectangular beam aligned EXACTLY from p0 to p1 in Three.js space (zero Euler sign bugs!)."""
        v0 = Vector(p0)
        v1 = Vector(p1)
        delta = v1 - v0
        length = delta.length
        if length < 1e-6:
            return
        fwd = delta / length
        up_ref = Vector((0.0, 1.0, 0.0)) if abs(fwd.y) < 0.96 else Vector((1.0, 0.0, 0.0))
        right = up_ref.cross(fwd).normalized()
        up = fwd.cross(right).normalized()
        mid = (v0 + v1) * 0.5
        total_len = length + extend

        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        basis = Matrix((
            (right.x, up.x, fwd.x),
            (right.y, up.y, fwd.y),
            (right.z, up.z, fwd.z),
        ))
        for v in tmp.verts:
            p_loc = Vector((v.co.x * width, v.co.y * height, v.co.z * total_len))
            v.co = basis @ p_loc
        self._merge_tmp(tmp, (mid.x, mid.y, mid.z), (0.0, 0.0, 0.0), hex_to_linear_rgba(hex_color, shade), smooth=False)
        tmp.free()

    def to_object(
        self,
        name: str,
        material: bpy.types.Material,
        parent: bpy.types.Object,
    ) -> bpy.types.Object:
        # Remove any tiny degenerate faces
        deg = [f for f in self.bm.faces if f.calc_area() < 1e-9]
        if deg:
            bmesh.ops.delete(self.bm, geom=deg, context="FACES_ONLY")

        mesh = bpy.data.meshes.new(name + "_mesh")
        self.bm.to_mesh(mesh)
        self.bm.free()

        if self.use_vcol:
            tmp_attr = mesh.color_attributes.get("VColTmp")
            rgba_cache: list[tuple[float, float, float, float]] = []
            if tmp_attr is not None and tmp_attr.domain == "POINT":
                for i in range(len(mesh.vertices)):
                    c = tmp_attr.data[i].color
                    rgba_cache.append((c[0], c[1], c[2], c[3]))
                mesh.color_attributes.remove(tmp_attr)
            else:
                rgba_cache = [(1.0, 1.0, 1.0, 1.0)] * len(mesh.vertices)

            col_attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
            for i, rgba in enumerate(rgba_cache):
                col_attr.data[i].color = rgba
            mesh.color_attributes.active_color_index = 0
            mesh.color_attributes.render_color_index = 0

        mesh.materials.append(material)
        mesh.update()

        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.parent = parent
        obj.location = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
        return obj


# ---------------------------------------------------------------------------
# Architectural Hemisphere Vertex AO Baker
# ---------------------------------------------------------------------------


def fibonacci_hemisphere_dirs(samples: int = 24) -> list[Vector]:
    dirs: list[Vector] = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(samples):
        z = (i + 0.5) / samples
        r = math.sqrt(max(0.0, 1.0 - z * z))
        th = golden * i
        dirs.append(Vector((math.cos(th) * r, math.sin(th) * r, z * 0.85 + 0.15)).normalized())
    return dirs


def bake_architectural_ao(
    shell_obj: bpy.types.Object,
    occluders: Sequence[bpy.types.Object],
    min_ao: float = 0.66,
    max_dist: float = 0.95,
    ground_y_three: float = 0.0,
) -> tuple[float, float]:
    """
    Bakes warm architectural ambient occlusion into `shell_obj`'s `Col` vertex
    color attribute. Keeps crevice depth cozy (`min_ao ~ 0.66`) and never
    blackens below-ground plinth skirts.
    """
    bpy.context.view_layer.update()
    all_verts: list[Vector] = []
    all_tris: list[tuple[int, int, int]] = []
    for obj in occluders:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        m = obj.data
        m.calc_loop_triangles()
        base = len(all_verts)
        for v in m.vertices:
            all_verts.append(mw @ v.co)
        for tri in m.loop_triangles:
            all_tris.append((base + tri.vertices[0], base + tri.vertices[1], base + tri.vertices[2]))

    bvh = BVHTree.FromPolygons(all_verts, all_tris) if all_tris else None
    hemi_dirs = fibonacci_hemisphere_dirs(24)

    mesh = shell_obj.data
    col_attr = mesh.color_attributes.get("Col")
    if col_attr is None or bvh is None:
        return (1.0, 1.0)

    mw = shell_obj.matrix_world
    n_mat = mw.to_3x3().inverted_safe().transposed()
    obs_min, obs_max = 1.0, 0.0

    for idx, v in enumerate(mesh.vertices):
        wp = mw @ v.co
        wn = (n_mat @ v.normal).normalized()
        if wn.length < 1e-6:
            wn = Vector((0.0, 0.0, 1.0))

        # Tangent frame around wn
        ref = Vector((0.0, 0.0, 1.0)) if abs(wn.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        u_ax = ref.cross(wn).normalized()
        v_ax = wn.cross(u_ax).normalized()

        # Soft ground skirt shading for y < 0 (Blender z < 0) without crushing to black
        if wp.z < ground_y_three - 0.01:
            ao = max(min_ao + 0.08, 0.88 + wp.z * 0.6)
        else:
            hits = 0.0
            origin = wp + wn * 0.008
            for hd in hemi_dirs:
                ray_d = (u_ax * hd.x + v_ax * hd.y + wn * hd.z).normalized()
                loc, _, _, dist = bvh.ray_cast(origin, ray_d, max_dist)
                if loc is not None:
                    hits += 1.0 - (dist / max_dist) * 0.55
                elif ray_d.z < -0.05 and wp.z > ground_y_three + 0.01:
                    t_g = (ground_y_three - wp.z) / ray_d.z
                    if 0.0 < t_g < max_dist:
                        hits += 0.45 * (1.0 - t_g / max_dist)
            occ = hits / len(hemi_dirs)
            ao = max(min_ao, min(1.0, 1.0 - occ * 0.44))

        obs_min = min(obs_min, ao)
        obs_max = max(obs_max, ao)

        c = col_attr.data[idx].color
        col_attr.data[idx].color = (c[0] * ao, c[1] * ao, c[2] * ao, c[3])

    mesh.update()
    return (obs_min, obs_max)


# ---------------------------------------------------------------------------
# Building 1: warm-paw-cabin (`bldg_bot-12` — Warm Timber Cabin)
# ---------------------------------------------------------------------------


def build_daoqi_cabin(
    building_mat: bpy.types.Material,
    window_mat: bpy.types.Material,
) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    root = bpy.data.objects.new("bldg_bot-12", None)
    bpy.context.collection.objects.link(root)
    root.location = (0.0, 0.0, 0.0)

    sh = ArchBuilder(use_vcol=True)
    wg = ArchBuilder(use_vcol=False)

    # Cozy palette matching studio-av & buildings.ts warm-paw-cabin
    STONE_DARK = 0x8E9790
    STONE_MID = 0xA8B1A9
    STONE_TOP = 0xBFC6BE
    PINE_WALL = 0xDDB789
    PINE_LOG = 0xC99C6B
    PINE_PALE = 0xEFE3CC
    TIMBER_DARK = 0x563B28
    TIMBER_MED = 0x7A5437
    DOOR_WOOD = 0x6A442A
    CEDAR_A = 0xA95436
    CEDAR_B = 0xBC623E
    CEDAR_C = 0x94462B
    BRICK_A = 0xA64E3A
    BRICK_B = 0xBA5D47
    BRICK_CAP = 0x7A7F7C
    FENCE_CREAM = 0xEAE0CA
    BRASS = 0xE2BA6F
    IRON_DARK = 0x2F3439
    LEAF_SAGE = 0x5A845C
    FLOWER_WARM = 0xE79B58

    # 1. Chamfered Octagonal Bluestone Terrace Plinth (skirt y = -0.22 .. top y = +0.13)
    plinth_pts = [
        (-1.12, -1.04),
        (1.12, -1.04),
        (1.36, -0.76),
        (1.36, 0.78),
        (1.08, 1.12),
        (-1.08, 1.12),
        (-1.36, 0.78),
        (-1.36, -0.76),
    ]
    plinth_rings = [
        [(x * 1.04, -0.22, z * 1.04) for (x, z) in plinth_pts],
        [(x * 1.01, 0.08, z * 1.01) for (x, z) in plinth_pts],
        [(x, 0.13, z) for (x, z) in plinth_pts],
    ]
    sh.add_loft(plinth_rings, [STONE_DARK, STONE_MID, STONE_TOP])
    # Stone coping collar at y=0.115
    coping_rings = [
        [(x * 1.025, 0.085, z * 1.025) for (x, z) in plinth_pts],
        [(x * 1.02, 0.132, z * 1.02) for (x, z) in plinth_pts],
    ]
    sh.add_loft(coping_rings, [STONE_DARK, STONE_MID], cap_start=False, cap_end=False)

    # 2. Cabin Main Timber Core (walls y = 0.13 .. 1.16, footprint x=[-0.80..+0.80], z=[-0.67..+0.53])
    # Core front face stops cleanly at z=+0.53 (35mm behind recessed front door z_front=0.565 -> zero door z-fight!)
    sh.add_box((0.0, 0.645, -0.07), (1.56, 1.03, 1.20), PINE_WALL)
    # Front-left wall face pier
    sh.add_box((-0.44, 0.645, 0.59), (0.68, 1.03, 0.12), PINE_WALL)
    # Front-right wall face pier
    sh.add_box((0.63, 0.645, 0.59), (0.30, 1.03, 0.12), PINE_WALL)
    # Front wall lintel above recessed doorway
    sh.add_box((0.19, 1.055, 0.59), (0.60, 0.21, 0.12), PINE_WALL)

    # Horizontal warm cedar clapboard / log bands along all 4 sides + protruding notched corner log ends!
    for idx_b, by in enumerate([0.26, 0.48, 0.70, 0.92, 1.10]):
        col_b = PINE_LOG if idx_b % 2 == 0 else PINE_WALL
        for sx in (-0.79, 0.79):
            sh.add_box((sx, by, -0.02), (0.045, 0.06, 1.38), col_b)
        sh.add_box((0.0, by, -0.68), (1.68, 0.06, 0.045), col_b)
        for cx in (-0.82, 0.82):
            for cz in (-0.67, 0.62):
                sh.add_cylinder(
                    (cx, by, cz),
                    0.044,
                    0.044,
                    0.14,
                    6,
                    TIMBER_MED if idx_b % 2 == 0 else PINE_LOG,
                    rot_euler_xyz=(0.0, 0.0, math.pi * 0.5),
                    smooth=True,
                )

    # Heavy dark timber corner posts & base/top timber sill plates
    for cx in (-0.78, 0.78):
        for cz in (-0.66, 0.63):
            sh.add_box((cx, 0.645, cz), (0.095, 1.05, 0.095), TIMBER_DARK)
    sh.add_box((0.0, 0.165, -0.01), (1.66, 0.08, 1.38), TIMBER_DARK)
    sh.add_box((0.0, 1.14, -0.01), (1.66, 0.075, 1.38), TIMBER_DARK)

    # Front & Back Triangular Gable End Walls (cream plaster infill + half-timber struts)
    gable_poly = [(-0.78, 1.15), (0.78, 1.15), (0.0, 1.78)]
    sh.add_prism_xy(gable_poly, z_front=0.635, z_back=0.56, hex_color=PINE_PALE)
    sh.add_prism_xy(gable_poly, z_front=-0.58, z_back=-0.665, hex_color=PINE_PALE)
    # Gable timber king-post & collar beam on front and rear
    for gz in (0.645, -0.675):
        sh.add_box((0.0, 1.46, gz), (0.075, 0.56, 0.04), TIMBER_DARK)
        sh.add_box((0.0, 1.24, gz), (1.36, 0.065, 0.045), TIMBER_DARK)
        for sx in (-1.0, 1.0):
            sh.add_box(
                (sx * 0.28, 1.36, gz),
                (0.055, 0.34, 0.035),
                TIMBER_DARK,
                rot_euler_xyz=(0.0, 0.0, sx * 0.52),
            )

    # Small glowing round attic window tucked under front gable peak (cleanly stepped >= 18mm beyond gable truss!)
    sh.add_cylinder((0.0, 1.43, 0.668), 0.148, 0.148, 0.036, 12, TIMBER_DARK, rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0), smooth=True)
    wg.add_cylinder((0.0, 1.43, 0.692), 0.112, 0.112, 0.022, 12, 0xCBE5DC, rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0), smooth=True)
    sh.add_box((0.0, 1.43, 0.712), (0.22, 0.024, 0.018), TIMBER_DARK)
    sh.add_box((0.0, 1.43, 0.708), (0.024, 0.22, 0.016), TIMBER_DARK)

    # 3. Overhanging Layered Cedar Shingle Pitched Roof + Ridge Beam + Exposed Rafters
    roof_pitch = 0.665  # ~38 deg cozy alpine pitch
    roof_len_z = 1.88   # generous +Z / -Z overhang
    for side in (-1.0, 1.0):
        sh.add_box(
            (side * 0.50, 1.44, 0.0),
            (1.24, 0.065, roof_len_z),
            TIMBER_DARK,
            rot_euler_xyz=(0.0, 0.0, -side * roof_pitch),
        )
        # 5 overlapping stepped cedar shingle courses per roof slope for rich sculpted relief!
        for course in range(5):
            u = course / 4.0
            dist_down = 0.14 + u * 0.94
            sx = side * (dist_down * math.cos(roof_pitch) + 0.045 * math.sin(roof_pitch))
            sy = 1.80 - dist_down * math.sin(roof_pitch) + 0.045 * math.cos(roof_pitch)
            col_c = (CEDAR_A, CEDAR_B, CEDAR_C)[course % 3]
            sh.add_box(
                (sx, sy, 0.0),
                (0.285, 0.052, roof_len_z + 0.02 * (course % 2)),
                col_c,
                rot_euler_xyz=(0.0, 0.0, -side * (roof_pitch - 0.045)),
            )

        # Exposed carved eave rafter tails underneath the side eaves
        for rz in (-0.70, -0.24, 0.24, 0.70):
            sh.add_box(
                (side * 0.88, 1.08, rz),
                (0.28, 0.055, 0.06),
                TIMBER_MED,
                rot_euler_xyz=(0.0, 0.0, -side * roof_pitch),
            )

        # Crisp front & rear bargeboards framing the gable overhang
        for bz in (roof_len_z * 0.5 + 0.015, -roof_len_z * 0.5 - 0.015):
            sh.add_box(
                (side * 0.52, 1.465, bz),
                (1.28, 0.095, 0.055),
                TIMBER_DARK,
                rot_euler_xyz=(0.0, 0.0, -side * roof_pitch),
            )

    # Heavy carved ridge beam extending cleanly past front & back gables + terracotta ridge cap
    sh.add_box((0.0, 1.855, 0.0), (0.14, 0.125, roof_len_z + 0.18), TIMBER_DARK, bevel=0.012)
    sh.add_box((0.0, 1.915, 0.0), (0.10, 0.055, roof_len_z + 0.06), CEDAR_C)

    # 4. Cozy Recessed Front Door (+Z) + Paw-Crest Wooden Awning + Porch Steps
    door_x = 0.19
    sh.add_box((door_x - 0.26, 0.56, 0.61), (0.08, 0.86, 0.14), TIMBER_DARK)
    sh.add_box((door_x + 0.26, 0.56, 0.61), (0.08, 0.86, 0.14), TIMBER_DARK)
    sh.add_box((door_x, 0.99, 0.62), (0.64, 0.09, 0.16), TIMBER_DARK)
    sh.add_box((door_x, 0.55, 0.54), (0.44, 0.80, 0.05), DOOR_WOOD)
    for px_off in (-0.13, 0.0, 0.13):
        sh.add_box((door_x + px_off, 0.55, 0.568), (0.018, 0.76, 0.015), TIMBER_DARK)
    sh.add_box((door_x, 0.78, 0.572), (0.40, 0.05, 0.022), TIMBER_DARK)
    sh.add_box((door_x, 0.32, 0.572), (0.40, 0.05, 0.022), TIMBER_DARK)
    for hy in (0.76, 0.34):
        sh.add_box((door_x - 0.14, hy, 0.585), (0.14, 0.032, 0.012), IRON_DARK)
    sh.add_sphere((door_x + 0.15, 0.54, 0.595), (0.028, 0.028, 0.028), 6, 5, BRASS)

    # Cozy Glowing Doorway Mini-Window pane inside top of door (glass cleanly proud of door leaf & frame!)
    sh.add_box((door_x, 0.76, 0.576), (0.20, 0.18, 0.026), TIMBER_DARK)
    wg.add_box((door_x, 0.76, 0.594), (0.14, 0.12, 0.020), 0xCBE5DC)
    sh.add_box((door_x, 0.76, 0.612), (0.14, 0.016, 0.014), TIMBER_DARK)
    sh.add_box((door_x, 0.76, 0.608), (0.016, 0.12, 0.012), TIMBER_DARK)

    # Projecting Porch Timber Posts, Knee Braces, & Shingled Wooden Awning
    for px in (door_x - 0.38, door_x + 0.38):
        sh.add_box((px, 0.18, 1.03), (0.12, 0.10, 0.12), STONE_DARK)
        sh.add_box((px, 0.62, 1.03), (0.075, 0.82, 0.075), TIMBER_DARK)
        sh.add_box(
            (px, 0.92, 0.90),
            (0.05, 0.24, 0.05),
            TIMBER_MED,
            rot_euler_xyz=(0.75, 0.0, 0.0),
        )
    sh.add_box((door_x, 1.02, 1.03), (0.86, 0.075, 0.075), TIMBER_DARK)
    for side in (-1.0, 1.0):
        sh.add_box(
            (door_x + side * 0.24, 1.15, 0.86),
            (0.56, 0.06, 0.56),
            CEDAR_B if side > 0 else CEDAR_A,
            rot_euler_xyz=(0.0, 0.0, -side * 0.42),
        )
    sh.add_box((door_x, 1.265, 0.86), (0.08, 0.07, 0.60), TIMBER_DARK)
    awn_gable = [(door_x - 0.40, 1.04), (door_x + 0.40, 1.04), (door_x, 1.24)]
    sh.add_prism_xy(awn_gable, z_front=1.10, z_back=1.02, hex_color=PINE_PALE)

    # Signature Carved Wooden Paw-Crest Medallion mounted proudly past porch awning eaves (z=1.14 -> medallion z=1.158!)
    paw_y = 1.115
    paw_z = 1.158
    sh.add_cylinder(
        (door_x, paw_y, paw_z),
        0.115,
        0.115,
        0.032,
        12,
        TIMBER_DARK,
        rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0),
        smooth=True,
    )
    sh.add_cylinder(
        (door_x, paw_y, paw_z + 0.020),
        0.095,
        0.095,
        0.026,
        12,
        PINE_PALE,
        rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0),
        smooth=True,
    )
    sh.add_sphere((door_x, paw_y - 0.024, paw_z + 0.038), (0.040, 0.030, 0.018), 8, 5, TIMBER_DARK)
    for tx, ty in [(-0.044, 0.014), (-0.016, 0.036), (0.016, 0.036), (0.044, 0.014)]:
        sh.add_sphere((door_x + tx, paw_y + ty, paw_z + 0.038), (0.016, 0.020, 0.016), 6, 5, TIMBER_DARK)

    # Two Warm Timber + Stone Porch Steps descending cleanly to y = 0.0 at +Z
    sh.add_box((door_x, 0.145, 0.86), (0.88, 0.04, 0.44), TIMBER_MED)
    sh.add_box((door_x, 0.095, 1.18), (0.86, 0.085, 0.24), PINE_LOG, bevel=0.01)
    sh.add_box((door_x, 0.035, 1.38), (0.94, 0.075, 0.24), STONE_TOP, bevel=0.01)

    # Cozy Front-Left Recessed Window + Wooden Flower Box (wall front is z=0.65; glass at z=0.668 inside frame to z=0.72!)
    wx, wy, wz = -0.44, 0.68, 0.65
    sh.add_box((wx, wy - 0.20, wz + 0.045), (0.48, 0.06, 0.11), TIMBER_DARK)
    sh.add_box((wx, wy + 0.20, wz + 0.045), (0.48, 0.06, 0.11), TIMBER_DARK)
    sh.add_box((wx - 0.21, wy, wz + 0.040), (0.06, 0.42, 0.10), TIMBER_DARK)
    sh.add_box((wx + 0.21, wy, wz + 0.040), (0.06, 0.42, 0.10), TIMBER_DARK)
    wg.add_box((wx, wy, wz + 0.018), (0.37, 0.35, 0.020), 0xCBE5DC)
    sh.add_box((wx, wy, wz + 0.042), (0.030, 0.36, 0.030), TIMBER_DARK)
    sh.add_box((wx, wy, wz + 0.042), (0.38, 0.030, 0.030), TIMBER_DARK)
    sh.add_box((wx, wy - 0.28, wz + 0.085), (0.44, 0.11, 0.13), TIMBER_MED)
    for fx, fcol in [(-0.13, LEAF_SAGE), (0.0, LEAF_SAGE), (0.13, LEAF_SAGE)]:
        sh.add_sphere((wx + fx, wy - 0.20, wz + 0.095), (0.075, 0.065, 0.065), 6, 5, fcol)
    for fx in (-0.09, 0.07):
        sh.add_sphere((wx + fx, wy - 0.17, wz + 0.125), (0.034, 0.034, 0.034), 6, 4, FLOWER_WARM)

    # 5. Warm Recessed Side Window on +X Wall with Shuttered Timber Cheeks (clears clapboard bands at x=0.8125 cleanly!)
    sx, sy, sz = 0.80, 0.68, -0.02
    sh.add_box((sx + 0.055, sy - 0.21, sz), (0.11, 0.06, 0.56), TIMBER_DARK)
    sh.add_box((sx + 0.055, sy + 0.21, sz), (0.11, 0.06, 0.56), TIMBER_DARK)
    sh.add_box((sx + 0.050, sy, sz - 0.25), (0.10, 0.44, 0.06), TIMBER_DARK)
    sh.add_box((sx + 0.050, sy, sz + 0.25), (0.10, 0.44, 0.06), TIMBER_DARK)
    wg.add_box((sx + 0.026, sy, sz), (0.020, 0.37, 0.46), 0xCBE5DC)
    sh.add_box((sx + 0.056, sy, sz), (0.030, 0.38, 0.032), TIMBER_DARK)
    sh.add_box((sx + 0.050, sy, sz), (0.024, 0.032, 0.46), TIMBER_DARK)
    for sh_z in (sz - 0.38, sz + 0.38):
        sh.add_box((sx + 0.042, sy, sh_z), (0.035, 0.40, 0.16), CEDAR_A)

    # 6. Sculpted Tapered Brick Side Chimney (-X side, rising through eave up to y = 2.18!)
    ch_x, ch_z = -0.84, -0.22
    sh.add_box((ch_x - 0.03, 0.44, ch_z), (0.36, 0.64, 0.52), STONE_MID, bevel=0.015)
    ch_rings = [
        [
            (ch_x - 0.18, 0.74, ch_z - 0.22),
            (ch_x + 0.14, 0.74, ch_z - 0.22),
            (ch_x + 0.14, 0.74, ch_z + 0.22),
            (ch_x - 0.18, 0.74, ch_z + 0.22),
        ],
        [
            (ch_x - 0.14, 1.92, ch_z - 0.17),
            (ch_x + 0.12, 1.92, ch_z - 0.17),
            (ch_x + 0.12, 1.92, ch_z + 0.17),
            (ch_x - 0.14, 1.92, ch_z + 0.17),
        ],
    ]
    sh.add_loft(ch_rings, [BRICK_A, BRICK_B])
    for idx_k, ky in enumerate([0.98, 1.28, 1.58, 1.82]):
        sh.add_box(
            (ch_x - 0.03, ky, ch_z + (0.04 if idx_k % 2 == 0 else -0.04)),
            (0.32, 0.065, 0.30),
            BRICK_B if idx_k % 2 == 0 else BRICK_A,
        )
    sh.add_box((ch_x - 0.01, 1.96, ch_z), (0.34, 0.075, 0.42), BRICK_CAP)
    sh.add_box((ch_x - 0.01, 2.025, ch_z), (0.38, 0.065, 0.46), STONE_TOP)
    sh.add_cylinder((ch_x - 0.01, 2.12, ch_z), 0.09, 0.075, 0.15, 8, CEDAR_A, smooth=True)
    sh.add_cylinder((ch_x - 0.01, 2.195, ch_z), 0.105, 0.105, 0.035, 8, CEDAR_C, smooth=True)

    # 7. Cozy Garden Picket Rail (front-left) + Stacked Firewood Logs (+X porch flank)
    sh.add_box((-0.76, 0.36, 0.99), (0.64, 0.05, 0.045), FENCE_CREAM)
    sh.add_box((-0.76, 0.22, 0.99), (0.64, 0.05, 0.045), FENCE_CREAM)
    for fx in (-1.02, -0.84, -0.66, -0.48):
        sh.add_box((fx, 0.29, 0.99), (0.072, 0.34, 0.058), FENCE_CREAM)

    for ly, lxs in [(0.19, [0.90, 1.00, 1.10]), (0.27, [0.95, 1.05])]:
        for lx in lxs:
            sh.add_cylinder(
                (lx, ly, 0.62),
                0.044,
                0.044,
                0.30,
                6,
                TIMBER_MED,
                rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0),
                smooth=True,
            )

    shell_obj = sh.to_object("bldg_bot-12_shell", building_mat, root)
    win_obj = wg.to_object("bldg_bot-12_windows", window_mat, root)
    bake_architectural_ao(shell_obj, [shell_obj, win_obj], min_ao=0.66, max_dist=0.95)
    return root, [shell_obj, win_obj]


# ---------------------------------------------------------------------------
# Building 2: granary-library (`bldg_bot-8` — Cozy Round Thatched Library / Bakery Hut)
# ---------------------------------------------------------------------------


def build_xiaochihuo_hut(
    building_mat: bpy.types.Material,
    window_mat: bpy.types.Material,
) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    root = bpy.data.objects.new("bldg_bot-8", None)
    bpy.context.collection.objects.link(root)
    root.location = (0.0, 0.0, 0.0)

    sh = ArchBuilder(use_vcol=True)
    wg = ArchBuilder(use_vcol=False)

    STONE_DARK = 0x8F9891
    STONE_MID = 0xAAB2AA
    STONE_TOP = 0xC2C8C0
    PLASTER_CREAM = 0xF2E6D0
    PLASTER_WARM = 0xE6D5B8
    TIMBER_DARK = 0x4E3422
    TIMBER_RIB = 0x62422B
    TIMBER_WARM = 0x8F623E
    THATCH_GOLD = 0xD89C44
    THATCH_MID = 0xC48332
    THATCH_DEEP = 0x9C6020
    THATCH_PALE = 0xE5B25C
    BREAD_CRUST = 0xC97A28
    CERAMIC_CREAM = 0xF5EFE2
    CERAMIC_TEAL = 0x4C7D73
    IRON_DARK = 0x2E3338
    BRASS = 0xE3B968

    # 1. Round Cobblestone Terrace Plinth (y = -0.22 .. +0.13, 16-sided smooth stone base)
    n_plinth = 16
    plinth_rings = []
    for rad, py in [(1.42, -0.22), (1.38, 0.08), (1.34, 0.13)]:
        plinth_rings.append(
            [
                (math.cos(i / n_plinth * math.tau) * rad, py, math.sin(i / n_plinth * math.tau) * rad)
                for i in range(n_plinth)
            ]
        )
    sh.add_loft(plinth_rings, [STONE_DARK, STONE_MID, STONE_TOP], smooth=False)
    # Dressed stone coping band around top outer rim (open-ended collar so zero coplanar top-cap z-fighting with plinth y=0.13!)
    sh.add_cylinder((0.0, 0.100, 0.0), 1.39, 1.38, 0.050, 16, STONE_MID, cap_ends=False)

    # 2. Cozy Gently-Bulged Round Plaster Bakery Drum + Stone Wainscot Base
    n_drum = 16
    drum_stations = [
        (0.13, 0.98, STONE_MID),
        (0.42, 0.99, STONE_TOP),
        (0.45, 0.95, PLASTER_WARM),
        (0.84, 0.99, PLASTER_CREAM),
        (1.22, 0.96, PLASTER_CREAM),
    ]
    drum_rings = []
    drum_cols = []
    for dy, dr, dcol in drum_stations:
        drum_rings.append(
            [
                (math.cos(i / n_drum * math.tau) * dr, dy, math.sin(i / n_drum * math.tau) * dr)
                for i in range(n_drum)
            ]
        )
        drum_cols.append(dcol)
    sh.add_loft(drum_rings, drum_cols, smooth=True)

    # 3. Vertical Dark Timber Ribs + Horizontal Structural Barrel Hoops!
    rib_angles_deg = [20, 62, 118, 158, 200, 240, 285, 330]
    for deg in rib_angles_deg:
        a = math.radians(deg)
        rx = math.sin(a) * 0.995
        rz = math.cos(a) * 0.995
        sh.add_box(
            (rx, 0.68, rz),
            (0.088, 1.12, 0.085),
            TIMBER_DARK,
            rot_euler_xyz=(0.0, a, 0.0),
        )
        sh.add_box(
            (math.sin(a) * 1.07, 1.15, math.cos(a) * 1.07),
            (0.075, 0.14, 0.22),
            TIMBER_RIB,
            rot_euler_xyz=(-0.38, a, 0.0),
        )
    for hy, hr in [(0.43, 1.01), (0.98, 1.015), (1.20, 1.00)]:
        sh.add_cylinder((0.0, hy, 0.0), hr, hr, 0.068, 16, TIMBER_DARK, smooth=True, cap_ends=False)

    # 4. Sculpted Multi-Tier Layered Warm-Ochre Thatch Dome & Flared Scalloped Brim!
    c_gold = hex_to_linear_rgb(THATCH_GOLD)
    c_mid = hex_to_linear_rgb(THATCH_MID)
    c_deep = hex_to_linear_rgb(THATCH_DEEP)
    c_pale = hex_to_linear_rgb(THATCH_PALE)

    def add_thatch_tier(
        y_bot: float,
        y_top: float,
        r_bot: float,
        r_top: float,
        bulge: float,
        scallop_amp: float,
        n_az: int = 20,
        n_v: int = 4,
        phase_off: float = 0.0,
        cap_top: bool = False,
    ) -> None:
        rings = []
        under_ring = []
        for i in range(n_az):
            a = (i / n_az) * math.tau
            sc = 1.0 + scallop_amp * 0.5 * math.cos(a * 10.0 + phase_off)
            under_ring.append((math.sin(a) * (r_bot * 0.84) * sc, y_bot + 0.04, math.cos(a) * (r_bot * 0.84) * sc))
        rings.append(under_ring)

        for vi in range(n_v):
            u = vi / (n_v - 1)
            yy = y_bot + (y_top - y_bot) * u
            base_r = r_bot * (1.0 - u) + r_top * u + bulge * math.sin(u * math.pi)
            ring = []
            for i in range(n_az):
                a = (i / n_az) * math.tau
                straw_rib = math.cos(a * 10.0 + phase_off)
                r_mod = base_r * (1.0 + scallop_amp * (1.0 - 0.6 * u) * straw_rib)
                y_dip = -0.025 * (1.0 - u) * max(0.0, -straw_rib)
                ring.append((math.sin(a) * r_mod, yy + y_dip, math.cos(a) * r_mod))
            rings.append(ring)

        def thatch_vcol(_pt: Vector, r_idx: int, v_idx: int) -> tuple[float, float, float, float]:
            if r_idx == 0:
                return (c_deep[0], c_deep[1], c_deep[2], 1.0)
            u = (r_idx - 1) / max(1, n_v - 1)
            a = (v_idx / n_az) * math.tau
            rib_t = 0.5 + 0.5 * math.cos(a * 10.0 + phase_off)
            col = lerp_rgb(c_deep, c_mid, 0.35 + 0.65 * u)
            col = lerp_rgb(col, c_gold, rib_t * 0.72)
            if u > 0.65:
                col = lerp_rgb(col, c_pale, (u - 0.65) * 0.9 * rib_t)
            return (col[0], col[1], col[2], 1.0)

        sh.add_loft(rings, [THATCH_GOLD] * len(rings), cap_start=False, cap_end=cap_top, smooth=True, vert_rgba_fn=thatch_vcol)

    add_thatch_tier(1.12, 1.56, r_bot=1.37, r_top=1.08, bulge=0.07, scallop_amp=0.036, phase_off=0.0)
    add_thatch_tier(1.48, 1.94, r_bot=1.17, r_top=0.72, bulge=0.08, scallop_amp=0.032, phase_off=0.31)
    add_thatch_tier(1.86, 2.28, r_bot=0.80, r_top=0.14, bulge=0.09, scallop_amp=0.025, phase_off=0.62, cap_top=True)

    # Woven dark-timber & straw thatch cap finial at peak (y = 2.26..2.46)
    sh.add_cylinder((0.0, 2.27, 0.0), 0.25, 0.20, 0.08, 10, TIMBER_DARK, smooth=True)
    sh.add_cylinder((0.0, 2.34, 0.0), 0.22, 0.08, 0.12, 10, THATCH_DEEP, smooth=True)
    sh.add_sphere((0.0, 2.41, 0.0), (0.075, 0.065, 0.075), 8, 5, BRASS)

    # 5. Welcoming Rounded Arched Doorway Portico at +Z (projects cleanly BEYOND r=1.015 drum/hoops -> ZERO clipping!)
    door_z = 1.055
    # Solid plaster/timber entrance vestibule cheeks bridging drum (z=0.88) to arch face (z=1.14)
    sh.add_box((-0.30, 0.47, 1.01), (0.13, 0.68, 0.28), TIMBER_DARK)
    sh.add_box((0.30, 0.47, 1.01), (0.13, 0.68, 0.28), TIMBER_DARK)
    # 7 radial arch voussoirs forming a crisp semi-circular timber arch surround projecting to z=1.16!
    for k in range(7):
        ang = -math.pi * 0.46 + (k / 6.0) * math.pi * 0.92
        ax = math.sin(ang) * 0.305
        ay = 0.78 + math.cos(ang) * 0.24
        sh.add_box(
            (ax, ay, 1.03),
            (0.115, 0.105, 0.27),
            TIMBER_RIB if k % 2 == 0 else TIMBER_DARK,
            rot_euler_xyz=(0.0, 0.0, -ang),
        )
    # Recessed rounded arched wooden plank door leaf at z = 1.055 (proud of r=1.015 hoops, recessed 0.11 inside arch!)
    arch_poly = [(-0.245, 0.13), (0.245, 0.13), (0.245, 0.77)]
    for k in range(9):
        ang = math.pi * (k / 8.0)
        arch_poly.append((math.cos(ang) * 0.245, 0.77 + math.sin(ang) * 0.20))
    arch_poly.append((-0.245, 0.77))
    sh.add_prism_xy(arch_poly, z_front=door_z, z_back=door_z - 0.16, hex_color=TIMBER_WARM)
    # Vertical plank grooves, horizontal batten, iron hinges & warm brass pull handle
    for gx in (-0.12, 0.0, 0.12):
        sh.add_box((gx, 0.45, door_z + 0.008), (0.016, 0.60, 0.014), TIMBER_DARK)
    sh.add_box((0.0, 0.32, door_z + 0.012), (0.44, 0.045, 0.018), TIMBER_DARK)
    sh.add_box((0.0, 0.60, door_z + 0.012), (0.44, 0.045, 0.018), TIMBER_DARK)
    sh.add_sphere((0.15, 0.49, door_z + 0.025), (0.030, 0.030, 0.030), 6, 5, BRASS)
    # Glowing circular bakery peep-window cleanly proud of door leaf!
    sh.add_cylinder((0.0, 0.77, door_z + 0.010), 0.105, 0.105, 0.024, 12, TIMBER_DARK, rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0), smooth=True)
    wg.add_cylinder((0.0, 0.77, door_z + 0.024), 0.076, 0.076, 0.014, 12, 0xCBE5DC, rot_euler_xyz=(math.pi * 0.5, 0.0, 0.0), smooth=True)
    sh.add_box((0.0, 0.77, door_z + 0.032), (0.15, 0.016, 0.010), TIMBER_DARK)
    sh.add_box((0.0, 0.77, door_z + 0.032), (0.016, 0.15, 0.010), TIMBER_DARK)

    # Welcoming curved thatch-trimmed entrance hood canopy over portico
    sh.add_box((0.0, 1.09, 1.13), (0.88, 0.065, 0.38), THATCH_MID, rot_euler_xyz=(0.24, 0.0, 0.0))
    sh.add_box((0.0, 1.05, 1.11), (0.84, 0.04, 0.32), TIMBER_DARK, rot_euler_xyz=(0.24, 0.0, 0.0))

    # Two welcoming chamfered stone entrance steps descending to y = 0.0 at +Z
    sh.add_box((0.0, 0.095, 1.24), (0.86, 0.085, 0.25), STONE_TOP, bevel=0.01)
    sh.add_box((0.0, 0.035, 1.43), (0.96, 0.075, 0.25), STONE_MID, bevel=0.01)

    # 6. Recessed Warm Serving Counter Window + Wooden Shelf Awning (angled at +56 deg, front-right!)
    # Drum max radius is 1.015, so project window box to local_z = 1.02..1.12 with glass cleanly at local_z = 1.032!
    def add_radial_box(
        ang: float,
        local_x: float,
        local_y: float,
        local_z: float,
        size: tuple[float, float, float],
        hex_col: int,
        local_rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
        target: ArchBuilder = sh,
    ) -> None:
        m_y = Euler((0.0, ang, 0.0), "XYZ").to_matrix()
        wp = m_y @ Vector((local_x, local_y, local_z))
        m_tot = m_y @ Euler(local_rot, "XYZ").to_matrix()
        e_tot = m_tot.to_euler("XYZ")
        target.add_box((wp.x, wp.y, wp.z), size, hex_col, rot_euler_xyz=(e_tot.x, e_tot.y, e_tot.z), bevel=bevel)

    cw_ang = math.radians(56.0)
    add_radial_box(cw_ang, 0.0, 0.54, 1.02, (0.64, 0.065, 0.22), TIMBER_DARK)
    add_radial_box(cw_ang, 0.0, 0.94, 1.01, (0.64, 0.065, 0.20), TIMBER_DARK)
    add_radial_box(cw_ang, -0.29, 0.74, 1.01, (0.065, 0.44, 0.20), TIMBER_DARK)
    add_radial_box(cw_ang, 0.29, 0.74, 1.01, (0.065, 0.44, 0.20), TIMBER_DARK)
    # Glowing recessed WindowGlass pane cleanly OUTSIDE r=1.015 drum & recessed inside 1.11 outer frame!
    add_radial_box(cw_ang, 0.0, 0.74, 1.028, (0.54, 0.36, 0.022), 0xCBE5DC, target=wg)
    add_radial_box(cw_ang, -0.095, 0.74, 1.055, (0.026, 0.36, 0.028), TIMBER_RIB)
    add_radial_box(cw_ang, 0.095, 0.74, 1.055, (0.026, 0.36, 0.028), TIMBER_RIB)
    add_radial_box(cw_ang, 0.0, 0.75, 1.055, (0.54, 0.026, 0.028), TIMBER_RIB)

    add_radial_box(cw_ang, 0.0, 0.50, 1.15, (0.72, 0.055, 0.24), TIMBER_WARM)
    for bx in (-0.24, 0.24):
        add_radial_box(cw_ang, bx, 0.41, 1.09, (0.05, 0.16, 0.16), TIMBER_DARK, local_rot=(-0.45, 0.0, 0.0))
    add_radial_box(cw_ang, 0.0, 1.03, 1.17, (0.78, 0.055, 0.38), THATCH_GOLD, local_rot=(0.30, 0.0, 0.0))
    add_radial_box(cw_ang, 0.0, 1.00, 1.16, (0.74, 0.035, 0.34), TIMBER_DARK, local_rot=(0.30, 0.0, 0.0))
    for bx in (-0.31, 0.31):
        add_radial_box(cw_ang, bx, 0.90, 1.15, (0.04, 0.20, 0.04), TIMBER_DARK, local_rot=(0.55, 0.0, 0.0))

    m_cw = Euler((0.0, cw_ang, 0.0), "XYZ").to_matrix()
    p_loaf = m_cw @ Vector((-0.14, 0.56, 1.16))
    sh.add_sphere((p_loaf.x, p_loaf.y, p_loaf.z), (0.095, 0.046, 0.052), 8, 5, BREAD_CRUST, rot_euler_xyz=(0.0, cw_ang, 0.0))
    p_bowl = m_cw @ Vector((0.15, 0.565, 1.16))
    sh.add_cylinder((p_bowl.x, p_bowl.y, p_bowl.z), 0.045, 0.068, 0.065, 8, CERAMIC_TEAL, smooth=True)
    sh.add_cylinder((p_bowl.x, p_bowl.y + 0.032, p_bowl.z), 0.060, 0.060, 0.015, 8, CERAMIC_CREAM, smooth=True)

    # Secondary Cozy Recessed Window on Front-Left (-58 deg), glass cleanly proud of curved drum!
    lw_ang = math.radians(-58.0)
    add_radial_box(lw_ang, 0.0, 0.58, 1.02, (0.44, 0.055, 0.18), TIMBER_DARK)
    add_radial_box(lw_ang, 0.0, 0.90, 1.02, (0.44, 0.055, 0.18), TIMBER_DARK)
    add_radial_box(lw_ang, -0.19, 0.74, 1.02, (0.055, 0.34, 0.18), TIMBER_DARK)
    add_radial_box(lw_ang, 0.19, 0.74, 1.02, (0.055, 0.34, 0.18), TIMBER_DARK)
    add_radial_box(lw_ang, 0.0, 0.74, 1.028, (0.34, 0.29, 0.022), 0xCBE5DC, target=wg)
    add_radial_box(lw_ang, 0.0, 0.74, 1.052, (0.026, 0.30, 0.026), TIMBER_DARK)
    add_radial_box(lw_ang, 0.0, 0.74, 1.052, (0.34, 0.026, 0.026), TIMBER_DARK)

    # 7. Stout Bakery Oven Chimney rising cleanly out of rear-left thatch slope (y = 1.1 .. 2.44)
    cx, cz = -0.58, -0.50
    sh.add_cylinder((cx, 1.56, cz), 0.25, 0.20, 0.88, 8, STONE_MID, smooth=True)
    sh.add_cylinder((cx, 2.08, cz), 0.21, 0.18, 0.32, 8, PLASTER_WARM, smooth=True)
    sh.add_cylinder((cx, 2.26, cz), 0.24, 0.25, 0.08, 8, STONE_DARK, smooth=True)
    for k in range(4):
        ka = k * math.pi * 0.5 + math.pi * 0.25
        sh.add_box((cx + math.cos(ka) * 0.13, 2.34, cz + math.sin(ka) * 0.13), (0.025, 0.11, 0.025), IRON_DARK)
    sh.add_cylinder((cx, 2.41, cz), 0.24, 0.04, 0.085, 8, IRON_DARK, smooth=True)

    # 8. Storytelling Courtyard Props: Hanging Bakery Signboard + Stacked Wooden Flour/Book Crates!
    sh.add_box((-0.56, 0.96, 1.00), (0.04, 0.04, 0.28), IRON_DARK)
    sh.add_box((-0.56, 0.80, 1.08), (0.28, 0.20, 0.04), TIMBER_DARK, rot_euler_xyz=(0.0, -0.35, 0.0))
    sh.add_sphere((-0.57, 0.80, 1.10), (0.075, 0.036, 0.025), 6, 5, BREAD_CRUST, rot_euler_xyz=(0.0, -0.35, 0.22))

    sh.add_box((-0.82, 0.27, 0.78), (0.34, 0.28, 0.32), TIMBER_WARM, rot_euler_xyz=(0.0, 0.28, 0.0), bevel=0.01)
    sh.add_box((-0.80, 0.51, 0.76), (0.24, 0.20, 0.24), BREAD_CRUST, rot_euler_xyz=(0.0, -0.22, 0.0), bevel=0.008)

    shell_obj = sh.to_object("bldg_bot-8_shell", building_mat, root)
    win_obj = wg.to_object("bldg_bot-8_windows", window_mat, root)
    bake_architectural_ao(shell_obj, [shell_obj, win_obj], min_ao=0.66, max_dist=0.95)
    return root, [shell_obj, win_obj]


# ---------------------------------------------------------------------------
# Building 3: letter-pavilion (`bldg_bot-7` — Scholarly Hexagonal Writing Pavilion)
# ---------------------------------------------------------------------------


def build_wenti_pavilion(
    building_mat: bpy.types.Material,
    window_mat: bpy.types.Material,
) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    root = bpy.data.objects.new("bldg_bot-7", None)
    bpy.context.collection.objects.link(root)
    root.location = (0.0, 0.0, 0.0)

    sh = ArchBuilder(use_vcol=True)
    wg = ArchBuilder(use_vcol=False)

    STONE_DARK = 0x8E9793
    STONE_MID = 0xACB5AF
    STONE_LIGHT = 0xCDD3CC
    STONE_BASE = 0xD8D6CC
    TIMBER_LACQUER = 0x5E3125
    TIMBER_DARK = 0x42231B
    TIMBER_WARM = 0x7A4432
    LATTICE_WOOD = 0x6A3A2B
    SLATE_DARK = 0x293C3F
    SLATE_MID = 0x364E51
    SLATE_RIDGE = 0x202F32
    FASCIA_PALE = 0xD7D1C0
    FASCIA_CELADON = 0x6E8A84
    PAPER_SCROLL = 0xF7F2E4
    INK_STONE = 0x242A2E
    BRASS_GOLD = 0xDFB464
    TASSEL_RED = 0xB84632

    # Hexagonal vertex angles: put FLAT edges at +Z front & -Z back!
    # That means corners sit at angles 30, 90, 150, 210, 270, 330 deg (where angle=0 is +Z: x=sin(a), z=cos(a))
    # Front entrance bay lies between corners k=0 (+30 deg) and k=5 (-30 deg), centered cleanly on +Z!
    hex_corners = [math.radians(30.0 + k * 60.0) for k in range(6)]

    def hex_ring(radius: float, y: float, corner_lift: float = 0.0, subdiv: int = 1) -> list[tuple[float, float, float]]:
        pts: list[tuple[float, float, float]] = []
        for k in range(6):
            a0 = hex_corners[k]
            a1 = hex_corners[(k + 1) % 6]
            p0 = Vector((math.sin(a0) * radius, y + corner_lift, math.cos(a0) * radius))
            p1 = Vector((math.sin(a1) * radius, y + corner_lift, math.cos(a1) * radius))
            for s in range(subdiv):
                u = s / subdiv
                # Mid-edge sits slightly lower when corner_lift > 0 -> authentic upturned flying eaves (飞檐)!
                edge_sag = math.sin(u * math.pi) * corner_lift
                p = p0.lerp(p1, u)
                pts.append((p.x, p.y - edge_sag, p.z))
        return pts

    # 1. Raised Hexagonal Dressed-Bluestone Plinth & Front Steps (skirt y = -0.22 .. floor y = +0.22)
    plinth_rings = [
        hex_ring(1.38, -0.22),
        hex_ring(1.34, 0.08),
        hex_ring(1.30, 0.14),
        hex_ring(1.20, 0.15),
        hex_ring(1.18, 0.22),
    ]
    sh.add_loft(plinth_rings, [STONE_DARK, STONE_MID, STONE_LIGHT, STONE_MID, STONE_LIGHT])
    sh.add_loft([hex_ring(1.215, 0.185), hex_ring(1.215, 0.222)], [STONE_DARK, STONE_LIGHT], cap_start=False, cap_end=False)

    # 3 Graceful Bluestone Front Steps (+Z) + Carved Cheek Curbs (垂带踏跺) descending to y = 0.0!
    sh.add_box((0.0, 0.165, 1.10), (0.76, 0.09, 0.22), STONE_LIGHT, bevel=0.008)
    sh.add_box((0.0, 0.100, 1.28), (0.82, 0.085, 0.22), STONE_MID, bevel=0.008)
    sh.add_box((0.0, 0.035, 1.45), (0.88, 0.075, 0.22), STONE_LIGHT, bevel=0.008)
    for sx in (-0.43, 0.43):
        sh.add_box((sx, 0.14, 1.24), (0.095, 0.18, 0.56), STONE_MID, rot_euler_xyz=(0.28, 0.0, 0.0))

    # 2. Six Dark Scholar-Timber Columns + Carved Stone Drum Bases (柱础) + Tie-Beams + Brackets
    col_r = 0.88
    for k, a in enumerate(hex_corners):
        cx = math.sin(a) * col_r
        cz = math.cos(a) * col_r
        sh.add_cylinder((cx, 0.255, cz), 0.12, 0.10, 0.07, 8, STONE_BASE, smooth=True)
        sh.add_cylinder((cx, 0.305, cz), 0.095, 0.082, 0.04, 8, STONE_MID, smooth=True)
        sh.add_cylinder((cx, 0.83, cz), 0.072, 0.064, 1.04, 8, TIMBER_LACQUER, smooth=True)
        sh.add_box(
            (math.sin(a) * (col_r + 0.04), 1.29, math.cos(a) * (col_r + 0.04)),
            (0.14, 0.065, 0.18),
            TIMBER_DARK,
            rot_euler_xyz=(0.0, a, 0.0),
        )
        sh.add_box(
            (math.sin(a) * (col_r + 0.11), 1.35, math.cos(a) * (col_r + 0.11)),
            (0.11, 0.065, 0.24),
            TIMBER_WARM,
            rot_euler_xyz=(0.0, a, 0.0),
        )

    for b in range(6):
        a0 = hex_corners[b]
        a1 = hex_corners[(b + 1) % 6]
        p0 = Vector((math.sin(a0) * col_r, 0.0, math.cos(a0) * col_r))
        p1 = Vector((math.sin(a1) * col_r, 0.0, math.cos(a1) * col_r))
        mid = (p0 + p1) * 0.5
        bay_w = (p1 - p0).length
        bay_ang = math.atan2(mid.x, mid.z)

        sh.add_box((mid.x, 1.30, mid.z), (bay_w - 0.04, 0.095, 0.08), TIMBER_DARK, rot_euler_xyz=(0.0, bay_ang, 0.0))
        sh.add_box((mid.x, 1.20, mid.z), (bay_w - 0.08, 0.045, 0.055), TIMBER_WARM, rot_euler_xyz=(0.0, bay_ang, 0.0))

        if b == 5:
            sh.add_box((mid.x, 1.23, mid.z + 0.04), (0.46, 0.16, 0.045), TIMBER_DARK)
            sh.add_box((mid.x, 1.23, mid.z + 0.070), (0.38, 0.11, 0.024), BRASS_GOLD)
            continue

        sh.add_box((mid.x, 0.30, mid.z), (bay_w - 0.10, 0.055, 0.11), TIMBER_DARK, rot_euler_xyz=(0.0, bay_ang, 0.0))
        sh.add_box((mid.x, 0.54, mid.z), (bay_w - 0.08, 0.055, 0.085), TIMBER_WARM, rot_euler_xyz=(0.0, bay_ang, 0.0))
        m_bay = Euler((0.0, bay_ang, 0.0), "XYZ").to_matrix()
        for off_x in (-0.23, 0.0, 0.23):
            wp = mid + m_bay @ Vector((off_x, 0.42, 0.0))
            sh.add_box((wp.x, wp.y, wp.z), (0.045, 0.22, 0.045), TIMBER_LACQUER, rot_euler_xyz=(0.0, bay_ang, 0.0))

        if b in (1, 2, 3):
            for lx in (-0.32, 0.32):
                wp = mid + m_bay @ Vector((lx, 0.87, 0.0))
                sh.add_box((wp.x, wp.y, wp.z), (0.045, 0.62, 0.060), LATTICE_WOOD, rot_euler_xyz=(0.0, bay_ang, 0.0))
            for lx in (-0.11, 0.11):
                wp = mid + m_bay @ Vector((lx, 0.87, 0.0))
                sh.add_box((wp.x, wp.y, wp.z), (0.024, 0.58, 0.052), LATTICE_WOOD, rot_euler_xyz=(0.0, bay_ang, 0.0))
            for ly in (0.72, 0.87, 1.02):
                wp = mid + m_bay @ Vector((0.0, ly, 0.0))
                sh.add_box((wp.x, wp.y, wp.z), (0.64, 0.024, 0.046), LATTICE_WOOD, rot_euler_xyz=(0.0, bay_ang, 0.0))
            # Centered backlit screen glass (sz=0.016 -> symmetric 15-18mm recess inside lattice bars on BOTH sides!)
            wp_g = mid + m_bay @ Vector((0.0, 0.87, 0.0))
            wg.add_box((wp_g.x, wp_g.y, wp_g.z), (0.60, 0.56, 0.016), 0xCBE5DC, rot_euler_xyz=(0.0, bay_ang, 0.0))
        else:
            for lx in (-0.20, 0.0, 0.20):
                wp = mid + m_bay @ Vector((lx, 1.11, 0.0))
                sh.add_box((wp.x, wp.y, wp.z), (0.024, 0.16, 0.04), LATTICE_WOOD, rot_euler_xyz=(0.0, bay_ang, 0.0))
            wp_bar = mid + m_bay @ Vector((0.0, 1.03, 0.0))
            sh.add_box((wp_bar.x, wp_bar.y, wp_bar.z), (bay_w - 0.12, 0.032, 0.045), LATTICE_WOOD, rot_euler_xyz=(0.0, bay_ang, 0.0))

    # 3. Double-Tiered Upturned Dark-Slate Flying Eaves (六角飞檐) + Crisp Fascia Trim!
    lower_eave_rings = [
        hex_ring(1.00, 1.33, corner_lift=0.02, subdiv=2),
        hex_ring(1.36, 1.345, corner_lift=0.145, subdiv=2),
        hex_ring(1.39, 1.405, corner_lift=0.175, subdiv=2),
        hex_ring(1.12, 1.54, corner_lift=0.075, subdiv=2),
        hex_ring(0.84, 1.75, corner_lift=0.02, subdiv=2),
        hex_ring(0.66, 1.86, corner_lift=0.0, subdiv=2),
    ]
    sh.add_loft(
        lower_eave_rings,
        [TIMBER_DARK, FASCIA_PALE, SLATE_DARK, SLATE_MID, SLATE_DARK, SLATE_MID],
        cap_start=False,
        cap_end=True,
        smooth=False,
    )

    # Swept dark-slate hip ridges lying EXACTLY on the 6 concave roof corners (using add_beam_between!)
    for a in hex_corners:
        sa, ca = math.sin(a), math.cos(a)
        p_tip = Vector((sa * 1.43, 1.615, ca * 1.43))
        p_eave = Vector((sa * 1.38, 1.590, ca * 1.38))
        p_mid = Vector((sa * 1.12, 1.630, ca * 1.12))
        p_shld = Vector((sa * 0.84, 1.785, ca * 0.84))
        p_top = Vector((sa * 0.67, 1.880, ca * 0.67))
        sh.add_beam_between(p_eave, p_mid, width=0.068, height=0.065, hex_color=SLATE_RIDGE, extend=0.04)
        sh.add_beam_between(p_mid, p_shld, width=0.064, height=0.062, hex_color=SLATE_RIDGE, extend=0.04)
        sh.add_beam_between(p_shld, p_top, width=0.060, height=0.060, hex_color=SLATE_RIDGE, extend=0.03)
        # Crisp upturned corner tip ornament (翘角) flaring gently outward & upward
        sh.add_beam_between(p_eave, p_tip + Vector((sa * 0.04, 0.045, ca * 0.04)), width=0.056, height=0.064, hex_color=FASCIA_CELADON, extend=0.02)

    sh.add_loft([hex_ring(0.62, 1.84), hex_ring(0.62, 2.02)], [TIMBER_DARK, TIMBER_LACQUER])
    for b in range(6):
        a0 = hex_corners[b]
        a1 = hex_corners[(b + 1) % 6]
        mid_c = (Vector((math.sin(a0) * 0.63, 0.0, math.cos(a0) * 0.63)) + Vector((math.sin(a1) * 0.63, 0.0, math.cos(a1) * 0.63))) * 0.5
        ang_c = math.atan2(mid_c.x, mid_c.z)
        wg.add_box((mid_c.x, 1.93, mid_c.z), (0.34, 0.10, 0.03), 0xCBE5DC, rot_euler_xyz=(0.0, ang_c, 0.0))

    upper_eave_rings = [
        hex_ring(0.58, 1.99, corner_lift=0.01, subdiv=2),
        hex_ring(0.88, 2.00, corner_lift=0.100, subdiv=2),
        hex_ring(0.91, 2.04, corner_lift=0.120, subdiv=2),
        hex_ring(0.62, 2.16, corner_lift=0.045, subdiv=2),
        hex_ring(0.30, 2.31, corner_lift=0.01, subdiv=2),
        hex_ring(0.08, 2.43, corner_lift=0.0, subdiv=2),
    ]
    sh.add_loft(
        upper_eave_rings,
        [TIMBER_DARK, FASCIA_PALE, SLATE_DARK, SLATE_MID, SLATE_DARK, SLATE_RIDGE],
        cap_start=False,
        cap_end=True,
        smooth=False,
    )
    for a in hex_corners:
        sa, ca = math.sin(a), math.cos(a)
        u_tip = Vector((sa * 0.95, 2.195, ca * 0.95))
        u_eave = Vector((sa * 0.90, 2.168, ca * 0.90))
        u_mid = Vector((sa * 0.62, 2.215, ca * 0.62))
        u_top = Vector((sa * 0.09, 2.450, ca * 0.09))
        sh.add_beam_between(u_eave, u_mid, width=0.052, height=0.052, hex_color=SLATE_RIDGE, extend=0.03)
        sh.add_beam_between(u_mid, u_top, width=0.048, height=0.048, hex_color=SLATE_RIDGE, extend=0.03)
        sh.add_beam_between(u_eave, u_tip + Vector((sa * 0.025, 0.030, ca * 0.025)), width=0.046, height=0.050, hex_color=FASCIA_CELADON, extend=0.015)

    sh.add_cylinder((0.0, 2.46, 0.0), 0.13, 0.09, 0.06, 8, SLATE_RIDGE, smooth=True)
    sh.add_sphere((0.0, 2.53, 0.0), (0.085, 0.095, 0.085), 8, 6, BRASS_GOLD)
    sh.add_cylinder((0.0, 2.63, 0.0), 0.045, 0.008, 0.11, 8, BRASS_GOLD, smooth=True)

    # 4. Interior Scholar's Carved Dark-Timber Writing Table + Unrolled Calligraphy Scroll + Inkstone!
    sh.add_cylinder((0.0, 0.25, 0.0), 0.36, 0.32, 0.06, 6, STONE_MID)
    sh.add_cylinder((0.0, 0.44, 0.0), 0.18, 0.24, 0.34, 6, TIMBER_DARK)
    sh.add_cylinder((0.0, 0.635, 0.0), 0.46, 0.48, 0.065, 6, TIMBER_LACQUER)
    sh.add_box((0.0, 0.68, 0.02), (0.50, 0.022, 0.28), PAPER_SCROLL, rot_euler_xyz=(0.0, 0.18, 0.0))
    for rx_off in (-0.24, 0.24):
        m_sc = Euler((0.0, 0.18, 0.0), "XYZ").to_matrix()
        rp = m_sc @ Vector((rx_off, 0.695, 0.02))
        sh.add_cylinder((rp.x, rp.y, rp.z), 0.028, 0.028, 0.34, 6, TIMBER_DARK, rot_euler_xyz=(math.pi * 0.5, 0.18, 0.0), smooth=True)
    sh.add_box((0.16, 0.685, -0.17), (0.10, 0.028, 0.14), INK_STONE, rot_euler_xyz=(0.0, -0.25, 0.0))
    sh.add_box((-0.08, 0.698, -0.04), (0.14, 0.018, 0.026), BRASS_GOLD, rot_euler_xyz=(0.0, 0.18, 0.0))

    # 5. Miniature Sculpted Hanging Scholar's Lantern Accent (front-right eave corner!)
    lan_a = hex_corners[0]
    lx = math.sin(lan_a) * 1.14
    lz = math.cos(lan_a) * 1.14
    sh.add_cylinder((lx, 1.32, lz), 0.014, 0.014, 0.18, 6, TIMBER_DARK, smooth=True)
    sh.add_cylinder((lx, 1.21, lz), 0.135, 0.09, 0.045, 6, TIMBER_DARK)
    wg.add_cylinder((lx, 1.09, lz), 0.105, 0.115, 0.20, 6, 0xCBE5DC)
    for k in range(6):
        ka = k * math.pi / 3.0
        sh.add_box((lx + math.sin(ka) * 0.115, 1.09, lz + math.cos(ka) * 0.115), (0.018, 0.20, 0.018), TIMBER_DARK)
    sh.add_cylinder((lx, 0.975, lz), 0.085, 0.12, 0.04, 6, TIMBER_DARK)
    sh.add_cylinder((lx, 0.895, lz), 0.022, 0.036, 0.12, 6, TASSEL_RED, smooth=True)

    shell_obj = sh.to_object("bldg_bot-7_shell", building_mat, root)
    win_obj = wg.to_object("bldg_bot-7_windows", window_mat, root)
    bake_architectural_ao(shell_obj, [shell_obj, win_obj], min_ao=0.66, max_dist=0.95)
    return root, [shell_obj, win_obj]


# ---------------------------------------------------------------------------
# Diagnostics, Export & Fast EEVEE Studio 3/4 Preview Renderer
# ---------------------------------------------------------------------------


def compute_hierarchy_stats(root: bpy.types.Object) -> dict[str, object]:
    bpy.context.view_layer.update()
    tris = 0
    min_b = Vector((1e9, 1e9, 1e9))
    max_b = Vector((-1e9, -1e9, -1e9))
    mats: set[str] = set()
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        p = obj.parent
        belongs = False
        while p is not None:
            if p == root:
                belongs = True
                break
            p = p.parent
        if not belongs:
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        tris += len(mesh.loop_triangles)
        for m in mesh.materials:
            if m:
                mats.add(m.name)
        mw = obj.matrix_world
        for v in mesh.vertices:
            w = mw @ v.co
            for i in range(3):
                min_b[i] = min(min_b[i], w[i])
                max_b[i] = max(max_b[i], w[i])

    # Convert Blender bbox (X, Y, Z) -> Three.js / glTF (X, Y=Z_bl, Z=-Y_bl)
    w = max_b.x - min_b.x
    h = max_b.z - min_b.z
    d = max_b.y - min_b.y
    return {
        "name": root.name,
        "tris": tris,
        "bbox_whd": (round(w, 3), round(h, 3), round(d, 3)),
        "y_range": (round(min_b.z, 3), round(max_b.z, 3)),
        "materials": sorted(mats),
    }


def export_glb(filepath: Path) -> int:
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE",
        export_active_vertex_color_when_no_material=True,
        export_animations=False,
    )
    return filepath.stat().st_size


def pick_eevee_engine() -> str:
    enum_ids = [item.identifier for item in bpy.context.scene.render.bl_rna.properties["engine"].enum_items]
    for cand in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        if cand in enum_ids:
            return cand
    return enum_ids[0]


def render_studio_preview(roots: list[bpy.types.Object], out_png: Path) -> None:
    """
    Arranges the 3 buildings side-by-side (ONLY AFTER GLB export!) on a soft warm studio
    ground plane and renders a fast 3/4 EEVEE preview for mandatory visual self-check.
    """
    out_png.parent.mkdir(parents=True, exist_ok=True)

    # Arrange side-by-side along X: warm-paw-cabin (-3.4), granary-library (0.0), letter-pavilion (+3.4)
    offsets_x = [-3.45, 0.0, 3.45]
    for root, ox in zip(roots, offsets_x):
        root.location = (ox, 0.0, 0.0)
    bpy.context.view_layer.update()

    # Soft studio ground plane at z = 0.0 (matching Three.js y = 0.0 ground line!)
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.name = "_preview_ground"
    gmat = bpy.data.materials.new("_PreviewGroundMat")
    gbsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if gbsdf:
        gbsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(0xDCE3D5)
        gbsdf.inputs["Roughness"].default_value = 0.92
    ground.data.materials.append(gmat)

    # Warm cozy sky/world lighting
    world = bpy.data.worlds.new("_PreviewWorld")
    bpy.context.scene.world = world
    wnodes = world.node_tree.nodes
    wlinks = world.node_tree.links
    wnodes.clear()
    w_out = wnodes.new("ShaderNodeOutputWorld")
    w_bg = wnodes.new("ShaderNodeBackground")
    w_bg.inputs["Color"].default_value = hex_to_linear_rgba(0xDCEAEF)
    w_bg.inputs["Strength"].default_value = 0.72
    wlinks.new(w_bg.outputs["Background"], w_out.inputs["Surface"])

    # Warm key sun + cool rim/fill area lights
    sun_data = bpy.data.lights.new("_PreviewKeySun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.95, 0.86)
    sun_obj = bpy.data.objects.new("_PreviewKeySun", sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = Euler((math.radians(48), math.radians(12), math.radians(-38)), "XYZ")

    fill_data = bpy.data.lights.new("_PreviewFill", type="AREA")
    fill_data.energy = 160.0
    fill_data.size = 6.0
    fill_data.color = (0.82, 0.92, 1.0)
    fill_obj = bpy.data.objects.new("_PreviewFill", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_obj.location = (-5.5, -5.0, 4.5)
    fill_dir = Vector((0.0, 0.0, 1.0)) - fill_obj.location
    fill_obj.rotation_euler = fill_dir.to_track_quat("-Z", "Y").to_euler()

    # Friendly 3/4 camera looking from front-right (-Y in Blender = +Z front in glTF!)
    cam_data = bpy.data.cameras.new("_PreviewCam")
    cam_data.lens = 48.0
    cam_obj = bpy.data.objects.new("_PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = (2.6, -11.4, 4.8)
    aim = Vector((0.0, 0.0, 1.08)) - cam_obj.location
    cam_obj.rotation_euler = aim.to_track_quat("-Z", "Y").to_euler()

    scene = bpy.context.scene
    scene.camera = cam_obj
    scene.render.engine = pick_eevee_engine()
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 760
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(out_png)
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 32
    scene.view_settings.view_transform = "AgX"

    bpy.ops.render.render(write_still=True)


def main() -> None:
    clear_scene()
    building_mat = make_building_material()
    window_mat = make_window_glass_material()

    r_daoqi, _ = build_daoqi_cabin(building_mat, window_mat)
    r_xiaochihuo, _ = build_xiaochihuo_hut(building_mat, window_mat)
    r_wenti, _ = build_wenti_pavilion(building_mat, window_mat)

    roots = [r_daoqi, r_xiaochihuo, r_wenti]

    # Collect stats while every root is strictly at (0, 0, 0)
    stats = [compute_hierarchy_stats(r) for r in roots]

    # Export GLB with all 3 buildings cleanly centered at local (0, 0, 0)!
    size_bytes = export_glb(OUT_GLB)
    size_kib = size_bytes / 1024.0

    print("=== ORCAMILY v0.4 SOUTH 3 BUILDINGS SUMMARY ===")
    total_tris = 0
    for st in stats:
        total_tris += int(st["tris"])
        w, h, d = st["bbox_whd"]
        y0, y1 = st["y_range"]
        print(
            f"  {st['name']:14s} | {int(st['tris']):5d} tris | "
            f"bbox (w={w:.3f}, h={h:.3f}, d={d:.3f}) | y=[{y0:.3f}..{y1:.3f}] | "
            f"mats={st['materials']}"
        )
    print(f"  TOTAL          | {total_tris:5d} tris | {size_bytes} bytes ({size_kib:.1f} KiB / budget < 600 KiB)")

    # Render mandatory 3/4 EEVEE preview AFTER exporting the clean GLB
    render_studio_preview(roots, PREVIEW_PNG)
    print(f"  PREVIEW PNG    | {PREVIEW_PNG}")
    assert size_bytes < 600 * 1024, f"buildings-south.glb ({size_kib:.1f} KiB) exceeds 600 KiB budget!"


if __name__ == "__main__":
    main()
