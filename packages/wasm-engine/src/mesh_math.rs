/// Computes [min_x, min_y, min_z, width_mm, height_mm, depth_mm]
pub fn compute_bounding_box_mm(positions: &[f32], mm_per_unit: f32) -> [f32; 6] {
    if positions.len() < 3 {
        return [0.0; 6];
    }
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut min_z = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    let mut max_z = f32::NEG_INFINITY;

    for chunk in positions.chunks_exact(3) {
        let (x, y, z) = (chunk[0], chunk[1], chunk[2]);
        if x < min_x { min_x = x; }
        if y < min_y { min_y = y; }
        if z < min_z { min_z = z; }
        if x > max_x { max_x = x; }
        if y > max_y { max_y = y; }
        if z > max_z { max_z = z; }
    }

    let scale = if mm_per_unit > 0.0 { mm_per_unit } else { 42.0 };
    [
        min_x,
        min_y,
        min_z,
        (max_x - min_x) * scale,
        (max_y - min_y) * scale,
        (max_z - min_z) * scale,
    ]
}

/// Computes total triangle surface area (world_units^2 * mm_per_unit^2)
pub fn compute_surface_area_mm2(positions: &[f32], indices: &[u32], mm_per_unit: f32) -> f32 {
    if positions.len() < 9 || indices.len() < 3 {
        return 0.0;
    }
    let scale = if mm_per_unit > 0.0 { mm_per_unit } else { 42.0 };
    let mut area: f32 = 0.0;

    for tri in indices.chunks_exact(3) {
        let i0 = (tri[0] as usize) * 3;
        let i1 = (tri[1] as usize) * 3;
        let i2 = (tri[2] as usize) * 3;
        if i0 + 2 >= positions.len() || i1 + 2 >= positions.len() || i2 + 2 >= positions.len() {
            continue;
        }
        let abx = positions[i1] - positions[i0];
        let aby = positions[i1 + 1] - positions[i0 + 1];
        let abz = positions[i1 + 2] - positions[i0 + 2];

        let acx = positions[i2] - positions[i0];
        let acy = positions[i2 + 1] - positions[i0 + 1];
        let acz = positions[i2 + 2] - positions[i0 + 2];

        let cx = aby * acz - abz * acy;
        let cy = abz * acx - abx * acz;
        let cz = abx * acy - aby * acx;
        area += 0.5 * (cx * cx + cy * cy + cz * cz).sqrt();
    }
    area * scale * scale
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_bbox_and_surface_area() {
        let positions = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 2.0, 0.0];
        let indices = [0u32, 1, 2];
        let bbox = compute_bounding_box_mm(&positions, 50.0);
        assert!((bbox[3] - 50.0).abs() < 1e-4);
        assert!((bbox[4] - 100.0).abs() < 1e-4);
        let area = compute_surface_area_mm2(&positions, &indices, 10.0);
        assert!((area - 100.0).abs() < 1e-3);
    }
}
