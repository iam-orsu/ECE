# ECE Platform (Online PCB Designer & Simulator)

An all-in-one, browser-based Electronics & Communication Engineering (ECE) platform built for **engineering college students and beginners**.

Long-term goal: one web platform where students can design and simulate PCBs, breadboards, basic analog circuits, and microcontroller projects directly in the browser.

**V1 focus:** A clean, beginner-friendly **direct-on-board 2D PCB Editor + Browser Circuit Simulator**, live online for students.

---

## Locked-In Product Decisions

These decisions were finalized during discovery and brainstorming:

| Decision | Choice |
| :--- | :--- |
| **Target audience** | Engineering college students and beginners |
| **V1 editor mode** | **Direct-on-board 2D PCB editor** (no separate schematic capture step in V1) |
| **Simulation in V1** | **Required.** Students must be able to simulate what they build |
| **Simulation scope** | Roadmap covers **both** basic electronics and microcontrollers. V1 starts with **basic analog electronics** (`ngspice` WASM in browser); microcontroller firmware emulation (Arduino/ESP32) follows in Phase 2 |
| **Build order** | **1. 2D PCB board -> 2. Simulation -> 3. 3D view** (then breadboards & MCUs) |
| **3D chip assets first?** | **No.** 3D comes last and uses procedural geometry + converted open-source models |
| **Team size** | Solo developer (plus AI dev assistant) |
| **Timeline** | ~4 weeks for V1 PCB + basic simulation |
| **V1 launch target** | **Live online for students** (not just a local demo) |
| **Preferred stack** | **React + TypeScript (Vite) + Node.js + MySQL** |

---

## Market & Technical Research

### 1. Reference Sites Analyzed

The three reference sites actually represent three distinct product styles:

- **EasyEDA** (`https://easyeda.com/`)
  - Full-featured EDA suite: schematic capture, multi-layer PCB layout, SPICE analog simulation (LTspice/ngspice-style, not microcontrollers), WebGL 3D viewer, and massive cloud part libraries tied to LCSC/JLCPCB.
  - Architecture: HTML5/WebGL client rendering, JSON project files in the cloud, server-side database/libraries, optional Electron desktop wrapper.
  - Key takeaway: Full EasyEDA parity is a multi-year, multi-team effort. Good reference for workflows and 3D presentation, not for V1 scope.

- **PCBEditor** (`https://pcbeditor.com/`)
  - AI-native browser PCB platform (built by RoboDIB).
  - Plain-English prompts generate component parts, schematics, routed PCBs, 2D/3D previews, DRC checks, and Gerber/KiCad/STEP exports.
  - Key takeaway: Interesting future differentiator (Phase 2/3 AI assistant), not required for V1 core.

- **Protoboard Designer** (`https://protoboarddesigner.com/`)
  - Schematic-less, touch-first WYSIWYG PCB layout tool for makers (closest match to our V1 approach).
  - Uses a **WebAssembly (WASM)** core in the browser for smooth rendering of 15,000+ footprints, copper pours, DRC, 3D preview, Gerber/Excellon export, and cross-platform cloud sync.
  - Key takeaway: Validated model for direct-on-board PCB design in the browser.

### 2. Why "All Simulation Online" Needs Multiple Engines

In electrical engineering, different simulations rely on completely different engines:

| Simulation Type | Example Circuits | Best Browser Engine | Notes |
| :--- | :--- | :--- | :--- |
| **Analog / Circuit (SPICE)** | Resistors, LEDs, capacitors, diodes, transistors, op-amps, 555 timers, filters | **`ngspice` compiled to WASM** (`eecircuit-engine`, `@o.z/ngspice-wasm`) | Accurate DC, AC, and transient analysis. Runs 100% client-side in a Web Worker (zero server CPU cost). |
| **Real-time Visual Learning** | Basic current flow, voltage color animations, interactive switches | **CircuitJS1-style custom solver** | Great for intuition and instant visual feedback; limited semiconductor model accuracy compared to SPICE. |
| **Microcontroller / Firmware** | Arduino, ESP32, STM32, C++/MicroPython, I2C/SPI sensors | **CPU emulation** (like **Wokwi**) | Instruction-level emulation; separate architecture from SPICE. Planned for Phase 2. |

### 3. Key Open-Source Building Blocks

Standing on proven open-source libraries keeps a 4-week solo V1 realistic:

- **`tscircuit` ecosystem** (MIT)
  - Code-first React/TS electronics framework with a universal **`circuit_json`** intermediate representation.
  - Packages worth reusing or adopting patterns from:
    - `circuit-json-to-gerber` (generate Gerber + Excellon `.drl` manufacturing files directly in JS/TS)
    - `@tscircuit/dsn-converter` (Specctra DSN export for optional autorouting via Freerouting)
    - `jscad-electronics` / `jscad-fiber` (procedural 3D component generation in JS/TS/React)
    - `3d-viewer` (interactive 3D PCB preview patterns)
- **Simulation engines**
  - `eecircuit-engine`: JS/TS wrapper around `ngspice` WASM for browser simulation.
  - `@o.z/ngspice-wasm`: lightweight Emscripten-compiled `ngspice` package with TypeScript definitions.
- **Autorouting (optional later)**
  - **Freerouting** (Java CLI) via Specctra `.dsn` / `.ses` files on a backend worker.
- **Existing 3D & footprint libraries**
  - Official **KiCad** libraries (`kicad-packages3D`, symbols, footprints).
  - License note: Most official KiCad 3D models are **CC-BY-SA 4.0** (commercial use allowed with attribution and share-alike for modified models; verify legal requirements before redistribution).
  - Manufacturer STEP models (e.g., SnapEDA/Ultra Librarian) often have proprietary licenses; do not assume they are open source.

### 4. Should We Create 3D Chip Assets First?

**No.** Building 3D models in Blender before the data model and 2D editor work is a major time sink.

Strategy for **Phase 2 (3D View)**:
1. **Procedural 3D generation first:** Standard packages (0402/0603/0805 resistors & capacitors, DIP, SOIC, SOT-23, QFN, pin headers) are simple parametric shapes generated in code (`jscad-electronics` or Three.js geometry) straight from footprint dimensions.
2. **Convert open-source KiCad models:** Batch-convert `.step` / `.wrl` files to **`.glb` / `.gltf`** (web-native format), optimize meshes (e.g., `meshoptimizer`), and load with Three.js `GLTFLoader`.
3. **Custom Blender models last:** Only for unique hero modules or custom sensors if actually needed.

---

## Architecture Overview

### Core Principle: One Universal Board JSON

Every feature reads and writes **one single JSON document** representing the board:
- Components (type, ref designator like `R1`, value like `220Ω`, position `x, y`, rotation, footprint, pins/pads)
- Copper traces (layer, width, polyline points, net name)
- Vias & board outline (dimensions, holes, layers)
- Metadata (version, settings, units)

Because everything shares one schema, adding **simulation**, **Gerber export**, **3D view**, **breadboard mode**, and **microcontrollers** later does not require rewriting the core data layer.

### System Diagram

```mermaid
flowchart LR
  subgraph Browser["Client (Student Browser)"]
    UI["React + TypeScript (Vite)"]
    Canvas2D["2D PCB Canvas (Canvas2D / WebGL)"]
    Worker["Web Worker (ngspice WASM)"]
    Viewer3D["3D Viewer (Phase 2: Three.js + GLB)"]
    UI --> Canvas2D
    UI --> Worker
    UI -.-> Viewer3D
  end

  subgraph Backend["Backend (Node.js)"]
    API["REST API (Auth, Projects, Parts, Exports)"]
    Jobs["Optional Worker (Freerouting / Heavy Exports)"]
    API --> Jobs
  end

  subgraph Data["Persistence"]
    DB[("MySQL 8+")]
    Storage[("Object Storage: S3 / R2 / MinIO")]
  end

  UI <--> API
  API <--> DB
  API <--> Storage
```

### Why Simulation Runs in the Browser (WASM)

- **Zero server CPU cost:** Heavy SPICE math runs on the student's laptop, not your Node.js server.
- **Responsive UI:** Running `ngspice` inside a **Web Worker** prevents freezing the React editor.
- **Offline-friendly & private:** Circuits evaluate instantaneously without round-tripping the server on every tweak.

---

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend** | React + TypeScript + Vite | App UI, editor panels, auth, dashboard |
| **2D PCB Canvas** | HTML5 Canvas2D (or PixiJS/WebGL if needed) | Fast pan/zoom/snap-to-grid at 60fps (avoid pure SVG for large boards) |
| **3D Viewer (Phase 2)** | Three.js / React Three Fiber + `.glb` | Lightweight board extrusion + component 3D models |
| **Simulation** | `eecircuit-engine` or `@o.z/ngspice-wasm` in a Web Worker | Client-side SPICE analog/transient/DC/AC simulation |
| **Waveform Plotting** | Lightweight chart library (e.g., Chart.js, Plotly, or `webgl-plot`) | Render voltage/current probes and simulation graphs |
| **DRC & Gerber Export** | Custom beginner checks + `circuit-json-to-gerber` (or adapter) | Friendly error hints + `.gbr`/`.drl` manufacturing zip |
| **Backend** | Node.js + Express/Fastify (TypeScript) | Auth, projects CRUD, versioning, part catalog, sharing |
| **Database** | MySQL 8+ | Users, projects, versions, component specs, shared links |
| **Object Storage** | S3 / Cloudflare R2 / MinIO | Store `.glb` assets, Gerber ZIPs, snapshots outside MySQL |

---

## Minimal MySQL Schema (V1)

Five core tables to start lean:

1. **`users`**
   - `id`, `name`, `email` (unique), `password_hash`, `role` (`student` | `admin`), `created_at`
2. **`projects`**
   - `id`, `user_id` (FK -> `users.id`), `title`, `description`, `board_type` (`pcb` | `breadboard` later), `board_json` (`JSON`), `thumbnail_url`, `is_public`, `created_at`, `updated_at`
3. **`project_versions`**
   - `id`, `project_id` (FK -> `projects.id`), `version_number`, `board_json` (`JSON`), `note`, `created_at`
4. **`components_catalog`**
   - `id`, `slug` (unique), `name`, `category` (`power` | `passive` | `semiconductor` | `ic` | `connector` | `mcu`), `default_value`, `footprint_json` (`JSON`), `spice_model_template` (`TEXT`), `model_3d_url` (nullable for Phase 2), `is_active`
5. **`shared_links`**
   - `id`, `project_id` (FK -> `projects.id`), `share_token` (unique), `permission` (`view` | `fork`), `expires_at` (nullable), `created_at`

---

## Planned Folder Structure

```text
ECE/
  client/                 # React + TypeScript + Vite frontend
    src/
      components/         # Toolbar, parts sidebar, properties panel, modals
      editor/             # 2D Canvas engine, pan/zoom, snap-to-grid, hit testing
      circuit/            # Universal Board JSON types, netlist builder, DRC checks
      sim/                # Web Worker + ngspice WASM bridge + waveform plots
      templates/          # Starter beginner circuits (LED, Divider, 555 Blinker)
      pages/              # Auth, dashboard, editor, shared project view
  server/                 # Node.js + TypeScript API
    src/
      routes/             # auth, projects, components, share, export
      db/                 # MySQL connection, migrations, seed (starter parts)
      services/           # export adapters, validation
  shared/                 # Shared Board JSON schema & types (used by client + server)
  README.md
```

---

## Starter Student Component Library (V1 Target: ~15 to 20 Parts)

Keep V1 tight with the exact parts engineering freshmen actually use:

- **Power & Ground:** DC Battery / Voltage Source, Ground (`GND`), VCC Rail
- **Passives:** Resistor, Potentiometer, Ceramic Capacitor, Electrolytic Capacitor, Inductor
- **Switches & IO:** Push Button, Toggle Switch, Pin Headers (2-pin / 4-pin / 8-pin)
- **Diodes & LEDs:** Standard Diode, LED (Red/Green/Blue/Yellow)
- **Active / ICs:** NPN Transistor (e.g., 2N2222 / BC547), Op-Amp (e.g., LM741 / generic), 555 Timer
- **Placeholder footprint for future MCU phase:** Arduino Uno / ESP32 DevKit outline (layout-ready in V1, firmware sim in Phase 2)

---

## Roadmap

### V1 (Weeks 1 to 4: Live Online for Students)

- **Week 1: Foundation & Live 2D Board**
  - Set up `client/`, `server/`, `shared/`, and MySQL migrations + seed.
  - Auth + project dashboard (create, rename, delete, save, load).
  - Interactive 2D Canvas board: pan, zoom, snap-to-grid, layers (Top Copper, Bottom Copper, Silkscreen, Board Outline).
  - Place, move, rotate, delete starter components using Board JSON.
- **Week 2: Copper Traces & Friendly Error Checks**
  - Draw copper tracks between pads, add vias to swap layers.
  - Undo/redo stack and properties panel (edit values like `220Ω` -> `1kΩ`, LED color).
  - Beginner-friendly DRC in plain English (unconnected pin, short circuit, overlapping part).
  - Shareable project link + basic Gerber export.
- **Week 3: Browser Circuit Simulation**
  - Board JSON -> SPICE netlist generator.
  - Integrate `ngspice` WASM (`eecircuit-engine` / `@o.z/ngspice-wasm`) inside a Web Worker.
  - Run DC / transient simulations, display voltage/current probes, light up LEDs, plot waveforms.
- **Week 4: Templates, Polish & Deploy**
  - Starter templates ("LED + Resistor", "Voltage Divider", "555 LED Blinker").
  - Deploy live (React static build + Node API + MySQL + HTTPS).
  - Test on low-end/integrated-GPU laptops and fix launch bugs.

### Phase 2 (Post-V1 Expansion)

- **3D PCB View:** Three.js board extrusion + procedural (`jscad-electronics`) and converted KiCad `.glb` models.
- **Microcontroller Simulation:** Browser CPU/firmware emulation (Arduino/ESP32) connected to virtual pins/peripherals.
- **Breadboard Mode:** Drag-and-drop virtual breadboard + jumper wires using the same circuit netlist core.
- **Schematic Capture:** Optional blueprint view synced with the PCB layout.
- **Optional Future Features:** Autorouting (Freerouting), AI prompt-to-board assistant, classroom assignments/grading.

---

## Dev Environment Notes

Local machine checked on 2026-12-30:

- **OS:** Windows 11 Pro (10.0.26300)
- **CPU:** AMD Ryzen 5 5625U (6 cores / 12 threads)
- **RAM:** 24 GB total (~15 GB free)
- **GPU:** AMD Radeon integrated graphics (512 MB dedicated VRAM reported, shares system RAM)
  - Plenty for 2D Canvas + lightweight Three.js 3D previews. Also a great baseline for student laptops.
- **Disk space:**
  - `C:` **293.5 GB free** / 358.5 GB
  - `D:` **11.2 GB free** / 50 GB (watch `node_modules` and large asset caches on `D:`)
- **Tooling note:** `node` / `npm` were not on PATH yet when checked. Install Node.js LTS + MySQL before scaffolding.

---

## Guardrails & Risks to Watch

- **Scope creep:** Lock V1 to direct-on-board 2D + basic analog simulation. Resist adding schematic capture, 3D modeling, or MCU emulation until V1 is live.
- **Non-ECE sanity checks:** Pair with at least one ECE engineer, professor, or senior student to review starter footprints, pinouts, and test circuits once a week.
- **Component licensing:** Double-check licenses before bundling third-party 3D models or manufacturer footprints in a commercial product.
- **File size in MySQL:** Store heavy assets (`.glb`, exported Gerber ZIPs) in object storage, not as database BLOBs.
