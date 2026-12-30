# Sample Experiment: Light Up Your First LED

A super simple, zero-experience guide to building and simulating your very first 3D PCB circuit in **Instacks ECE Simulations**.

**What we are building:**
`Battery (V1)` -> `Resistor (R1)` -> `5mm LED (LED1)` -> `Ground (GND)`

---

## Step 1: Start With a Clean Board
1. Open the app (`http://localhost:5173/`).
2. Make sure the board is empty (`0 PARTS` and `0 TRACES` in the bottom bar). If any old parts or wires are still there, click them and press **`Delete`** (or switch to **Bottom** layer too and clear any blue leftover wire).

---

## Step 2: Place the Battery
1. Click **Battery** in the left **Components** sidebar (top-left icon).
2. Click the **left side** of the green board to drop it there.

---

## Step 3: Place the Resistor
1. Click **Resistor** in the left sidebar.
2. Click near the **middle of the board**, leaving a little gap to the right of the battery.

*(Why? A resistor slows down the electricity so it does not burn out the LED.)*

---

## Step 4: Place the LED
1. Click **5mm LED** in the left sidebar.
2. Click to the **right of `R1`** to drop it there.

---

## Step 5: Place Ground
1. Click **Ground** in the left sidebar.
2. Click near the **bottom middle** of the board, right below `R1`.

*(Only drop one Ground! If you drop an extra one by mistake, click it and press **`Delete`**.)*

---

## Step 6: Hide 3D Models So You Can See the Holes
1. Click the **Inspector** panel icon (top-right, next to Undo/Redo).
2. Under **LAYERS**, toggle **3D Models** to **OFF**.
3. Now you can clearly see all 7 gold pin holes:
   - **`V1` (Battery):** left square hole = `+`, right round hole = `-`
   - **`R1` (Resistor):** left hole and right hole
   - **`LED1` (LED):** left round hole = `+`, right square hole = `-`
   - **`GND` (Ground):** single hole

---

## Step 7: Draw the 4 Copper Wires
Click **Trace** in the top toolbar (keep **Top** selected).

*(Tip: If a wire goes somewhere weird, press **`Esc`** to cancel it.)*

### Wire 1: Battery `+` to Resistor
1. Click the **left square hole of `V1` (`+`)**.
2. Click **empty green space slightly above `V1`** (so we go around the other hole).
3. Click the **left hole of `R1`**.

### Wire 2: Resistor to LED `+`
1. Click the **right hole of `R1`**.
2. Click the **left round hole of `LED1` (`+`)**.

### Wire 3: LED `-` to Ground
1. Click the **right square hole of `LED1` (`-`)**.
2. Click **empty green space directly below `LED1`** (level with `GND`).
3. Click the **`GND` hole**.

### Wire 4: Battery `-` to Ground
1. Click the **right round hole of `V1` (`-`)**.
2. Click **empty green space directly below `V1`** (level with `GND`).
3. Click the **`GND` hole**.

---

## Step 8: Run It and Watch It Glow!
1. In the right **Inspector** panel, toggle **3D Models** back **ON**.
2. Click **`3D`** on the top-right of the canvas.
3. Click **`Run`** (green button in the top toolbar).
4. **Your red LED lights up live!**

---

## Quick Troubleshooting
- **"Short circuit on V1" warning?** Click **`• Bottom`** in the top toolbar to flip under the board and check for any leftover blue wire touching `V1`'s holes. Click it and press **`Delete`**, then click **`• Top`** and hit **`Run`** again.
- **Want to verify your layout?** Click **DRC** in the top toolbar to check for overlapping parts or board-edge issues.
- **Want to save your board?** Click **Save** (or press **`Ctrl+S`**).
- **Want to add a push button?** Try importing [`examples/button_led.json`](examples/button_led.json), click **Run**, and press and hold the 3D button!
