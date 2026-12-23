/* ============================================================
   TRACKER.JS  —  En qué va el pedido, sin inventar nada

   Antes esta barra contaba una película: a los ocho minutos decía
   "estamos poniendo tu proteína al fuego ahora mismo", y a los quince
   "los últimos toques de tu plato", pasara lo que pasara en la cocina.
   Esta pantalla no ve la cocina. Si la parrilla iba atrasada, el
   comensal leía que su plato estaba por salir y se quedaba esperando lo
   que no venía.

   Ahora dice solo lo que se sabe:
     · cuándo se aceptó el pedido;
     · cuánto suelen tardar esos platos (el campo `minutos` de cada uno
       en menu-data.js, o `tiempoPromedio` si no lo tiene);
     · y si ya pasó más de eso, que puede llamar al mesero.

   Y ES LA ÚNICA. Antes, lo que faltaba para que el pedido llegara a la
   cocina lo decía una pastilla arriba y lo demás esta barra, y a veces
   las dos a la vez. Ahora aquí sale siempre lo siguiente que hay que
   hacer: mostrar el código, llamar al que no lo acepta, o esperar.

   Tocarla abre lo que toque: el código si todavía falta mostrarlo, y si
   no "mi mesa": pedir más, llamar, pedir la cuenta.
   ============================================================ */

const TRACKER_EXPIRA = 2 * 60 * 60 * 1000;   // pasadas 2 horas ya no dice tiempos
const TARDE_HASTA = 20;                      // minutos que sigue preguntando si no ha llegado
const SIN_ACEPTAR = 4;                       // minutos hasta ofrecerle llamar al mesero

/** La mesa de este celular, si app.js la conoce. */
const mesaDelTracker = () => (typeof miMesa === 'function' ? miMesa() : null);

/** El pedido que mandó y que todavía pide algo de él, si hay uno. */
const pedidoSinCerrar = () => (typeof leerLocal === 'function' ? leerLocal(LLAVE_QR, null) : null);

function escribirBarra({ donde, texto, icono, tono, toca }) {
    document.getElementById('order-status-icon').className = 'fas ' + icono;
    document.getElementById('order-status-text').textContent = texto;
    document.getElementById('tracker-donde').textContent = donde;
    const barra = document.getElementById('order-tracker');
    barra.style.display = 'flex';
    ['falta', 'tarde', 'mal'].forEach(t => barra.classList.toggle(t, t === tono));
    barra.classList.toggle('se-toca', !!toca);
    document.body.classList.add('tracker-active');
    // Los juegos son para mientras se espera, no para cuando le falta hacer algo
    document.body.classList.toggle('esperando-comida', tono !== 'falta' && tono !== 'mal');
}

/** Lo que le falta a un pedido para llegar a la cocina, o lo que le pasó. */
function pintarLoQueFalta(a) {
    const domicilio = a.clase === 'domicilio';
    const espera = a.estado === 'pendiente';
    const min = Math.floor((Date.now() - (a.enviado || 0)) / 60000);

    let texto, icono = 'fa-clock', tono = '';
    if (espera && domicilio) {
        texto = 'Esperando que el restaurante lo acepte';
    } else if (espera && !a.pase) {
        texto = 'Falta mostrarle el código al mesero';
        icono = 'fa-mobile-screen';
        tono = 'falta';
    } else if (espera && min < SIN_ACEPTAR) {
        texto = 'Le llegó al mesero, falta que lo acepte';
    } else if (espera) {
        texto = 'El mesero todavía no lo acepta. Toca y llámalo';
        icono = 'fa-bell-concierge';
        tono = 'tarde';
    } else if (a.estado === 'aceptado') {
        texto = 'Tu pedido fue aceptado. Toca para ver';
        icono = 'fa-check-circle';
    } else {
        texto = a.estado === 'rechazado' ? 'No aceptaron tu pedido. Toca para ver'
              : a.estado === 'vencido' ? 'Tu pedido venció. Toca para ver'
              : 'Tu pedido ya no está en el sistema. Toca para ver';
        icono = 'fa-circle-exclamation';
        tono = 'mal';
    }

    escribirBarra({
        donde: domicilio ? 'A domicilio' : a.tipo === 'llevar' ? (a.nombre || 'Para llevar') : Store.nombreMesa(a.mesaFinal || a.mesa),
        texto, icono, tono, toca: true
    });
}

/** El pedido ya aceptado: hace cuánto, y cuánto suele tardar. */
function pintarTracker(pedido) {
    const mesa = mesaDelTracker();
    const min = Math.max(0, Math.floor((Date.now() - pedido.creado) / 60000));
    const hace = min < 1 ? 'hace un momento' : `hace ${min} min`;
    const est = Number(pedido.estimado) || 0;
    const viejo = Date.now() - pedido.creado > TRACKER_EXPIRA;

    let texto, icono = 'fa-check-circle', tono = '';
    if (viejo || (mesa && est && min > est + TARDE_HASTA)) {
        /* Ya comió, o al menos ya le llegó: seguir preguntándole si tarda
           es no enterarse. De la comida se pasa a lo que quiera ahora. */
        texto = mesa ? 'Pide más, llama al mesero o pide la cuenta' : 'Tu pedido';
        icono = 'fa-utensils';
    } else if (!pedido.aceptado) {
        // Sin nube: el pedido se le enseñó al mesero, nadie lo ha confirmado aquí
        texto = `Pedido hecho ${hace}`;
        icono = 'fa-clock';
    } else if (est && min <= est) {
        texto = `Aceptado ${hace} · suele tardar unos ${est} min`;
        icono = 'fa-clock';
    } else if (est) {
        tono = 'tarde';
        texto = mesa ? '¿Todavía no llega? Toca y llama al mesero'
                     : `Aceptado ${hace} · si tarda, pregúntale al mesero`;
        icono = 'fa-bell-concierge';
    } else {
        texto = `Aceptado ${hace}`;
    }

    escribirBarra({
        donde: mesa ? (mesa.tipo === 'llevar' ? (mesa.nombre || 'Para llevar') : Store.nombreMesa(mesa.mesa))
                    : (pedido.donde || 'Tu pedido'),
        texto, icono, tono, toca: !!mesa
    });
}

function ocultarTracker() {
    document.getElementById('order-tracker').style.display = 'none';
    document.body.classList.remove('tracker-active', 'esperando-comida');
}

/** ¿Hay algo que decir? Un pedido reciente, o una mesa todavía abierta en este celular. */
const sigueVivo = pedido => Date.now() - pedido.creado <= TRACKER_EXPIRA || !!mesaDelTracker();

/** La barra, según en qué va todo. Manda lo que todavía pide algo del comensal. */
function pintarBarra() {
    const a = pedidoSinCerrar();
    if (a) { pintarLoQueFalta(a); return; }

    const activo = Store.getPedidoActivo();
    if (activo && sigueVivo(activo)) { pintarTracker(activo); return; }
    if (activo) Store.cerrarPedidoActivo();
    ocultarTracker();
}

/* Los minutos corren solos. Lo demás la pinta app.js cuando algo cambia. */
document.addEventListener('DOMContentLoaded', () => {
    pintarBarra();
    setInterval(pintarBarra, 20000);
});
