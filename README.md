# نظام البوفيه الذكي — Internal Company Server (SQL Server)

A responsive, offline/intranet-ready internal buffet ordering web app backed by **Node.js, Express, and Microsoft SQL Server**.

Works on **Desktops, Tablets, and Mobiles** on your company LAN with **zero external internet/CDN dependencies** (Tailwind CSS, Cairo font, and FontAwesome icons are all self-hosted locally).

---

## Key Improvements & Bug Fixes
- **SQL Server Backend + Real Multi-User Sync:** Replaced browser-only `localStorage` with parameterized Microsoft SQL Server queries (`server/schema.sql`) and real-time Server-Sent Events (`/api/events`).
- **Offline / Intranet Ready:** Bundled Tailwind CSS (`css/tailwind.css`), `@fontsource/cairo`, and `@fortawesome/fontawesome-free` locally.
- **Security Hardened:**
  - `scrypt` salted password hashing (zero plaintext passwords stored or displayed).
  - SQL Server-backed `HttpOnly; SameSite=Lax` sessions with server-side RBAC.
  - Strict HTML escaping (`escapeHtml`) and delegated event handlers (no inline `onclick` XSS risks).
  - RFC-4180 CSV export with Excel formula-injection neutralization.
  - Uploaded icons saved to disk (`server/uploads/`) with MIME and 500 KB limits instead of filling `localStorage`.
- **All Functional & Responsive Bugs Fixed:**
  - Exact `employee_fp` order matching (fixed `includes(name)` bug).
  - Date filtering (`created_at` stored in SQL Server) for reports and Excel exports.
  - Optional password field when editing users (leaving blank preserves current password).
  - `addUBuffet` now includes `الكل` for `super_admin` accounts.
  - Non-blocking toast notifications & in-page confirmation modal (replaced all `alert()` / `confirm()`).
  - Async image upload locks submit buttons while uploading.
  - Capped guest hospitality drink count (`1–50`) with transactional SQL insert & menu item existence check.
  - Mobile/tablet fixes: truncating header, horizontally scrollable manager tabs, `min-w-*` tables with fixed headings, scrollable `editUserModal`, `text-base md:text-sm` inputs (prevents iOS auto-zoom), larger touch targets, clean `hidden`/`grid`/`flex` toggling.

---

## Setup on Your Company Server (SQL Server)

### 1. Create the Database in SQL Server
Open **SQL Server Management Studio (SSMS)** (or `sqlcmd`) and create the empty database:
```sql
CREATE DATABASE BuffetDB;
```
> Ensure **SQL Server Authentication (Mixed Mode)** and **TCP/IP** are enabled in SQL Server Configuration Manager, and grant your app DB user `db_owner` (or read/write + DDL on first run) on `BuffetDB`.

### 2. Configure `.env`
Copy `.env.example` to `.env` and fill in your SQL Server connection details:
```powershell
Copy-Item .env.example .env
```
Key settings:
- **Standard TCP port:** `DB_SERVER=192.168.1.50`, `DB_PORT=1433`, leave `DB_INSTANCE=` empty.
- **Named instance (e.g. SQLEXPRESS):** `DB_SERVER=localhost`, `DB_INSTANCE=SQLEXPRESS`, leave `DB_PORT=` empty.
- **Initial admin passwords:** Change `SEED_SUPER_ADMIN_PASS` and `SEED_MANAGER_PASS` in `.env` before first run. (They are only used once when the `users` table is empty.)

### 3. Install & Build
```powershell
npm install
npm run build:css
```

### 4. Initialize Tables & Start Server
The server automatically runs `server/schema.sql` (idempotently) and seeds initial data on startup if the tables are empty. You can also run it manually:
```powershell
npm run init-db
npm start
```
Health check: `http://localhost:3000/api/health`

### 5. Access from Phones, Tablets & PCs on Company Wi-Fi / LAN
1. Open TCP port `3000` (or your configured `PORT`) in Windows Firewall on the server machine.
2. Share `http://<SERVER-IP>:3000/` with employees and buffet tablets.
3. For 24/7 production use on Windows Server, run with **PM2** (`pm2 start server/server.js --name buffet-app`) or **NSSM** as a Windows Service, and put IIS / Nginx in front with an internal HTTPS certificate (then set `COOKIE_SECURE=true` in `.env`).

---

## Project Structure
- `index.html`, `home.html` — Responsive Arabic RTL frontend pages
- `js/api.js` — REST API client
- `js/app.js` — UI logic, SSE real-time updates, modals, toasts
- `css/input.css` → `css/tailwind.css` — Locally compiled Tailwind CSS
- `server/server.js` — Express server serving API, uploads, self-hosted fonts/icons, and UI
- `server/schema.sql` — Idempotent SQL Server (T-SQL) schema & indexes
- `server/initDb.js` — Schema runner & one-time initial seed script
- `server/auth.js` — `scrypt` password hashing & SQL Server-backed session auth
- `server/events.js` — Server-Sent Events (SSE) broadcaster
- `server/routes/api.js` — All parameterized REST API routes & CSV export
- `server/uploads/` — Uploaded menu/category icon files
