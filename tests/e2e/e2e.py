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

def register(p, user, name, pw, pw2=None):
    p.goto(BASE); p.wait_for_selector("text=Accede a tu agenda")
    p.click("text=¿Primera vez? Crea tu cuenta"); p.wait_for_selector("h1:has-text('Crea tu cuenta')")
    p.fill("#reg-name", name); p.fill("#reg-email", user); p.fill("#reg-pw", pw); p.fill("#reg-pw2", pw2 or pw)
    p.click("button:has-text('Crear cuenta')")

def login(p, user, pw):
    p.goto(BASE); p.wait_for_selector("text=Accede a tu agenda")
    p.fill("#login-email", user); p.fill("#login-pw", pw); p.click("button[type=submit]:has-text('Entrar')")

def approve(a, email):
    a.click("nav >> text=Equipo"); a.wait_for_selector(f"li:has-text('{email}')", timeout=10000)
    a.locator(f"li:has-text('{email}') >> button:has-text('Dar acceso')").click(); a.wait_for_selector("text=Usuario actualizado")

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, args=["--no-sandbox"]) if CHROME else pw.chromium.launch()
    def ctx(w=1280, h=900):
        c = b.new_context(viewport={"width": w, "height": h}, locale="es-ES", timezone_id="Europe/Madrid", accept_downloads=True)
        c.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE.rstrip("/"))
        pg = c.new_page(); pg.on("pageerror", lambda e: errors.append(str(e))); return c, pg
    cq, q = ctx(); cv, v = ctx()

    # 1. Acceso: registro con correo @gsmsa.es + contraseña; aprobación del admin.
    register(q, "alguien@gmail.com", "Alguien", "Agenda2026x")
    ok(q.is_visible("text=Usa tu correo corporativo @gsmsa.es."), "registro: el navegador rechaza correos de otro dominio")
    q.fill("#reg-email", "ana"); q.fill("#reg-pw", "corta1"); q.fill("#reg-pw2", "corta1"); q.click("button:has-text('Crear cuenta')")
    ok(q.is_visible("text=La contraseña debe tener al menos 10 caracteres."), "registro: contraseña corta rechazada")
    q.fill("#reg-pw", "Agenda2026ana"); q.fill("#reg-pw2", "Agenda2026otra"); q.click("button:has-text('Crear cuenta')")
    ok(q.is_visible("text=Las dos contraseñas no coinciden."), "registro: contraseñas distintas rechazadas")
    q.screenshot(path=f"{OUT}/01_registro.png")
    q.fill("#reg-name", "Ana Prueba"); q.fill("#reg-pw2", "Agenda2026ana"); q.click("button:has-text('Crear cuenta')")
    q.wait_for_selector("text=Panel de operaciones", timeout=15000)
    ok(q.locator("header >> text=admin").count() == 1, "registro: la primera cuenta es admin y entra directamente")
    r = q.evaluate("fetch('/sb/functions/v1/cuentas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'registro',email:'pirata@gmail.com',password:'Agenda2026x',name:'Pirata'})}).then(r=>r.status)")
    ok(r == 400, "registro: el servidor rechaza otro dominio aunque se salte el navegador")
    r = q.evaluate("fetch('/sb/functions/v1/cuentas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'registro',email:'ana@gsmsa.es',password:'Agenda2026zz',name:'Otra Ana'})}).then(r=>r.status)")
    ok(r == 409, "registro: no se puede registrar dos veces el mismo correo")
    register(v, "luis", "Luis Prueba", "Agenda2026luis")
    v.wait_for_selector("text=Esperando aprobación", timeout=15000); ok(True, "aprobación: la cuenta nueva espera al admin")
    v.screenshot(path=f"{OUT}/01b_espera.png")
    ok(q.locator("nav >> text=Equipo >> span").inner_text() == "1" if q.locator("nav >> text=Equipo >> span").count() else False, "aprobación: Ana ve el aviso «1» en Equipo")
    v.click("text=Salir"); v.wait_for_selector("text=Accede a tu agenda")
    login(v, "luis", "Mala2026clave"); v.wait_for_selector("text=Correo o contraseña incorrectos."); ok(True, "acceso: contraseña incorrecta rechazada")
    v.screenshot(path=f"{OUT}/01_login.png")
    v.fill("#login-pw", "Agenda2026luis"); v.click("button[type=submit]:has-text('Entrar')"); v.wait_for_selector("text=Esperando aprobación")
    approve(q, "luis@gsmsa.es"); q.screenshot(path=f"{OUT}/01c_aprobada.png")
    v.click("text=Comprobar ahora"); v.wait_for_selector("text=Panel de operaciones", timeout=10000)
    ok(v.locator("header >> text=operador").count() == 1, "aprobación: Luis entra como operador tras la aprobación")
    q.click("nav >> text=Panel")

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
    # Contraseña olvidada: Ana crea una temporal; Luis entra con ella y la cambia.
    q.click("button[aria-label='Restablecer la contraseña de luis@gsmsa.es']"); q.click("button:has-text('Crear contraseña temporal')")
    q.wait_for_selector("h3:has-text('Contraseña temporal')"); tmp = q.locator("input[readonly].font-mono.text-lg").input_value()
    ok(len(tmp) >= 10, "contraseña: el admin obtiene una contraseña temporal"); q.click("button:has-text('Hecho')")
    v.goto(BASE); v.wait_for_selector("text=Panel de operaciones"); v.click("text=Salir"); v.wait_for_selector("text=Accede a tu agenda")
    login(v, "luis", "Agenda2026luis"); v.wait_for_selector("text=Correo o contraseña incorrectos."); ok(True, "contraseña: la anterior deja de funcionar")
    v.fill("#login-pw", tmp); v.click("button[type=submit]:has-text('Entrar')"); v.wait_for_selector("text=Panel de operaciones", timeout=10000)
    v.click("header button[title='Mi cuenta']"); v.wait_for_selector("h3:has-text('Mi cuenta')")
    v.fill("input[autocomplete=new-password] >> nth=0", "Nueva2026luis"); v.fill("input[autocomplete=new-password] >> nth=1", "Nueva2026luis")
    v.click("button:has-text('Cambiar contraseña')"); v.wait_for_selector("text=Contraseña cambiada"); v.click("button:has-text('Cerrar')")
    v.click("text=Salir"); v.wait_for_selector("text=Accede a tu agenda"); login(v, "luis", "Nueva2026luis")
    v.wait_for_selector("text=Panel de operaciones", timeout=10000); ok(True, "contraseña: Luis la cambia en «Mi cuenta» y entra con la nueva")
    r = v.evaluate("(async()=>{const s=JSON.parse(localStorage.getItem('fake-sb-session'));const r=await fetch('/sb/functions/v1/cuentas',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+s.access_token},body:JSON.stringify({action:'restablecer',user_id:'00000000-0000-0000-0000-000000000000'})});return r.status})()")
    ok(r == 403, "contraseña: un no administrador no puede restablecer contraseñas")

    # 7. Agenda y móvil.
    q.click("nav >> text=Agenda"); q.wait_for_selector("h1:has-text('Agenda')"); q.screenshot(path=f"{OUT}/09_agenda.png", full_page=True)
    cm, m = ctx(390, 844); register(m, "marta", "Marta Prueba", "Agenda2026marta"); m.wait_for_selector("text=Esperando aprobación", timeout=15000)
    approve(q, "marta@gsmsa.es"); m.click("text=Comprobar ahora"); m.wait_for_selector("text=Panel de operaciones", timeout=10000)
    m.click("nav >> text=Agenda"); m.wait_for_selector("h1:has-text('Agenda')")
    sw = m.evaluate("document.documentElement.scrollWidth"); ok(sw <= 390, f"móvil: sin desbordamiento ({sw})")
    m.screenshot(path=f"{OUT}/10_movil_agenda.png", full_page=True)
    m.click("text=Salir"); m.wait_for_selector("text=Accede a tu agenda"); ok(True, "salir: vuelve a la pantalla de acceso")
    b.close()

print("\nFALLOS:", fails or "ninguno"); print("ERRORES JS:", errors or "ninguno")
sys.exit(1 if fails or errors else 0)
