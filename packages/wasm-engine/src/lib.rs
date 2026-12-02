use wasm_bindgen::prelude::*;

pub mod animation_math;
pub mod mesh_math;

#[wasm_bindgen]
pub fn wasm_compute_bounding_box_mm(positions: &[f32], mm_per_unit: f32) -> Vec<f32> {
    mesh_math::compute_bounding_box_mm(positions, mm_per_unit).to_vec()
}

#[wasm_bindgen]
pub fn wasm_compute_surface_area_mm2(positions: &[f32], indices: &[u32], mm_per_unit: f32) -> f32 {
    mesh_math::compute_surface_area_mm2(positions, indices, mm_per_unit)
}

#[wasm_bindgen]
pub fn wasm_quat_slerp(
    ax: f32, ay: f32, az: f32, aw: f32,
    bx: f32, by: f32, bz: f32, bw: f32,
    t: f32,
) -> Vec<f32> {
    animation_math::quat_slerp([ax, ay, az, aw], [bx, by, bz, bw], t).to_vec()
}

#[wasm_bindgen]
pub fn wasm_solve_two_bone_ik(
    rx: f32, ry: f32, rz: f32,
    mx: f32, my: f32, mz: f32,
    ex: f32, ey: f32, ez: f32,
    tx: f32, ty: f32, tz: f32,
    px: f32, py: f32, pz: f32,
) -> Vec<f32> {
    animation_math::solve_two_bone_ik(
        [rx, ry, rz],
        [mx, my, mz],
        [ex, ey, ez],
        [tx, ty, tz],
        [px, py, pz],
    )
    .to_vec()
}

#[wasm_bindgen]
pub fn wasm_clamp_foot_to_ground(hip_y: f32, left_foot_y: f32, right_foot_y: f32, floor_y: f32) -> f32 {
    animation_math::clamp_foot_to_ground(hip_y, left_foot_y, right_foot_y, floor_y)
}
