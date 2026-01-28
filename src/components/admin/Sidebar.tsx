import { NavLink } from "react-router-dom";
import "./sidebar.css";

export default function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="logo">Admin Panel</div>
      <nav>
        <ul>
          <li>
            <NavLink to="/admin">📊 Dashboard</NavLink>
          </li>
          <li>
            <NavLink to="/admin/users">👤 Users</NavLink>
          </li>
          <li>
            <NavLink to="/admin/vendors">🏪 Vendors</NavLink>
          </li>
          <li>
            <NavLink to="/admin/services">📦 Services</NavLink>
          </li>
          <li>
            <NavLink to="/admin/orders">🧾 Orders</NavLink>
          </li>
          <li>
            <NavLink to="/admin/payments">💰 Payments</NavLink>
          </li>
          <li>
            <NavLink to="/admin/integrations">🔌 Integrations</NavLink>
          </li>
          <li>
            <NavLink to="/admin/settings">🛠 Settings</NavLink>
          </li>
          <li>
            <NavLink to="/">🚪 Exit Admin</NavLink>
          </li>
        </ul>
      </nav>
    </aside>
  );
}

