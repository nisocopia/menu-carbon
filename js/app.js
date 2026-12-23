/* ============================================================
   APP.JS  —  Dibuja el menú, maneja el pedido y la comanda
   ============================================================ */

/*
   Si por lo que sea sync.js no llegara a cargar, el menú tiene que seguir
   mostrándose y aceptando pedidos en vez de quedarse en blanco. Este
   respaldo garantiza que nunca falte nada de lo que el resto espera.
*/
const Nube = (typeof Sync !== 'undefined') ? Sync : {
    activo: false,
    haySesion: () => false,
    correoSesion: () => null,
    uidSesion: () => null,
    rolSesion: () => null,
    salir() {},
    escuchar: () => (() => {}),
    guardar: async () => false,
    parchear: async () => false,
    agregar: async () => false,
    leer: async () => null,
    entrar() { throw new Error('sin-configurar'); }
};

let CFG = {};
let carrito = [];

const money = n => CFG.moneda + Number(n || 0).toFixed(2);

/** Un plato sin precio se muestra pero no se puede pedir (ej: bebidas por consultar). */
const tienePrecio = p => typeof p.precio === 'number' && !isNaN(p.precio);

/* ------------------------------------------------------------
   LO QUE QUEDA

   Este celular NO puede contar. Para saber cuántos pollos quedan hay
   que restar lo que se pidió, y lo pedido son las comandas de las
   mesas: pedidos de otra gente, que no le tocan a un desconocido.

   Así que lee un espejo. El celular del que toma el pedido publica
   cuántos quedan y aquí solo se muestra. Si el espejo se atrasa no se
   vende de más: este pedido pasa por el mesero, y el mesero sí tiene la
   cuenta buena.
   ------------------------------------------------------------ */

const quedanDe = p => {
    const espejo = Store.getEspejo();
    const producto = p.usa || p.id;
    return typeof espejo[producto] === 'number' ? espejo[producto] : null;
};

const sePuedePedir = p => !p.agotado && !p.inactivo && quedanDe(p) !== 0;

/**
 * "Quedan 3", y solo desde 5 hacia abajo.
 *
 * Más arriba no es información, es ruido — y además le estaría contando
 * al comensal cuánto compró el local. Con cinco o menos sí sirve: es
 * cuando una mesa de cuatro tiene que decidir rápido.
 */
function quedanPocos(p) {
    const q = quedanDe(p);
    return q !== null && q > 0 && q <= 5
        ? `<span class="quedan-pocos">Quedan ${q}</span>` : '';
}

/* ============================================================
   1. DIBUJAR EL MENÚ DESDE LOS DATOS
   ============================================================ */

function renderNav(menu) {
    document.getElementById('menu-nav').innerHTML = menu
        .filter(c => c.platos.length)
        .map(c => `<a href="#${c.id}"><i class="fas ${c.icono}"></i> ${c.nombre}</a>`)
        .join('');
}

/**
 * Lo que va en lugar de la foto cuando el plato no la tiene, o cuando
 * la foto no llegó. Lleva el icono de su categoría: un recuadro vacío
 * en medio de fotos de platos parece un menú roto.
 */
const sinFoto = icono =>
    `<div class="image-placeholder"><i class="fas ${icono || 'fa-utensils'}"></i><span>Foto próximamente</span></div>`;

const imgPlato = (src, alt, icono) =>
    `<img src="${src}" alt="${escapar(alt)}" loading="lazy" decoding="async" data-icono="${icono || ''}">`;

/**
 * Varias fotos del mismo plato, una al lado de otra. Se pasan con el
 * dedo (el navegador hace el deslizamiento y el encaje) y, con ratón,
 * con las flechas o los puntos. No cambian solas: la foto la elige
 * quien está mirando.
 */
function carruselFotos(p, fotos, icono) {
    const n = fotos.length;
    return `
        <div class="fotos-pista">${fotos.map((src, i) => imgPlato(src, `${p.nombre} — foto ${i + 1} de ${n}`, icono)).join('')}</div>
        <button class="foto-flecha ant" data-foto="ant" aria-label="Foto anterior"><i class="fas fa-chevron-left"></i></button>
        <button class="foto-flecha sig" data-foto="sig" aria-label="Foto siguiente"><i class="fas fa-chevron-right"></i></button>
        <div class="fotos-puntos">${fotos.map((_, i) =>
            `<button data-foto="${i}" class="${i ? '' : 'activa'}" aria-label="Ver foto ${i + 1} de ${n}"></button>`).join('')}</div>`;
}

/** Lleva el carrusel a la foto pedida: 'ant', 'sig' o su número. */
function pasarFoto(boton) {
    const pista = boton.closest('.product-image').querySelector('.fotos-pista');
    const total = pista.children.length;
    const actual = Math.round(pista.scrollLeft / pista.clientWidth);
    const pedida = boton.dataset.foto;
    const destino = pedida === 'sig' ? (actual + 1) % total
                  : pedida === 'ant' ? (actual - 1 + total) % total
                  : Number(pedida);
    pista.scrollTo({ left: destino * pista.clientWidth, behavior: 'smooth' });
}

const enFrase = lista => lista.join(', ').replace(/, ([^,]*)$/, ' y $1');

/**
 * Con qué viene un plato que no trae lo mismo que los demás de su
 * categoría: los que crea o cambia el gerente. La frase de arriba habla
 * de todos —"Incluyen arroz, menestra…"— y para ese no sería verdad.
 */
function traeOtraCosa(p) {
    const cat = p.menestras && servicioListo() ? Servicio.categoriaDe(p.id) : null;
    if (!cat) return '';
    const igual = (a, b) => a.length === b.length && a.every(g => b.includes(g));
    if (igual(p.guarnicion, cat.guarnicion || []) && p.menestras.length !== 1) return '';
    return p.guarnicion.length ? `Con ${enFrase(Servicio.acompanantesDe(p.id))}.` : 'Sin acompañantes.';
}

function tarjetaPlato(p, icono) {
    const fotos = [p.img, ...(p.masFotos || [])].filter(Boolean);
    const foto = fotos.length > 1 ? carruselFotos(p, fotos, icono)
               : fotos.length     ? imgPlato(fotos[0], p.nombre, icono)
               : sinFoto(icono);

    const sello = p.destacado && sePuedePedir(p)
        ? `<span class="badge-destacado"><i class="fas fa-star"></i> El más pedido</span>` : '';

    const boton = !sePuedePedir(p)
        ? `<button class="btn-agregar agotado" disabled>Agotado hoy</button>`
        : tienePrecio(p)
            ? `<button class="btn-agregar" data-add="${p.id}"><i class="fas fa-plus"></i> Agregar</button>`
            : `<button class="btn-agregar agotado" disabled>Pregunta al mesero</button>`;

    const precio = tienePrecio(p)
        ? `<div class="product-price">${money(p.precio)}</div>`
        : `<div class="product-price sin-precio">Consultar</div>`;

    const incluye = p.descripcion || traeOtraCosa(p);

    return `
    <div class="product-card ${sePuedePedir(p) ? '' : 'is-agotado'}" data-plato="${p.id}">
        <div class="product-image">${foto}${sello}${quedanPocos(p)}</div>
        <div class="product-content">
            <div class="product-header">
                <h3 class="product-title">${escapar(p.nombre)}</h3>
                ${precio}
            </div>
            ${incluye ? `<p class="product-description">${escapar(incluye)}</p>` : ''}
            ${boton}
        </div>
    </div>`;
}

function filaLista(p) {
    const boton = !sePuedePedir(p)
        ? `<span class="lista-agotado">Agotado</span>`
        : tienePrecio(p)
            ? `<button class="btn-mini" data-add="${p.id}" aria-label="Agregar ${escapar(p.nombre)}"><i class="fas fa-plus"></i></button>`
            : '';

    const precio = tienePrecio(p)
        ? `<span class="portion-price">${money(p.precio)}</span>`
        : `<span class="portion-price sin-precio">Consultar</span>`;

    return `
    <div class="portion-item ${sePuedePedir(p) ? '' : 'is-agotado'}" data-plato="${p.id}">
        <span class="portion-name">${escapar(p.nombre)} ${quedanPocos(p)}</span>
        <span class="portion-right">
            ${precio}
            ${boton}
        </span>
    </div>`;
}

function renderMenu(menu) {
    document.getElementById('menu-body').innerHTML = menu
        .filter(c => c.platos.length)
        .map(cat => `
        <section id="${cat.id}">
            <h2 class="section-title"><i class="fas ${cat.icono}"></i> ${cat.nombre}</h2>
            ${cat.descripcion ? `<p class="section-description">${cat.descripcion}</p>` : ''}
            ${cat.estilo === 'lista'
                ? `<div class="portion-list">${cat.platos.map(filaLista).join('')}</div>`
                : `<div class="products-grid">${cat.platos.map(p => tarjetaPlato(p, cat.icono)).join('')}</div>`}
        </section>`).join('');
}

function renderInfoLocal() {
    document.getElementById('frase-espera').textContent = CFG.frase;
    document.title = CFG.nombre;

    // El nombre y el lema solo se escriben si la plantilla los tiene: este
    // menú los quitó de arriba porque ya salen en el banner, pero otro
    // restaurante puede querer volver a ponerlos.
    const nombre = document.getElementById('rest-nombre');
    const lema   = document.getElementById('rest-lema');
    if (nombre) nombre.textContent = CFG.nombre;
    if (lema)   lema.textContent   = CFG.lema;

    document.getElementById('footer-info').innerHTML = `
        <h3>${CFG.nombre}</h3>
        <p>${CFG.lema}</p>
        <p>🕐 ${CFG.horario}</p>
        <p>📍 ${CFG.direccion}</p>
        <p>📞 ${CFG.telefono}</p>
        <p class="footer-legal">© ${new Date().getFullYear()} Todos los derechos reservados</p>`;
}

/* ============================================================
   2. CARRITO

   Cada renglón son platos IGUALES: el mismo plato con lo mismo elegido.
   Dos carnes, una sin arroz y otra a término medio, son dos renglones,
   como en la comanda del mesero. Así se cuentan, se cobran y le llegan
   a la cocina igual que si las hubiera escrito él.
   ============================================================ */

const servicioListo = () => typeof Servicio !== 'undefined';

/** Un renglón con todos sus campos, aunque venga de un carrito guardado antes de esto. */
function renglon(l) {
    const lista = x => Array.isArray(x) ? x.filter(v => typeof v === 'string' && v) : [];
    return {
        uid: l.uid || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
        id: l.id || l.platoId,
        nombre: l.nombre,
        precio: l.precio,
        cantidad: Math.max(1, Math.floor(Number(l.cantidad) || 1)),
        sin: lista(l.sin),
        cambio: l.cambio || '',
        termino: l.termino || '',
        elegidas: lista(l.elegidas),
        menestra: l.menestra || '',
        llevar: l.llevar === true
    };
}

/** ¿Nadie le ha tocado nada a este renglón? Solo a esos se les suma el plato que se agrega. */
const sinElegir = l => !l.sin.length && !l.cambio && !l.termino && !l.elegidas.length && !l.menestra && !l.llevar;

const ordenada = x => JSON.stringify((x || []).slice().sort());

/** Dos renglones son el mismo si nada de lo que se puede elegir los distingue. */
const mismaEleccion = (a, b) => a.id === b.id && ordenada(a.sin) === ordenada(b.sin) && a.cambio === b.cambio &&
    a.termino === b.termino && ordenada(a.elegidas) === ordenada(b.elegidas) &&
    (a.menestra || '') === (b.menestra || '') && !!a.llevar === !!b.llevar;

/** El renglón como lo entienden Servicio y la nube. */
const comoItem = (l, llevarTodo) => ({
    platoId: l.id, nombre: l.nombre, precio: l.precio, cantidad: l.cantidad,
    sin: l.sin, cambio: l.cambio, termino: l.termino, elegidas: l.elegidas,
    menestra: l.menestra, llevar: !!(llevarTodo || l.llevar)
});

/** Junta los renglones que quedaron iguales, para no tener dos filas del mismo plato. */
function juntarIguales(lista) {
    const fuera = [];
    lista.forEach(l => {
        const igual = fuera.find(x => mismaEleccion(x, l));
        if (igual) igual.cantidad += l.cantidad;
        else fuera.push(l);
    });
    return fuera;
}

function guardarCarrito() {
    carrito = juntarIguales(carrito);
    Store.saveCarrito(carrito);
}

/* ---------- Lo que se lleva va en tarrina, y se dice ----------

   La tarrina cuesta y se cobra sola en la comanda. Si aquí no se viera,
   el comensal leería $7.00 y pagaría $7.50: un cobro escondido. Se enseña
   con su nombre, en cuanto se sabe que algo va para llevar. */

const platoTarrina = () => Store.findPlato('t1');

function tarrinasDe(lineas, llevarTodo) {
    if (!servicioListo() || !platoTarrina()) return 0;
    return Servicio.tarrinasDe(lineas.map(l => comoItem(l, llevarTodo)));
}

/** ¿Todo va para llevar, ya desde la carta? A domicilio, o con su pedido para llevar ya aceptado. */
function llevaTodo() {
    if (DOMICILIO) return true;
    const m = miMesa();
    return !!(m && m.tipo === 'llevar');
}

function totalCarrito(llevarTodo) {
    const platos = carrito.reduce((s, i) => s + i.precio * i.cantidad, 0);
    const t = platoTarrina();
    return platos + (t ? tarrinasDe(carrito, llevarTodo) * t.precio : 0);
}

function unidadesCarrito() {
    return carrito.reduce((s, i) => s + i.cantidad, 0);
}

/* ---------- No más de lo que queda ----------

   La carta dice "Quedan 3" y dejaba agregar cinco: el comensal se
   ilusionaba con algo que ya no había. Se cuenta como la nevera: por
   producto, y las carnes de un mixto también gastan. El número es el
   que publica el celular del mesero; si se atrasa no pasa nada grave,
   porque el mesero lo vuelve a contar al aceptar. */

function consumoDeRenglon(l, cuantos) {
    if (!servicioListo()) return {};
    return Servicio.consumoDe({ platoId: l.id, cantidad: cuantos === undefined ? l.cantidad : cuantos, elegidas: l.elegidas });
}

/**
 * Si `cuantos` platos más como `l` caben en lo que queda. Devuelve el
 * producto que no alcanza —cuántos hay y cuántos ya están en el pedido—,
 * o null si cabe.
 */
function faltaDe(l, cuantos, sinContar) {
    const espejo = Store.getEspejo();
    const pide = consumoDeRenglon(l, cuantos);
    for (const prod of Object.keys(pide)) {
        if (typeof espejo[prod] !== 'number') continue;
        const usado = carrito.filter(x => x.uid !== sinContar)
            .reduce((n, x) => n + (consumoDeRenglon(x)[prod] || 0), 0);
        if (usado + pide[prod] > espejo[prod]) return { producto: prod, hay: espejo[prod], usado };
    }
    return null;
}

/** Dice lo que pasa de verdad: que no queda, o que lo que queda ya está en su pedido. */
function avisarTope(falta) {
    const nombre = (servicioListo() ? Servicio.nombreProducto(falta.producto) : falta.producto).toLowerCase();
    const cuantos = n => n === 1 ? 'queda 1' : 'quedan ' + n;
    avisar(!falta.hay ? `Ya no queda ${nombre} hoy. Disculpa.`
         : falta.usado >= falta.hay
            ? `Solo ${cuantos(falta.hay)} de ${nombre} hoy, y ya ${falta.hay === 1 ? 'está' : 'están'} en tu pedido.`
            : `Solo ${cuantos(falta.hay)} de ${nombre} hoy.`, 6);
}

function agregarPlato(id, silencioso) {
    const p = Store.findPlato(id);
    if (!p || !sePuedePedir(p) || !tienePrecio(p)) return;

    /* El mixto no se puede agregar a ciegas: sin saber las carnes, el
       asador no sabe qué poner. Se abre su hoja para escogerlas. */
    if (p.elegir) { abrirPlato({ nuevo: renglon({ id: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1 }) }); return; }

    const nuevo = renglon({ id: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1 });
    const falta = faltaDe(nuevo, 1);
    if (falta) { avisarTope(falta); return; }

    const igual = carrito.find(i => i.id === id && sinElegir(i));
    if (igual) igual.cantidad++;
    else carrito.push(nuevo);

    guardarCarrito();
    actualizarBarra();
    if (!silencioso) volarAlCarrito(id);
}

/** El + de un renglón suma otro plato igual, con todo lo suyo; el − quita uno. */
function cambiarCantidad(uid, delta) {
    const item = carrito.find(i => i.uid === uid);
    if (!item) return;
    if (delta > 0) {
        const falta = faltaDe(item, 1);
        if (falta) { avisarTope(falta); return; }
    }
    item.cantidad += delta;
    if (item.cantidad <= 0) carrito = carrito.filter(i => i.uid !== uid);
    guardarCarrito();
    actualizarBarra();
    renderCarrito();
}

/** Pequeña animación de confirmación al agregar. */
function volarAlCarrito(id) {
    const card = document.querySelector(`[data-plato="${id}"]`);
    if (card) {
        card.classList.remove('pulse');
        void card.offsetWidth;
        card.classList.add('pulse');
    }
    const barra = document.getElementById('cart-bar');
    barra.classList.remove('bump');
    void barra.offsetWidth;
    barra.classList.add('bump');
}

function actualizarBarra() {
    const barra = document.getElementById('cart-bar');
    const n = unidadesCarrito();

    if (n === 0) {
        barra.classList.remove('visible');
        document.body.classList.remove('cart-active');
        return;
    }
    barra.classList.add('visible');
    document.body.classList.add('cart-active');
    document.getElementById('cart-count').textContent = n === 1 ? '1 plato' : n + ' platos';
    document.getElementById('cart-total').textContent = money(totalCarrito(llevaTodo()));
}

/* ---------- Modal del pedido ---------- */

function sugerencias() {
    // Acompañantes que el cliente todavía no pidió (esto es lo que sube el ticket)
    const yaPedido = new Set(carrito.map(i => i.id));
    /* Lo que acaba de quitar no se le ofrece: a quien pidió la carne sin
       arroz, sugerirle "Arroz +$1.50" justo debajo es no haberle hecho
       caso. */
    const quitado = new Set(carrito.flatMap(i => i.sin || []));
    return Store.getMenuPublico()
        .filter(c => c.sugerible)
        .flatMap(c => c.platos)
        .filter(p => sePuedePedir(p) && tienePrecio(p) && !yaPedido.has(p.id))
        .filter(p => !(p.guarnicion || []).some(g => quitado.has(g)))
        .slice(0, 4);
}

/** ¿A este mixto le faltan las carnes? Un carrito guardado de antes puede traerlo así. */
function faltanCarnes(l) {
    const p = Store.findPlato(l.id);
    return !!(p && p.elegir && l.elegidas.length !== p.elegir.cuantas);
}

/** Lo elegido de un renglón, en palabras, como lo lee el comensal. */
function detalleRenglon(l, llevarTodo) {
    if (!servicioListo()) return [];
    // Si todo va para llevar, decirlo en cada plato es ruido
    return Servicio.detalleDe(comoItem(l, false)).filter(d => !(llevarTodo && d === 'para llevar'));
}

function renderCarrito() {
    const cuerpo = document.getElementById('cart-items');
    const todoLlevar = llevaTodo();

    if (!carrito.length) {
        cuerpo.innerHTML = `<p class="cart-vacio">Todavía no has agregado nada.</p>`;
        document.getElementById('cart-modal-total').textContent = money(0);
        document.getElementById('cart-sugerencias').innerHTML = '';
        return;
    }

    const tarrinas = tarrinasDe(carrito, todoLlevar);
    const t = platoTarrina();

    cuerpo.innerHTML = carrito.map(i => {
        const det = detalleRenglon(i, todoLlevar);
        const cambia = servicioListo() && Servicio.tieneOpciones(i.id);
        return `
        <div class="cart-item" data-renglon="${i.uid}">
            <div class="cart-item-info">
                <span class="cart-item-nombre">${escapar(i.nombre)}</span>
                ${det.length ? `<span class="cart-item-detalle">${escapar(det.join(' · '))}</span>` : ''}
                ${faltanCarnes(i) ? `<span class="cart-item-falta"><i class="fas fa-circle-exclamation"></i> Falta escoger las carnes</span>` : ''}
                <span class="cart-item-pie">
                    <span class="cart-item-precio">${money(i.precio * i.cantidad)}</span>
                    ${cambia ? `<button class="cart-item-cambiar" data-personalizar="${i.uid}"
                        aria-label="Cambiar cómo quieres ${escapar(i.nombre)}">
                        <i class="fas fa-pen"></i> ${i.cantidad > 1 ? 'Cambiar uno' : 'Cambiar'}</button>` : ''}
                </span>
            </div>
            <div class="cart-qty">
                <button data-qty="${i.uid}" data-delta="-1" aria-label="Quitar uno">−</button>
                <span>${i.cantidad}</span>
                <button data-qty="${i.uid}" data-delta="1" aria-label="Agregar uno">+</button>
            </div>
        </div>`;
    }).join('') + (tarrinas && t ? `
        <div class="cart-item cart-tarrina">
            <div class="cart-item-info">
                <span class="cart-item-nombre">${tarrinas} ${escapar(t.nombre)}${tarrinas > 1 ? 's' : ''}</span>
                <span class="cart-item-detalle">Lo que te llevas va en tarrina, a ${money(t.precio)} cada una</span>
            </div>
            <span class="cart-item-precio">${money(tarrinas * t.precio)}</span>
        </div>` : '');

    document.getElementById('cart-modal-total').textContent = money(totalCarrito(todoLlevar));

    const sug = sugerencias();
    document.getElementById('cart-sugerencias').innerHTML = sug.length ? `
        <div class="sugerencia-box">
            <p class="sugerencia-titulo"><i class="fas fa-lightbulb"></i> ¿Le agregas algo más?</p>
            <div class="sugerencia-chips">
                ${sug.map(p => `
                    <button class="chip-sugerencia" data-sugerir="${p.id}">
                        ${p.nombre} <strong>+${money(p.precio)}</strong>
                    </button>`).join('')}
            </div>
        </div>` : '';
}

function abrirCarrito() {
    renderCarrito();
    document.getElementById('cart-modal').classList.add('open');
    document.body.style.overflow = 'hidden';
}

function cerrarCarrito() {
    document.getElementById('cart-modal').classList.remove('open');
    document.body.style.overflow = '';
}

/* ============================================================
   CÓMO QUIERES ESTE PLATO

   Lo mismo que se le diría al mesero: sin arroz, sin menestra, solo
   con patacones y ensalada, la carne a término medio, las carnes del
   mixto, la menestra de lenteja, este para llevar. Ni más ni menos que
   lo que el mesero puede marcar en su hoja: la cocina ya sabe
   prepararlo todo, y el precio no cambia.

   UN PLATO A LA VEZ, como en la comanda. Si el renglón tiene tres
   carnes, se cambia una —"la de la niña sin ensalada"— y las otras dos
   siguen como estaban. Si se cierra sin cambiar nada, vuelve con ellas.
   ============================================================ */

let editandoPlato = null;   // { copia, nuevo, separado: { de, uid } | null }

function abrirPlato(arg) {
    if (arg && arg.nuevo) {
        editandoPlato = { copia: renglon(arg.nuevo), nuevo: true, separado: null };
    } else {
        let l = carrito.find(i => i.uid === arg);
        if (!l) return;
        let separado = null;
        if (l.cantidad > 1) {
            const uno = Object.assign(renglon(l), { uid: renglon({}).uid, cantidad: 1 });
            l.cantidad -= 1;
            carrito.splice(carrito.indexOf(l) + 1, 0, uno);
            separado = { de: l.uid, uid: uno.uid };
            l = uno;
        }
        editandoPlato = { copia: renglon(l), nuevo: false, separado };
    }
    document.getElementById('plato-error').textContent = '';
    pintarPlato();
    document.getElementById('plato-modal').classList.add('open');
    document.body.style.overflow = 'hidden';
    // Quien usa lector de pantalla tiene que saber que se abrió y dónde está
    const titulo = document.getElementById('plato-titulo');
    if (titulo && titulo.focus) { try { titulo.focus({ preventScroll: true }); } catch (e) { titulo.focus(); } }
}

/** Una ficha que se prende y se apaga, que un lector de pantalla también entiende. */
const ficha = (on, attrs, texto, apagada) =>
    `<button type="button" class="opc-chip ${on ? 'on' : ''}" aria-pressed="${on ? 'true' : 'false'}" ${attrs}
             ${apagada ? 'disabled' : ''}>${texto}</button>`;

const conMayuscula = t => t ? t.charAt(0).toUpperCase() + t.slice(1) : t;

function pintarPlato() {
    if (!editandoPlato) return;
    const c = editandoPlato.copia;
    const p = Store.findPlato(c.id);
    const op = servicioListo() ? Servicio.opcionesDe(c.id) : null;
    if (!p || !op) return;

    const nombres = (typeof GUARNICIONES !== 'undefined' && GUARNICIONES) || {};
    const cat = Servicio.categoriaDe(c.id);
    const todoLlevar = llevaTodo();
    document.getElementById('plato-titulo').textContent = p.nombre;
    document.getElementById('plato-incluye').textContent =
        (p.descripcion ? p.descripcion + '. ' : '') +
        (op.guarnicion.length ? 'Viene con ' + enFrase(Servicio.acompanantesDe(c.id)) + '.'
                              : (cat && cat.descripcion) || '');

    const bloques = [];

    const grupo = editandoPlato.separado && carrito.find(i => i.uid === editandoPlato.separado.de);
    if (grupo) {
        bloques.push(`<p class="opc-aviso">Cambias solo este plato. ${grupo.cantidad === 1
            ? 'El otro sigue' : `Los otros ${grupo.cantidad} siguen`} como estaba${grupo.cantidad === 1 ? '' : 'n'}.</p>`);
    }

    // Las carnes del mixto: hay que escogerlas
    if (op.elegir) {
        const faltan = op.elegir.cuantas - c.elegidas.length;
        bloques.push(`
            <div class="opc-bloque" role="group" aria-labelledby="opc-carnes">
                <h3 class="opc-titulo" id="opc-carnes">Escoge ${op.elegir.cuantas} carnes
                    <em class="${faltan ? 'falta' : 'listo'}">${faltan ? (faltan === 1 ? 'te falta 1' : `te faltan ${faltan}`) : 'listo'}</em></h3>
                ${op.elegir.entre.map(id => {
                    const carne = Store.findPlato(id);
                    const veces = c.elegidas.filter(e => e === id).length;
                    const hay = carne && sePuedePedir(carne);
                    const masUna = Object.assign({}, c, { elegidas: c.elegidas.concat(id) });
                    const cabeOtra = hay && faltan > 0 && !faltaDe(masUna, 1, editandoPlato.nuevo ? undefined : c.uid);
                    return `
                    <div class="carne-fila ${hay ? '' : 'agotada'}">
                        <span>${escapar(carne ? carne.nombre : id)}${hay ? '' : ' <em>se acabó</em>'}</span>
                        <span class="cart-qty">
                            <button type="button" data-carne="${id}" data-delta="-1" aria-label="Una ${escapar(carne ? carne.nombre : id)} menos" ${veces ? '' : 'disabled'}>−</button>
                            <span aria-live="polite">${veces}</span>
                            <button type="button" data-carne="${id}" data-delta="1" aria-label="Una ${escapar(carne ? carne.nombre : id)} más" ${cabeOtra ? '' : 'disabled'}>+</button>
                        </span>
                    </div>`;
                }).join('')}
            </div>`);
    }

    // Los acompañantes: o se le quita algo, o se sirve de otra forma
    if (op.guarnicion.length) {
        bloques.push(`
            <div class="opc-bloque" role="group" aria-labelledby="opc-acomp">
                <h3 class="opc-titulo" id="opc-acomp">Acompañantes <em>opcional</em></h3>
                <div class="opc-chips">
                    ${op.guarnicion.map(g => ficha(c.sin.includes(g), `data-sin="${g}"`, 'Sin ' + escapar(nombres[g] || g))).join('')}
                </div>
                ${op.cambios.length ? `<div class="opc-chips">
                    ${op.cambios.map(cm => ficha(c.cambio === cm.id, `data-cambio="${cm.id}"`, escapar(cm.etiqueta))).join('')}
                </div>` : ''}
                <p class="opc-nota">El precio es el mismo: te ponemos más de lo demás.</p>
            </div>`);
    }

    if (op.terminos.length) {
        bloques.push(`
            <div class="opc-bloque" role="group" aria-labelledby="opc-termino">
                <h3 class="opc-titulo" id="opc-termino">Término de la carne <em>opcional</em></h3>
                <div class="opc-chips">
                    ${op.terminos.map(t => ficha(c.termino === t, `data-termino="${escapar(t)}"`, conMayuscula(escapar(t)))).join('')}
                </div>
                <p class="opc-nota">Si no escoges, sale como la prepara la casa.</p>
            </div>`);
    }

    /* La menestra, solo si el plato sale con ella. La de la casa es de
       frejol; el mesero confirma de todas formas al aceptar el pedido. */
    const conMenestra = op.menestras.length >= 2 &&
        Servicio.pideMenestra({ platoId: c.id, sin: c.sin, cambio: c.cambio });
    if (conMenestra) {
        const casa = op.menestras.includes('frejol') ? 'frejol' : op.menestras[op.menestras.length - 1];
        const actual = c.menestra || casa;
        bloques.push(`
            <div class="opc-bloque" role="group" aria-labelledby="opc-menestra">
                <h3 class="opc-titulo" id="opc-menestra">Menestra</h3>
                <div class="opc-chips">
                    ${op.menestras.map(m => ficha(actual === m, `data-menestra="${m}"`,
                        conMayuscula(escapar(Servicio.nombreMenestra(m))) + (m === casa ? ' <small>(la de la casa)</small>' : ''))).join('')}
                </div>
            </div>`);
    }

    // Para llevar, uno solo: "este me lo llevo para la casa"
    if (!todoLlevar && cat && cat.cubierto) {
        const t = platoTarrina();
        const cobra = t && Servicio.llevaTarrina(c.id);
        bloques.push(`
            <div class="opc-bloque">
                <div class="opc-chips">${ficha(c.llevar, 'data-llevar="1"', '<i class="fas fa-bag-shopping"></i> Este plato es para llevar')}</div>
                ${cobra ? `<p class="opc-nota">Va en tarrina: ${money(t.precio)} más.</p>` : ''}
            </div>`);
    }

    document.getElementById('plato-cuerpo').innerHTML = bloques.join('');

    const cuanto = c.precio * c.cantidad;
    document.getElementById('plato-listo').innerHTML = editandoPlato.nuevo
        ? `<i class="fas fa-plus"></i> Agregar a mi pedido · ${money(cuanto)}`
        : `<i class="fas fa-check"></i> Listo`;
}

/** Lo que se toca dentro de la hoja del plato. */
function tocarPlato(t) {
    const c = editandoPlato && editandoPlato.copia;
    if (!c) return false;
    document.getElementById('plato-error').textContent = '';

    const sin = t.closest('[data-sin]');
    if (sin) {
        const g = sin.dataset.sin;
        c.sin = c.sin.includes(g) ? c.sin.filter(x => x !== g) : c.sin.concat(g);
        c.cambio = '';                                    // o se quita, o se sirve de otra forma
        pintarPlato(); return true;
    }
    const cambio = t.closest('[data-cambio]');
    if (cambio) {
        c.cambio = c.cambio === cambio.dataset.cambio ? '' : cambio.dataset.cambio;
        if (c.cambio) c.sin = [];
        pintarPlato(); return true;
    }
    const term = t.closest('[data-termino]');
    if (term) { c.termino = c.termino === term.dataset.termino ? '' : term.dataset.termino; pintarPlato(); return true; }

    const men = t.closest('[data-menestra]');
    if (men) { c.menestra = men.dataset.menestra === 'frejol' ? '' : men.dataset.menestra; pintarPlato(); return true; }

    if (t.closest('[data-llevar]')) { c.llevar = !c.llevar; pintarPlato(); return true; }

    const carne = t.closest('[data-carne]');
    if (carne) {
        const id = carne.dataset.carne;
        if (Number(carne.dataset.delta) > 0) c.elegidas = c.elegidas.concat(id);
        else { const i = c.elegidas.lastIndexOf(id); if (i >= 0) c.elegidas = c.elegidas.filter((_, j) => j !== i); }
        pintarPlato(); return true;
    }
    return false;
}

function listoPlato() {
    if (!editandoPlato) return;
    const { copia, nuevo, separado } = editandoPlato;
    const p = Store.findPlato(copia.id);
    const error = document.getElementById('plato-error');

    if (p && p.elegir && copia.elegidas.length !== p.elegir.cuantas) {
        error.textContent = `Escoge ${p.elegir.cuantas} carnes para tu ${p.nombre}.`;
        return;
    }
    // La menestra que ya no lleva (se pidió sin ella) no se arrastra
    if (copia.menestra && !Servicio.pideMenestra({ platoId: copia.id, sin: copia.sin, cambio: copia.cambio })) copia.menestra = '';

    const falta = faltaDe(copia, copia.cantidad, nuevo ? undefined : copia.uid);
    if (falta) { avisarTope(falta); return; }

    if (nuevo) carrito.push(copia);
    else carrito = carrito.map(i => i.uid === copia.uid ? copia : i);
    void separado;

    editandoPlato = null;
    guardarCarrito();                 // si quedó igual a otro renglón, se juntan
    cerrarHojaPlato();
    actualizarBarra();
    if (document.getElementById('cart-modal').classList.contains('open')) renderCarrito();
    else if (nuevo) volarAlCarrito(copia.id);
}

/** Cerrar sin guardar: el plato que se separó vuelve con los suyos. */
function cancelarPlato() {
    if (editandoPlato && editandoPlato.separado) {
        const { de, uid } = editandoPlato.separado;
        const grupo = carrito.find(i => i.uid === de);
        const uno = carrito.find(i => i.uid === uid);
        if (grupo && uno) { grupo.cantidad += uno.cantidad; carrito = carrito.filter(i => i !== uno); }
        else if (uno) uno.uid = de;
        guardarCarrito();
    }
    editandoPlato = null;
    cerrarHojaPlato();
    if (document.getElementById('cart-modal').classList.contains('open')) renderCarrito();
}

function cerrarHojaPlato() {
    document.getElementById('plato-modal').classList.remove('open');
    if (!document.getElementById('cart-modal').classList.contains('open')) document.body.style.overflow = '';
}

/* ============================================================
   3. CONFIRMAR PEDIDO → COMANDA PARA EL MESERO
   ============================================================ */

let sugerenciaAceptada = false;

/**
 * Antes de mandar nada hay que saber la mesa. El QR pega en la mesa
 * pero manda al menú sin decir cuál es, así que se pregunta con un
 * toque. Sin esto la comida puede terminar en la mesa equivocada.
 */
function confirmarPedido() {
    if (!carrito.length) return;

    /* EL HORARIO SE MIRA ANTES DE PREGUNTAR LA MESA. Hacerle elegir
       mesa para después decirle que está cerrado es hacerle perder el
       tiempo dos veces. Esto es la cortesía; quien de verdad lo impide
       son las reglas de Firebase, que miran la hora del servidor. */
    const hora = (typeof Servicio !== 'undefined') ? Servicio.horaDePedir() : { ok: true };
    if (!hora.ok) {
        avisar(`Los pedidos desde el celular se toman de ${horaEnLetras(hora.desde)} a ` +
               `${horaEnLetras(hora.hasta)}. Llama al mesero y con gusto te atiende.`, 9);
        return;
    }

    /* Un mixto sin sus carnes no sale: el asador no sabría qué poner.
       Solo pasa con un carrito guardado de antes; se abre su hoja. */
    const incompleto = carrito.find(faltanCarnes);
    if (incompleto) {
        avisar(`Escoge las carnes de tu ${incompleto.nombre} antes de enviar.`, 6);
        abrirPlato(incompleto.uid);
        return;
    }

    // La librería del código se va bajando mientras el comensal elige
    if (Nube.activo) cargarQR();

    /* A domicilio no hay mesa ni mesero delante: va a su formulario.
       Y si el enlace ya no sirve, se le dice ANTES de que escriba su
       dirección para nada. */
    if (DOMICILIO) {
        if (enlaceDomicilio && enlaceDomicilio.estado !== 'ok' && enlaceDomicilio.estado !== 'sin-red') {
            avisar(MOTIVO_ENLACE[enlaceDomicilio.estado] || MOTIVO_ENLACE.invalido, 9);
            return;
        }
        abrirDomicilio();
        return;
    }

    /* Sin nube no hay código que escanear: el comensal le enseña la
       pantalla al mesero, como antes de todo esto.

       Con nube, depende de lo que ya haya pasado en este celular:
         · si tiene un pedido esperando al mesero, lo nuevo se le suma;
         · si su mesa ya está aceptada, se pide sin código;
         · si no, lo de siempre: ¿aquí o para llevar? */
    const paso = !Nube.activo ? 'mesa'
               : pedidoQueEspera() ? 'sumar'
               : miMesa() ? 'mas'
               : 'como';
    pintarPaso(paso);
    document.getElementById('mesa-modal').classList.add('open');
}

/** "Mesa 5" o "Ana · para llevar": dónde quedó este celular. */
const dondeDeMiMesa = m => m.tipo === 'llevar' ? `${m.nombre || 'Tu pedido'} · para llevar` : Store.nombreMesa(m.mesa);

/**
 * El panel de "¿cómo lo quieres?" en sus pasos. Es un solo panel que
 * cambia de contenido: tres ventanas una encima de otra confunden a
 * quien no está acostumbrado a pedir por el celular.
 */
function pintarPaso(paso) {
    const panel = document.getElementById('mesa-panel');
    const volver = Nube.activo && paso !== 'como' && paso !== 'sumar' && paso !== 'mas'
        ? `<button class="mesa-cancelar" data-paso="como">Volver</button>`
        : `<button class="mesa-cancelar" data-cerrar-mesa>Volver</button>`;

    if (paso === 'como') {
        /* La tarrina se dice antes de escoger, no después: escoger "para
           llevar" sube el total, y eso tiene que saberse al tocarlo. */
        const t = platoTarrina();
        const tarrinas = t ? tarrinasDe(carrito, true) : 0;
        panel.innerHTML = `
            <h2><i class="fas fa-receipt"></i> ¿Cómo lo quieres?</h2>
            <p>Te damos un código para que se lo muestres al mesero.</p>
            <div class="como-opciones">
                <button class="como-btn" data-paso="mesa">
                    <i class="fas fa-utensils"></i> Para comer aquí
                </button>
                <button class="como-btn" data-paso="llevar">
                    <i class="fas fa-bag-shopping"></i> Para llevar
                    ${tarrinas ? `<small class="como-extra">+${money(tarrinas * t.precio)} de tarrina${tarrinas > 1 ? 's' : ''}</small>` : ''}
                </button>
            </div>
            ${volver}`;
        return;
    }

    /* Su mesa ya está aceptada: lo que pida le llega al mesero sin
       código. Si ya no está en esa mesa —se cambió, o el celular es de
       otro—, lo dice y pide como siempre. */
    if (paso === 'mas') {
        const m = miMesa();
        if (!m) { pintarPaso('como'); return; }
        panel.innerHTML = `
            <h2><i class="fas fa-paper-plane"></i> ${escapar(dondeDeMiMesa(m))}</h2>
            <p>Tu mesa ya está confirmada: el mesero recibe esto en su pantalla, sin escanear nada. Lo acepta y pasa a la cocina.</p>
            <button class="btn-confirmar como-enviar" data-enviar-mas>
                <i class="fas fa-paper-plane"></i> Enviar · ${money(totalCarrito(m.tipo === 'llevar'))}
            </button>
            <button class="mesa-cancelar" data-olvidar-y-pedir>No estoy en ${escapar(m.tipo === 'llevar' ? 'ese pedido' : Store.laMesa(m.mesa))}</button>
            <button class="mesa-cancelar" data-cerrar-mesa>Volver</button>`;
        return;
    }

    /* Ya tiene uno esperando al mesero. Mandar otro aparte llenaría la
       pantalla del mesero de pedidos sueltos de la misma mesa —y antes
       el segundo borraba el primero de este celular—. Se suman: sale un
       código nuevo con todo, y el anterior se retira en el mismo paso. */
    if (paso === 'sumar') {
        const a = pedidoQueEspera();
        if (!a) { pintarPaso(miMesa() ? 'mas' : 'como'); return; }
        panel.innerHTML = `
            <h2><i class="fas fa-receipt"></i> Tienes un pedido esperando</h2>
            <p>${a.pase ? 'El mesero todavía no acepta tu pedido anterior.'
                        : 'El mesero todavía no escanea tu pedido anterior.'}
               Lo que agregaste se suma a ese pedido${a.pase ? '' : ' y te damos un código nuevo con todo junto'}.</p>
            <button class="btn-confirmar como-enviar" data-sumar>
                <i class="fas fa-plus"></i> Sumar a mi pedido
            </button>
            <button class="mesa-cancelar" data-ver-codigo>${a.pase ? 'Ver mi pedido' : 'Ver mi código'}</button>
            <button class="mesa-cancelar" data-cerrar-mesa>Volver</button>`;
        return;
    }

    if (paso === 'llevar') {
        panel.innerHTML = `
            <h2><i class="fas fa-bag-shopping"></i> ¿A nombre de quién?</h2>
            <p>Para entregarte tu pedido cuando esté listo.</p>
            <label class="campo"><span>Tu nombre</span>
                <input id="llevar-nombre" maxlength="30" autocomplete="given-name" autocapitalize="words"></label>
            <button class="btn-confirmar como-enviar" data-enviar-llevar>
                <i class="fas fa-paper-plane"></i> Enviar pedido
            </button>
            ${volver}`;
        const campo = document.getElementById('llevar-nombre');
        try { campo.value = localStorage.getItem('menu_mi_nombre') || ''; } catch (e) {}
        campo.focus();
        return;
    }

    panel.innerHTML = `
        <h2><i class="fas fa-location-dot"></i> ¿En qué mesa estás?</h2>
        <p>${Nube.activo ? 'El mesero la confirma al escanear tu código.'
                         : 'Para que tu pedido llegue a tu mesa y no a otra.'}</p>
        <div class="mesa-botones" id="mesa-botones">
            ${Store.getMesas().filter(m => m.activa).map(m =>
                `<button class="mesa-btn ${m.conNombre ? 'nombre' : ''}" data-mesa="${m.n}">${escapar(m.nombre)}</button>`).join('')}
        </div>
        ${volver}`;
}

function cerrarMesaModal() {
    document.getElementById('mesa-modal').classList.remove('open');
}

/* ============================================================
   EL PEDIDO CON SU CÓDIGO QR

   Desde el celular del comensal el pedido no le llega solo a nadie. Se
   guarda en la nube bajo un código al azar y se le enseña como QR: el
   mesero lo escanea en la mesa, delante de quien pidió, y solo entonces
   lo ve y lo acepta. Así, quien guardó la dirección del menú y pide
   desde su casa no llega a ninguna pantalla.

   La mesa que se toca aquí es una sugerencia: la pone el mesero, que
   está parado delante de ella.
   ============================================================ */

const LLAVE_QR = 'menu_pedido_qr';       // el pedido que espera, en ESTE celular
const LLAVE_INTENTO = 'menu_qr_intento';  // el código de un envío que no se sabe si salió

const leerLocal = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const guardarLocal = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

/**
 * La librería que dibuja el QR, solo cuando hace falta: son 58 KB que
 * el que mira el menú sin pedir no tiene por qué bajar. Lleva la misma
 * marca de versión que este archivo, así que el ayudante la guarda.
 */
let cargandoQR = null;
function cargarQR() {
    if (typeof qrcode !== 'undefined') return Promise.resolve(true);
    if (cargandoQR) return cargandoQR;
    cargandoQR = new Promise(res => {
        const yo = document.querySelector('script[src*="js/app.js"]');
        const s = document.createElement('script');
        s.src = yo ? yo.getAttribute('src').replace('js/app.js', 'js/qrcode.js') : 'js/qrcode.js';
        s.onload = () => res(true);
        s.onerror = () => { cargandoQR = null; res(false); };
        document.head.appendChild(s);
    });
    return cargandoQR;
}

/* ---------- Lo que se manda ----------

   El carrito pasa por la misma regla que usa el mesero al aceptarlo
   (Servicio.eleccionValida): lo que el plato no admite no sale de aquí,
   y lo que no se anuncia tampoco. El mesero lo vuelve a mirar igual. */

function platosParaMandar(lineas, llevarTodo) {
    return lineas
        .map(l => Servicio.eleccionValida(comoItem(l, llevarTodo), { llevar: llevarTodo, publico: true }))
        .filter(Boolean)
        .map(it => { const { faltaElegir, ...resto } = it; void faltaElegir; return resto; });
}

/** Junta los platos iguales de dos pedidos: el que espera y lo nuevo. */
function juntarPlatos(lista) {
    const fuera = [];
    lista.forEach(it => {
        const igual = fuera.find(x => mismaEleccion(renglon(x), renglon(it)));
        if (igual) igual.cantidad += it.cantidad;
        else fuera.push(Object.assign({}, it));
    });
    return fuera;
}

/** Lo que cuesta una lista de platos ya limpia, con la tarrina que le toque. */
function totalDePlatos(items) {
    const t = platoTarrina();
    const platos = items.reduce((s, it) => s + it.precio * it.cantidad, 0);
    return platos + (t && servicioListo() ? Servicio.tarrinasDe(items) * t.precio : 0);
}

/** Lo que vuelve al carrito desde un pedido: lo de "para llevar" de todo el pedido no se arrastra. */
function deVueltaAlCarrito(a) {
    return (a.items || [])
        .map(it => renglon(Object.assign({}, it, { llevar: a.tipo === 'llevar' ? false : it.llevar })))
        .filter(l => { const p = Store.findPlato(l.id); return p && sePuedePedir(p) && tienePrecio(p); });
}

let enviandoQR = false;

/**
 * Manda el pedido. En `datos`:
 *   tipo, mesa, nombre   como siempre;
 *   pase                 el código aceptado de este celular: va sin QR;
 *   reemplaza            el pedido que espera: se retira en el mismo paso;
 *   juntar               con reemplaza, lo de ese pedido se suma a lo nuevo.
 */
async function enviarConQR(datos) {
    if (enviandoQR) return;
    const reemplaza = datos.reemplaza || null;
    if (!carrito.length && !(reemplaza && datos.juntar)) return;
    enviandoQR = true;

    const panel = document.getElementById('mesa-panel');
    panel.classList.add('enviando');

    const llevarTodo = datos.tipo === 'llevar';
    const nuevos = platosParaMandar(carrito, llevarTodo);
    const previos = reemplaza && datos.juntar ? (reemplaza.items || []) : [];
    const items = juntarPlatos(previos.concat(nuevos)).slice(0, 60);
    const notaNueva = document.getElementById('pedido-nota').value.trim();
    const nota = [previos.length ? reemplaza.nota : '', notaNueva].filter(Boolean).join(' · ').slice(0, 299);

    /* SI SE CORTA A MEDIAS, EL REINTENTO NO DUPLICA. El código se apunta
       antes de mandar; si el mismo pedido se vuelve a mandar, sale con el
       mismo código, y la nube solo deja crearlo una vez. La firma lleva
       TODO lo elegido: otro "sin arroz" ya es otro pedido. */
    const firma = JSON.stringify([datos.tipo, datos.mesa || 0, datos.nombre || '', datos.pase || '',
                                  reemplaza ? reemplaza.codigo : '', items, nota]);
    const intento = leerLocal(LLAVE_INTENTO, null);
    const mismo = !!intento && intento.firma === firma;
    const codigo = mismo ? intento.codigo : Servicio.codigoSeguro(16);
    /* La llave de este celular nace con su primer pedido y NO es el código
       del QR: el QR lo puede escanear cualquiera que esté cerca, la llave
       no sale nunca en pantalla. Con ella pedirá más cuando lo acepten. */
    const llave = datos.pase ? '' : (mismo && intento.llave ? intento.llave : Servicio.codigoSeguro(16));
    guardarLocal(LLAVE_INTENTO, { firma, codigo, llave });

    let r;
    try {
        r = await Servicio.crearPedidoQR({ codigo, tipo: datos.tipo, mesa: datos.mesa, nombre: datos.nombre,
                                           items, nota, pase: datos.pase, llave, reemplaza: reemplaza && reemplaza.codigo });
    } catch (e) {
        r = { ok: false, motivo: 'no-salio' };
    } finally {
        enviandoQR = false;
        panel.classList.remove('enviando');
    }

    if (!r.ok) {
        // El carrito se queda como estaba, pase lo que pase
        if (r.motivo === 'ya-aceptado' && reemplaza) {
            /* El mesero se adelantó: lo que esperaba ya está aceptado tal
               como estaba. Se apunta, y lo nuevo sale aparte, como pedido
               de más: sin repetir lo que ya va a la cocina. */
            await refrescarEstado(reemplaza);
            const m = miMesa();
            if (m && carrito.length) {
                avisar('El mesero ya había aceptado tu pedido anterior. Lo nuevo le llega aparte.', 7, 'bien');
                return enviarConQR(pedirParaMiMesa(m));
            }
            cerrarMesaModal();
            avisar('El mesero ya aceptó tu pedido anterior tal como estaba.', 8, 'bien');
            return;
        }
        if (r.motivo === 'pase-vencido') {
            olvidarMesa();
            avisar('Tu cuenta anterior ya se cerró, o pasó mucho rato. Elige cómo lo quieres y muéstrale el código al mesero.', 10);
            pintarPaso('como');
            return;
        }
        if (r.motivo === 'espera') {
            avisar('Ya tienes un pedido esperando al mesero. Cuando lo acepte, puedes pedir más.', 9);
            return;
        }
        if (r.motivo === 'rechazado-nube') {
            avisar('El sistema no aceptó el pedido desde el celular. Llama al mesero y con gusto te lo toma.', 10);
            return;
        }
        const hora = Servicio.horaDePedir();
        avisar(r.motivo === 'negado'
            ? `Ahora no se toman pedidos desde el celular (de ${horaEnLetras(hora.desde)} a ` +
              `${horaEnLetras(hora.hasta)}). Llama al mesero y con gusto te atiende.`
            : 'No se pudo enviar el pedido. Revisa tu conexión e inténtalo otra vez.', 10);
        return;
    }

    guardarLocal(LLAVE_INTENTO, null);
    if (datos.nombre) { try { localStorage.setItem('menu_mi_nombre', datos.nombre); } catch (e) {} }

    guardarLocal(LLAVE_QR, {
        clase: 'qr', codigo: r.codigo, tipo: datos.tipo, mesa: datos.mesa || 0,
        nombre: datos.nombre || '', pase: datos.pase || '', llave: datos.pase ? '' : (r.llave || llave), items, nota,
        total: totalDePlatos(items), sugerencia: sugerenciaAceptada || !!(previos.length && reemplaza.sugerencia),
        enviado: Date.now(), estado: 'pendiente'
    });

    vaciarCarrito();
    cerrarMesaModal();
    mostrarQR();
    seguirElPedido();
}

/** El pedido salió: el carrito se vacía, como se vaciaba antes. */
function vaciarCarrito() {
    carrito = [];
    Store.limpiarCarrito();
    sugerenciaAceptada = false;
    document.getElementById('pedido-nota').value = '';
    actualizarBarra();
    cerrarCarrito();
    Store.enviarVistas();
}

/** Lo que se pide para la mesa ya aceptada de este celular: con su llave, sin QR. */
const pedirParaMiMesa = m => ({ tipo: m.tipo === 'llevar' ? 'llevar' : 'mesa', mesa: m.mesa || 0,
                                nombre: m.nombre || '', pase: m.llave });

/** El pedido de este celular que todavía espera al mesero, si hay uno. */
function pedidoQueEspera() {
    const a = leerLocal(LLAVE_QR, null);
    return a && a.clase === 'qr' && a.estado === 'pendiente' ? a : null;
}

/** "Sumar a mi pedido": un código nuevo con lo que esperaba y lo nuevo, y el viejo se retira. */
function sumarAlQueEspera() {
    const a = pedidoQueEspera();
    if (!a) { pintarPaso(miMesa() ? 'mas' : 'como'); return; }
    enviarConQR({ tipo: a.tipo, mesa: a.mesa, nombre: a.nombre, pase: a.pase || '', reemplaza: a, juntar: true });
}

/**
 * Cambiar el pedido antes de que lo acepten. Se retira primero —para que
 * el mesero no acepte la versión vieja mientras se cambia— y lo que tenía
 * vuelve al carrito para tocarlo como se quiera.
 */
async function cambiarMiPedido() {
    const a = pedidoQueEspera();
    if (!a) return;
    if (!confirm('Se retira tu pedido para que lo cambies. Cuando termines, lo vuelves a enviar.')) return;

    let r;
    try { r = await Servicio.cancelarPedidoQR(a.codigo); } catch (e) { r = { ok: false, motivo: 'sin-red' }; }
    if (!r.ok) {
        if (r.motivo === 'aceptado') {
            await refrescarEstado(a);
            avisar('El mesero ya lo aceptó. Si quieres algo más, pídelo aparte: le llega sin escanear.', 9, 'bien');
            return;
        }
        avisar(r.motivo === 'sin-red' ? 'No se pudo retirar. Revisa tu conexión e inténtalo otra vez.'
                                      : 'Ese pedido ya no se puede cambiar.', 8);
        return;
    }

    carrito = carrito.concat(deVueltaAlCarrito(a));
    guardarCarrito();
    const nota = document.getElementById('pedido-nota');
    nota.value = [a.nota, nota.value.trim()].filter(Boolean).join(' · ');
    guardarLocal(LLAVE_QR, null);
    cerrarQR();
    actualizarBarra();
    abrirCarrito();
    avisar('Cámbialo y vuelve a enviarlo. El anterior ya no le aparece al mesero.', 7, 'bien');
}

/* ---------- La mesa de este celular ----------

   Cuando el mesero acepta el primer pedido, la llave que este celular
   apuntó con él se vuelve el pase de la mesa. Con ella, lo que pida
   después le llega al mesero sin escanear, y puede llamarlo o pedir la
   cuenta.

   Vive solo en este celular y se olvida sola: a las seis horas de
   aceptado el primer pedido —como en la nube—, cuando se cobra la cuenta
   —la nube deja de aceptarla y se le dice—, o cuando el comensal toca
   "Ya no estoy en esta mesa". No guarda nada de nadie: la mesa y lo que
   se pidió desde aquí. */

const LLAVE_MESA = 'menu_mi_mesa';
const VIDA_MESA = 6 * 3600 * 1000 - 10 * 60 * 1000;    // un poco menos que la de la nube

function miMesa() {
    const m = leerLocal(LLAVE_MESA, null);
    if (!m || !m.llave) return null;
    if (Date.now() - (m.desde || m.ultimo || 0) > VIDA_MESA) { guardarLocal(LLAVE_MESA, null); return null; }
    return m;
}

function olvidarMesa() {
    guardarLocal(LLAVE_MESA, null);
    clearTimeout(miraMesa);
    Store.cerrarPedidoActivo();
    if (typeof ocultarTracker === 'function') ocultarTracker();
}

/** Cuánto suele tardar lo que se pidió: lo que diga el plato más lento. Las bebidas no cuentan. */
function estimadoDe(items) {
    let mayor = 0;
    (items || []).forEach(it => {
        const id = it.platoId || it.id;
        if (servicioListo() && Servicio.estacionDe(id) === 'barra') return;
        const p = Store.findPlato(id);
        mayor = Math.max(mayor, (p && p.minutos) || Number(CFG.tiempoPromedio) || 0);
    });
    return mayor || null;
}

/** Se aceptó un pedido: la mesa se guarda —o se pone al día— y queda en lo pedido desde aquí. */
function recordarMesa(a) {
    const antes = miMesa();
    // La llave: la del primer pedido, o la que ya llevaba el pedido de más
    const llave = a.pase || a.llave || (antes && antes.llave) || '';
    if (!llave) return null;
    const misma = antes && antes.llave === llave;
    const llevar = a.mesaFinal === 0 || (a.mesaFinal == null && a.tipo === 'llevar');
    const m = {
        llave,
        tipo: llevar ? 'llevar' : 'mesa',
        mesa: llevar ? 0 : (a.mesaFinal || a.mesa || (misma && antes.mesa) || 0),
        nombre: a.nombre || (misma && antes.nombre) || '',
        // Las seis horas se cuentan desde el primer pedido, como en la nube
        desde: (misma && antes.desde) || Date.now(),
        ultimo: Date.now(),
        llamada: misma ? antes.llamada : undefined,
        pedidos: ((misma && antes.pedidos) || []).filter(x => x.codigo !== a.codigo).concat({
            codigo: a.codigo, items: a.items, cuando: Date.now(), fuera: a.fuera || '',
            total: typeof a.totalAceptado === 'number' ? a.totalAceptado : a.total
        }).slice(-30)
    };
    guardarLocal(LLAVE_MESA, m);
    return m;
}

/* ---------- La pantalla del código y del estado ---------- */

const TEXTOS_QR = {
    pendiente: ['Tu pedido fue enviado', 'Muestra este código QR al mesero para confirmar tu pedido.'],
    aceptado:  ['Tu pedido fue aceptado', 'El mesero ya lo pasó a la cocina.'],
    rechazado: ['El mesero no aceptó este pedido', 'Pregúntale qué pasó. Puedes volver a armarlo.'],
    vencido:   ['Este código venció', 'Nadie lo escaneó a tiempo. Vuelve a enviar tu pedido.'],
    cancelado: ['Este pedido se retiró', 'Lo cambiaste o lo retiraste desde este celular.']
};

/* Lo que se pide con la mesa ya aceptada: no hay código que enseñar. */
const TEXTOS_MAS = {
    pendiente: ['Tu pedido le llegó al mesero', 'Lo ve en su pantalla sin escanear nada. En cuanto lo acepte, pasa a la cocina.'],
    aceptado:  ['Tu pedido fue aceptado', 'El mesero ya lo pasó a la cocina.'],
    rechazado: ['El mesero no aceptó este pedido', 'Pregúntale qué pasó. Puedes volver a armarlo.'],
    vencido:   ['Nadie aceptó este pedido a tiempo', 'Llama al mesero o vuelve a armarlo.'],
    cancelado: ['Este pedido se retiró', 'Lo cambiaste o lo retiraste desde este celular.']
};

const TEXTOS_DOMI = {
    pendiente: ['Tu pedido fue enviado al restaurante', 'Tu pedido está pendiente de aceptación por el restaurante.'],
    aceptado:  ['Tu pedido fue aceptado', 'Ya lo estamos preparando para llevártelo.'],
    rechazado: ['El restaurante no pudo aceptar tu pedido', 'Escríbenos por WhatsApp para saber qué pasó.'],
    vencido:   ['Tu pedido no se confirmó a tiempo', 'Escríbenos por WhatsApp para saber qué pasó.']
};

function mostrarQR() {
    const a = leerLocal(LLAVE_QR, null);
    if (!a) return;

    pintarQR(a);
    document.getElementById('qr-modal').classList.add('open');
    document.body.style.overflow = 'hidden';
    pintarPastilla();
}

function cerrarQR() {
    document.getElementById('qr-modal').classList.remove('open');
    document.body.style.overflow = '';
    const a = leerLocal(LLAVE_QR, null);
    // Lo resuelto ya se leyó: se va. Lo que espera sigue en la pastilla.
    if (a && a.estado !== 'pendiente' && a.estado !== 'enviando') guardarLocal(LLAVE_QR, null);
    pintarPastilla();
}

const horaCorta = ts => new Date(ts).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });

/** Lo elegido de un plato ya mandado. Si todo el pedido es para llevar, decirlo en cada plato sobra. */
const detalleMandado = (i, todoLlevar) => (servicioListo() ? Servicio.detalleDe(i) : [])
    .filter(d => !(todoLlevar && d === 'para llevar'));

/** Los platos de un pedido, con lo elegido debajo y la tarrina con su nombre. */
function lineasDelPedido(items, conTarrina, todoLlevar) {
    const t = platoTarrina();
    const tarrinas = conTarrina && t && servicioListo() ? Servicio.tarrinasDe(items) : 0;
    return items.map(i => {
        const det = detalleMandado(i, todoLlevar);
        return `<div class="qr-linea"><span>${i.cantidad} ${escapar(i.nombre)}
                    ${det.length ? `<small class="qr-det">${escapar(det.join(' · '))}</small>` : ''}</span>
                <span>${money(i.precio * i.cantidad)}</span></div>`;
    }).join('') + (tarrinas ? `<div class="qr-linea"><span>${tarrinas} ${escapar(t.nombre)}${tarrinas > 1 ? 's' : ''}</span>
                                 <span>${money(tarrinas * t.precio)}</span></div>` : '');
}

async function pintarQR(a) {
    const domicilio = a.clase === 'domicilio';
    const deMas = !domicilio && !!a.pase;
    const textos = domicilio ? TEXTOS_DOMI : deMas ? TEXTOS_MAS : TEXTOS_QR;
    const [titulo, texto] = textos[a.estado] || textos.pendiente;
    const conCodigo = !domicilio && a.estado === 'pendiente';

    const quien = domicilio ? 'A domicilio · ' + a.nombre
                : a.tipo === 'llevar' ? 'Para llevar · ' + a.nombre
                : Store.nombreMesa(a.mesaFinal || a.mesa);

    const aceptado = a.estado === 'aceptado';
    const totalFinal = aceptado && typeof a.totalAceptado === 'number' ? a.totalAceptado : a.total;

    /* Con la mesa ya aceptada no hay nada que enseñar: al mesero le llega
       solo. Y no se enseña a propósito: ese pedido lleva la llave de este
       celular, y un código en pantalla lo puede escanear cualquiera. */
    const codigoHtml = !conCodigo ? ''
        : deMas ? `<p class="qr-espera"><span class="qr-punto"></span> Esperando que el mesero lo acepte</p>`
        : `<div class="qr-codigo" id="qr-codigo"></div>
           <p class="qr-espera"><span class="qr-punto"></span> Tu pedido está esperando confirmación</p>`;

    document.getElementById('qr-papel').innerHTML = `
        <div class="qr-estado ${a.estado}">
            <strong>${titulo}</strong>
            <span>${texto}</span>
        </div>
        ${aceptado && a.fuera ? `<p class="qr-fuera"><i class="fas fa-circle-exclamation"></i>
            No había: ${escapar(a.fuera)}. Eso no se te cobra; el resto ya va a la cocina.</p>` : ''}
        ${codigoHtml}
        ${domicilio && a.estado === 'pendiente'
            ? `<p class="qr-espera"><span class="qr-punto"></span> Esperando que el restaurante lo acepte</p>` : ''}
        ${aceptado && !domicilio ? `<p class="qr-ya-puedes"><i class="fas fa-mobile-screen"></i>
            Desde este celular ya puedes pedir más, llamar al mesero o pedir la cuenta, sin mostrar ningún código.</p>` : ''}
        <div class="qr-resumen">
            <div class="qr-quien">${escapar(quien)}</div>
            ${lineasDelPedido(a.items || [], true, domicilio || a.tipo === 'llevar')}
            ${a.nota ? `<div class="qr-nota">${escapar(a.nota)}</div>` : ''}
            <div class="qr-linea qr-total"><span>${aceptado && a.fuera ? 'Total de lo aceptado' : 'Total'}</span><span>${money(totalFinal)}</span></div>
        </div>`;

    const otraVez = a.estado === 'rechazado' || a.estado === 'vencido';
    document.getElementById('qr-acciones').innerHTML = `
        ${otraVez ? `<button class="btn-confirmar" data-qr-otra-vez><i class="fas fa-rotate-left"></i> Volver a armar el pedido</button>` : ''}
        ${domicilio && otraVez && CFG.whatsapp ? `<a class="btn-wa" target="_blank" rel="noopener"
            href="https://wa.me/${CFG.whatsapp}"><i class="fab fa-whatsapp"></i> Escribir por WhatsApp</a>` : ''}
        ${aceptado && !domicilio && miMesa() ? `<button class="btn-confirmar" data-qr-mimesa><i class="fas fa-utensils"></i> Ver mi mesa</button>` : ''}
        <button class="btn-cerrar-comanda" data-qr-cerrar>${a.estado === 'pendiente' ? 'Seguir viendo el menú' : 'Listo'}</button>
        ${a.estado === 'pendiente' && !domicilio ? `<button class="qr-cambiar" data-qr-cambiar><i class="fas fa-pen"></i> Cambiar mi pedido</button>` : ''}`;

    if (!conCodigo || deMas) return;

    // El QR es un enlace a la comanda: el escáner de la app lo lee, y la
    // cámara normal del celular también lo abre
    const caja = document.getElementById('qr-codigo');
    const hay = await cargarQR();
    if (!hay || typeof qrcode === 'undefined') {
        caja.innerHTML = `<p class="qr-sin">No se pudo dibujar el código. Revisa tu conexión y vuelve a abrir esta pantalla.</p>`;
        return;
    }
    const q = qrcode(0, 'M');
    q.addData(enlaceDelCodigo(a.codigo));
    q.make();
    caja.innerHTML = q.createSvgTag(6, 3);
}

/** A dónde lleva el QR: a la comanda del mesero, con el pedido ya abierto. */
const enlaceDelCodigo = codigo =>
    location.href.split(/[?#]/)[0].replace(/[^/]*$/, '') + 'comanda.html?qr=' + codigo;

/** Lo que escribe el comensal no puede pintar HTML en ninguna pantalla. */
const escapar = t => String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** El botón chico que queda arriba mientras el pedido espera. */
function pintarPastilla() {
    const p = document.getElementById('qr-pill');
    const a = leerLocal(LLAVE_QR, null);
    const abierto = document.getElementById('qr-modal').classList.contains('open');
    if (!a || abierto) { p.hidden = true; document.body.classList.remove('qr-esperando'); return; }

    p.hidden = false;
    document.body.classList.add('qr-esperando');
    p.className = 'qr-pill ' + a.estado;
    p.innerHTML = a.estado === 'pendiente'
        ? (a.clase === 'domicilio' ? '<i class="fas fa-clock"></i> Tu pedido espera aceptación · Ver'
          : a.pase ? '<i class="fas fa-clock"></i> Tu pedido espera al mesero · Ver'
          : '<i class="fas fa-receipt"></i> Tu pedido espera · Ver mi código')
        : a.estado === 'aceptado' ? '<i class="fas fa-check"></i> Tu pedido fue aceptado · Ver'
        : a.estado === 'cancelado' ? '<i class="fas fa-circle-exclamation"></i> Tu pedido se retiró · Ver'
        : '<i class="fas fa-circle-exclamation"></i> Tu pedido no se aceptó · Ver';
}

/* ---------- Seguirle la pista ---------- */

let siguiendo = null;

/**
 * Lee de la nube en qué va el pedido y lo apunta: si se aceptó, en qué
 * mesa quedó, cuánto se cobra y lo que no había. Devuelve el registro al día.
 */
async function refrescarEstado(a) {
    let info;
    try {
        info = a.clase === 'domicilio'
            ? { estado: await Servicio.estadoDomicilio(a.enlace, a.id) }
            : await Servicio.leerPedidoQR(a.codigo);
    } catch (e) { info = undefined; }
    if (!info || !info.estado || info.estado === 'no-existe') return a;

    const ahora = leerLocal(LLAVE_QR, null);
    const mismo = !!ahora && ahora.enviado === a.enviado;
    const registro = mismo ? ahora : a;
    if (info.estado === registro.estado) return registro;

    registro.estado = info.estado;
    if (info.mesaFinal != null) registro.mesaFinal = info.mesaFinal;
    if (info.fuera) registro.fuera = info.fuera;
    if (typeof info.total === 'number') registro.totalAceptado = info.total;
    if (mismo) guardarLocal(LLAVE_QR, registro);
    alResolverse(registro);
    if (mismo) {
        if (document.getElementById('qr-modal').classList.contains('open')) pintarQR(registro);
        pintarPastilla();
    }
    return registro;
}

/**
 * Pregunta cada pocos segundos en qué va el pedido. Es una pregunta
 * suelta y no un canal abierto: el comensal no tiene cuenta, y en cuanto
 * el pedido se resuelve deja de preguntar.
 */
function seguirElPedido() {
    clearTimeout(siguiendo);
    const a = leerLocal(LLAVE_QR, null);
    if (!a || a.estado !== 'pendiente') return;

    siguiendo = setTimeout(async () => {
        if (document.hidden) { seguirElPedido(); return; }      // se retoma al volver
        await refrescarEstado(a);
        seguirElPedido();
    }, 4000);
}

/**
 * Aceptado: este celular se queda con su mesa (ver recordarMesa) y
 * arranca el aviso de en qué va. Un aviso honesto: cuándo se aceptó y
 * cuánto suelen tardar esos platos, no una película de lo que pasa en
 * una cocina que esta pantalla no ve.
 */
function alResolverse(a) {
    if (a.estado !== 'aceptado') return;
    if (a.clase === 'qr') recordarMesa(a);
    const m = miMesa();
    const pedido = Store.guardarPedido({
        items: a.items, total: typeof a.totalAceptado === 'number' ? a.totalAceptado : a.total,
        mesa: a.mesaFinal != null ? a.mesaFinal : (a.mesa || 0), nota: a.nota,
        aceptoSugerencia: !!a.sugerencia,
        aceptado: true, estimado: estimadoDe(a.items),
        donde: a.clase === 'domicilio' ? 'A domicilio' : (m ? dondeDeMiMesa(m) : '')
    });
    if (typeof iniciarTracker === 'function') iniciarTracker(pedido);
}

/** Rechazado o vencido: lo que había elegido vuelve al carrito. */
function volverAArmar() {
    const a = leerLocal(LLAVE_QR, null);
    if (!a) return;
    carrito = juntarIguales(carrito.concat(deVueltaAlCarrito(a)));
    guardarCarrito();
    document.getElementById('pedido-nota').value = a.nota || '';
    guardarLocal(LLAVE_QR, null);
    cerrarQR();
    actualizarBarra();
    if (carrito.length) abrirCarrito();
}

/* ============================================================
   MI MESA

   Lo que un comensal quiere a mitad de la comida, sin levantar la mano:
   pedir algo más, que venga el mesero, la cuenta, y saber cuánto lleva.
   Todo con su mesa ya confirmada por el mesero al escanear el primer
   pedido.

   "Lo que pediste" es lo de ESTE celular, y se dice así: la cuenta de
   la mesa la lleva el mesero, y puede tener lo que pidieron otros o lo
   que le dijeron a él. Enseñar esto como "tu cuenta" sería decir algo
   que este celular no sabe.
   ============================================================ */

let miraMesa = null;

function abrirMiMesa() {
    if (!miMesa()) return;
    pintarMiMesa();
    document.getElementById('mimesa-modal').classList.add('open');
    document.body.style.overflow = 'hidden';
    vigilarMiMesa();
}

function cerrarMiMesa() {
    document.getElementById('mimesa-modal').classList.remove('open');
    document.body.style.overflow = '';
}

/** Lo que se le dice de su última llamada: que salió, o que el mesero ya la vio. */
function textoLlamada(m) {
    const l = m && m.llamada;
    if (!l || Date.now() - l.cuando > 3 * 60 * 1000) return '';
    const que = l.que === 'cuenta' ? 'la cuenta' : 'que venga el mesero';
    return l.visto ? `El mesero ya vio que pediste ${que}, y va para allá.`
                   : `Le pediste ${que} ${Date.now() - l.cuando < 60000 ? 'hace un momento' : `hace ${Math.floor((Date.now() - l.cuando) / 60000)} min`}. Ya le salió en su pantalla.`;
}

function pintarMiMesa(aviso) {
    const m = miMesa();
    const panel = document.getElementById('mimesa-panel');
    if (!m) { cerrarMiMesa(); return; }

    const espera = pedidoQueEspera();
    const pedidos = m.pedidos || [];
    const ultimo = pedidos[pedidos.length - 1];
    const min = ultimo ? Math.floor((Date.now() - ultimo.cuando) / 60000) : 0;
    const est = ultimo ? estimadoDe(ultimo.items) : null;
    const total = pedidos.reduce((s, p) => s + (Number(p.total) || 0), 0);

    panel.innerHTML = `
        <h2 id="mimesa-titulo"><i class="fas fa-${m.tipo === 'llevar' ? 'bag-shopping' : 'utensils'}"></i> ${escapar(dondeDeMiMesa(m))}</h2>
        <p>Desde este celular puedes pedir más, llamar al mesero o pedir la cuenta, sin mostrar ningún código.</p>
        ${espera ? `<div class="mimesa-estado espera"><span class="qr-punto"></span> Tienes un pedido esperando que el mesero lo acepte.</div>`
          : ultimo ? `<div class="mimesa-estado">Tu último pedido se aceptó ${min < 1 ? 'hace un momento' : `hace ${min} min`}${est && min < 120 ? ` · esos platos suelen tardar unos ${est} min` : ''}.</div>` : ''}
        <div class="mimesa-botones">
            <button class="como-btn" data-llamar="mesero"><i class="fas fa-bell-concierge"></i> Llamar al mesero</button>
            <button class="como-btn" data-llamar="cuenta"><i class="fas fa-cash-register"></i> Pedir la cuenta</button>
        </div>
        <p class="mimesa-aviso" id="mimesa-aviso" role="status" aria-live="polite">${escapar(aviso || textoLlamada(m))}</p>
        ${pedidos.length ? `
            <h3 class="mimesa-tit">Lo que pediste desde este celular</h3>
            ${pedidos.slice().reverse().map(p => `
                <div class="mimesa-pedido">
                    <div class="mimesa-hora"><span>${horaCorta(p.cuando)}</span><span>${money(p.total)}</span></div>
                    ${(p.items || []).map(i => {
                        const det = detalleMandado(i, m.tipo === 'llevar');
                        return `<div class="mimesa-plato">${i.cantidad} ${escapar(i.nombre)}${det.length ? ` <small>${escapar(det.join(' · '))}</small>` : ''}</div>`;
                    }).join('')}
                    ${p.fuera ? `<div class="mimesa-fuera">No había: ${escapar(p.fuera)}</div>` : ''}
                </div>`).join('')}
            <div class="mimesa-total"><span>Pedido desde este celular</span><strong>${money(total)}</strong></div>
            <p class="mimesa-nota">La cuenta de la mesa la lleva el mesero: puede incluir lo que pidieron otros celulares o lo que le pidieron a él directamente.</p>` : ''}
        <button class="btn-confirmar" data-cerrar-mimesa><i class="fas fa-utensils"></i> Pedir algo más</button>
        <button class="mesa-cancelar" data-olvidar-mesa>Ya no estoy en ${m.tipo === 'llevar' ? 'este pedido' : 'esta mesa'}</button>`;
}

async function llamarDesdeAqui(que) {
    const m = miMesa();
    if (!m) return;
    const aviso = document.getElementById('mimesa-aviso');
    if (aviso) aviso.textContent = 'Avisando al mesero…';

    let r;
    try { r = await Servicio.llamarDesdeLaMesa(m.llave, que); } catch (e) { r = { ok: false, motivo: 'no-salio' }; }
    if (r.ok) {
        const ahora = miMesa();
        if (ahora) { ahora.llamada = { que, cuando: Date.now(), visto: false }; guardarLocal(LLAVE_MESA, ahora); }
        pintarMiMesa(que === 'cuenta' ? 'Le pedimos la cuenta al mesero. Ya le salió en su pantalla.'
                                      : 'Le avisamos al mesero. Ya le salió en su pantalla.');
        vigilarMiMesa();
        return;
    }
    if (r.motivo === 'pase-vencido') {
        olvidarMesa();
        cerrarMiMesa();
        avisar('Tu cuenta ya se cerró, así que el celular ya no avisa. Si necesitas algo, llama al mesero con la mano.', 10);
        return;
    }
    pintarMiMesa(r.motivo === 'espera' ? 'Ya le avisamos hace un momento. Espera un minuto antes de volver a llamar.'
                                       : 'No se pudo avisar. Revisa tu conexión, o llámalo con la mano.');
}

/**
 * Mientras la llamada está viva, pregunta si el mesero ya la vio. Es una
 * pregunta suelta cada pocos segundos, y se acaba sola: cuando la ve, o a
 * los tres minutos.
 */
function vigilarMiMesa() {
    clearTimeout(miraMesa);
    const m = miMesa();
    if (!m || !m.llamada || m.llamada.visto || Date.now() - m.llamada.cuando > 3 * 60 * 1000) return;
    miraMesa = setTimeout(async () => {
        let mio;
        try { mio = await Servicio.leerMiMesa(m.llave); } catch (e) { mio = undefined; }
        const ahora = miMesa();
        if (ahora && ahora.llamada && mio && mio.llama && mio.visto === mio.llama.cuando) {
            ahora.llamada.visto = true;
            guardarLocal(LLAVE_MESA, ahora);
            if (document.getElementById('mimesa-modal').classList.contains('open')) pintarMiMesa();
            else avisar('El mesero ya vio tu llamado y va para allá.', 6, 'bien');
        }
        vigilarMiMesa();
    }, 5000);
}

/* ============================================================
   A DOMICILIO

   Se entra por un enlace que manda el restaurante por WhatsApp
   (index.html?d=…). El enlace caduca, se puede apagar y admite los
   pedidos que diga el gerente: lo cumplen las reglas de la nube, no
   esta página.
   ============================================================ */

const DOMICILIO = (() => {
    try { return new URLSearchParams(location.search).get('d') || ''; } catch (e) { return ''; }
})();

let enlaceDomicilio = null;

const MOTIVO_ENLACE = {
    invalido: 'Este enlace no es válido. Pídele uno nuevo al restaurante.',
    revocado: 'Este enlace ya no está activo. Solicita uno nuevo al restaurante.',
    vencido:  'Este enlace ha expirado. Solicita uno nuevo al restaurante.',
    agotado:  'Este enlace ya se usó. Solicita uno nuevo al restaurante.',
    espera:   'Acabas de enviar un pedido. Espera unos segundos antes de mandar otro.',
    'sin-red': 'No se pudo comprobar el enlace. Revisa tu conexión.',
    'no-salio': 'No se pudo enviar el pedido. Revisa tu conexión e inténtalo otra vez.'
};

async function revisarEnlace() {
    if (!DOMICILIO || typeof Servicio === 'undefined') return;
    const banner = document.getElementById('domi-banner');
    document.body.classList.add('modo-domicilio');
    document.getElementById('cart-confirmar').innerHTML =
        '<i class="fas fa-location-dot"></i> Continuar con la dirección';

    enlaceDomicilio = await Servicio.leerEnlace(DOMICILIO);
    const ok = enlaceDomicilio.estado === 'ok' || enlaceDomicilio.estado === 'sin-red';
    banner.hidden = false;
    banner.className = 'domi-banner' + (ok ? '' : ' cerrado');
    banner.innerHTML = ok
        ? '<i class="fas fa-location-dot"></i> <span>Estás haciendo un <b>pedido a domicilio</b></span>'
        : `<i class="fas fa-circle-exclamation"></i> <span>${MOTIVO_ENLACE[enlaceDomicilio.estado] || MOTIVO_ENLACE.invalido}</span>`;
}

const CAMPOS_DOMI = ['nombre', 'telefono', 'maps', 'ciudad', 'sector', 'calle', 'numero', 'referencia'];

function abrirDomicilio() {
    /* Lo que escribió la vez anterior, en este mismo celular: el cliente
       que repite no tiene por qué volver a teclear su casa. */
    const antes = leerLocal('menu_mi_direccion', {});
    CAMPOS_DOMI.forEach(k => {
        const c = document.getElementById('domi-' + k);
        if (c && !c.value) c.value = antes[k] || '';
    });
    document.getElementById('domi-error').textContent = '';
    document.getElementById('domi-modal').classList.add('open');
}

const cerrarDomicilio = () => document.getElementById('domi-modal').classList.remove('open');

/**
 * Del texto que pegó, el enlace. Google Maps comparte "Mi ubicación
 * https://maps.app.goo.gl/…" y la gente lo pega entero.
 */
function enlaceDeMaps(texto) {
    const t = String(texto || '').trim();
    if (!t) return '';
    const m = t.match(/https?:\/\/\S+/i);
    if (m) return m[0].replace(/^http:/i, 'https:');
    if (/^(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps|maps\.google\.)/i.test(t)) return 'https://' + t;
    return null;                      // escribió algo, pero no es un enlace
}

function ubicarme() {
    const boton = document.getElementById('domi-ubicarme');
    if (!navigator.geolocation) { avisar('Este celular no deja usar la ubicación. Pega el enlace o escribe tu dirección.', 8); return; }
    boton.disabled = true;
    boton.innerHTML = '<i class="fas fa-clock"></i> Buscando dónde estás…';
    navigator.geolocation.getCurrentPosition(pos => {
        const { latitude, longitude } = pos.coords;
        document.getElementById('domi-maps').value =
            `https://maps.google.com/?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
        boton.disabled = false;
        boton.innerHTML = '<i class="fas fa-check"></i> Ubicación puesta';
    }, () => {
        boton.disabled = false;
        boton.innerHTML = '<i class="fas fa-location-dot"></i> Usar mi ubicación de ahora';
        avisar('No se pudo tomar tu ubicación. Pega el enlace de Google Maps o escribe tu dirección.', 8);
    }, { enableHighAccuracy: true, timeout: 15000 });
}

let enviandoDomi = false;

async function enviarDomicilio() {
    if (!carrito.length || enviandoDomi) return;
    const v = {};
    CAMPOS_DOMI.forEach(k => { v[k] = (document.getElementById('domi-' + k).value || '').trim(); });
    const error = document.getElementById('domi-error');

    const maps = enlaceDeMaps(v.maps);
    if (!v.nombre) { error.textContent = 'Escribe tu nombre.'; return; }
    if (!/^[0-9 +()-]{7,20}$/.test(v.telefono)) { error.textContent = 'Escribe un teléfono válido, solo números.'; return; }
    if (maps === null) { error.textContent = 'Eso no parece un enlace de Google Maps. Bórralo o pega el enlace completo.'; return; }
    if (!maps && !v.calle) { error.textContent = 'Pon tu ubicación o escribe al menos la calle.'; return; }
    error.textContent = '';

    enviandoDomi = true;
    const boton = document.getElementById('domi-enviar');
    boton.disabled = true;

    // Todo lo de domicilio va para llevar, con lo que el cliente eligió de cada plato
    const items = platosParaMandar(carrito, true);

    // El mismo pedido reintentado lleva el mismo número, y entra una sola vez
    const firma = JSON.stringify([DOMICILIO, items, v]);
    const intento = leerLocal(LLAVE_INTENTO, null);
    const id = intento && intento.firma === firma ? intento.codigo : Servicio.codigoSeguro(12);
    guardarLocal(LLAVE_INTENTO, { firma, codigo: id });

    const nota = document.getElementById('pedido-nota').value.trim();
    let r;
    try {
        r = await Servicio.enviarDomicilio({
            enlace: DOMICILIO, id, nombre: v.nombre, telefono: v.telefono,
            direccion: { ciudad: v.ciudad, sector: v.sector, calle: v.calle, numero: v.numero },
            maps, referencia: v.referencia,
            items, nota
        });
    } catch (e) {
        r = { ok: false, motivo: 'no-salio' };
    } finally {
        enviandoDomi = false;
        boton.disabled = false;
    }

    if (!r.ok) {
        error.textContent = MOTIVO_ENLACE[r.motivo] || MOTIVO_ENLACE['no-salio'];
        if (['invalido', 'revocado', 'vencido', 'agotado'].includes(r.motivo)) {
            enlaceDomicilio = { estado: r.motivo };
            revisarEnlace();
        }
        return;
    }

    guardarLocal(LLAVE_INTENTO, null);
    guardarLocal('menu_mi_direccion', v);
    guardarLocal(LLAVE_QR, {
        clase: 'domicilio', enlace: DOMICILIO, id, nombre: v.nombre,
        items, nota, total: totalDePlatos(items),
        sugerencia: sugerenciaAceptada, enviado: Date.now(), estado: 'pendiente'
    });

    vaciarCarrito();
    cerrarDomicilio();
    mostrarQR();
    seguirElPedido();
}

/* ============================================================
   SIN NUBE: la comanda en pantalla, como antes
   ============================================================ */

async function enviarPedido(mesa) {
    if (!carrito.length) return;

    // Con nube, la mesa es solo una sugerencia que viaja con el código
    if (Nube.activo) { enviarConQR({ tipo: 'mesa', mesa }); return; }

    cerrarMesaModal();

    const nota = document.getElementById('pedido-nota').value.trim();
    const items = carrito.map(i => ({ ...i, platoId: i.id }));

    /* El pedido no entra directo a la cocina: cae en la bandeja del
       mesero, que lo confirma de un toque. Así nadie puede meterle
       platos falsos a la parrilla desde el celular.

       Y AHORA SE ESPERA LA RESPUESTA. Antes se mandaba y se seguía sin
       mirar, así que un pedido rechazado por la nube desaparecía en
       silencio: al comensal se le vaciaba el carrito y se le enseñaba
       su comanda como si todo hubiera ido bien. Si no salió, lo que
       eligió TIENE que seguir donde estaba. */
    if (typeof Servicio !== 'undefined') {
        const r = await Servicio.enviarEntrante({ mesa, items, nota });

        if (!r || !r.ok) {
            avisar(r && r.motivo === 'ya-pidio'
                ? 'Ya hiciste tu pedido y está esperando a que el mesero lo acepte. ' +
                  'Si quieres más platos, espera a que te acepte los primeros.'
                : 'No se pudo enviar el pedido. Llama al mesero y muéstrale la pantalla.', 10);
            return;                       // el carrito se queda como estaba
        }
    }

    // Se guarda también aquí para el aviso de progreso y las estadísticas
    const pedido = Store.guardarPedido({
        items: carrito.map(i => ({ ...i })),
        total: totalCarrito(),
        mesa,
        nota,
        aceptoSugerencia: sugerenciaAceptada,
        estimado: estimadoDe(carrito)
    });

    // El código se arma con lo que el comensal ya sabe: su mesa y sus
    // platos. "M3 · 2PO 1CA" se lee en voz alta tal cual.
    pedido.codigo = (typeof Servicio !== 'undefined')
        ? Servicio.codigoDe({ mesa, tanda: 0, items })
        : pedido.codigo;

    carrito = [];
    Store.limpiarCarrito();
    sugerenciaAceptada = false;
    document.getElementById('pedido-nota').value = '';   // que no se arrastre al siguiente pedido
    actualizarBarra();
    cerrarCarrito();
    // Buen momento para mandar lo que miró: ya decidió y la pantalla
    // se queda quieta en la comanda.
    Store.enviarVistas();
    mostrarComanda(pedido);

    if (typeof iniciarTracker === 'function') iniciarTracker(pedido);
}

function mostrarComanda(pedido) {
    const cont = document.getElementById('comanda-contenido');
    const hora = new Date(pedido.creado).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });

    cont.innerHTML = `
        <div class="comanda-top">
            <div>
                <div class="comanda-etiqueta">${pedido.mesa ? escapar(Store.nombreMesa(pedido.mesa)) : 'Pedido'}</div>
                <div class="comanda-mesa">${pedido.codigo}</div>
            </div>
            <div class="comanda-codigo">${hora}</div>
        </div>
        <div class="comanda-hora">${CFG.nombre}</div>
        <div class="comanda-sep"></div>
        <table class="comanda-items">
            ${pedido.items.map(i => {
                // Lo que eligió de cada plato, para que el mesero lo lea tal cual
                const det = servicioListo() ? Servicio.detalleDe(i) : [];
                return `
                <tr>
                    <td class="c-cant">${i.cantidad}</td>
                    <td class="c-nom">${escapar(i.nombre)}${det.length ? `<small class="c-det">${escapar(det.join(' · '))}</small>` : ''}</td>
                    <td class="c-pre">${money(i.precio * i.cantidad)}</td>
                </tr>`;
            }).join('')}
        </table>
        ${pedido.nota ? `<div class="comanda-nota"><strong>Nota:</strong> ${escapar(pedido.nota)}</div>` : ''}
        <div class="comanda-sep"></div>
        <div class="comanda-total">
            <span>TOTAL</span>
            <span>${money(pedido.total)}</span>
        </div>`;

    document.getElementById('comanda-modal').classList.add('open');
    document.body.style.overflow = 'hidden';

    // Enlace de WhatsApp solo si el restaurante configuró un número
    const waBtn = document.getElementById('comanda-whatsapp');
    if (CFG.whatsapp) {
        const texto = encodeURIComponent(
            `*PEDIDO #${pedido.codigo}*\n` +
            pedido.items.map(i => {
                const det = servicioListo() ? Servicio.detalleDe(i) : [];
                return `${i.cantidad}x ${i.nombre}${det.length ? ' (' + det.join(', ') + ')' : ''} — ${money(i.precio * i.cantidad)}`;
            }).join('\n') +
            (pedido.nota ? `\nNota: ${pedido.nota}` : '') +
            `\n*TOTAL: ${money(pedido.total)}*`
        );
        waBtn.href = `https://wa.me/${CFG.whatsapp}?text=${texto}`;
        waBtn.style.display = '';
    } else {
        waBtn.style.display = 'none';
    }
}

function cerrarComanda() {
    document.getElementById('comanda-modal').classList.remove('open');
    document.body.style.overflow = '';
}

/* ============================================================
   4. ESTADÍSTICAS DE INTERÉS (qué miran los clientes)
   ============================================================ */

function observarVistas() {
    if (!('IntersectionObserver' in window)) return;
    const vistos = new Set();

    const obs = new IntersectionObserver(entradas => {
        entradas.forEach(e => {
            const id = e.target.dataset.plato;
            if (e.isIntersecting && id && !vistos.has(id)) {
                vistos.add(id);
                Store.registrarVista(id);
            }
        });
    }, { threshold: 0.6 });

    document.querySelectorAll('[data-plato]').forEach(el => obs.observe(el));
}

/* ============================================================
   5. NAVEGACIÓN Y ARRANQUE
   ============================================================ */

function marcarCategoriaActiva() {
    const nav = document.getElementById('menu-nav');
    const secciones = [...document.querySelectorAll('#menu-body section')];
    if (!secciones.length) return;

    const obs = new IntersectionObserver(entradas => {
        entradas.forEach(e => {
            if (!e.isIntersecting) return;
            const enlace = nav.querySelector(`a[href="#${e.target.id}"]`);
            if (!enlace) return;
            nav.querySelectorAll('a').forEach(a => a.classList.remove('activo'));
            enlace.classList.add('activo');
            enlace.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
        });
    }, { rootMargin: '-45% 0px -50% 0px' });

    secciones.forEach(s => obs.observe(s));
}

function conectarEventos() {
    // Delegación: un solo listener para todo el menú
    document.addEventListener('click', e => {
        /* La hoja de un plato va primero: sus botones tienen nombres
           propios y no tienen que confundirse con los del carrito. */
        if (e.target.closest('#plato-modal')) {
            if (e.target.id === 'plato-modal' || e.target.closest('[data-cerrar-plato]')) { cancelarPlato(); return; }
            if (e.target.closest('#plato-listo')) { listoPlato(); return; }
            if (tocarPlato(e.target)) return;
            return;
        }

        const personalizar = e.target.closest('[data-personalizar]');
        if (personalizar) { abrirPlato(personalizar.dataset.personalizar); return; }

        const add = e.target.closest('[data-add]');
        if (add) { agregarPlato(add.dataset.add); return; }

        const foto = e.target.closest('[data-foto]');
        if (foto) { pasarFoto(foto); return; }

        const qty = e.target.closest('[data-qty]');
        if (qty) { cambiarCantidad(qty.dataset.qty, Number(qty.dataset.delta)); return; }

        const sug = e.target.closest('[data-sugerir]');
        if (sug) {
            sugerenciaAceptada = true;
            agregarPlato(sug.dataset.sugerir, true);
            renderCarrito();
            return;
        }

        const mesa = e.target.closest('[data-mesa]');
        if (mesa) { enviarPedido(Number(mesa.dataset.mesa)); return; }

        // ¿Cómo lo quieres? — aquí, para llevar, y volver
        const paso = e.target.closest('[data-paso]');
        if (paso) { pintarPaso(paso.dataset.paso); return; }

        if (e.target.closest('[data-enviar-llevar]')) { enviarLlevar(); return; }
        if (e.target.closest('[data-cerrar-mesa]')) { cerrarMesaModal(); return; }

        // Con la mesa ya aceptada, o con un pedido esperando
        if (e.target.closest('[data-enviar-mas]')) { const m = miMesa(); if (m) enviarConQR(pedirParaMiMesa(m)); else pintarPaso('como'); return; }
        if (e.target.closest('[data-olvidar-y-pedir]')) { olvidarMesa(); pintarPaso('como'); return; }
        if (e.target.closest('[data-sumar]')) { sumarAlQueEspera(); return; }
        if (e.target.closest('[data-ver-codigo]')) { cerrarMesaModal(); mostrarQR(); return; }

        // La pantalla del código
        if (e.target.closest('[data-qr-cerrar]')) { cerrarQR(); return; }
        if (e.target.closest('[data-qr-otra-vez]')) { volverAArmar(); return; }
        if (e.target.closest('[data-qr-cambiar]')) { cambiarMiPedido(); return; }
        if (e.target.closest('[data-qr-mimesa]')) { cerrarQR(); abrirMiMesa(); return; }
        if (e.target.closest('#qr-pill')) { mostrarQR(); return; }

        // Mi mesa: llamar, la cuenta, lo pedido
        const llamar = e.target.closest('[data-llamar]');
        if (llamar) { llamarDesdeAqui(llamar.dataset.llamar); return; }
        if (e.target.closest('[data-cerrar-mimesa]') || e.target.id === 'mimesa-modal') { cerrarMiMesa(); return; }
        if (e.target.closest('[data-olvidar-mesa]')) {
            if (!confirm('¿Ya no estás en esta mesa? Este celular deja de pedir para ella. Lo que ya pediste no cambia.')) return;
            olvidarMesa();
            cerrarMiMesa();
            avisar('Listo: este celular ya no pide para esa mesa.', 5, 'bien');
            return;
        }
        if (e.target.closest('#order-tracker')) { abrirMiMesa(); return; }

        // A domicilio
        if (e.target.closest('[data-cerrar-domi]')) { cerrarDomicilio(); return; }
        if (e.target.closest('#domi-enviar')) { enviarDomicilio(); return; }
        if (e.target.closest('#domi-ubicarme')) { ubicarme(); return; }
    });

    // El nombre del pedido para llevar se manda también con la tecla Enter
    document.addEventListener('keydown', e => {
        if (e.key === 'Enter' && e.target && e.target.id === 'llevar-nombre') { e.preventDefault(); enviarLlevar(); }
        // La barra de "mi mesa" se abre también con el teclado
        if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.id === 'order-tracker') { e.preventDefault(); abrirMiMesa(); }
        // Escape cierra la hoja que esté arriba, sin guardar nada
        if (e.key === 'Escape') {
            if (document.getElementById('plato-modal').classList.contains('open')) cancelarPlato();
            else if (document.getElementById('mimesa-modal').classList.contains('open')) cerrarMiMesa();
        }
    });

    // Una foto que no llega (mal escrita, borrada, sin señal) deja en su
    // lugar el mismo recuadro de los platos sin foto, no un icono roto.
    // 'error' no burbujea: por eso se escucha en la captura.
    document.addEventListener('error', e => {
        const img = e.target;
        if (img.tagName === 'IMG' && img.closest('.product-image'))
            img.outerHTML = sinFoto(img.dataset.icono);
    }, true);

    // El punto encendido sigue a la foto que se ve, se llegue a ella con
    // el dedo, con la flecha o con el punto. Tampoco burbujea el scroll.
    document.addEventListener('scroll', e => {
        const pista = e.target;
        if (!pista.classList || !pista.classList.contains('fotos-pista')) return;
        const actual = Math.round(pista.scrollLeft / pista.clientWidth);
        pista.parentElement.querySelectorAll('.fotos-puntos button')
            .forEach((b, i) => b.classList.toggle('activa', i === actual));
    }, { capture: true, passive: true });

    document.getElementById('mesa-modal').addEventListener('click', e => {
        if (e.target.id === 'mesa-modal') cerrarMesaModal();
    });

    document.getElementById('cart-bar').addEventListener('click', abrirCarrito);
    document.getElementById('cart-close').addEventListener('click', cerrarCarrito);
    document.getElementById('cart-confirmar').addEventListener('click', confirmarPedido);
    document.getElementById('comanda-close').addEventListener('click', cerrarComanda);

    document.getElementById('cart-modal').addEventListener('click', e => {
        if (e.target.id === 'cart-modal') cerrarCarrito();
    });

    /* Lo que el comensal miró se manda de una sola vez cuando se va o
       cambia de app, no plato por plato mientras hace scroll: no corre
       ninguna prisa y así la red queda libre para lo que sí importa. */
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) Store.enviarVistas();
        else seguirElPedido();          // de vuelta: en qué va el pedido
    });
    window.addEventListener('pagehide', () => Store.enviarVistas());
}

/**
 * Vuelve a dibujar el menú conservando lo que el comensal ya tenía en
 * el carrito. Se usa cuando el gerente cambia algo desde el panel.
 */
function redibujarMenu() {
    const menu = Store.getMenuPublico();
    CFG = Store.getConfig();

    renderInfoLocal();
    renderNav(menu);
    renderMenu(menu);
    observarVistas();
    marcarCategoriaActiva();

    // Si algo del carrito se acaba de agotar, sale y se le avisa
    const antes = carrito.length;
    carrito = carrito.filter(i => {
        const p = Store.findPlato(i.id);
        return p && sePuedePedir(p);
    });
    /* Una carne del mixto que se acabó deja de estar escogida: el mixto
       se queda, y al enviar se le pide escoger otra. */
    let sinCarne = false;
    carrito.forEach(i => {
        const quedan = i.elegidas.filter(id => { const c = Store.findPlato(id); return c && sePuedePedir(c); });
        if (quedan.length !== i.elegidas.length) { i.elegidas = []; sinCarne = true; }
    });
    if (carrito.length !== antes || sinCarne) {
        guardarCarrito();
        avisar(carrito.length !== antes ? 'Se acaba de agotar un plato de tu pedido. Disculpa.'
                                        : 'Se acabó una de las carnes de tu mixto. Escoge otra antes de enviar.');
    }
    actualizarBarra();
    if (document.getElementById('cart-modal').classList.contains('open')) renderCarrito();
    if (editandoPlato) pintarPlato();
}

/**
 * La cinta roja de arriba, que ahora dice lo que haga falta.
 *
 * Era solo para "se agotó un plato" y llevaba el texto escrito en el
 * HTML. Los avisos del pedido —fuera de hora, o ya hay uno esperando—
 * tienen que salir por el mismo sitio: es donde el comensal ya está
 * acostumbrado a que le hablen, y meterle una ventana encima cuando
 * acaba de tocar "pedir" es una interrupción de más.
 */
function avisar(texto, segundos, tono) {
    const aviso = document.getElementById('aviso-agotado');
    if (!aviso) return;

    const span = aviso.querySelector('span');
    if (span && texto) span.textContent = texto;

    /* Una buena noticia no va en rojo: "el mesero ya viene" con el color
       de "se acabó tu plato" asusta antes de leerse. */
    aviso.classList.toggle('bien', tono === 'bien');
    const icono = aviso.querySelector('i');
    if (icono) icono.className = 'fas ' + (tono === 'bien' ? 'fa-check-circle' : 'fa-circle-exclamation');

    aviso.classList.add('visible');
    clearTimeout(avisar._t);
    avisar._t = setTimeout(() => aviso.classList.remove('visible'), (segundos || 6) * 1000);
}

function avisarAgotado() {
    avisar('Se acaba de agotar un plato de tu pedido. Disculpa.');
}

/** "18:00" -> "6:00 pm", que es como se lee la hora aquí. */
function horaEnLetras(hhmm) {
    const p = String(hhmm || '').split(':');
    const h = Number(p[0]) || 0;
    const m = p[1] || '00';
    const doce = h % 12 === 0 ? 12 : h % 12;
    return `${doce}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/** Se engancha a la nube, si el restaurante la tiene configurada. */
function escucharCambiosDelLocal() {
    if (!Nube.activo) return;

    /* LA RUTA Y EL TIPO DE AVISO SE PASAN TAL CUAL. Firebase manda la
       rama entera al conectar, pero después solo el hijo que cambió: si
       se guarda ese hijo como si fuera la rama, se borra todo lo demás.
       Un solo plato agotado dejaba la carta sin ningún otro agotado.

       Una sola conexión para los precios y agotados, las mesas y los
       platos nuevos. El stock que viene ahí no se usa: es lo que puso el
       gerente, no lo que queda. */
    Nube.escuchar('menu', (datos, ruta, esRetoque) => {
        if (!Store.aplicarMenuRemoto(datos, ruta, esRetoque, ['overrides', 'mesas', 'platos'])) return;
        redibujarMenu();
        // Si justo está escogiendo su mesa, la nueva sale ahí mismo
        if (document.getElementById('mesa-botones')) pintarPaso('mesa');
    });

    /* Cuántos quedan. Lo publica el celular del que toma el pedido:
       este no puede contarlo solo. */
    Nube.escuchar('stock', (datos, ruta, esRetoque) => {
        Store.aplicarEspejoRemoto(datos, ruta, esRetoque);
        redibujarMenu();
    });

    Nube.escuchar('config', (datos, ruta, esRetoque) => {
        Store.aplicarConfigRemota(datos, ruta, esRetoque);
        CFG = Store.getConfig();
        renderInfoLocal();
    });
}

function iniciarApp() {
    CFG = Store.getConfig();
    const menu = Store.getMenuPublico();

    renderInfoLocal();
    renderNav(menu);
    renderMenu(menu);

    // Los renglones guardados antes de poder elegir nada se completan solos
    carrito = (Store.getCarrito() || []).filter(i => i && (i.id || i.platoId)).map(renglon).filter(i => {
        const p = Store.findPlato(i.id);
        return p && sePuedePedir(p);   // si algo se agotó mientras tanto, sale del carrito
    });
    guardarCarrito();

    conectarEventos();
    actualizarBarra();
    observarVistas();
    marcarCategoriaActiva();
    escucharCambiosDelLocal();

    /* Un pedido que se mandó y todavía espera sigue a la vista, aunque
       se haya cerrado la página entre medio. */
    pintarPastilla();
    seguirElPedido();
    revisarEnlace();
}

/** Para llevar: sin nombre no sale, igual que en la comanda del mesero. */
function enviarLlevar() {
    const campo = document.getElementById('llevar-nombre');
    const nombre = campo ? campo.value.trim() : '';
    if (!nombre) { if (campo) { campo.focus(); campo.classList.add('error'); } return; }
    enviarConQR({ tipo: 'llevar', nombre });
}

document.addEventListener('DOMContentLoaded', iniciarApp);
