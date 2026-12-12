import { NavLink, Outlet, useMatches } from "react-router";
import styles from "./Layout.module.css";

/** Per-route options, set as the route's `handle` in router.tsx. */
export interface RouteHandle {
  /** Use the whole window below the header instead of a centered text column. */
  fullScreen?: boolean;
}

export function Layout() {
  const fullScreen = useMatches().some(
    (match) => (match.handle as RouteHandle | undefined)?.fullScreen === true,
  );
  return (
    <div className={`${styles.shell} ${fullScreen ? styles.shellFull : ""}`}>
      <header className={styles.header}>
        <NavLink to="/" className={styles.brand}>
          CA Playground
        </NavLink>
        <nav className={styles.nav}>
          <NavLink to="/2d">2D</NavLink>
          <NavLink to="/about">About</NavLink>
        </nav>
      </header>
      <main className={`${styles.main} ${fullScreen ? styles.mainFull : ""}`}>
        <Outlet />
      </main>
    </div>
  );
}
