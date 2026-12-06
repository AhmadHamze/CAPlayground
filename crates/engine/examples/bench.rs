//! Native benchmark of the stepper. Run with `pnpm bench` or
//! `cargo run --release -p ca-engine --example bench`.
//!
//! Random 30% soup, seed 42, Life (B3/S23) on a torus, timed with `std::time::Instant`.

use std::time::Instant;

use ca_engine::boundary::Boundary;
use ca_engine::simulation::Simulation;
use ca_engine::topology::Topology;

fn main() {
    println!("native Rust, B3/S23, wrap, 30% random soup");
    println!(
        "{:>6}  {:>8}  {:>12}  {:>10}",
        "grid", "gens", "gens/s", "ns/cell"
    );
    for size in [256usize, 512, 1024] {
        let mut sim = Simulation::new(size, size, Topology::SquareMoore, Boundary::Wrap, "B3/S23")
            .expect("valid configuration");
        sim.randomize(0.3, 42).expect("valid density");
        sim.step(10); // warm up caches and let the soup settle a little
        // About 200 million cell updates per size, so each run takes a second or so.
        let generations = (200_000_000 / (size * size)).max(10) as u32;
        let start = Instant::now();
        sim.step(generations);
        let seconds = start.elapsed().as_secs_f64();
        let per_second = f64::from(generations) / seconds;
        let ns_per_cell = seconds * 1e9 / (f64::from(generations) * (size * size) as f64);
        // Printing the population keeps the optimizer from discarding the work.
        println!(
            "{:>4}²  {generations:>8}  {per_second:>12.1}  {ns_per_cell:>10.2}   (population {})",
            size,
            sim.population()
        );
    }
}
