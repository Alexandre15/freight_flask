from flask import Flask, render_template, request, jsonify, session
from flask_sqlalchemy import SQLAlchemy
import uuid, json, os

# =============================================================================
# App & DB config
# =============================================================================
app = Flask(__name__)
app.secret_key = "freight_planner_2024"

# SQLite local (pode trocar por Postgres/MySQL)
app.config["SQLALCHEMY_DATABASE_URI"] = os.environ.get(
    "DATABASE_URL", "sqlite:///freight.db"
)
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

db = SQLAlchemy(app)

# =============================================================================
# Constantes e defaults
# =============================================================================
MIN_SUPPORT = 0.75

DEFAULT_PACKAGES = [
    {"id": "p1", "name": "Caixa P",     "w": 40,  "h": 40,  "d": 40,  "tare": 1.2},
    {"id": "p2", "name": "Caixa M",     "w": 60,  "h": 60,  "d": 60,  "tare": 2.5},
    {"id": "p3", "name": "Caixa G",     "w": 80,  "h": 80,  "d": 80,  "tare": 4.0},
    {"id": "p4", "name": "Pallet",      "w": 100, "h": 120, "d": 120, "tare": 22.0},
    {"id": "p5", "name": "Europallet",  "w": 120, "h": 144, "d": 80,  "tare": 25.0},
]

DEFAULT_VEHICLES = [
    {
        "id": "v1", "name": "Truck Padrão",
        "w": 240, "h": 270, "d": 1360,
        "maxWeight": 27000, "maxAxisFront": 6000, "maxAxisRear": 11500,
        # Axes (opcional) e cores (opcional)
        "axles": [200, 900],
        "wheelColor": [20, 24, 33],
        "rimColor":   [140, 160, 185]
    },
]

COLORS = ["#E63946","#F4A261","#2A9D8F","#457B9D","#A8DADC","#E9C46A","#6A4C93",
          "#F77F00","#4CC9F0","#80B918","#FF6B6B","#48CAE4","#C77DFF","#70E000",
          "#FB8500","#06D6A0","#EF476F","#FFD166","#118AB2","#B5838D"]

# =============================================================================
# Helpers de sessão/cliente
# =============================================================================
def get_client_id():
    """Identifica o 'plano' por navegador/aba."""
    if "client_id" not in session:
        session["client_id"] = str(uuid.uuid4())
        session.modified = True
    return session["client_id"]

# =============================================================================
# Modelos
# =============================================================================
class Vehicle(db.Model):
    __tablename__ = "vehicles"
    id = db.Column(db.String(32), primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    w = db.Column(db.Float, nullable=False)
    h = db.Column(db.Float, nullable=False)
    d = db.Column(db.Float, nullable=False)
    maxWeight = db.Column(db.Float, default=0)
    maxAxisFront = db.Column(db.Float, default=0)
    maxAxisRear = db.Column(db.Float, default=0)
    axles_json = db.Column(db.Text, nullable=True)        # lista de z (cm)
    wheelColor_json = db.Column(db.Text, nullable=True)   # [r,g,b]
    rimColor_json = db.Column(db.Text, nullable=True)     # [r,g,b]

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "w": self.w, "h": self.h, "d": self.d,
            "maxWeight": self.maxWeight,
            "maxAxisFront": self.maxAxisFront,
            "maxAxisRear": self.maxAxisRear,
            "axles": json.loads(self.axles_json) if self.axles_json else None,
            "wheelColor": json.loads(self.wheelColor_json) if self.wheelColor_json else None,
            "rimColor": json.loads(self.rimColor_json) if self.rimColor_json else None,
        }

class Package(db.Model):
    __tablename__ = "packages"
    id = db.Column(db.String(32), primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    w = db.Column(db.Float, nullable=False)
    h = db.Column(db.Float, nullable=False)
    d = db.Column(db.Float, nullable=False)
    tare = db.Column(db.Float, default=0)

    def to_dict(self):
        return {"id": self.id, "name": self.name, "w": self.w, "h": self.h, "d": self.d, "tare": self.tare}

class Box(db.Model):
    __tablename__ = "boxes"
    id = db.Column(db.String(32), primary_key=True)
    client_id = db.Column(db.String(64), nullable=False, index=True)

    # geom
    x = db.Column(db.Float, default=0)
    y = db.Column(db.Float, default=0)
    z = db.Column(db.Float, default=0)
    w = db.Column(db.Float, nullable=False)
    h = db.Column(db.Float, nullable=False)
    d = db.Column(db.Float, nullable=False)

    # pesos e props
    tare = db.Column(db.Float, default=0)
    netWeight = db.Column(db.Float, default=0)
    totalWeight = db.Column(db.Float, default=0)
    stackable = db.Column(db.Boolean, default=True)
    label = db.Column(db.String(160), default="")
    color = db.Column(db.String(16), default="#48CAE4")

    # agrupamento de lote (limite de empilhamento)
    grp = db.Column(db.String(32), nullable=True)
    grpMaxLevels = db.Column(db.Integer, nullable=True)

    def to_dict(self):
        return {
            "id": self.id, "client_id": self.client_id,
            "x": self.x, "y": self.y, "z": self.z,
            "w": self.w, "h": self.h, "d": self.d,
            "tare": self.tare, "netWeight": self.netWeight,
            "totalWeight": self.totalWeight, "stackable": self.stackable,
            "label": self.label, "color": self.color,
            "grp": self.grp, "grpMaxLevels": self.grpMaxLevels
        }

# =============================================================================
# Inicialização de dados
# =============================================================================
def ensure_defaults():
    # Veículos
    if Vehicle.query.count() == 0:
        for v in DEFAULT_VEHICLES:
            db.session.add(Vehicle(
                id=v["id"], name=v["name"], w=v["w"], h=v["h"], d=v["d"],
                maxWeight=v["maxWeight"], maxAxisFront=v["maxAxisFront"], maxAxisRear=v["maxAxisRear"],
                axles_json=json.dumps(v.get("axles")) if v.get("axles") else None,
                wheelColor_json=json.dumps(v.get("wheelColor")) if v.get("wheelColor") else None,
                rimColor_json=json.dumps(v.get("rimColor")) if v.get("rimColor") else None,
            ))
        db.session.commit()
        session["vehicleId"] = DEFAULT_VEHICLES[0]["id"]
        session.modified = True

    # Pacotes
    if Package.query.count() == 0:
        for p in DEFAULT_PACKAGES:
            db.session.add(Package(id=p["id"], name=p["name"], w=p["w"], h=p["h"], d=p["d"], tare=p["tare"]))
        db.session.commit()

# =============================================================================
# Engine (mesmo algoritmo, mas consumindo/produzindo dicts)
# =============================================================================
def overlaps(a, b):
    return (a["x"] < b["x"]+b["w"]-0.01 and a["x"]+a["w"] > b["x"]+0.01 and
            a["y"] < b["y"]+b["h"]-0.01 and a["y"]+a["h"] > b["y"]+0.01 and
            a["z"] < b["z"]+b["d"]-0.01 and a["z"]+a["d"] > b["z"]+0.01)

def get_vehicle():
    vid = session.get("vehicleId")
    v = Vehicle.query.filter_by(id=vid).first()
    if not v:
        v = Vehicle.query.first()
        if v:
            session["vehicleId"] = v.id
            session.modified = True
    return v.to_dict() if v else {
        "id":"", "name":"—",
        "w":240, "h":270, "d":1360,
        "maxWeight": 27000, "maxAxisFront": 6000, "maxAxisRear": 11500
    }

def inside_truck(b):
    T = get_vehicle()
    return (b["x"] >= -0.5 and b["y"] >= -0.5 and b["z"] >= -0.5 and
            b["x"]+b["w"] <= T["w"]+0.5 and
            b["y"]+b["h"] <= T["h"]+0.5 and
            b["z"]+b["d"] <= T["d"]+0.5)

def support_ratio(box, placed):
    if box["y"] < 0.5:
        return 1.0
    area = box["w"] * box["d"]
    sup = 0.0
    for p in placed:
        if abs(p["y"]+p["h"] - box["y"]) > 0.5:
            continue
        ox = min(p["x"]+p["w"], box["x"]+box["w"]) - max(p["x"], box["x"])
        oz = min(p["z"]+p["d"], box["z"]+box["d"]) - max(p["z"], box["z"])
        if ox > 0 and oz > 0:
            sup += ox * oz
    return min(1.0, sup / area)

def no_stack_violation(box, placed):
    # honra caixas com stackable=False (ninguém em cima)
    for p in placed:
        if p.get("stackable", True) is not False:
            continue
        xok = box["x"] < p["x"]+p["w"]-0.01 and box["x"]+box["w"] > p["x"]+0.01
        zok = box["z"] < p["z"]+p["d"]-0.01 and box["z"]+box["d"] > p["z"]+0.01
        if xok and zok and box["y"] >= p["y"]-0.5:
            return True
    return False

def get_rotations(w, h, d):
    seen, res = set(), []
    for combo in [(w,h,d),(w,d,h),(h,w,d),(h,d,w),(d,w,h),(d,h,w)]:
        k = f"{combo[0]},{combo[1]},{combo[2]}"
        if k not in seen:
            seen.add(k)
            res.append({"w": combo[0], "h": combo[1], "d": combo[2]})
    return res

def extreme_points(placed):
    pts = [{"x": 0, "y": 0, "z": 0}]
    for b in placed:
        for x, y, z in [
            (b["x"]+b["w"], b["y"],       b["z"]),
            (b["x"],        b["y"]+b["h"], b["z"]),
            (b["x"],        b["y"],        b["z"]+b["d"]),
            (b["x"]+b["w"], b["y"],        b["z"]+b["d"]),
            (b["x"]+b["w"], b["y"]+b["h"], b["z"]),
            (b["x"],        b["y"]+b["h"], b["z"]+b["d"]),
            (b["x"]+b["w"], b["y"]+b["h"], b["z"]+b["d"]),
        ]:
            pts.append({"x": x, "y": y, "z": z})
    seen, result = set(), []
    for p in pts:
        k = f"{round(p['x'])},{round(p['y'])},{round(p['z'])}"
        if k not in seen:
            seen.add(k)
            result.append(p)
    return result

def apply_gravity(box, placed):
    min_y = 0.0
    for p in placed:
        xok = box["x"] < p["x"]+p["w"]-0.01 and box["x"]+box["w"] > p["x"]+0.01
        zok = box["z"] < p["z"]+p["d"]-0.01 and box["z"]+box["d"] > p["z"]+0.01
        if xok and zok:
            min_y = max(min_y, p["y"]+p["h"])
    return {**box, "y": min_y}

def score_placement(box, placed):
    T = get_vehicle()
    cx    = box["x"] + box["w"] / 2
    x_dev = abs(cx - (T["w"]/2)) / (T["w"]/2 if T["w"] else 1)
    z_n   = (box["z"] + box["d"]/2) / (T["d"] or 1)
    y_n   = (box["y"] + box["h"]/2) / (T["h"] or 1)
    sup   = support_ratio(box, placed)
    sup_p = (MIN_SUPPORT - sup) * 15 if sup < MIN_SUPPORT else 0
    w_pen = 0
    for p in placed:
        xok = box["x"] < p["x"]+p["w"]-0.01 and box["x"]+box["w"] > p["x"]+0.01
        zok = box["z"] < p["z"]+p["d"]-0.01 and box["z"]+box["d"] > p["z"]+0.01
        if xok and zok and box["y"] >= p["y"]+p["h"]-0.5:
            if (box.get("totalWeight") or 0) > (p.get("totalWeight") or 0) * 1.5:
                w_pen += 4
    cb = 0
    if box["x"] < 1:                 cb -= 0.3
    if box["x"]+box["w"] > (T["w"]-1): cb -= 0.3
    if box["z"] < 1:                 cb -= 0.5
    return z_n*3.5 + y_n*2 + x_dev*1.5 + sup_p + w_pen + cb

# --- limite por lote (empilhar até N níveis) ---------------------------------
def _supports_above(top, bottom):
    xok = top["x"] < bottom["x"] + bottom["w"] - 0.01 and top["x"] + top["w"] > bottom["x"] + 0.01
    zok = top["z"] < bottom["z"] + bottom["d"] - 0.01 and top["z"] + top["d"] > bottom["z"] + 0.01
    yok = abs((bottom["y"] + bottom["h"]) - top["y"]) <= 0.5
    return xok and zok and yok

def _group_level_for(box, placed):
    grp = box.get("grp")
    if not grp or box["y"] < 0.5:
        return 1
    lvl = 1
    for p in placed:
        if p.get("grp") != grp:
            continue
        if _supports_above(box, p):
            lvl = max(lvl, 1 + _group_level_for(p, placed))
    return lvl

def group_stack_violation(box, placed):
    ml = box.get("grpMaxLevels")
    if not ml:
        return False
    return _group_level_for(box, placed) > ml

def place_box(box_def, placed, allow_rotate=True):
    rotations = get_rotations(box_def["w"], box_def["h"], box_def["d"]) if allow_rotate \
                else [{"w": box_def["w"], "h": box_def["h"], "d": box_def["d"]}]
    eps  = extreme_points(placed)
    best = None
    best_score = float("inf")
    for rot in rotations:
        for ep in eps:
            c = apply_gravity({**box_def, **rot, "x": ep["x"], "y": 0, "z": ep["z"]}, placed)
            if not inside_truck(c): continue
            if any(overlaps(c, p) for p in placed): continue
            if support_ratio(c, placed) < MIN_SUPPORT: continue
            if no_stack_violation(c, placed): continue
            if group_stack_violation(c, placed): continue
            s = score_placement(c, placed)
            if s < best_score:
                best_score = s
                best = dict(c)
    return best

def compute_analytics(placed):
    if not placed:
        return None
    T = get_vehicle()
    tw = sx = sy = sz = 0
    for b in placed:
        w  = b.get("totalWeight") or 0.001
        tw += w
        sx += (b["x"]+b["w"]/2) * w
        sy += (b["y"]+b["h"]/2) * w
        sz += (b["z"]+b["d"]/2) * w
    fL = rL = lW = rW = 0
    for b in placed:
        w  = b.get("totalWeight") or 0
        zc = b["z"] + b["d"]/2
        rL += w * (1 - zc/(T["d"] or 1))
        fL += w * (zc/(T["d"] or 1))
        if b["x"]+b["w"]/2 < T["w"]/2:
            lW += w
        else:
            rW += w
    uV = sum(b["w"]*b["h"]*b["d"] for b in placed)
    tV = T["w"] * T["h"] * T["d"]
    return {
        "tw":  round(tw, 2),
        "fL":  round(fL, 2),
        "rL":  round(rL, 2),
        "lW":  round(lW, 2),
        "rW":  round(rW, 2),
        "cog": {"x": round(sx/tw, 1), "y": round(sy/tw, 1), "z": round(sz/tw, 1)},
        "uV":  round(uV, 0),
        "tV":  tV,
        "vp":  round((uV/tV*100) if tV else 0, 1),
        "n":   len(placed),
    }

# =============================================================================
# Helpers de acesso (DB)
# =============================================================================
def get_packages():
    return [p.to_dict() for p in Package.query.order_by(Package.name).all()]

def get_placed_dicts():
    client_id = get_client_id()
    return [b.to_dict() for b in Box.query.filter_by(client_id=client_id).all()]

# =============================================================================
# Rotas
# =============================================================================
@app.route("/")
def index():
    # Garante DB pronto e defaults
    with app.app_context():
        db.create_all()
    ensure_defaults()
    return render_template("index.html", truck=get_vehicle())

# --- Vehicles ---
@app.route("/api/vehicles", methods=["GET"])
def api_get_vehicles():
    vs = [v.to_dict() for v in Vehicle.query.order_by(Vehicle.name).all()]
    return jsonify(vs)

@app.route("/api/vehicles", methods=["POST"])
def api_add_vehicle():
    d = request.json
    v = Vehicle(
        id=str(uuid.uuid4())[:8],
        name=d.get("name","Veículo"),
        w=float(d["w"]), h=float(d["h"]), d=float(d["d"]),
        maxWeight=float(d.get("maxWeight", 0)),
        maxAxisFront=float(d.get("maxAxisFront", 0)),
        maxAxisRear=float(d.get("maxAxisRear", 0)),
        axles_json=json.dumps(d.get("axles")) if d.get("axles") else None,
        wheelColor_json=json.dumps(d.get("wheelColor")) if d.get("wheelColor") else None,
        rimColor_json=json.dumps(d.get("rimColor")) if d.get("rimColor") else None,
    )
    db.session.add(v); db.session.commit()
    return jsonify(v.to_dict())

@app.route("/api/vehicles/<vid>", methods=["PUT"])
def api_update_vehicle(vid):
    d = request.json
    v = Vehicle.query.filter_by(id=vid).first_or_404()
    v.name = d.get("name", v.name)
    v.w = float(d.get("w", v.w)); v.h = float(d.get("h", v.h)); v.d = float(d.get("d", v.d))
    v.maxWeight = float(d.get("maxWeight", v.maxWeight))
    v.maxAxisFront = float(d.get("maxAxisFront", v.maxAxisFront))
    v.maxAxisRear  = float(d.get("maxAxisRear", v.maxAxisRear))
    if "axles" in d:
        v.axles_json = json.dumps(d["axles"]) if d["axles"] is not None else None
    if "wheelColor" in d:
        v.wheelColor_json = json.dumps(d["wheelColor"]) if d["wheelColor"] is not None else None
    if "rimColor" in d:
        v.rimColor_json = json.dumps(d["rimColor"]) if d["rimColor"] is not None else None
    db.session.commit()
    return jsonify({"ok": True})

@app.route("/api/vehicles/<vid>", methods=["DELETE"])
def api_delete_vehicle(vid):
    v = Vehicle.query.filter_by(id=vid).first_or_404()
    db.session.delete(v); db.session.commit()
    # zera seleção se apagou o atual
    if session.get("vehicleId") == vid:
        nv = Vehicle.query.first()
        session["vehicleId"] = nv.id if nv else None
        session.modified = True
    # limpar carga do cliente (dimensões podem ter mudado)
    client_id = get_client_id()
    Box.query.filter_by(client_id=client_id).delete()
    db.session.commit()
    return jsonify({"ok": True})

@app.route("/api/vehicle", methods=["GET"])
def api_get_vehicle():
    return jsonify(get_vehicle())

@app.route("/api/vehicle/select", methods=["POST"])
def api_select_vehicle():
    vid = request.json.get("id")
    v = Vehicle.query.filter_by(id=vid).first()
    if not v:
        return jsonify({"ok": False, "error": "Veículo inexistente"}), 404
    session["vehicleId"] = v.id
    session.modified = True
    # limpa carga ao trocar
    client_id = get_client_id()
    Box.query.filter_by(client_id=client_id).delete()
    db.session.commit()
    return jsonify({"ok": True, "vehicle": v.to_dict(), "placed": [], "analytics": None})

# --- Packages ---
@app.route("/api/packages", methods=["GET"])
def api_get_packages_route():
    return jsonify(get_packages())

@app.route("/api/packages", methods=["POST"])
def api_add_package():
    d = request.json
    pkg = Package(
        id=str(uuid.uuid4())[:8],
        name=d["name"], w=float(d["w"]), h=float(d["h"]), d=float(d["d"]),
        tare=float(d.get("tare", 0))
    )
    db.session.add(pkg); db.session.commit()
    return jsonify(pkg.to_dict())

@app.route("/api/packages/<pid>", methods=["PUT"])
def api_update_package(pid):
    d = request.json
    p = Package.query.filter_by(id=pid).first_or_404()
    p.name = d["name"]; p.w = float(d["w"]); p.h = float(d["h"]); p.d = float(d["d"])
    p.tare = float(d.get("tare", 0))
    db.session.commit()
    return jsonify({"ok": True})

@app.route("/api/packages/<pid>", methods=["DELETE"])
def api_delete_package(pid):
    p = Package.query.filter_by(id=pid).first_or_404()
    db.session.delete(p); db.session.commit()
    return jsonify({"ok": True})

# --- Placed boxes (por client_id) ---
@app.route("/api/placed", methods=["GET"])
def api_get_placed():
    placed = get_placed_dicts()
    return jsonify({"placed": placed, "analytics": compute_analytics(placed)})

@app.route("/api/add_boxes", methods=["POST"])
def api_add_boxes():
    d   = request.json
    client_id = get_client_id()

    w   = float(d["w"]); h = float(d["h"]); dd = float(d["d"])
    tare     = float(d.get("tare", 0))
    net      = float(d.get("netWeight", 0))
    qty      = int(d.get("qty", 1))
    label    = (d.get("label") or "").strip()
    stackable = d.get("stackable", True)
    allow_rot = d.get("allowRotate", True)
    pkg_name  = d.get("pkgName", "Vol")
    max_levels = int(d.get("maxLevels", 0)) if d.get("maxLevels") else 0

    # snapshot atual em memória p/ engine
    placed = get_placed_dicts()
    col_offset = len(placed)
    grp_id = str(uuid.uuid4())[:8]  # lote do request

    added, failed = [], 0

    for i in range(qty):
        tw  = tare + net
        lbl = label if label else pkg_name
        if qty > 1: lbl = f"{lbl} {i+1}"
        box_def = {
            "id":          str(uuid.uuid4())[:8],
            "label":       lbl,
            "w": w, "h": h, "d": dd,
            "tare":        tare,
            "netWeight":   net,
            "totalWeight": tw,
            "stackable":   stackable,
            "color":       COLORS[(col_offset + i) % len(COLORS)],
            "grp":         grp_id,
            "grpMaxLevels": max_levels or None,
            "x": 0, "y": 0, "z": 0,
        }
        pos = place_box(box_def, placed, allow_rot)
        if pos:
            placed.append(pos)
            # persiste
            db.session.add(Box(
                id=box_def["id"], client_id=client_id,
                x=pos["x"], y=pos["y"], z=pos["z"],
                w=pos["w"], h=pos["h"], d=pos["d"],
                tare=tare, netWeight=net, totalWeight=tw,
                stackable=stackable, label=lbl, color=box_def["color"],
                grp=grp_id, grpMaxLevels=(max_levels or None),
            ))
            added.append(pos)
        else:
            failed += 1

    db.session.commit()
    # recarrega do DB (fonte da verdade)
    placed_db = get_placed_dicts()
    return jsonify({"added": added, "failed": failed,
                    "placed": placed_db, "analytics": compute_analytics(placed_db)})

@app.route("/api/placed/<bid>", methods=["PUT"])
def api_update_box(bid):
    d = request.json
    client_id = get_client_id()
    b = Box.query.filter_by(id=bid, client_id=client_id).first_or_404()

    # atualiza campos simples
    for k in ("x","y","z","w","h","stackable","label"):
        if k in d:
            setattr(b, k, d[k])
    if "d" in d:
        b.d = d["d"]
    if "netWeight" in d:
        nw = float(d["netWeight"])
        b.netWeight   = nw
        b.totalWeight = (b.tare or 0) + nw

    db.session.commit()

    placed = get_placed_dicts()
    return jsonify({"ok": True, "placed": placed, "analytics": compute_analytics(placed)})

@app.route("/api/placed/<bid>/snap", methods=["POST"])
def api_snap_box(bid):
    client_id = get_client_id()
    boxes = [bx.to_dict() for bx in Box.query.filter_by(client_id=client_id).all()]
    this = next((x for x in boxes if x["id"] == bid), None)
    if not this:
        return jsonify({"ok": False}), 404
    others = [x for x in boxes if x["id"] != bid]
    newpos = apply_gravity(this, others)
    # salva y novo
    b = Box.query.filter_by(id=bid, client_id=client_id).first_or_404()
    b.y = newpos["y"]
    db.session.commit()
    placed = get_placed_dicts()
    return jsonify({"ok": True, "placed": placed, "analytics": compute_analytics(placed)})

@app.route("/api/placed/<bid>", methods=["DELETE"])
def api_delete_box(bid):
    client_id = get_client_id()
    b = Box.query.filter_by(id=bid, client_id=client_id).first_or_404()
    db.session.delete(b); db.session.commit()
    placed = get_placed_dicts()
    return jsonify({"ok": True, "placed": placed, "analytics": compute_analytics(placed)})

@app.route("/api/placed", methods=["DELETE"])
def api_clear_all():
    client_id = get_client_id()
    Box.query.filter_by(client_id=client_id).delete()
    db.session.commit()
    return jsonify({"ok": True, "placed": [], "analytics": None})

# =============================================================================
# Main
# =============================================================================
if __name__ == "__main__":
    with app.app_context():
        db.create_all()
    app.run(debug=True,host="0.0.0.0" , port=5000)