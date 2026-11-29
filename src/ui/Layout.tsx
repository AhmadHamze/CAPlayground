import { NavLink, Outlet } from "react-router";
import styles from "./Layout.module.css";

export function Layout() {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <NavLink to="/" className={styles.brand}>
          CA Playground
        </NavLink>
        <nav className={styles.nav}>
          <NavLink to="/2d">2D</NavLink>
          <NavLink to="/about">About</NavLink>
        </nav>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}
