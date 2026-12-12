export const IMPROVED_PYTHON_SOURCE = `import math
import random
import time
import tkinter as tk
from tkinter import font as tkfont

# CRIMSON EYE // ULTRA ASCII WATCHER (Upgraded Python Edition)
# Zero external dependencies — standard library only.
# Run:  python crimson_eye.py
# Controls:
#   Move mouse  -> Smooth eye tracking with 3D foreshortening
#   Left click  -> Dormant -> 1 Tomoe -> 2 Tomoe -> 3 Tomoe -> Mangekyo -> Glitch Reboot
#   B / Space   -> Blink manually
#   Esc         -> Exit

W, H = 1080, 650
COLS, ROWS = 148, 68
CW, CH = W / COLS, H / ROWS
RAMP = " .'\`^\\":,;Il!i><~+_-?][}{1)(|\\\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$"
RAMP_MAX = len(RAMP) - 1
GLITCH_CHARS = "@#$%&/!?<>[]{}=+*^~"

U_MIN, U_MAX = -0.96, 0.98
U_SPAN = U_MAX - U_MIN
IRIS_R = 0.405
TWO_PI = math.tau

STAGE_NAMES = [
    "CRIMSON EYE // DORMANT",
    "SHARINGAN // ONE TOMOE",
    "SHARINGAN // TWO TOMOE",
    "SHARINGAN // THREE TOMOE",
    "MANGEKYO // ITACHI",
]

WHISPERS = [
    "THE EYE FOLLOWS YOUR GAZE",
    "PERCEPTION AWAKENING",
    "KINETIC CLARITY LOCKED",
    "PREDICTIVE GAZE COMPLETE",
    "WITHIN THE TSUKUYOMI",
]


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else (hi if v > hi else v)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def smin(a, b, k):
    h = clamp(0.5 + 0.5 * (b - a) / k)
    return b * (1.0 - h) + a * h - k * h * (1.0 - h)


def hx(r, g, b):
    return "#%02x%02x%02x" % (
        int(clamp(r, 0, 255)),
        int(clamp(g, 0, 255)),
        int(clamp(b, 0, 255)),
    )


def sample_lid(t, blink, gaze_y, squint):
    ct = clamp(t)
    sb = ct * ct * (3.0 - 2.0 * ct)
    base = 0.068 * (1.0 - sb) - 0.028 * sb
    s_up = (ct ** 0.78) * ((1.0 - ct) ** 1.04) * 3.62
    s_lo = (ct ** 1.08) * ((1.0 - ct) ** 0.76) * 3.64
    duct = 0.030 * math.exp(-(((ct - 0.055) / 0.048) ** 2))
    open_up = (0.388 - gaze_y * 0.072 - squint * 0.048) * s_up + duct * 0.48
    open_lo = (0.326 + max(0.0, gaze_y) * 0.036 - squint * 0.052) * s_lo + duct * 0.44
    meet = base + open_lo * 0.74
    return lerp(base - open_up, meet, blink), lerp(base + open_lo, meet, blink), base


def seal_sdf(lx, ly, r, a, stage):
    """Anti-aliased SDF for 1/2/3 curved tomoe and Itachi's 3-blade Mangekyo."""
    if stage == 0:
        return 10.0

    if stage in (1, 2, 3):
        r_orbit = 0.568
        d_min = abs(r - r_orbit) - 0.015
        head_r = 0.114
        tail_span = 0.86
        step = TWO_PI / stage
        for n in range(stage):
            base_a = n * step - math.pi * 0.5
            hx_p = r_orbit * math.cos(base_a)
            hy_p = r_orbit * math.sin(base_a)
            d_head = math.hypot(lx - hx_p, ly - hy_p) - head_r
            if d_head < d_min:
                d_min = d_head
            # Fixed angular offset relative to each fixed tomoe head anchor
            diff = math.atan2(math.sin(a - base_a), math.cos(a - base_a))
            if -0.05 <= diff <= tail_span:
                s = clamp(diff / tail_span)
                r_spine = r_orbit + 0.052 * math.sin(s * math.pi * 0.92) - 0.032 * s * s
                half_w = head_r * 0.96 * ((1.0 - s) ** 1.48)
                d_tail = abs(r - r_spine) - half_w
                if d_tail < d_min:
                    d_min = d_tail
        return d_min

    # Stage 4: Itachi-inspired spiraling 3-blade pinwheel with central red pinhole
    d_hub = r - 0.226
    d_outer = 0.848 - r
    ur = clamp((r - 0.16) / 0.71)
    swirl = 1.38 * (ur ** 1.15)
    rel = a - swirl
    sec = math.atan2(math.sin(rel * 3.0), math.cos(rel * 3.0)) / 3.0
    delta = sec - 0.075 * math.sin(ur * math.pi * 0.92)
    rim_flare = 0.28 * (smoothstep(0.55, 1.0, ur) ** 1.65)
    hub_flare = 0.18 * ((1.0 - ur) ** 2.4)
    w_lead = 0.165 + 0.085 * ur + hub_flare
    w_trail = 0.165 + 0.175 * math.sin(ur * math.pi * 0.88) + rim_flare + hub_flare
    d_blade = (delta - w_lead if delta >= 0 else -delta - w_trail) * max(0.24, r)
    seal = smin(smin(d_hub, d_blade, 0.068), d_outer, 0.076)
    return max(seal, 0.094 - r)


class CrimsonEyeApp:
    def __init__(self, root):
        self.root = root
        root.title("CRIMSON EYE // ASCII WATCHER")
        root.configure(bg="#030103")
        root.resizable(False, False)

        self.cv = tk.Canvas(
            root, width=W, height=H, bg="#030103",
            highlightthickness=0, cursor="crosshair",
        )
        self.cv.pack()

        self.font = tkfont.Font(family="Consolas", size=7, weight="bold")
        self.small = tkfont.Font(family="Consolas", size=9)
        self.heading = tkfont.Font(family="Consolas", size=11, weight="bold")

        # Persistent canvas text item pool: avoids tearing/recreating 10k items per frame
        self.items = []
        self.prev = []
        self.base_x = [(gx + 0.5) * CW for gx in range(COLS)]
        self.base_y = [(gy + 0.5) * CH for gy in range(ROWS)]
        for gy in range(ROWS):
            y = self.base_y[gy]
            for gx in range(COLS):
                tid = self.cv.create_text(
                    self.base_x[gx], y, text="", fill="#030103", font=self.font
                )
                self.items.append(tid)
                self.prev.append(("", "", 0))

        self.title_id = self.cv.create_text(
            22, 18, text=STAGE_NAMES[0], fill="#c8354e", font=self.heading, anchor="nw"
        )
        self.hint_id = self.cv.create_text(
            W - 22, 20,
            text="MOVE TO TRACK  •  CLICK TO AWAKEN  •  B BLINK  •  ESC EXIT",
            fill="#6c4d55", font=self.small, anchor="ne",
        )
        self.whisper_id = self.cv.create_text(
            W / 2, H - 20, text=WHISPERS[0], fill="#7a3242", font=self.small
        )

        # Interaction and physical animation state
        self.tx, self.ty = 0.0, 0.0
        self.gx, self.gy = 0.0, 0.0
        self.stage = 0
        self.glitch_from = 4
        self.glitch = 0.0
        self.angle = 0.0
        self.spin_vel = 0.0
        self.pulse = 0.0
        self.pulse_r = 0.0
        self.blink_t = -1.0
        self.next_blink = 3.6
        self.last = time.perf_counter()

        # Precompute polar coordinates scalar
        self.cx, self.cy = W * 0.5, H * 0.535
        self.unit = min(W * 0.33, H * 0.50)

        self.cv.bind("<Motion>", self.on_move)
        self.cv.bind("<Button-1>", self.on_click)
        root.bind("<Escape>", lambda e: root.destroy())
        root.bind("b", lambda e: self.trigger_blink())
        root.bind("<space>", lambda e: self.trigger_blink())
        self.loop()

    def on_move(self, e):
        nx = (e.x - self.cx) / (W * 0.45)
        ny = (e.y - self.cy) / (H * 0.45)
        d = math.hypot(nx, ny)
        if d > 1e-4:
            s = math.tanh(d * 0.92) * 1.15 / d
            self.tx, self.ty = nx * s, ny * s

    def trigger_blink(self):
        if self.blink_t < 0:
            self.blink_t = 0.0

    def on_click(self, _e):
        if self.glitch > 0:
            return
        if self.stage == 4:
            self.glitch_from = 4
            self.stage = 0
            self.glitch = 1.2
            self.spin_vel = -13.5
            self.pulse = 1.0
        else:
            self.stage += 1
            self.spin_vel = 10.2 if self.stage == 4 else 5.2 + self.stage * 1.1
            self.pulse = 1.0
            self.pulse_r = 0.08

    def sample(self, u, v, t, y_up, y_lo, base, blink, icx, icy, inv_fs, gdx, gdy, stage, sin_r, cos_r, glow_k):
        if U_MIN < u < U_MAX and y_lo - y_up > 0.008 and y_up < v < y_lo:
            dist_up = v - y_up
            dist_lo = y_lo - v
            car_edge = -0.812 + 0.052 * (((v - (base + 0.012)) / 0.15) ** 2)
            car = 1.0 - smoothstep(car_edge - 0.022, car_edge + 0.024, u)

            sx, sy = clamp(u / 1.18, -0.96, 0.96), clamp((v - 0.01) / 0.88, -0.96, 0.96)
            sz = math.sqrt(max(0.06, 1.0 - sx * sx - sy * sy))
            ndotl = clamp(sx * -0.44 + sy * -0.58 + sz * 0.685)
            corner_ao = 0.45 + 0.55 * smoothstep(0.0, 0.22, t) * smoothstep(1.0, 0.79, t)
            lid_shad = 0.22 + 0.78 * (smoothstep(0.0, 0.15, dist_up) ** 0.72)
            lo_ao = 0.64 + 0.36 * smoothstep(0.0, 0.06, dist_lo)
            sl = (0.28 + 0.72 * (ndotl ** 0.82)) * corner_ao * lid_shad * lo_ao

            r, g, b = lerp(52, 238, sl), lerp(24, 214, sl), lerp(34, 212, sl)

            # Organic procedural scleral capillaries shifting slightly with gaze
            dc = math.hypot(u - icx, v - icy)
            if dc > IRIS_R + 0.02 and (t < 0.34 or t > 0.66):
                vu, vv = u - icx * 0.7, v - icy * 0.7
                vein = math.sin(vv * 48 + math.sin(vu * 22) * 2.1) * math.cos(vu * 17 - vv * 29)
                if vein > 0.84:
                    fade = ((0.34 - t) / 0.34 if t < 0.34 else (t - 0.66) / 0.34)
                    vm = clamp((vein - 0.84) * 4.5 * fade * lid_shad)
                    r, g, b = lerp(r, 165, vm), lerp(g, 20, vm), lerp(b, 32, vm)

            if car > 0.01:
                cs = 0.45 + 0.55 * clamp(1.0 - math.hypot((u + 0.885) / 0.10, (v - 0.055) / 0.082))
                r = lerp(r, lerp(64, 198, cs) * lid_shad, car)
                g = lerp(g, lerp(18, 86, cs) * lid_shad, car)
                b = lerp(b, lerp(28, 96, cs) * lid_shad, car)
                cspec = math.exp(-((u + 0.862) ** 2 + (v - 0.054) ** 2) / 0.00062) * lid_shad
                r, g, b = lerp(r, 255, cspec), lerp(g, 238, cspec), lerp(b, 240, cspec)

            # Circular foreshortened iris
            dxi, dyi = u - icx, v - icy
            along = dxi * gdx + dyi * gdy
            perp = -dxi * gdy + dyi * gdx
            uxi = (along * inv_fs * gdx - perp * gdy) / IRIS_R
            uyi = (along * inv_fs * gdy + perp * gdx) / IRIS_R
            ir = math.hypot(uxi, uyi)

            if ir < 1.05 and car < 0.9:
                alpha = (1.0 - smoothstep(0.92, 1.05, ir)) * (1.0 - car)
                lx = uxi * cos_r - uyi * sin_r
                ly = uxi * sin_r + uyi * cos_r
                ia = math.atan2(ly, lx)
                fiber = (
                    math.sin(ia * 43 + ir * 14)
                    + 0.55 * math.sin(ia * 79 - ir * 22 + math.sin(ia * 7) * 1.4)
                    + 0.32 * math.sin(ia * 119 + ir * 10)
                ) / 1.87
                coll = math.exp(-(((ir - (0.41 + 0.03 * math.sin(ia * 9))) / 0.065) ** 2))
                caustic = (clamp(uxi * 0.64 + uyi * 0.72 + 0.22) ** 1.55) * math.exp(-(((ir - 0.57) / 0.29) ** 2))
                shock = math.exp(-(((ir - self.pulse_r) / 0.14) ** 2)) * self.pulse if self.pulse > 0.01 else 0.0
                stroma = clamp(0.26 + glow_k * 0.24 + (0.5 + 0.5 * fiber) * 0.42 + coll * 0.22 + caustic * 0.50 + shock * 0.65, 0.04, 1.25)

                if stroma < 0.45:
                    k = stroma / 0.45
                    ir_r, ir_g, ir_b = lerp(34, 152, k), lerp(1, 5, k), lerp(7, 20, k)
                elif stroma < 0.88:
                    k = (stroma - 0.45) / 0.43
                    ir_r, ir_g, ir_b = lerp(152, 248, k), lerp(5, 36, k), lerp(20, 48, k)
                else:
                    k = clamp((stroma - 0.88) / 0.37)
                    ir_r, ir_g, ir_b = 255.0, lerp(36, 122, k), lerp(48, 84, k)

                limb = smoothstep(0.76, 0.94, ir)
                ir_r, ir_g, ir_b = lerp(ir_r, 8, limb), lerp(ir_g, 0, limb), lerp(ir_b, 3, limb)

                dark = 0.0
                if stage > 0:
                    ds = seal_sdf(lx, ly, ir, ia, stage)
                    dark = 1.0 - smoothstep(-0.016, 0.026, ds)
                    if -0.01 < ds < 0.11:
                        rim = math.exp(-((ds / 0.048) ** 2)) * 0.5
                        ir_r = min(255.0, ir_r + rim * 120)
                        ir_g = min(255.0, ir_g + rim * 30)
                    if stage == 4 and ir < 0.105:
                        pin = 1.0 - smoothstep(0.045, 0.10, ir)
                        ir_r, ir_g, ir_b = lerp(ir_r, 255, pin), lerp(ir_g, 44, pin), lerp(ir_b, 56, pin)
                if stage < 4:
                    pr = math.hypot(uxi + self.gx * 0.03, uyi + self.gy * 0.02)
                    dark = max(dark, 1.0 - smoothstep(0.24, 0.285, pr))

                il = lerp(lid_shad, 0.35 + 0.65 * lid_shad, glow_k * 0.6)
                ir_r = lerp(ir_r, 8, dark) * il
                ir_g = lerp(ir_g, 1, dark) * il
                ir_b = lerp(ir_b, 3, dark) * il
                r, g, b = lerp(r, ir_r, alpha), lerp(g, ir_g, alpha), lerp(b, ir_b, alpha)

            # Dual convex corneal specular catchlights
            cdx, cdy = (u - icx * 0.74) / IRIS_R, (v - icy * 0.74) / IRIS_R
            sp1 = math.exp(-(((cdx + 0.36) / 0.16) ** 2 + ((cdy + 0.34) / 0.11) ** 2)) * smoothstep(0.0, 0.07, dist_up)
            sp2 = math.exp(-(((cdx - 0.42) ** 2 + (cdy - 0.36) ** 2) / 0.0055)) * 0.62
            sp = clamp(max(sp1, sp2))
            if sp > 0.03:
                r, g, b = lerp(r, 255, sp), lerp(g, 246, sp), lerp(b, 246, sp)
            if dist_lo < 0.028 and car < 0.5:
                men = math.exp(-(((dist_lo - 0.011) / 0.01) ** 2)) * 0.42
                r, g, b = lerp(r, 255, men), lerp(g, 228, men), lerp(b, 232, men)
            return r, g, b

        # Moonlit eyelid shelf, hooded crease fold, lower waterline & tear trough
        nt = clamp(t)
        oh = abs(u - (U_MIN + nt * U_SPAN))
        env = ((u - 0.04) / 1.48) ** 2 + ((v + 0.12) / 1.02) ** 2
        if env >= 1.24:
            return 0.0, 0.0, 0.0
        vig = (1.0 - env / 1.24) ** 1.65
        h_env = math.exp(-oh * oh * 2.15)
        sl = (0.14 + 0.22 * clamp(0.46 - u * 0.16 - v * 0.18)) * vig
        bounce = 0.0
        d_up, d_lo = y_up - v, v - y_lo
        if d_up >= 0:
            arch = 0.125 + 0.048 * math.sin(nt * math.pi)
            if d_up < arch and oh < 0.32:
                sl += math.sin((d_up / arch) * math.pi) * 0.28 * h_env
                bounce += (1.0 - d_up / arch) * 0.22 * glow_k * h_env
            crease = math.exp(-(((d_up - arch) / 0.027) ** 2)) * h_env * (1.0 - blink * 0.45)
            sl *= 1.0 - crease * 0.78
            if d_up < 0.036 and oh < 0.1:
                sl *= 0.15
        elif d_lo >= 0:
            wl = 0.036 * math.sin(nt * math.pi) * (1.0 - blink * 0.85)
            if d_lo < wl + 0.014 and oh < 0.08 and blink < 0.92:
                sl = lerp(sl, 0.54, math.exp(-(((d_lo - wl * 0.45) / max(0.011, wl * 0.45)) ** 2)) * 0.82)
                bounce += 0.3 * glow_k
            roll = math.exp(-(((d_lo - 0.105) / 0.062) ** 2)) * h_env
            sl += roll * 0.26
            bounce += roll * 0.2 * glow_k * (1.0 - blink)
        sl = clamp(sl)
        return min(255.0, lerp(4, 150, sl) + bounce * 110), lerp(2, 112, sl), min(255.0, lerp(4, 116, sl) + bounce * 20)

    def loop(self):
        now = time.perf_counter()
        dt = min(0.06, now - self.last)
        self.last = now

        follow = 1.0 - math.exp(-11.0 * dt)
        self.gx += (self.tx - self.gx) * follow
        self.gy += (self.ty - self.gy) * follow

        if self.glitch > 0:
            self.glitch = max(0.0, self.glitch - dt)
        self.spin_vel *= math.exp(-3.4 * dt)
        drift = 0.0 if self.stage == 0 else (0.24 if self.stage == 4 else 0.14 + self.stage * 0.04)
        self.angle += (drift + self.spin_vel) * dt
        self.pulse *= math.exp(-2.9 * dt)
        self.pulse_r += dt * 1.6

        if self.blink_t < 0:
            self.next_blink -= dt
            if self.next_blink <= 0 and self.glitch <= 0:
                self.blink_t = 0.0
                self.next_blink = random.uniform(3.4, 6.8)
            blink = 0.0
        else:
            self.blink_t += dt
            if self.blink_t < 0.085:
                p = self.blink_t / 0.085
                blink = p * p
            elif self.blink_t < 0.115:
                blink = 1.0
            elif self.blink_t < 0.285:
                blink = ((0.285 - self.blink_t) / 0.17) ** 2.2
            else:
                self.blink_t = -1.0
                blink = 0.0

        gn = self.glitch / 1.2
        active_stage = self.glitch_from if gn > 0.52 else (random.randint(0, 4) if gn > 0.24 else self.stage)
        squint = (0.30 if self.stage == 4 else 0.05 * self.stage) + self.pulse * 0.24
        glow_k = (0.0 if self.stage == 0 else 0.55 + self.stage * 0.11) + self.pulse * 0.6
        icx, icy = self.gx * 0.305 + 0.02, self.gy * 0.145 - 0.062
        gm = min(0.95, math.hypot(self.gx * 0.56, self.gy * 0.48))
        inv_fs = 1.0 / math.sqrt(max(0.72, 1.0 - gm * gm * 0.32))
        gdx, gdy = (self.gx * 0.56 / gm, self.gy * 0.48 / gm) if gm > 1e-4 else (1.0, 0.0)
        sin_r, cos_r = math.sin(-self.angle), math.cos(-self.angle)

        cols_meta = []
        for gx in range(COLS):
            u = (self.base_x[gx] - self.cx) / self.unit
            t = (u - U_MIN) / U_SPAN
            cols_meta.append((u, t, *sample_lid(t, blink, self.gy, squint)))

        for gy in range(ROWS):
            v = (self.base_y[gy] - self.cy) / self.unit
            shift = int(random.uniform(-24, 24) * gn) if (gn > 0 and random.random() < 0.36 * gn) else 0
            row_off = gy * COLS
            for gx in range(COLS):
                u, t, y_up, y_lo, base = cols_meta[gx]
                r, g, b = self.sample(u, v, t, y_up, y_lo, base, blink, icx, icy, inv_fs, gdx, gdy, active_stage, sin_r, cos_r, glow_k)
                lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255.0
                if lum < 0.028:
                    ch, col, ox = "", "", 0
                elif gn > 0 and random.random() < 0.18 * gn:
                    ch = random.choice(GLITCH_CHARS)
                    col = random.choice(("#ff1434", "#f8f4fa", "#460612"))
                    ox = shift + random.choice((-10, 0, 10))
                else:
                    ch = RAMP[min(RAMP_MAX, max(1, int((lum ** 0.86) * RAMP_MAX)))]
                    col = hx(r, g, b)
                    ox = shift
                idx = row_off + gx
                if (ch, col, ox) != self.prev[idx]:
                    tid = self.items[idx]
                    self.cv.itemconfigure(tid, text=ch, fill=col or "#030103")
                    if ox != self.prev[idx][2]:
                        self.cv.coords(tid, self.base_x[gx] + ox, self.base_y[gy])
                    self.prev[idx] = (ch, col, ox)

        if gn > 0:
            self.cv.itemconfigure(self.title_id, text="GLITCH // REBOOTING", fill="#ff2a48")
            self.cv.itemconfigure(self.whisper_id, text="SIGNAL FRACTURE // RESTORING OCULAR MATRIX")
        else:
            self.cv.itemconfigure(self.title_id, text=STAGE_NAMES[self.stage], fill="#c8354e")
            self.cv.itemconfigure(self.whisper_id, text=WHISPERS[self.stage])

        self.root.after(42, self.loop)


if __name__ == "__main__":
    root = tk.Tk()
    CrimsonEyeApp(root)
    root.mainloop()
`;
