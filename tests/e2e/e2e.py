"""Prueba de extremo a extremo: dos compañeros (Ana y Luis) en dos navegadores contra el
servidor de pruebas (misma migración SQL). Uso: python3 tests/e2e/e2e.py [puerto] [chrome]"""
import datetime as dt, os, re, sys, tempfile
from playwright.sync_api import sync_playwright, expect

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
CHROME = sys.argv[2] if len(sys.argv) > 2 else None
BASE = f"http://localhost:{PORT}/"
OUT = os.path.join(os.path.dirname(__file__), "shots"); os.makedirs(OUT, exist_ok=True)
fails, errors = [], []

def ok(c, m):
    print(("OK   " if c else "FAIL ") + m)
    if not c: fails.append(m)

T = dt.date.today()
d = lambda n: (T + dt.timedelta(days=n)).strftime("%d/%m/%Y")
CSV = "\ufeffexpediente;tipo;cia;awb;origen;destino;salida;hora_salida;llegada;hora_llegada;pendiente;vuelos;bultos;kg;estado;cliente;notas\r\n" + "\r\n".join([
    f'BEA990201;X;QR;157-12345675;BCN;DOH;{d(0)};08:35;{d(0)};16:20;;QR138;7;160;Activo;CLIENTE PRUEBA 1;',
    f'BEA990202;X;LH;020-22222222;BCN;PEK;{d(1)};18:20;{d(2)};10:05;;LH1815 / LH722;4;436;Activo;CLIENTE PRUEBA 2;Refrigerado',
    f'BIA990203;I;CA;999-44444444;SZX;BCN;{d(-1)};;;;sí;CA1308;;;Activo;IMPORTADOR PRUEBA;',
    f'BEA990204;X;TK;235-33333333;BCN;CPT;{d(-2)};;{d(0)};12:05;;TK1856 / TK0044;2;72;Activo;CLIENTE PRUEBA 3;',
]) + "\r\n"
csv_path = os.path.join(tempfile.gettempdir(), "agenda_prueba.csv"); open(csv_path, "w", encoding="utf-8").write(CSV)

def login(p, user, name):
    p.goto(BASE); p.wait_for_selector("text=Accede a tu agenda")
    p.fill("#login-email", user); p.click("text=Enviarme el código")
    p.wait_for_selector("#login-code"); p.fill("#login-code", "123456"); p.click("button:has-text('Entrar')")
    p.wait_for_selector("text=¡Bienvenido a la agenda!", timeout=15000)
    p.fill("input[placeholder='Nombre y apellido']", name); p.click("button:has-text('Guardar')")
    p.wait_for_selector("text=Panel de operaciones")

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, args=["--no-sandbox"]) if CHROME else pw.chromium.launch()
    def ctx(w=1280, h=900):
        c = b.new_context(viewport={"width": w, "height": h}, locale="es-ES", timezone_id="Europe/Madrid", accept_downloads=True)
        c.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE.rstrip("/"))
        pg = c.new_page(); pg.on("pageerror", lambda e: errors.append(str(e))); return c, pg
    cq, q = ctx(); cv, v = ctx()

    # 1. Acceso: dominio, código incorrecto y correcto.
    q.goto(BASE); q.wait_for_selector("text=Accede a tu agenda")
    q.fill("#login-email", "alguien@gmail.com"); q.click("text=Enviarme el código")
    ok(q.is_visible("text=Usa tu correo corporativo @gsmsa.es."), "acceso: el navegador rechaza correos de otro dominio")
    q.screenshot(path=f"{OUT}/01_login.png")
    q.fill("#login-email", "ana"); q.click("text=Enviarme el código"); q.wait_for_selector("#login-code")
    q.fill("#login-code", "000000"); q.click("button:has-text('Entrar')")
    q.wait_for_selector("text=El código no es correcto o ha caducado")
    ok(True, "acceso: código incorrecto rechazado")
    q.fill("#login-code", "123456"); q.click("button:has-text('Entrar')")
    q.wait_for_selector("text=¡Bienvenido a la agenda!", timeout=15000)
    q.fill("input[placeholder='Nombre y apellido']", "Ana Prueba"); q.click("button:has-text('Guardar')")
    q.wait_for_selector("text=Panel de operaciones")
    ok(q.locator("header >> text=admin").count() == 1, "acceso: el primer usuario es admin")
    r = q.evaluate("fetch('/sb/auth/otp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'pirata@gmail.com'})}).then(r=>r.status)")
    ok(r == 500, "acceso: el servidor (trigger SQL) rechaza otro dominio aunque se salte el navegador")
    login(v, "luis", "Luis Prueba")
    ok(v.locator("header >> text=operador").count() == 1, "acceso: el segundo usuario es operador")

    # 2. Presencia: cada uno ve al otro conectado.
    q.wait_for_selector("header [title^='Luis Prueba']", timeout=10000); ok(True, "presencia: Ana ve a Luis conectado")
    ok(v.locator("header [title^='Ana Prueba']").count() == 1, "presencia: Luis ve a Ana conectado")

    # 3. Importación de Ana → aparece en directo en la pantalla de Luis.
    q.click("nav >> text=Tabla"); q.set_input_files("input[type=file]", csv_path)
    q.wait_for_selector("text=4 expedientes válidos"); q.screenshot(path=f"{OUT}/02_importar.png")
    q.click("button:has-text('Importar 4')"); q.wait_for_selector("text=Importado: 4 nuevos")
    v.click("nav >> text=Tabla"); v.wait_for_function("document.querySelectorAll('tbody tr').length === 4", timeout=10000)
    ok(True, "tiempo real: los 4 expedientes aparecen a Luis sin recargar")
    v.click("nav >> text=Panel"); v.wait_for_selector("text=Últimos cambios")
    v.wait_for_selector("text=Ana Prueba creó", timeout=10000); ok(True, "panel: «Últimos cambios» muestra la importación de Ana")
    v.screenshot(path=f"{OUT}/03_panel_luis.png", full_page=True)

    # 4. Luis edita; Ana ve el aviso de edición; Ana guarda antes → conflicto para Luis.
    v.click("nav >> text=Tabla"); v.click("tbody tr:has-text('BEA990202')"); v.click("button:has-text('Editar')")
    q.click("tbody tr:has-text('BEA990202')")
    q.wait_for_selector("text=Luis está editando este expediente ahora mismo", timeout=10000); ok(True, "presencia: Ana ve que Luis está editando BEA990202")
    q.screenshot(path=f"{OUT}/04_ficha_ana.png")
    q.click("button:has-text('Editar')")
    q.locator("label:has-text('Hora salida') input").fill("19:10"); q.click("button:has-text('Guardar')")
    q.wait_for_selector("text=Guardado BEA990202")
    v.locator("label:has-text('Notas operativas') textarea").fill("Refrigerado +2/+8 °C, pasivo")
    v.click("button:has-text('Guardar')")
    v.wait_for_selector("text=Ana Prueba ha cambiado este expediente", timeout=10000)
    ok(v.is_visible("text=Hora salida: ahora «19:10»"), "conflicto: Luis ve qué cambió Ana")
    v.screenshot(path=f"{OUT}/05_conflicto_luis.png")
    v.locator("label:has-text('Hora salida') input").fill("19:10"); v.click("button:text-is('Guardar')")
    v.wait_for_selector("text=Guardado BEA990202"); ok(True, "conflicto: Luis guarda conscientemente")
    q.wait_for_selector("text=Refrigerado +2/+8 °C, pasivo", timeout=10000); ok(True, "tiempo real: la ficha abierta de Ana se actualiza sola")
    ok(q.is_visible("text=Luis Prueba modificó"), "historial: la ficha muestra quién cambió qué")
    q.screenshot(path=f"{OUT}/06_ficha_historial.png")

    # 5. Correo al cliente y calendario.
    q.click("button:has-text('Correo al cliente')"); q.wait_for_selector("text=Correo de estado")
    subj = q.locator("label:has-text('Asunto') input").input_value()
    ok(subj == "Estado envío BEA990202 – AWB 020-22222222 – BCN/PEK", f"correo: asunto correcto ({subj})")
    body = q.locator("label:has-text('Texto') textarea").input_value()
    ok("(4 bultos, 436 kg)" in body and "Pekín" in body and "19:10" in body, "correo: bultos, kg, ciudad en castellano y hora")
    q.screenshot(path=f"{OUT}/07_correo.png"); q.click("[aria-label='Correo al cliente'] button:has-text('Cerrar')"); q.click("[aria-label='Ficha de operación'] button:text-is('Cerrar')")
    with q.expect_download() as dl: q.click("button:has-text('Outlook (.ics)')")
    ics = open(dl.value.path(), encoding="utf-8").read()
    ok(dl.value.suggested_filename == "agenda_aerea_gsm.ics" and ics.count("BEGIN:VEVENT") == 7 and "BEA990202" in ics, "calendario: .ics con 7 eventos (llegada pendiente sin evento)")
    with q.expect_download() as dl: q.click("button:has-text('Exportar CSV')")
    csv = open(dl.value.path(), encoding="utf-8-sig").read()
    ok("BEA990202" in csv and "19:10" in csv and "luis@gsmsa.es" not in csv.split("\n")[0], "exportación CSV")

    # 6. Roles: Ana pasa a Luis a lector → la interfaz de Luis cambia en directo.
    q.click("nav >> text=Equipo"); q.wait_for_selector("text=Equipo del departamento")
    q.select_option("select[aria-label='Rol de luis@gsmsa.es']", "lector"); q.wait_for_selector("text=Usuario actualizado")
    v.wait_for_selector("text=· solo lectura", timeout=10000)
    ok(v.locator("text=+ Operación").count() == 0, "roles: Luis (lector) ya no ve «+ Operación»")
    r = v.evaluate("(async()=>{const s=JSON.parse(localStorage.getItem('fake-sb-session'));const r=await fetch('/sb/rpc/save_op',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+s.access_token},body:JSON.stringify({p_op:{e:'BEA990299',t:'X',s:'2026-12-20'},p_rev:0})});return [r.status,(await r.json()).message]})()")
    ok(r[0] == 400 and "permiso" in r[1], "roles: la base de datos rechaza la escritura de un lector")
    q.select_option("select[aria-label='Rol de ana@gsmsa.es']", "operador"); q.click("button:has-text('Sí, continuar')")
    q.wait_for_selector("text=Debe quedar al menos un administrador activo."); ok(True, "roles: no se puede quitar el último admin")
    q.screenshot(path=f"{OUT}/08_equipo.png", full_page=True)

    # 7. Agenda y móvil.
    q.click("nav >> text=Agenda"); q.wait_for_selector("h1:has-text('Agenda')"); q.screenshot(path=f"{OUT}/09_agenda.png", full_page=True)
    cm, m = ctx(390, 844); login(m, "marta", "Marta Prueba")
    m.click("nav >> text=Agenda"); m.wait_for_selector("h1:has-text('Agenda')")
    sw = m.evaluate("document.documentElement.scrollWidth"); ok(sw <= 390, f"móvil: sin desbordamiento ({sw})")
    m.screenshot(path=f"{OUT}/10_movil_agenda.png", full_page=True)
    m.click("text=Salir"); m.wait_for_selector("text=Accede a tu agenda"); ok(True, "salir: vuelve a la pantalla de acceso")
    b.close()

print("\nFALLOS:", fails or "ninguno"); print("ERRORES JS:", errors or "ninguno")
sys.exit(1 if fails or errors else 0)
