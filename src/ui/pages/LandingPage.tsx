import { Link } from "react-router";

export function LandingPage() {
  return (
    <>
      <h1>Cellular Automata Playground</h1>
      <p>Edit a grid, pick a rule, and watch patterns evolve.</p>
      <p>
        <Link to="/2d">Open the 2D playground</Link>
      </p>
    </>
  );
}
