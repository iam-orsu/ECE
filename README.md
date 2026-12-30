# Instacks ECE Simulations

A browser-based 3D PCB design and circuit simulation studio built for engineering college students and beginners.

Students can place real 3D electronic components on a PCB, route top and bottom copper traces, run live SPICE circuit simulations directly in the browser, inspect waveforms and voltages, validate their layout with visual design rule checks, and export manufacturing-ready files without installing desktop EDA software.

---

## Key Features

### 3D PCB Studio
- **Real 3D CAD assets:** Renders 14 official KiCad `.step` component models in the browser using OpenCASCADE WebAssembly (`occt-import-js`) with multi-material face colors, plus procedural 3D fallbacks for `GND`, `VCC`, and SPDT slide switches.
- **Auto-rendered part thumbnails:** Generates 128x128 preview icons directly from the 3D models for the searchable, category-filtered parts library.
- **Smooth 60fps interaction:** Three.js scene with damped orbit controls, `3D` / `Top` / `Bottom` camera presets, continuous dragging, configurable snap grid, part rotation, undo/redo history, and board resizing (`30-200 mm`).
- **Board customization:** Configurable solder mask color picker (with automatic high-contrast silkscreen and net highlighting) and custom board silkscreen text (default: `INSTACKS ECE SIMULATIONS`).
- **Layer visibility toggles:** Toggle Top Copper, Bottom Copper, Silkscreen, and 3D Components independently.

### Routing, Nets & DRC
- **Two-layer copper routing:** Place copper traces on Top and Bottom layers and drop plated vias to swap layers.
- **Full-net highlighting:** Selecting a trace or via highlights the connected electrical net across layers using high-contrast colors adapted to the active solder mask.
- **Visual 3D DRC:** Real-time Design Rule Check panel (`EDGE`, `COLLISION`, `WIDTH`, `CLEARANCE`, `UNROUTED`) with 3D rings and pins marking each issue on the board. Re-runs automatically as edits are made while the panel is open.

### Browser Circuit Simulation (`ngspice` WASM)
- **Zero server CPU cost:** Runs real SPICE simulation client-side via lazy-loaded `eecircuit-engine` (`ngspice` compiled to WebAssembly) with queued execution to prevent race conditions.
- **DC operating point & transient waveforms:** Evaluates node voltages, power source totals, LED currents/forward voltages, and `.tran` transient curves rendered in a built-in SVG oscilloscope chart.
- **Interactive components:**
  - 5mm LEDs illuminate with a vivid 3D inner core, halo aura, PCB light spill, and colored point light scaled to real simulated current.
  - Interactive potentiometer wiper percentage, real SPDT slide switch toggling (`A`/`B`), and momentary tactile push button press animation with internal pin bridging.
- **3D voltage probes:** Place probe pins directly onto pads, traces, or vias to display live voltage badges projected over the 3D scene.
- **Beginner diagnostics:** Plain-English simulation warnings for common wiring mistakes and layout-only Phase 2 parts.

### Import & Manufacturing Exports
- **JSON Import / Export:** Round-trip `BoardJson` files (including `solderMaskColor` and `silkscreenText`) with strict coordinate, trace, and via validation on import.
- **3D PNG Snapshot:** On-demand high-resolution capture of the current 3D view.
- **Gerber + Drill ZIP:** Exports RS-274X Gerber layers and Excellon metric drill files packaged via `jszip` (including mounting hole solder mask openings).
- **BOM & CPL CSV:** Generates grouped Bill of Materials (`BOM.csv`) and Pick-and-Place centroid (`CPL.csv`) spreadsheets for PCB assembly.

---

## Architecture

Every editor, simulation, DRC, and export feature reads and writes a single universal **`BoardJson`** schema defined in `shared/board.ts`.

```mermaid
flowchart LR
  subgraph Browser["Client (Browser)"]
    UI["React + TypeScript (Vite)"]
    Scene["Three.js 3D PCB Studio"]
    OCCT["OpenCASCADE WASM (occt-import-js)"]
    SPICE["ngspice WASM (eecircuit-engine)"]
    Tools["DRC + Gerber / BOM / CPL / JSON / PNG"]
    UI --> Scene
    Scene --> OCCT
    UI --> SPICE
    UI --> Tools
  end

  subgraph Server["API Server (Node.js + Express)"]
    API["REST API (Auth, Catalog, Projects, Share)"]
  end

  subgraph DB["Persistence"]
    MySQL[("MySQL 8+")]
  end

  UI <--> API
  API <--> MySQL
```

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 18, TypeScript 5.7, Vite 6, `lucide-react` | Precision light-mode CAD UI, toolbars, panels, waveform viewer |
| **3D Engine** | Three.js (`0.188`), `OrbitControls` | Real-time 3D board, copper, silkscreen, probes, DRC markers, LED glow |
| **CAD Importer** | `occt-import-js` (WASM) | Parses official KiCad `.step` models in the browser |
| **Simulation** | `eecircuit-engine` (`2.2.0`, `ngspice` WASM) | Client-side DC and transient SPICE simulation |
| **Exports** | `jszip` + custom generators | RS-274X Gerber, Excellon drill, BOM/CPL CSV, JSON, PNG |
| **Backend** | Node.js, Express 4, TypeScript, `zod`, `jsonwebtoken` | REST API, validation, guest mode / JWT auth, project versioning |
| **Database** | MySQL 8+ (`mysql2`) | Users, projects, version history, component catalog, shared links |

---

## Project Structure

```text
ECE/
  client/
    public/
      occt-import-js.wasm         # OpenCASCADE WASM binary
      models/                     # 14 KiCad .step 3D models + ATTRIBUTION.md
    src/
      components/
        WaveformChart.tsx         # SVG transient oscilloscope plot
      editor/
        boardMath.ts              # Pad transforms, grid snapping, ID helpers
        starterBoards.ts          # Built-in dual-LED demo board
      export/
        boardIO.ts                # Validated JSON import/export & slug helpers
        gerberExporter.ts         # RS-274X Gerber + Excellon drill ZIP export
        manufacturingCsv.ts       # Grouped BOM & CPL CSV exporters
      pcb/
        drcChecker.ts             # EDGE, COLLISION, WIDTH, CLEARANCE, UNROUTED
      sim/
        netlistBuilder.ts         # Union-Find connectivity & SPICE netlist builder
        spiceRunner.ts            # Lazy queued ngspice WASM runner
      three/
        PcbStudioCanvas.tsx       # Main Three.js 3D PCB Studio canvas
        stepModelLibrary.ts       # STEP loader, materials, thumbnails, LED glow
      api.ts                      # Typed backend API client
      App.tsx                     # Workspace state, history, simulation, exports
      styles.css                  # Light-mode engineering CAD styling
  server/
    src/
      db/
        pool.ts                   # MySQL connection pool
        schema.sql                # Database schema (5 tables)
        seedComponents.ts         # 18 starter component definitions
        setup.ts                  # Schema creation & idempotent component seed
      routes/
        authRoutes.ts             # /api/auth/*
        componentRoutes.ts        # /api/components
        projectRoutes.ts          # /api/projects/*
      auth.ts                     # scrypt password hashing, JWT, guest mode
      index.ts                    # Express server, /api/health, /api/share/:token
    .env.example                  # Environment variable template
  shared/
    board.ts                      # Universal BoardJson & component types
  examples/
    traffic_light_3led.json       # Verified 3-LED (Red/Yellow/Green) sample board
  package.json                    # Root convenience scripts
```

---

## Component Library (18 Starter Parts)

| Category | Components |
| :--- | :--- |
| **Power** | DC Battery / Source (`power_dc`), Ground (`ground`), VCC Power Pad (`vcc`) |
| **Passives** | Resistor (`resistor`), Potentiometer (`potentiometer`), Ceramic Capacitor (`capacitor_ceramic`), Electrolytic Capacitor (`capacitor_electrolytic`), Inductor (`inductor`) |
| **Semiconductors** | Diode (`diode`, 7.62mm pitch), 5mm LED (`led`), NPN Transistor TO-92 (`npn_transistor`) |
| **Connectors & Switches** | Tactile Push Button (`push_button`), Slide / Toggle Switch SPDT (`switch_toggle`), Pin Header 1x2 (`header_2pin`), Pin Header 1x4 (`header_4pin`) |
| **ICs & MCU (Layout-Ready)** | LM741 Op-Amp DIP-8 (`opamp_lm741`), NE555 Timer DIP-8 (`timer_555`), ESP32 DevKit Outline (`esp32_devkit_outline`) |

> Note: `opamp_lm741`, `timer_555`, and `esp32_devkit_outline` are currently layout-ready with 3D geometry and footprints; behavioral IC and MCU firmware simulation are planned for the next phase.

---

## Database Schema

Five tables in `ece_platform` (`server/src/db/schema.sql`):

- **`users`**: Student/admin accounts with `scrypt`-salted password hashes.
- **`projects`**: Active board metadata and `board_json` document (`JSON`).
- **`project_versions`**: Numbered snapshots of project revisions (handles concurrent saves safely).
- **`components_catalog`**: Seeded component catalog with footprints, SPICE templates, and categories.
- **`shared_links`**: Expiring share tokens for view-only or forkable shared boards.

---

## REST API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service and MySQL connectivity check |
| `POST` | `/api/auth/register` | Create a student account and issue a JWT |
| `POST` | `/api/auth/login` | Authenticate and issue a JWT |
| `GET` | `/api/auth/me` | Return the active user profile |
| `GET` | `/api/components` | List active catalog parts (supports `?category=` and `?q=`) |
| `GET` | `/api/projects` | List projects for the current user |
| `POST` | `/api/projects` | Create a new PCB project (seeds version 1) |
| `GET` | `/api/projects/:id` | Load a project and its `boardJson` |
| `PUT` | `/api/projects/:id` | Update project fields/board; pass `saveVersion: true` to record a revision |
| `DELETE` | `/api/projects/:id` | Delete a project |
| `POST` | `/api/projects/:id/share` | Generate a random share token for a project |
| `GET` | `/api/share/:token` | Fetch a shared board by token (public, checks expiry) |

---

## Getting Started (Local Development)

### Prerequisites
- **Node.js** (LTS recommended; tested with standard npm packages and zero native C++ addons)
- **MySQL 8+** running locally

### 1. Install Dependencies

```bash
npm --prefix server install
npm --prefix client install
```

### 2. Configure Environment Variables

Copy `server/.env.example` to `server/.env` and fill in your local MySQL credentials and a strong `JWT_SECRET`:

```env
PORT=4000
CLIENT_ORIGIN=http://localhost:5173
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password_here
DB_NAME=ece_platform
JWT_SECRET=replace_with_a_long_random_secret
# Set to true in production to enforce JWT authentication
AUTH_REQUIRED=false
```

> Auth defaults to **guest mode** (`guest@ecestudio.local`) when `AUTH_REQUIRED` is unset or `false` for frictionless local testing. Set `AUTH_REQUIRED=true` before deploying live to students.

### 3. Initialize & Seed the Database

```bash
npm run db:setup
```

### 4. Start Development Servers

Run in two terminals:

```bash
# Terminal 1: Express API on http://localhost:4000
npm run dev:server

# Terminal 2: Vite dev server on http://localhost:5173
npm run dev:client
```

### 5. Production Build

```bash
npm run build
npm --prefix server start
```

### Try a Verified Sample Circuit

Click **Import** in the top toolbar and select [`examples/traffic_light_3led.json`](examples/traffic_light_3led.json) to load a verified 3-LED (Red, Yellow, Green) circuit, then click **Run** to simulate it in `ngspice` WASM.

---

## Roadmap

### PCB Lab Enhancements
- 1-click **Lab Experiments** gallery (Ohm's Law, Voltage Divider, RC Charging Curve, Transistor Switch, Diode Rectifier, Traffic Light)
- **Ratsnest airwires** showing remaining unrouted pin connections
- Behavioral SPICE models for **`NE555` Timer** and **`LM741` Op-Amp**
- **45-degree trace snapping** and trace width presets (signal vs power)
- **Copper pour / ground plane** fill and optional autorouting
- Optional 2D schematic capture synced to PCB layout

### Platform Expansion
- **Arduino / ESP32 Lab** tab with browser firmware execution and virtual peripherals
- **Breadboard mode** sharing the same netlist and simulation core
- Production deployment with `AUTH_REQUIRED=true` and HTTPS

---

## Asset Attribution & Licensing

The 3D `.step` models in `client/public/models/` are sourced from the official **KiCad 3D Packages Library** (`kicad-packages3D`) under **CC-BY-SA 4.0** (with the KiCad library exception). See [`client/public/models/ATTRIBUTION.md`](client/public/models/ATTRIBUTION.md) for the complete model list and upstream source details.
