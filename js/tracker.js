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

   Tocarla abre "mi mesa": pedir más, llamar, pedir la cuenta.
   Arranca SOLO cuando hay un pedido de verdad, no al abrir la página.
   ============================================================ */

const TRACKER_EXPIRA = 2 * 60 * 60 * 1000;   // pasadas 2 horas ya no dice tiempos
let trackerTimer = null;

/** La mesa de este celular, si app.js la conoce. */
const mesaDelTracker = () => (typeof miMesa === 'function' ? miMesa() : null);

function pintarTracker(pedido) {
    const mesa = mesaDelTracker();
    const min = Math.max(0, Math.floor((Date.now() - pedido.creado) / 60000));
    const hace = min < 1 ? 'hace un momento' : `hace ${min} min`;
    const est = Number(pedido.estimado) || 0;
    const viejo = Date.now() - pedido.creado > TRACKER_EXPIRA;

    let texto, icono = 'fa-check-circle', tarde = false;
    if (viejo) {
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
        tarde = true;
        texto = mesa ? `Aceptado ${hace} · ¿tarda? Toca y llama al mesero`
                     : `Aceptado ${hace} · si tarda, pregúntale al mesero`;
        icono = 'fa-bell-concierge';
    } else {
        texto = `Aceptado ${hace}`;
    }

    document.getElementById('order-status-icon').className = 'fas ' + icono;
    document.getElementById('order-status-text').textContent = texto;
    const donde = document.getElementById('tracker-donde');
    if (donde) {
        donde.textContent = mesa
            ? (mesa.tipo === 'llevar' ? (mesa.nombre || 'Para llevar') : Store.nombreMesa(mesa.mesa))
            : (pedido.donde || 'Tu pedido');
    }
    const barra = document.getElementById('order-tracker');
    barra.classList.toggle('tarde', tarde);
    barra.classList.toggle('con-mesa', !!mesa);
}

function ocultarTracker() {
    const t = document.getElementById('order-tracker');
    t.style.display = 'none';
    document.body.classList.remove('tracker-active');
    if (trackerTimer) { clearInterval(trackerTimer); trackerTimer = null; }
}

/** ¿Hay algo que decir? Un pedido reciente, o una mesa todavía abierta en este celular. */
const sigueVivo = pedido => Date.now() - pedido.creado <= TRACKER_EXPIRA || !!mesaDelTracker();

function iniciarTracker(pedido) {
    if (!pedido) return;

    const tracker = document.getElementById('order-tracker');
    tracker.style.display = 'flex';
    document.body.classList.add('tracker-active');
    pintarTracker(pedido);

    if (trackerTimer) clearInterval(trackerTimer);
    trackerTimer = setInterval(() => {
        if (!sigueVivo(pedido)) {
            Store.cerrarPedidoActivo();
            ocultarTracker();
            return;
        }
        pintarTracker(pedido);
    }, 20000);
}

/* Si el cliente recarga la página con un pedido en curso, lo retoma. */
document.addEventListener('DOMContentLoaded', () => {
    const activo = Store.getPedidoActivo();
    if (!activo) return;

    if (!sigueVivo(activo)) {
        Store.cerrarPedidoActivo();
        return;
    }
    iniciarTracker(activo);
});
